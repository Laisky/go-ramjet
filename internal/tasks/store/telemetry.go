package store

import (
	"context"
	"strings"
	"sync"
	"time"

	utils "github.com/Laisky/go-utils/v7"
	"github.com/Laisky/zap"
	"github.com/prometheus/client_golang/prometheus"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"

	"github.com/Laisky/go-ramjet/library/log"
)

var (
	jobMetricsOnce sync.Once
	jobDuration    *prometheus.HistogramVec
)

func newJobDuration() *prometheus.HistogramVec {
	return prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "ramjet_queued_job_duration_seconds",
		Help:    "Wall duration of actual queued job executions, by compiled task package and outcome.",
		Buckets: []float64{.01, .05, .1, .25, .5, 1, 2.5, 5, 10, 30, 60, 120, 300, 900, 1800},
	}, []string{"task", "outcome"})
}

func observeJobDuration(group, outcome string, elapsed float64) {
	jobMetricsOnce.Do(func() {
		metric := newJobDuration()
		if err := prometheus.Register(metric); err != nil {
			log.Logger.Warn("queued job duration metric unavailable")
			return
		}
		jobDuration = metric
	})
	if jobDuration != nil {
		jobDuration.WithLabelValues(group, outcome).Observe(elapsed)
	}
}

// boundedJobGroup uses the top-level compiled task package, never job data,
// arguments or arbitrary function metadata. Other package functions collapse to
// one bucket. The Go binary contains a finite set of such package names.
func boundedJobGroup(fn string) string {
	_, tail, ok := strings.Cut(fn, "/internal/tasks/")
	if !ok {
		return "other"
	}
	group, _, _ := strings.Cut(tail, "/")
	group, _, _ = strings.Cut(group, ".")
	if len(group) == 0 || len(group) > 32 {
		return "other"
	}
	for _, r := range group {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '_' || r == '-') {
			return "other"
		}
	}
	return group
}

// runObservedTask measures actual queued execution, not scheduling or binding.
// With tracing disabled it invokes the original task directly. The original
// outer runner remains responsible for retry, recovery and debug semantics.
func runObservedTask(ctx context.Context, tracer trace.Tracer, observe func(string, string, float64), f func()) {
	if tracer == nil {
		f()
		return
	}
	group := boundedJobGroup(utils.GetFuncName(f))
	_, span := tracer.Start(ctx, "queued job "+group, trace.WithSpanKind(trace.SpanKindInternal), trace.WithAttributes(attribute.String("job.name", group)))
	start := time.Now()
	completed := false
	defer func() {
		reason := recover()
		outcome := "success"
		if reason != nil {
			outcome = "panic"
		} else if !completed {
			outcome = "interrupted"
		}
		finishObservedTask(span, observe, group, outcome, time.Since(start).Seconds())
		if reason != nil {
			panic(reason)
		}
	}()
	f()
	completed = true
}

func finishObservedTask(span trace.Span, observe func(string, string, float64), group, outcome string, elapsed float64) {
	// Telemetry must not replace the original task panic or exit behavior.
	defer func() {
		if recover() != nil {
			log.Logger.Warn("queued job telemetry failed")
		}
	}()
	defer span.End()
	span.SetAttributes(attribute.String("job.outcome", outcome))
	if outcome == "panic" {
		span.SetStatus(codes.Error, "")
	}
	observe(group, outcome, elapsed)
	if sc := span.SpanContext(); sc.IsSampled() {
		log.Logger.Info("queued job completed", zap.String("job_name", group), zap.String("job_outcome", outcome),
			zap.Float64("duration_seconds", elapsed), zap.String("trace_id", sc.TraceID().String()),
			zap.String("span_id", sc.SpanID().String()), zap.String("trace_flags", sc.TraceFlags().String()))
	}
}
