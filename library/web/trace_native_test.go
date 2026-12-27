package web

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	gutils "github.com/Laisky/go-utils/v7"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/Laisky/zap/zapcore"
	"github.com/Laisky/zap/zaptest/observer"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"

	"github.com/Laisky/go-ramjet/library/log"
)

func TestNativeRequestTracingPreservesLegacyCorrelation(t *testing.T) {
	exp := tracetest.NewInMemoryExporter()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSyncer(exp))
	t.Cleanup(func() { require.NoError(t, provider.Shutdown(context.Background())) })
	core, entries := observer.New(zap.DebugLevel)
	logger, err := glog.NewConsoleWithName("native", glog.LevelDebug, zap.WrapCore(func(_ zapcore.Core) zapcore.Core { return core }))
	require.NoError(t, err)
	router := gin.New()
	tracer := provider.Tracer("fixture")
	installHTTPMiddlewareWithTracer(router, logger, func() trace.Tracer { return tracer })
	const legacy = "deadbeef:cafe::1"
	const tid = "4bf92f3577b34da6a3ce929d0e0e4736"
	var handlerSpan trace.SpanContext
	router.GET("/integration/:name", func(c *gin.Context) {
		handlerSpan = trace.SpanContextFromContext(c.Request.Context())
		require.True(t, handlerSpan.IsValid())
		require.Equal(t, gutils.JaegerTracingID(legacy), c.Request.Context().Value(gutils.TracingKey))
		log.GetLogger(c.Request.Context()).Info("native handler")
		c.Status(http.StatusNoContent)
	})
	router.GET("/health", func(c *gin.Context) { c.String(http.StatusOK, "ok") })
	router.GET("/failure", func(c *gin.Context) { c.Status(http.StatusBadGateway) })
	router.GET("/panic", func(c *gin.Context) { panic("synthetic-private-panic") })
	req := httptest.NewRequest(http.MethodGet, "/integration/synthetic-private-name?query=synthetic-private-query", nil)
	req.Header.Set(gutils.TracingKey.String(), legacy)
	req.Header.Set("traceparent", "00-"+tid+"-00f067aa0ba902b7-01")
	req.Header.Set("tracestate", "vendor=synthetic-private")
	req.Header.Set("baggage", "p=synthetic-private")
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)
	require.Equal(t, http.StatusNoContent, res.Code)
	require.Equal(t, legacy, res.Header().Get(gutils.TracingKey.String()))
	all := exp.GetSpans()
	require.Len(t, all, 1)
	span := all[0]
	require.Equal(t, "GET /integration/:name", span.Name)
	require.Equal(t, tid, span.SpanContext.TraceID().String())
	require.Equal(t, "00f067aa0ba902b7", span.Parent.SpanID().String())
	require.Equal(t, handlerSpan.SpanID(), span.SpanContext.SpanID())
	require.Empty(t, span.SpanContext.TraceState().String())
	require.ElementsMatch(t, []attribute.KeyValue{attribute.String("http.request.method", "GET"), attribute.String("http.route", "/integration/:name"), attribute.Int("http.response.status_code", 204)}, span.Attributes)
	for _, entry := range entries.All() {
		fields := entry.ContextMap()
		require.Equal(t, tid, fields["trace_id"])
		require.Equal(t, handlerSpan.SpanID().String(), fields["span_id"])
		require.Equal(t, "deadbeef", fields["legacy_trace_id"])
	}
	require.Len(t, entries.FilterMessage("native handler").All(), 1)
	legacyOnly := httptest.NewRequest(http.MethodGet, "/integration/legacy-only", nil)
	legacyOnly.Header.Set(gutils.TracingKey.String(), legacy)
	legacyRes := httptest.NewRecorder()
	router.ServeHTTP(legacyRes, legacyOnly)
	require.Equal(t, http.StatusNoContent, legacyRes.Code)
	require.Equal(t, legacy, legacyRes.Header().Get(gutils.TracingKey.String()))
	all = exp.GetSpans()
	require.Len(t, all, 2)
	require.False(t, all[1].Parent.IsValid())
	legacyLog := entries.FilterMessage("native handler").All()[1].ContextMap()
	require.Equal(t, "deadbeef", legacyLog["legacy_trace_id"])
	require.Equal(t, all[1].SpanContext.TraceID().String(), legacyLog["trace_id"])
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/health", nil))
	require.Len(t, exp.GetSpans(), 2)
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/failure", nil))
	router.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/panic", nil))
	all = exp.GetSpans()
	require.Len(t, all, 4)
	for _, failed := range all[2:] {
		require.Equal(t, codes.Error, failed.Status.Code)
		require.Empty(t, failed.Status.Description)
		require.Empty(t, failed.Events)
	}
	unknown := httptest.NewRequest("SYNTHETICPRIVATE", "/synthetic-private-unmatched", nil)
	unknown.Header.Add("traceparent", "00-"+tid+"-00f067aa0ba902b7-01")
	unknown.Header.Add("traceparent", "00-33333333333333333333333333333333-4444444444444444-01")
	router.ServeHTTP(httptest.NewRecorder(), unknown)
	all = exp.GetSpans()
	require.Len(t, all, 5)
	require.Equal(t, "_OTHER unmatched", all[4].Name)
	require.False(t, all[4].Parent.IsValid())
	require.ElementsMatch(t, []attribute.KeyValue{attribute.String("http.request.method", "_OTHER"), attribute.Int("http.response.status_code", 404)}, all[4].Attributes)
	cancelCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	router.GET("/cancel", func(c *gin.Context) { cancel() })
	req = httptest.NewRequest(http.MethodGet, "/cancel", nil).WithContext(cancelCtx)
	router.ServeHTTP(httptest.NewRecorder(), req)
	all = exp.GetSpans()
	require.Len(t, all, 6)
	require.Equal(t, codes.Unset, all[5].Status.Code)
	require.ElementsMatch(t, []attribute.KeyValue{attribute.String("http.request.method", "GET"), attribute.String("http.route", "/cancel"), attribute.String("error.type", "canceled")}, all[5].Attributes)
}

