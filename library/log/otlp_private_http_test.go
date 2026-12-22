package log

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Laisky/errors/v2"

	"github.com/stretchr/testify/require"
)

func configurePrivateHTTPEnv(t *testing.T) {
	t.Helper()
	t.Setenv("APP_LOG_OTLP_ENDPOINT", "http://observability-edge:4319")
	t.Setenv("APP_LOG_OTLP_ALLOW_PRIVATE_HTTP", "true")
	t.Setenv("APP_LOG_OTLP_HOST", "b1")
	t.Setenv("APP_LOG_OTLP_ENV", "test")
	tokenFile := filepath.Join(t.TempDir(), "token")
	require.NoError(t, os.WriteFile(tokenFile, []byte("synthetic-private-token"), 0600))
	t.Setenv("APP_LOG_OTLP_TOKEN_FILE", tokenFile)
	t.Setenv("APP_LOG_OTLP_CA_FILE", "")
	for _, k := range []string{"APP_LOG_OTLP_TOKEN", "APP_LOG_OTLP_CA_PEM"} {
		t.Setenv(k, "")
		require.NoError(t, os.Unsetenv(k))
	}
	otlpState.Lock()
	previous := otlpState.retained
	otlpState.retained = nil
	otlpState.Unlock()
	t.Cleanup(func() {
		require.NoError(t, ShutdownOTLP(context.Background()))
		otlpState.Lock()
		otlpState.retained = previous
		otlpState.Unlock()
	})
}

func TestOTLPPrivateHTTPOptInConfiguration(t *testing.T) {
	configurePrivateHTTPEnv(t)
	shutdown, err := ConfigureOTLP(context.Background())
	require.NoError(t, err)
	require.NoError(t, shutdown(context.Background()))
}

func TestOTLPPrivateHTTPNativeExport(t *testing.T) {
	configurePrivateHTTPEnv(t)
	t.Setenv("APP_LOG_OTLP_TOKEN_FILE", "")
	t.Setenv("APP_LOG_OTLP_TOKEN", "synthetic-private-token")
	requests := make(chan string, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/logs" {
			t.Error("unexpected collector path")
			w.WriteHeader(400)
			return
		}
		requests <- r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/x-protobuf")
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	var proxyCount atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { proxyCount.Add(1); w.WriteHeader(502) }))
	defer proxy.Close()
	for _, k := range []string{"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"} {
		t.Setenv(k, proxy.URL)
	}
	t.Setenv("NO_PROXY", "")
	lookup := func(_ context.Context, network, host string) ([]netip.Addr, error) {
		require.Equal(t, "ip", network)
		require.Equal(t, "observability-edge", host)
		return []netip.Addr{netip.MustParseAddr("172.19.0.2")}, nil
	}
	dial := func(ctx context.Context, network, addr string) (net.Conn, error) {
		require.Equal(t, "172.19.0.2:4319", addr)
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	}
	shutdown, err := configureOTLP(context.Background(), lookup, dial)
	require.NoError(t, err)
	previous := Logger
	Logger = Logger.WithOptions(privateOTLPOption())
	t.Cleanup(func() { Logger = previous })
	Logger.Info("private transport test")
	require.NoError(t, shutdown(context.Background()))
	select {
	case auth := <-requests:
		require.Equal(t, "Bearer synthetic-private-token", auth)
	case <-time.After(time.Second):
		t.Fatal("missing private HTTP export")
	}
	require.Zero(t, proxyCount.Load())
	require.EqualValues(t, 1, LogOTLPStats().Exported)
}

func TestOTLPPrivateHTTPRejectsOtherEndpoints(t *testing.T) {
	for _, tc := range []struct{ name, url, opt string }{
		{"default-off", "http://observability-edge:4319", ""},
		{"invalid-opt-in", "http://observability-edge:4319", "yes"},
		{"public", "http://example.com:4319", "true"},
		{"literal-private", "http://172.19.0.2:4319", "true"},
		{"wrong-port", "http://observability-edge:4318", "true"},
		{"credentials", "http://user:secret@observability-edge:4319", "true"},
		{"path", "http://observability-edge:4319/v1/logs", "true"},
		{"query", "http://observability-edge:4319?secret=secret-canary", "true"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			configurePrivateHTTPEnv(t)
			t.Setenv("APP_LOG_OTLP_ENDPOINT", tc.url)
			t.Setenv("APP_LOG_OTLP_ALLOW_PRIVATE_HTTP", tc.opt)
			_, err := ConfigureOTLP(context.Background())
			require.Error(t, err)
			require.NotContains(t, err.Error(), "secret-canary")
		})
	}
}

func TestOTLPPrivateHTTPRejectsUnsafeDNS(t *testing.T) {
	for _, ips := range [][]string{nil, {"127.0.0.1"}, {"8.8.8.8"}, {"100.122.41.16"}, {"169.254.169.254"}, {"fd00::1"}, {"172.19.0.2", "8.8.8.8"}, {"172.19.0.2", "172.19.0.3"}} {
		t.Run(strings.Join(ips, ","), func(t *testing.T) {
			lookup := func(context.Context, string, string) ([]netip.Addr, error) {
				var addrs []netip.Addr
				for _, ip := range ips {
					addrs = append(addrs, netip.MustParseAddr(ip))
				}
				return addrs, nil
			}
			var dials atomic.Int32
			dial := func(context.Context, string, string) (net.Conn, error) {
				dials.Add(1)
				return nil, errors.New("unexpected unsafe dial")
			}
			c := newPrivateOTLPHTTPClient(lookup, dial)
			req, err := http.NewRequest(http.MethodPost, privateOTLPEndpoint+"/v1/logs", nil)
			require.NoError(t, err)
			req.Header.Set("Authorization", "Bearer synthetic-private-token")
			resp, err := c.Do(req)
			if resp != nil {
				require.NoError(t, resp.Body.Close())
			}
			require.Error(t, err)
			require.Zero(t, dials.Load())
		})
	}
}

func TestOTLPPrivateHTTPRedirectBlocked(t *testing.T) {
	var redirected atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/logs" {
			require.Equal(t, "Bearer synthetic-private-token", r.Header.Get("Authorization"))
			http.Redirect(w, r, "/redirected", http.StatusTemporaryRedirect)
			return
		}
		redirected.Add(1)
		w.WriteHeader(200)
	}))
	defer server.Close()
	c := newPrivateOTLPHTTPClient(func(context.Context, string, string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("172.19.0.2")}, nil
	}, func(ctx context.Context, n, a string) (net.Conn, error) {
		require.Equal(t, "172.19.0.2:4319", a)
		return (&net.Dialer{}).DialContext(ctx, n, server.Listener.Addr().String())
	})
	req, err := http.NewRequest(http.MethodPost, privateOTLPEndpoint+"/v1/logs", nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer synthetic-private-token")
	resp, err := c.Do(req)
	if resp != nil {
		_ = resp.Body.Close()
	}
	require.Error(t, err)
	require.Zero(t, redirected.Load())
}

func TestOTLPPrivateHTTPRejectsUnusedCA(t *testing.T) {
	for _, key := range []string{"APP_LOG_OTLP_CA_FILE", "APP_LOG_OTLP_CA_PEM"} {
		t.Run(key, func(t *testing.T) {
			configurePrivateHTTPEnv(t)
			t.Setenv(key, "synthetic-secret-canary")
			_, err := ConfigureOTLP(context.Background())
			require.ErrorContains(t, err, "CA must not")
			require.NotContains(t, err.Error(), "synthetic-secret-canary")
		})
	}
}
