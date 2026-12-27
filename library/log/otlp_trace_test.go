package log

import (
	"context"
	"encoding/pem"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"testing"

	"github.com/Laisky/errors/v2"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel/attribute"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
	logpb "go.opentelemetry.io/proto/otlp/collector/logs/v1"
	tracepb "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	commonpb "go.opentelemetry.io/proto/otlp/common/v1"
	"google.golang.org/protobuf/proto"
)

func TestNativePrivateTraceAndLogCorrelation(t *testing.T) {
	t.Run("guarded_private_HTTP", func(t *testing.T) { checkNativeTraceCollector(t, true) })
	t.Run("TLS", func(t *testing.T) { checkNativeTraceCollector(t, false) })
}

func checkNativeTraceCollector(t *testing.T, private bool) {
	t.Helper()
	configurePrivateHTTPEnv(t)
	t.Setenv("APP_TRACE_OTLP_ENABLED", "true")
	t.Setenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT", "http://127.0.0.1:1/forbidden")
	t.Setenv("OTEL_EXPORTER_OTLP_TRACES_HEADERS", "X-Private=synthetic-forbidden-env")
	logs := make(chan *logpb.ExportLogsServiceRequest, 2)
	spans := make(chan *tracepb.ExportTraceServiceRequest, 2)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer synthetic-private-token" || r.Header.Get("X-Private") != "" {
			http.Error(w, "invalid synthetic fixture", 401)
			return
		}
		data, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			http.Error(w, "invalid fixture", 400)
			return
		}
		switch r.URL.Path {
		case "/v1/logs":
			request := new(logpb.ExportLogsServiceRequest)
			if proto.Unmarshal(data, request) != nil {
				http.Error(w, "invalid fixture", 400)
				return
			}
			logs <- request
		case "/v1/traces":
			request := new(tracepb.ExportTraceServiceRequest)
			if proto.Unmarshal(data, request) != nil {
				http.Error(w, "invalid fixture", 400)
				return
			}
			spans <- request
		default:
			http.Error(w, "unexpected signal", 404)
			return
		}
		w.Header().Set("Content-Type", "application/x-protobuf")
	})
	var server *httptest.Server
	if private {
		server = httptest.NewServer(handler)
	} else {
		server = httptest.NewTLSServer(handler)
		caFile := filepath.Join(t.TempDir(), "ca.pem")
		require.NoError(t, os.WriteFile(caFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600))
		t.Setenv("APP_LOG_OTLP_ENDPOINT", server.URL)
		t.Setenv("APP_LOG_OTLP_ALLOW_PRIVATE_HTTP", "")
		t.Setenv("APP_LOG_OTLP_CA_FILE", caFile)
	}
	defer server.Close()
	lookup := func(_ context.Context, network, host string) ([]netip.Addr, error) {
		if network != "ip" || host != "observability-edge" {
			return nil, errors.New("invalid synthetic lookup")
		}
		return []netip.Addr{netip.MustParseAddr("172.19.0.2")}, nil
	}
	dial := func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != "172.19.0.2:4319" {
			return nil, errors.New("invalid synthetic dial")
		}
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	}
	shutdown, err := configureOTLP(context.Background(), lookup, dial)
	require.NoError(t, err)
	tracer := RequestTracer()
	require.NotNil(t, tracer)
	tid, err := trace.TraceIDFromHex("00000000000000000000000000000001")
	require.NoError(t, err)
	sid, err := trace.SpanIDFromHex("2222222222222222")
	require.NoError(t, err)
	parent := trace.ContextWithSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{TraceID: tid, SpanID: sid}))
	_, span := tracer.Start(parent, "GET /synthetic")
	sc := span.SpanContext()
	require.True(t, sc.IsSampled())
	span.End()
	logger, err := glog.NewConsoleWithName("synthetic", glog.LevelInfo, privateOTLPOption())
	require.NoError(t, err)
	logger.With(zap.String("trace_id", sc.TraceID().String()), zap.String("span_id", sc.SpanID().String()), zap.String("trace_flags", sc.TraceFlags().String())).Info("synthetic correlated log")
	require.NoError(t, shutdown(context.Background()))
	require.Nil(t, RequestTracer())
	var capturedTrace *tracepb.ExportTraceServiceRequest
	var capturedLog *logpb.ExportLogsServiceRequest
	select {
	case capturedTrace = <-spans:
	default:
		t.Fatal("missing synthetic trace")
	}
	select {
	case capturedLog = <-logs:
	default:
		t.Fatal("missing synthetic log")
	}
	actual := capturedTrace.ResourceSpans[0].ScopeSpans[0].Spans[0]
	record := capturedLog.ResourceLogs[0].ScopeLogs[0].LogRecords[0]
	require.Equal(t, tid[:], actual.TraceId)
	require.Equal(t, sid[:], actual.ParentSpanId)
	require.Equal(t, actual.TraceId, record.TraceId)
	require.Equal(t, actual.SpanId, record.SpanId)
	require.Equal(t, "synthetic correlated log", record.Body.GetStringValue())
	for _, attrs := range [][]*commonpb.KeyValue{capturedTrace.ResourceSpans[0].Resource.Attributes, capturedLog.ResourceLogs[0].Resource.Attributes} {
		labels := map[string]string{}
		for _, field := range attrs {
			labels[field.Key] = field.Value.GetStringValue()
		}
		require.Equal(t, "go-ramjet", labels["service.name"])
		require.Equal(t, "laisky", labels["service.namespace"])
		require.Equal(t, "b1", labels["host.name"])
		require.Equal(t, "test", labels["deployment.environment.name"])
	}
}

