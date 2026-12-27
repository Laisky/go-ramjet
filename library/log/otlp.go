package log

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/Laisky/errors/v2"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	otellog "go.opentelemetry.io/otel/log"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
)

const otlpQueueSize = 512

const privateOTLPEndpoint = "http://observability-edge:4319"

type privateOTLPLookup func(context.Context, string, string) ([]netip.Addr, error)
type privateOTLPDial func(context.Context, string, string) (net.Conn, error)

var otlpState struct {
	sync.Mutex
	current  atomic.Pointer[otlpPipeline]
	retained *otlpPipeline
}

// otlpPipeline owns one private provider and its delivery counters.
type otlpPipeline struct {
	provider      *sdklog.LoggerProvider
	traceProvider *sdktrace.TracerProvider
	logger        otellog.Logger
	admission     sync.RWMutex
	stopped       bool
	emitted       atomic.Uint64
	exported      atomic.Uint64
	failed        atomic.Uint64
	rejected      atomic.Uint64
}

// OTLPStats reports process-local attempts and outcomes, not durable acceptance.
// Unresolved includes queued, in-flight and SDK-overflow records; it is not a drop counter.
// Rejected counts whole records that cannot be encoded or represented before SDK admission.
type OTLPStats struct {
	Enabled                                         bool
	Emitted, Exported, Failed, Rejected, Unresolved uint64
	QueueCapacity                                   int
}

// LogOTLPStats returns bounded pipeline counters without emitting another log.
func LogOTLPStats() OTLPStats {
	otlpState.Lock()
	defer otlpState.Unlock()
	p := otlpState.retained
	s := OTLPStats{Enabled: otlpState.current.Load() != nil, QueueCapacity: otlpQueueSize}
	if p == nil {
		return s
	}
	s.Emitted, s.Exported, s.Failed, s.Rejected = p.emitted.Load(), p.exported.Load(), p.failed.Load(), p.rejected.Load()
	if s.Emitted > s.Exported+s.Failed {
		s.Unresolved = s.Emitted - s.Exported - s.Failed
	}
	return s
}

// ConfigureOTLP enables the optional private provider once from APP_LOG_OTLP_*.
// Missing endpoint preserves stdout-only behavior without reading credential files.
func ConfigureOTLP(ctx context.Context) (func(context.Context) error, error) {
	dialer := &net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}
	return configureOTLP(ctx, net.DefaultResolver.LookupNetIP, dialer.DialContext)
}

