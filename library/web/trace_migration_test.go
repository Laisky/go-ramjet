package web

import (
	"net/http"
	"net/http/httptest"
	"testing"

	gmw "github.com/Laisky/gin-middlewares/v8"
	gutils "github.com/Laisky/go-utils/v7"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/Laisky/zap/zapcore"
	"github.com/Laisky/zap/zaptest/observer"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/library/log"
)

// TestHTTPMiddlewarePreservesRequestLogging checks that the real middleware
// chain attaches one native logger and writer lock, preserves existing trace
// correlation, and emits standard request IDs to the handler and response.
func TestHTTPMiddlewarePreservesRequestLogging(t *testing.T) {
	core, entries := observer.New(zap.DebugLevel)
	logger, err := glog.NewConsoleWithName("migration", glog.LevelDebug, zap.WrapCore(func(_ zapcore.Core) zapcore.Core { return core }))
	require.NoError(t, err)
	router := gin.New()
	installHTTPMiddleware(router, logger)

	const legacy = "deadbeef:cafe::1"
	const traceID = "4bf92f3577b34da6a3ce929d0e0e4736"
	router.GET("/integration/:name", func(c *gin.Context) {
		ctx := c.Request.Context()
		lock, lockErr := gmw.GetLockFromCtx(ctx)
		require.NoError(t, lockErr)
		ginLock, lockErr := gmw.GetLockFromCtx(c)
		require.NoError(t, lockErr)
		require.Same(t, lock, ginLock)
		require.Equal(t, gutils.JaegerTracingID(legacy), ctx.Value(gutils.TracingKey))
		require.Equal(t, traceID, gmw.TraceID(ctx))
		require.NotEmpty(t, gmw.RequestID(ctx))
		log.GetLogger(ctx).Info("migration fixture", zap.String("native_field", "works"))
		c.Status(http.StatusNoContent)
	})

	req := httptest.NewRequest(http.MethodGet, "/integration/one?example=fixture", nil)
	req.Header.Set(gutils.TracingKey.String(), legacy)
	req.Header.Set("traceparent", "00-"+traceID+"-00f067aa0ba902b7-01")
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)

	require.Equal(t, http.StatusNoContent, res.Code)
	require.Equal(t, legacy, res.Header().Get(gutils.TracingKey.String()))
	requestID := res.Header().Get(gmw.RequestIDHeader)
	require.NotEmpty(t, requestID)
	app := entries.FilterMessage("migration fixture").All()
	require.Len(t, app, 1)
	require.Equal(t, "works", app[0].ContextMap()["native_field"])
	for _, e := range entries.All() {
		require.Equal(t, "/integration/:name", e.ContextMap()["route"])
		require.Equal(t, requestID, e.ContextMap()["request_id"])
		require.Equal(t, traceID, e.ContextMap()["trace_id"])
	}
	require.Len(t, entries.All(), 2)
}

// TestLegacyCorrelationUsesOnlyTraceID checks that the full legacy header stays
// on the HTTP response while access and handler logs retain only the parsed ID.
func TestLegacyCorrelationUsesOnlyTraceID(t *testing.T) {
	core, entries := observer.New(zap.DebugLevel)
	logger, err := glog.NewConsoleWithName("legacy", glog.LevelDebug, zap.WrapCore(func(_ zapcore.Core) zapcore.Core { return core }))
	require.NoError(t, err)
	router := gin.New()
	installHTTPMiddleware(router, logger)
	const legacy = "00DEADBEEF:001234:009abc:01"
	router.GET("/legacy", func(c *gin.Context) {
		ctx := c.Request.Context()
		require.Equal(t, gutils.JaegerTracingID(legacy), ctx.Value(gutils.TracingKey))
		log.GetLogger(ctx).Info("legacy handler")
		c.Status(http.StatusNoContent)
	})
	req := httptest.NewRequest(http.MethodGet, "/legacy", nil)
	req.Header.Set(gutils.TracingKey.String(), legacy)
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)

	require.Equal(t, http.StatusNoContent, res.Code)
	require.Equal(t, legacy, res.Header().Get(gutils.TracingKey.String()))
	require.Len(t, entries.All(), 2)
	for _, entry := range entries.All() {
		require.Equal(t, "deadbeef", entry.ContextMap()["trace_id"])
		require.NotContains(t, entry.ContextMap(), gutils.TracingKey.String())
	}
}