func TestTraceOptInConfiguration(t *testing.T) {
	configurePrivateHTTPEnv(t)
	t.Setenv("APP_TRACE_OTLP_ENABLED", "true")
	t.Setenv("APP_LOG_OTLP_ENDPOINT", "")
	_, err := ConfigureOTLP(context.Background())
	require.ErrorContains(t, err, "require the configured log endpoint")
	t.Setenv("APP_TRACE_OTLP_ENABLED", "invalid")
	_, err = ConfigureOTLP(context.Background())
	require.ErrorContains(t, err, "invalid application OTLP trace opt-in")
	t.Setenv("APP_TRACE_OTLP_ENABLED", "false")
	shutdown, err := ConfigureOTLP(context.Background())
	require.NoError(t, err)
	require.Nil(t, RequestTracer())
	require.NoError(t, shutdown(context.Background()))
}

func TestIndependentRemoteTraceSampling(t *testing.T) {
	sampler := requestSampler{local: sdktrace.TraceIDRatioBased(traceSampleRate), remote: func() bool { return false }}
	for _, raw := range []string{"00000000000000000000000000000001", "ffffffffffffffffffffffffffffffff"} {
		tid, err := trace.TraceIDFromHex(raw)
		require.NoError(t, err)
		sid, err := trace.SpanIDFromHex("2222222222222222")
		require.NoError(t, err)
		for _, flags := range []trace.TraceFlags{0, trace.FlagsSampled} {
			ctx := trace.ContextWithRemoteSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{TraceID: tid, SpanID: sid, TraceFlags: flags}))
			p := sdktrace.SamplingParameters{ParentContext: ctx, TraceID: tid}
			require.Equal(t, sdktrace.Drop, sampler.ShouldSample(p).Decision)
			accepted := requestSampler{local: sampler.local, remote: func() bool { return true }}
			require.Equal(t, sdktrace.RecordAndSample, accepted.ShouldSample(p).Decision)
		}
	}
}

func TestTraceLogContextRejectsAmbiguousIDs(t *testing.T) {
	valid := []attribute.KeyValue{attribute.String("trace_id", "11111111111111111111111111111111"), attribute.String("span_id", "2222222222222222"), attribute.String("trace_flags", "01")}
	require.True(t, trace.SpanContextFromContext(traceLogContext(valid)).IsValid())
	require.False(t, trace.SpanContextFromContext(traceLogContext(nil)).IsValid())
	duplicate := groupOTLPMultimap(append(append([]attribute.KeyValue(nil), valid...), attribute.String("trace_id", "33333333333333333333333333333333")))
	require.False(t, trace.SpanContextFromContext(traceLogContext(duplicate)).IsValid())
	unrelated := groupOTLPMultimap(append(append([]attribute.KeyValue(nil), valid...), attribute.String("other", "a"), attribute.String("other", "b")))
	require.Equal(t, trace.SpanContextFromContext(traceLogContext(valid)), trace.SpanContextFromContext(traceLogContext(unrelated)))
}