// configureOTLP accepts private dial dependencies for native HTTP behavior
// tests; production always uses the standard resolver and direct dialer.
func configureOTLP(ctx context.Context, lookup privateOTLPLookup, dial privateOTLPDial) (func(context.Context) error, error) {
	otlpState.Lock()
	defer otlpState.Unlock()
	if otlpState.retained != nil {
		return ShutdownOTLP, nil
	}
	endpoint := os.Getenv("APP_LOG_OTLP_ENDPOINT")
	traceEnabled := os.Getenv("APP_TRACE_OTLP_ENABLED")
	if traceEnabled != "" && traceEnabled != "false" && traceEnabled != "true" {
		return nil, errors.New("invalid application OTLP trace opt-in")
	}
	if endpoint == "" && traceEnabled == "true" {
		return nil, errors.New("application OTLP traces require the configured log endpoint")
	}
	if endpoint == "" {
		return ShutdownOTLP, nil
	}
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return nil, errors.New("invalid OTLP log endpoint")
	}
	privateHTTP := endpoint == privateOTLPEndpoint && os.Getenv("APP_LOG_OTLP_ALLOW_PRIVATE_HTTP") == "true"
	if !privateHTTP && (parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" || (parsed.Path != "" && parsed.Path != "/")) {
		return nil, errors.New("OTLP log endpoint must be an HTTPS base URL without credentials, query or path; private HTTP requires exact observability-edge:4319 and explicit opt-in")
	}
	token, inlineToken, err := readOTLPCredential("APP_LOG_OTLP_TOKEN", "APP_LOG_OTLP_TOKEN_FILE", 64*1024)
	if err != nil {
		return nil, errors.Wrap(err, "read OTLP bearer credential")
	}
	bearer := strings.TrimSpace(string(token))
	if inlineToken && (len(bearer) < 16 || strings.IndexFunc(bearer, func(r rune) bool { return r < 33 || r > 126 }) >= 0) {
		return nil, errors.New("invalid OTLP bearer inline credential")
	}
	if bearer == "" || strings.ContainsAny(bearer, " \r\n\t") {
		return nil, errors.New("invalid OTLP bearer file")
	}

	var client *http.Client
	if privateHTTP {
		// No trust material is needed for this explicitly selected cleartext
		// service on the same-host isolated Docker network.
		if _, inlineCA := os.LookupEnv("APP_LOG_OTLP_CA_PEM"); inlineCA || os.Getenv("APP_LOG_OTLP_CA_FILE") != "" {
			return nil, errors.New("OTLP CA must not be configured for opted-in private HTTP")
		}
		client = newPrivateOTLPHTTPClient(lookup, dial)
	} else {
		ca, inlineCA, err := readOTLPCredential("APP_LOG_OTLP_CA_PEM", "APP_LOG_OTLP_CA_FILE", 1024*1024)
		if err != nil {
			return nil, errors.Wrap(err, "read OTLP CA credential")
		}
		roots := x509.NewCertPool()
		if inlineCA {
			if !appendExactOTLPCA(roots, ca) {
				return nil, errors.New("invalid OTLP inline CA PEM")
			}
		} else if !roots.AppendCertsFromPEM(ca) {
			return nil, errors.New("invalid OTLP CA file")
		}
		client = newOTLPHTTPClient(roots)
	}
	host, env := os.Getenv("APP_LOG_OTLP_HOST"), os.Getenv("APP_LOG_OTLP_ENV")
	for _, label := range []string{host, env} {
		if label == "" || !utf8.ValidString(label) {
			return nil, errors.New("invalid OTLP resource label")
		}
	}
	if err := validateOTLPResource(host, env); err != nil {
		return nil, err
	}
	options := []otlploghttp.Option{
		otlploghttp.WithEndpointURL(endpoint), otlploghttp.WithURLPath("/v1/logs"),
		otlploghttp.WithHeaders(map[string]string{"Authorization": "Bearer " + bearer}),
		otlploghttp.WithHTTPClient(client),
		otlploghttp.WithTimeout(5 * time.Second),
	}
	if privateHTTP {
		options = append(options, otlploghttp.WithInsecure())
	}
	exporter, err := otlploghttp.New(ctx, options...)
	if err != nil {
		return nil, errors.New("create OTLP log exporter")
	}
	p := newOTLPPipeline(exporter, host, env, otlpQueueSize, 128, time.Second)
	if traceEnabled == "true" {
		p.traceProvider, err = newPrivateTraceProvider(ctx, strings.TrimRight(endpoint, "/")+"/v1/traces", bearer, client, explicitOTLPResource(host, env))
		if err != nil {
			_ = p.provider.Shutdown(ctx)
			client.CloseIdleConnections()
			return nil, err
		}
	}
	otlpState.retained = p
	otlpState.current.Store(p)
	return ShutdownOTLP, nil
}

// readOTLPCredential chooses either one inline env value or the existing
// file input. Explicit empty inline values are invalid, not a fallback.
func readOTLPCredential(inlineEnv, fileEnv string, limit int64) ([]byte, bool, error) {
	path := os.Getenv(fileEnv)
	if value, ok := os.LookupEnv(inlineEnv); ok {
		if path != "" {
			return nil, true, errors.Errorf("%s and %s must not both be configured", inlineEnv, fileEnv)
		}
		if len(value) == 0 || int64(len(value)) > limit {
			return nil, true, errors.Errorf("invalid OTLP inline %s size", inlineEnv)
		}
		return []byte(value), true, nil
	}
	value, err := readOTLPFile(path, limit)
	return value, false, errors.Wrap(err, "read OTLP file credential")
}