// TestLandingSPARequestTraceCorrelation exercises the actual native middleware and
// SPA host entry point with a memory-only sink, including disabled and other-host paths.
func TestLandingSPARequestTraceCorrelation(t *testing.T) {
	dist := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dist, "index.html"), []byte("<html><head><title>fixture</title></head><body><div id=root></div></body></html>"), 0600))
	RegisterSiteMetadata([]string{"landing-trace.example.com"}, SiteMetadata{ID: "landing", Title: "Matrix Universe"})
	exp := tracetest.NewInMemoryExporter()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSyncer(exp))
	t.Cleanup(func() { require.NoError(t, provider.Shutdown(context.Background())) })
	logger, err := glog.NewConsoleWithName("landingtrace", glog.LevelInfo)
	require.NoError(t, err)
	router := gin.New()
	installHTTPMiddlewareWithTracer(router, logger, func() trace.Tracer { return provider.Tracer("landing-test") })
	require.NoError(t, RegisterSPA(router, dist))
	req := httptest.NewRequest(http.MethodGet, "https://landing-trace.example.com/?query=private-fixture", nil)
	req.Header.Set("traceparent", "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")
	req.Header.Set("baggage", "private=fixture")
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)
	require.Equal(t, http.StatusOK, res.Code)
	require.Equal(t, "no-store", res.Header().Get("Cache-Control"))
	require.Len(t, exp.GetSpans(), 1)
	span := exp.GetSpans()[0]
	require.Equal(t, "GET /", span.Name)
	require.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", span.SpanContext.TraceID().String())
	require.Contains(t, res.Body.String(), `name="ramjet-request-trace" content="00-`+span.SpanContext.TraceID().String()+"-"+span.SpanContext.SpanID().String()+`-01"`)
	require.NotContains(t, res.Body.String(), "private-fixture")
	other := httptest.NewRecorder()
	router.ServeHTTP(other, httptest.NewRequest(http.MethodGet, "https://other-trace.example.com/", nil))
	require.NotContains(t, other.Body.String(), "ramjet-request-trace")
	disabled := gin.New()
	installHTTPMiddlewareWithTracer(disabled, logger, func() trace.Tracer { return nil })
	require.NoError(t, RegisterSPA(disabled, dist))
	noTrace := httptest.NewRecorder()
	disabled.ServeHTTP(noTrace, req.Clone(context.Background()))
	require.NotContains(t, noTrace.Body.String(), "ramjet-request-trace")
}
