package store

import (
	"context"
	"errors"
	"testing"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

func TestQueuedJobTelemetryPreservesExecutionAndPanic(t *testing.T) {
	exporter := tracetest.NewInMemoryExporter()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSyncer(exporter))
	t.Cleanup(func() { require.NoError(t, provider.Shutdown(context.Background())) })
	registry := prometheus.NewRegistry()
	histogram := newJobDuration()
	require.NoError(t, registry.Register(histogram))
	observe := func(group, outcome string, elapsed float64) {
		histogram.WithLabelValues(group, outcome).Observe(elapsed)
	}
	tracer := provider.Tracer("synthetic")
	calls := 0
	runObservedTask(context.Background(), tracer, observe, func() { calls++ })
	marker := errors.New("synthetic-private-reason")
	require.PanicsWithValue(t, marker, func() {
		runObservedTask(context.Background(), tracer, observe, func() { calls++; panic(marker) })
	})
	require.Equal(t, 2, calls)
	spans := exporter.GetSpans()
	require.Len(t, spans, 2)
	require.Equal(t, "queued job store", spans[0].Name)
	require.Equal(t, codes.Unset, spans[0].Status.Code)
	require.Equal(t, codes.Error, spans[1].Status.Code)
	require.Empty(t, spans[1].Status.Description)
	require.Empty(t, spans[1].Events)
	require.ElementsMatch(t, []attribute.KeyValue{attribute.String("job.name", "store"), attribute.String("job.outcome", "success")}, spans[0].Attributes)
	require.ElementsMatch(t, []attribute.KeyValue{attribute.String("job.name", "store"), attribute.String("job.outcome", "panic")}, spans[1].Attributes)
	families, err := registry.Gather()
	require.NoError(t, err)
	require.Len(t, families, 1)
	require.Equal(t, "ramjet_queued_job_duration_seconds", families[0].GetName())
	counts := map[string]uint64{}
	for _, m := range families[0].Metric {
		for _, label := range m.Label {
			if label.GetName() == "outcome" {
				counts[label.GetValue()] = m.GetHistogram().GetSampleCount()
			}
		}
	}
	require.Equal(t, map[string]uint64{"success": 1, "panic": 1}, counts)
	runObservedTask(context.Background(), nil, func(string, string, float64) { t.Fatal("disabled telemetry observed task") }, func() { calls++ })
	require.Equal(t, 3, calls)
	require.Len(t, exporter.GetSpans(), 2)
}

func TestBoundedJobGroup(t *testing.T) {
	for name, want := range map[string]string{
		"github.com/Laisky/go-ramjet/internal/tasks/gptchat.run.func1":          "gptchat",
		"github.com/Laisky/go-ramjet/internal/tasks/elasticsearch/rollover.run": "elasticsearch",
		"user supplied content": "other",
		"github.com/Laisky/go-ramjet/internal/tasks/invalid user.run": "other",
	} {
		require.Equal(t, want, boundedJobGroup(name))
	}
}