// appendExactOTLPCA requires only complete CERTIFICATE PEM blocks separated
// by whitespace. Unlike CertPool.AppendCertsFromPEM, it rejects a bundle
// with malformed or unrelated trailing data rather than accepting part of it.
func appendExactOTLPCA(roots *x509.CertPool, data []byte) bool {
	begin, end := []byte("-----BEGIN CERTIFICATE-----"), []byte("-----END CERTIFICATE-----")
	count := 0
	for rest := bytes.TrimSpace(data); len(rest) > 0; {
		if !bytes.HasPrefix(rest, begin) {
			return false
		}
		endIndex := bytes.Index(rest, end)
		if endIndex < 0 {
			return false
		}
		blockEnd := endIndex + len(end)
		encoded := rest[:blockEnd]
		// pem.Decode may skip a malformed block and return a later valid
		// block. Isolate exactly one block before calling it.
		if bytes.Count(encoded, begin) != 1 {
			return false
		}
		block, tail := pem.Decode(encoded)
		if block == nil || block.Type != "CERTIFICATE" || len(block.Headers) != 0 || len(bytes.TrimSpace(tail)) != 0 {
			return false
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			return false
		}
		roots.AddCert(cert)
		count++
		rest = bytes.TrimSpace(rest[blockEnd:])
	}
	return count > 0
}

// readOTLPFile reads a bounded explicitly configured file without exposing its contents.
func readOTLPFile(path string, limit int64) ([]byte, error) {
	if path == "" {
		return nil, errors.New("OTLP file path is required")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, errors.New("open OTLP file")
	}
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	closeErr := f.Close()
	if err != nil {
		return nil, errors.New("read OTLP file")
	}
	if closeErr != nil {
		return nil, errors.New("close OTLP file")
	}
	if int64(len(data)) > limit {
		return nil, errors.New("OTLP file exceeds size limit")
	}
	return data, nil
}

// newOTLPPipeline constructs an isolated SDK batch pipeline; test callers can inject an exporter.
func newOTLPPipeline(exporter sdklog.Exporter, host, env string, queue, batch int, interval time.Duration) *otlpPipeline {
	p := &otlpPipeline{}
	processor := sdklog.NewBatchProcessor(&countingOTLPExporter{Exporter: exporter, pipeline: p},
		sdklog.WithMaxQueueSize(queue), sdklog.WithExportMaxBatchSize(batch),
		sdklog.WithExportInterval(interval), sdklog.WithExportTimeout(5*time.Second))
	p.provider = sdklog.NewLoggerProvider(sdklog.WithResource(explicitOTLPResource(host, env)), sdklog.WithProcessor(processor),
		sdklog.WithAttributeCountLimit(-1), sdklog.WithAttributeValueLengthLimit(-1), sdklog.WithAttributeValueDepthLimit(-1))
	p.logger = p.provider.Logger("github.com/Laisky/go-ramjet/library/log")
	return p
}

// ShutdownOTLP stops new hook admission and drains the provider with a fresh bounded context.
// A hard process exit can still lose the process-local SDK buffer.
func ShutdownOTLP(ctx context.Context) error {
	otlpState.Lock()
	defer otlpState.Unlock()
	p := otlpState.current.Swap(nil)
	if p == nil {
		return nil
	}
	p.admission.Lock()
	p.stopped = true
	p.admission.Unlock()
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var traceErr error
	var drains sync.WaitGroup
	if p.traceProvider != nil {
		drains.Go(func() { traceErr = p.traceProvider.Shutdown(ctx) })
	}
	logErr := p.provider.Shutdown(ctx)
	drains.Wait()
	if logErr != nil {
		return errors.New("OTLP log shutdown did not complete")
	}
	if traceErr != nil {
		return errors.New("OTLP trace shutdown did not complete")
	}
	return nil
}

