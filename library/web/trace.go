package web

import (
	"context"
	"log/slog"

	gmw "github.com/Laisky/gin-middlewares/v8"
	gutils "github.com/Laisky/go-utils/v7"
	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel/propagation"

	"github.com/Laisky/go-ramjet/library/log"
)

// requestTraceMiddleware accepts standard W3C propagation and keeps the
// existing Jaeger response header and detached archive correlation.
func requestTraceMiddleware(logger glog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := propagation.TraceContext{}.Extract(c.Request.Context(), propagation.HeaderCarrier(c.Request.Header))
		tid := gutils.JaegerTracingID(c.Request.Header.Get(gutils.TracingKey.String()))
		legacyTraceID := log.LegacyTraceID(tid)
		if legacyTraceID == "" {
			generated, genErr := gutils.NewJaegerTracingID(0, 0, 0, 0)
			if genErr != nil {
				logger.Warn("generate request correlation id", zap.Error(genErr))
				tid = ""
			} else {
				tid = generated
				legacyTraceID = log.LegacyTraceID(generated)
			}
		}
		if tid != "" {
			ctx = context.WithValue(ctx, gutils.TracingKey, tid)
			c.Header(gutils.TracingKey.String(), tid.String())
		}
		c.Request = c.Request.WithContext(ctx)
		// v8 decorates an existing logger and adds trace_id for W3C spans. Force
		// neither a global slog default nor a duplicate trace_id for those spans.
		if legacyTraceID != "" && gmw.TraceID(ctx) == "" {
			gmw.SetLogger(c, log.Slog(logger).With(slog.String("trace_id", legacyTraceID)))
		}
		c.Next()
	}
}
