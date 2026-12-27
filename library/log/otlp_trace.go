package log

import (
	"context"
	"math/rand/v2"
	"net/http"
	"time"

	"github.com/Laisky/errors/v2"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

const traceSampleRate = 0.05

// RequestTracer returns the app-owned tracer only when explicitly enabled.
func RequestTracer() trace.Tracer {
	p := otlpState.current.Load()
	if p == nil || p.traceProvider == nil {
		return nil
	}
	return p.traceProvider.Tracer("github.com/Laisky/go-ramjet/library/web")
}

// JobTracer returns the same private provider in the queued-task scope.
func JobTracer() trace.Tracer {
	p := otlpState.current.Load()
	if p == nil || p.traceProvider == nil {
		return nil
	}
	return p.traceProvider.Tracer("github.com/Laisky/go-ramjet/internal/tasks/store")
}

// newPrivateTraceProvider reuses the log exporter's already verified endpoint,
// authenticated direct transport and resource identity; no extra credential.
func newPrivateTraceProvider(ctx context.Context, endpoint, bearer string, client *http.Client, identity *resource.Resource) (*sdktrace.TracerProvider, error) {
	exporter, err := otlptracehttp.New(ctx,
		otlptracehttp.WithEndpointURL(endpoint),
		otlptracehttp.WithHeaders(map[string]string{"Authorization": "Bearer " + bearer}),
		otlptracehttp.WithHTTPClient(client),
		otlptracehttp.WithCompression(otlptracehttp.NoCompression),
		otlptracehttp.WithTimeout(5*time.Second),
		otlptracehttp.WithRetry(otlptracehttp.RetryConfig{Enabled: true, InitialInterval: 100 * time.Millisecond, MaxInterval: time.Second, MaxElapsedTime: 5 * time.Second}),
	)
	if err != nil {
		return nil, errors.New("initialize private OTLP trace exporter")
	}
	processor := sdktrace.NewBatchSpanProcessor(privateTraceExporter{exporter},
		sdktrace.WithMaxQueueSize(otlpQueueSize), sdktrace.WithMaxExportBatchSize(128),
		sdktrace.WithBatchTimeout(time.Second), sdktrace.WithExportTimeout(5*time.Second))
	return sdktrace.NewTracerProvider(
		sdktrace.WithResource(identity),
		sdktrace.WithSampler(requestSampler{local: sdktrace.TraceIDRatioBased(traceSampleRate), remote: func() bool { return rand.Float64() < traceSampleRate }}),
		sdktrace.WithRawSpanLimits(sdktrace.SpanLimits{AttributeCountLimit: 8, AttributeValueLengthLimit: 256, EventCountLimit: 0, LinkCountLimit: 0}),
		sdktrace.WithSpanProcessor(processor),
	), nil
}

type requestSampler struct {
	local  sdktrace.Sampler
	remote func() bool
}

// ShouldSample uses an independent local decision for public caller-chosen
// trace IDs/flags, while retaining the ordinary OTel ratio sampler for local IDs.
func (s requestSampler) ShouldSample(p sdktrace.SamplingParameters) sdktrace.SamplingResult {
	if !trace.SpanContextFromContext(p.ParentContext).IsRemote() {
		return s.local.ShouldSample(p)
	}
	if s.remote() {
		return sdktrace.SamplingResult{Decision: sdktrace.RecordAndSample}
	}
	return sdktrace.SamplingResult{Decision: sdktrace.Drop}
}

func (s requestSampler) Description() string { return "local ratio; independent remote admission" }

type privateTraceExporter struct{ delegate sdktrace.SpanExporter }

func (e privateTraceExporter) ExportSpans(ctx context.Context, spans []sdktrace.ReadOnlySpan) error {
	if err := e.delegate.ExportSpans(ctx, spans); err != nil {
		return errors.New("OTLP trace export failed")
	}
	return nil
}

func (e privateTraceExporter) Shutdown(ctx context.Context) error {
	if err := e.delegate.Shutdown(ctx); err != nil {
		return errors.New("OTLP trace exporter shutdown failed")
	}
	return nil
}

// traceLogContext sets native OTLP correlation from valid, unambiguous log
// fields. The existing application attributes and their multimap remain intact.
func traceLogContext(attrs []attribute.KeyValue) context.Context {
	values := map[string]string{}
	for _, field := range attrs {
		key := string(field.Key)
		if key != "trace_id" && key != "span_id" && key != "trace_flags" {
			continue
		}
		value := field.Value
		if value.Type() == attribute.SLICE {
			members := value.AsSlice()
			if len(members) != 1 {
				return context.Background()
			}
			value = members[0]
		}
		if value.Type() != attribute.STRING {
			return context.Background()
		}
		values[key] = value.AsString()
	}
	tid, terr := trace.TraceIDFromHex(values["trace_id"])
	sid, serr := trace.SpanIDFromHex(values["span_id"])
	if terr != nil || serr != nil {
		return context.Background()
	}
	var flags trace.TraceFlags
	switch values["trace_flags"] {
	case "00":
	case "01":
		flags = trace.FlagsSampled
	default:
		return context.Background()
	}
	return trace.ContextWithSpanContext(context.Background(), trace.NewSpanContext(trace.SpanContextConfig{TraceID: tid, SpanID: sid, TraceFlags: flags}))
}
