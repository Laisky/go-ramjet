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
	"go.opentelemetry.io/otel/trace"

	"github.com/Laisky/go-ramjet/library/log"
)

// requestTraceMiddleware accepts standard W3C propagation and keeps the
// existing Jaeger response header and detached archive correlation.
func requestTraceMiddleware(logger glog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		ctx := c.Request.Context()
		native, _ := ctx.Value(nativeTraceKey{}).(bool)
		if !native {
			// Preserve the existing behavior when tracing is disabled. With a
			// native span, do not replace it with the remote parent a second time.
			ctx = propagation.TraceContext{}.Extract(ctx, propagation.HeaderCarrier(c.Request.Header))
		}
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
		if native {
			span := trace.SpanContextFromContext(ctx)
			bound := log.Slog(logger).With(slog.String("span_id", span.SpanID().String()), slog.String("trace_flags", span.TraceFlags().String()))
			if legacyTraceID != "" {
				// The W3C trace_id is attached by v8; retain the decoded
				// legacy ID for correlation with existing detached job logs.
				bound = bound.With(slog.String("legacy_trace_id", legacyTraceID))
			}
			gmw.SetLogger(c, bound)
		} else if legacyTraceID != "" && gmw.TraceID(ctx) == "" {
			gmw.SetLogger(c, log.Slog(logger).With(slog.String("trace_id", legacyTraceID)))
		}
		c.Next()
	}
}