// countingOTLPExporter records terminal exporter outcomes without retaining payloads.
type countingOTLPExporter struct {
	sdklog.Exporter
	pipeline *otlpPipeline
}

// Export records final success or failure and strips unsafe transport error text.
func (e *countingOTLPExporter) Export(ctx context.Context, records []sdklog.Record) error {
	if err := e.Exporter.Export(ctx, records); err != nil {
		e.pipeline.failed.Add(uint64(len(records)))
		return errors.New("OTLP log export failed")
	}
	e.pipeline.exported.Add(uint64(len(records)))
	return nil
}

// newOTLPHTTPClient creates a private direct-only HTTPS transport with no proxy or redirects.
func newOTLPHTTPClient(roots *x509.CertPool) *http.Client {
	transport := &http.Transport{
		Proxy:                 nil,
		DialContext:           (&net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		TLSClientConfig:       &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: roots},
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 5 * time.Second,
		MaxIdleConns:          2, MaxIdleConnsPerHost: 2, IdleConnTimeout: 30 * time.Second,
	}
	return &http.Client{Transport: transport, Timeout: 5 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return errors.New("OTLP redirects are disabled") },
	}
}

// newPrivateOTLPHTTPClient uses the same no-proxy/no-redirect policy as
// HTTPS, but dials only the exact Docker alias after resolving exactly one
// RFC1918 IPv4 address. Literal dialing prevents a second DNS resolution
// between validation and connection. Public/loopback/mixed results fail
// before a bearer header can be sent.
func newPrivateOTLPHTTPClient(lookup privateOTLPLookup, dial privateOTLPDial) *http.Client {
	client := newOTLPHTTPClient(nil)
	transport := client.Transport.(*http.Transport)
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != "observability-edge:4319" {
			return nil, errors.New("unexpected private OTLP dial address")
		}
		addrs, err := lookup(ctx, "ip", "observability-edge")
		if err != nil {
			return nil, errors.New("cannot resolve private OTLP service")
		}
		if len(addrs) != 1 || !addrs[0].Is4() || !addrs[0].IsPrivate() {
			return nil, errors.New("private OTLP service must resolve to exactly one RFC1918 IPv4 address")
		}
		conn, err := dial(ctx, network, net.JoinHostPort(addrs[0].String(), "4319"))
		if err != nil {
			return nil, errors.New("cannot connect to private OTLP service")
		}
		return conn, nil
	}
	return client
}

// explicitOTLPResource returns only application-owned immutable identity labels.
func explicitOTLPResource(host, env string) *resource.Resource {
	attrs := []attribute.KeyValue{attribute.String("service.name", "go-ramjet"), attribute.String("service.namespace", "laisky")}
	if host != "" {
		attrs = append(attrs, attribute.String("host.name", host))
	}
	if env != "" {
		attrs = append(attrs, attribute.String("deployment.environment.name", env))
	}
	return resource.NewSchemaless(attrs...)
}

// validateOTLPResource rejects malformed SDK resource syntax without restricting operator-chosen keys.
// The SDK preserves custom attributes; explicit application identity wins normal merge precedence.
func validateOTLPResource(_, _ string) error {
	raw := os.Getenv("OTEL_RESOURCE_ATTRIBUTES")
	if raw == "" {
		return nil
	}
	for _, pair := range strings.Split(raw, ",") {
		key, value, ok := strings.Cut(strings.TrimSpace(pair), "=")
		if !ok || !validOTLPKey(strings.TrimSpace(key)) {
			return errors.New("invalid OTLP resource environment configuration")
		}
		if _, err := url.PathUnescape(strings.TrimSpace(value)); err != nil {
			return errors.New("invalid OTLP resource environment configuration")
		}
	}
	return nil
}
