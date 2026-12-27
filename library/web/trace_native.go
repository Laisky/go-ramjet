package web

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/trace"
)

type nativeTraceKey struct{}

// nativeRequestTracing wraps recovery and does not alter the legacy middleware
// or liveness endpoint when the private trace provider is disabled.
func nativeRequestTracing(tracer func() trace.Tracer) gin.HandlerFunc {
	return func(c *gin.Context) {
		tr := tracer()
		if tr == nil || (c.FullPath() == "/health" && (c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead)) {
			c.Next()
			return
		}
		request := c.Request
		ctx := request.Context()
		if values := request.Header.Values("Traceparent"); len(values) == 1 {
			ctx = (propagation.TraceContext{}).Extract(ctx, propagation.MapCarrier{"traceparent": values[0]})
		}
		method := boundedTraceMethod(request.Method)
		route := c.FullPath()
		name := method + " unmatched"
		attrs := []attribute.KeyValue{attribute.String("http.request.method", method)}
		if route != "" {
			name = method + " " + route
			attrs = append(attrs, attribute.String("http.route", route))
		}
		ctx, span := tr.Start(ctx, name, trace.WithSpanKind(trace.SpanKindServer), trace.WithAttributes(attrs...))
		ctx = context.WithValue(ctx, nativeTraceKey{}, true)
		c.Request = request.WithContext(ctx)
		defer func() {
			defer span.End()
			if !c.Writer.Written() {
				switch c.Request.Context().Err() {
				case context.Canceled:
					span.SetAttributes(attribute.String("error.type", "cancelled"))
					return
				case context.DeadlineExceeded:
					span.SetAttributes(attribute.String("error.type", "timeout"))
					span.SetStatus(codes.Error, "")
					return
				}
			}
			status := c.Writer.Status()
			span.SetAttributes(attribute.Int("http.response.status_code", status))
			if status >= 500 {
				span.SetStatus(codes.Error, "")
			}
		}()
		c.Next()
	}
}

func boundedTraceMethod(method string) string {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodConnect, http.MethodOptions, http.MethodTrace:
		return method
	default:
		return "_OTHER"
	}
}
