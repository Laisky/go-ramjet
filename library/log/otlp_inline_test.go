package log

import (
	"context"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Laisky/zap"
	"github.com/stretchr/testify/require"
)

func resetInlineOTLPTest(t *testing.T) {
	t.Helper()
	for _, k := range []string{"APP_LOG_OTLP_TOKEN_FILE", "APP_LOG_OTLP_CA_FILE", "APP_LOG_OTLP_TOKEN", "APP_LOG_OTLP_CA_PEM"} {
		t.Setenv(k, "")
		require.NoError(t, os.Unsetenv(k))
	}
	t.Setenv("APP_LOG_OTLP_HOST", "b1")
	t.Setenv("APP_LOG_OTLP_ENV", "test")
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

func TestOTLPInlineCredentialsHTTPS(t *testing.T) {
	resetInlineOTLPTest(t)
	requests := make(chan string, 4)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/x-protobuf")
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	t.Setenv("APP_LOG_OTLP_ENDPOINT", server.URL)
	t.Setenv("APP_LOG_OTLP_TOKEN", "synthetic-inline-secret")
	t.Setenv("APP_LOG_OTLP_CA_PEM", string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw})))
	shutdown, err := ConfigureOTLP(context.Background())
	require.NoError(t, err)
	previous := Logger
	Logger = Logger.WithOptions(privateOTLPOption())
	t.Cleanup(func() { Logger = previous })
	Logger.Info("inline telemetry test", zap.Int("attempt", 1))
	require.NoError(t, shutdown(context.Background()))
	select {
	case auth := <-requests:
		require.Equal(t, "Bearer synthetic-inline-secret", auth)
	case <-time.After(time.Second):
		t.Fatal("missing authenticated HTTPS OTLP export")
	}
}

func TestOTLPInlineCredentialsInvalid(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("invalid credentials dispatched")
		w.WriteHeader(400)
	}))
	defer server.Close()
	ca := string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}))
	for _, tc := range []struct{ name, key, value, want string }{
		{"token-conflict", "APP_LOG_OTLP_TOKEN_FILE", "/not/a/file", "must not both"},
		{"ca-conflict", "APP_LOG_OTLP_CA_FILE", "/not/a/file", "must not both"},
		{"empty-token", "APP_LOG_OTLP_TOKEN", "", "inline"},
		{"oversized-token", "APP_LOG_OTLP_TOKEN", strings.Repeat("x", 64*1024+1), "inline"},
		{"invalid-token", "APP_LOG_OTLP_TOKEN", "synthetic-secret-canary invalid", "inline"},
		{"ca-leading-malformed", "APP_LOG_OTLP_CA_PEM", "-----BEGIN CERTIFICATE-----\ninvalid\n" + ca, "inline"},
		{"ca-trailing-garbage", "APP_LOG_OTLP_CA_PEM", ca + "synthetic-secret-canary", "inline"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resetInlineOTLPTest(t)
			t.Setenv("APP_LOG_OTLP_ENDPOINT", server.URL)
			t.Setenv("APP_LOG_OTLP_TOKEN", "synthetic-inline-secret")
			t.Setenv("APP_LOG_OTLP_CA_PEM", ca)
			t.Setenv(tc.key, tc.value)
			_, err := ConfigureOTLP(context.Background())
			require.ErrorContains(t, err, tc.want)
			require.NotContains(t, err.Error(), "synthetic-secret-canary")
		})
	}
}
