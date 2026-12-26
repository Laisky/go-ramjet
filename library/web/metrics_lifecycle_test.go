package web

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"
)

func TestTaskRouteMetricsCoverage(t *testing.T) {
	oldRegisterer, oldGatherer := prometheus.DefaultRegisterer, prometheus.DefaultGatherer
	registry := prometheus.NewRegistry()
	prometheus.DefaultRegisterer, prometheus.DefaultGatherer = registry, registry
	t.Cleanup(func() { prometheus.DefaultRegisterer, prometheus.DefaultGatherer = oldRegisterer, oldGatherer })
	router := gin.New()
	hosts := metricHostsFromSites([]SiteConfig{
		{ID: " chat ", Hosts: []string{" chat.example.test ", "", "cv.example.test"}, PathPrefixes: []string{"/gptchat"}},
		{ID: "", Hosts: []string{"unconfigured.example.test"}},
	})
	require.Equal(t, []string{"chat.example.test", "cv.example.test"}, hosts)
	// The production command now calls this before TaskStore.Start binds handlers.
	require.NoError(t, prepareHTTPMetrics(router, hosts))
	handler := func(c *gin.Context) { c.Status(http.StatusNoContent) }
	router.GET("/task-before/:id", handler)
	router.GET("/health-after/:id", handler)
	for _, tc := range []struct{ path, host string }{
		{"/task-before/synthetic-private-one?x=synthetic-private-query", "CHAT.example.test:443"},
		{"/task-before/synthetic-private-two", "synthetic-untrusted-host.test"},
		{"/health-after/synthetic-private-three", "cv.example.test"},
		{"/synthetic-private-unmatched", "unconfigured.example.test"},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.path, nil)
		req.Host = tc.host
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.True(t, rec.Code == http.StatusNoContent || rec.Code == http.StatusNotFound)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	require.Equal(t, http.StatusOK, rec.Code)
	body := rec.Body.String()
	require.Contains(t, body, `url="/task-before/:id"`)
	require.Contains(t, body, `url="/health-after/:id"`)
	require.Contains(t, body, `url="unmatched"`)
	require.Contains(t, body, `host="chat.example.test"`)
	require.Contains(t, body, `host="cv.example.test"`)
	require.Contains(t, body, `host="other"`)
	require.False(t, strings.Contains(body, "synthetic-private"))
	require.NotContains(t, body, "synthetic-untrusted-host")
	require.NotContains(t, body, "unconfigured.example.test")
	families, err := registry.Gather()
	require.NoError(t, err)
	observed := map[string]float64{}
	for _, family := range families {
		if family.GetName() != "gin_requests_total" {
			continue
		}
		for _, metric := range family.Metric {
			for _, label := range metric.Label {
				switch label.GetValue() {
				case "/task-before/:id", "/health-after/:id", "unmatched":
					if label.GetName() == "url" {
						observed[label.GetValue()] += metric.GetCounter().GetValue()
					}
				}
			}
		}
	}
	require.Equal(t, map[string]float64{"/task-before/:id": 2, "/health-after/:id": 1, "unmatched": 1}, observed)
}
