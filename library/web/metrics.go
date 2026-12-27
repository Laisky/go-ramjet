package web

import (
	"sync"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v8"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/go-ramjet/library/log"
)

var (
	prepareMetricsOnce sync.Once
	errPrepareMetrics  error
)

// PrepareHTTPMetrics installs diagnostic routes and bounded request metrics before
// task routers are bound. Gin does not retroactively add middleware to existing
// routes. Calling it again is safe; the HTTP server retains its legacy fallback.
func PrepareHTTPMetrics() error {
	prepareMetricsOnce.Do(func() {
		sites, err := loadSiteConfigs()
		if err != nil {
			// An invalid allowlist is never replaced with user-controlled hosts.
			// The later site metadata loader preserves its original diagnostics.
			log.Logger.Warn("metrics site allowlist unavailable; unknown hosts use other")
		}
		errPrepareMetrics = prepareHTTPMetrics(Server, metricHostsFromSites(sites))
	})
	return errors.WithStack(errPrepareMetrics)
}

func prepareHTTPMetrics(router *gin.Engine, allowedHosts []string) error {
	return errors.Wrap(gmw.EnableMetric(router, gmw.WithBoundedRequestLabels(allowedHosts...)), "enable bounded HTTP metrics")
}

// metricHostsFromSites trusts only startup configuration. It deliberately does
// not derive metric labels from a request or change later site registration order.
func metricHostsFromSites(sites []SiteConfig) (hosts []string) {
	for _, site := range sites {
		normalized := normalizeSiteConfig(site)
		if normalized.ID == "" {
			continue
		}
		hosts = append(hosts, normalized.Hosts...)
	}
	return hosts
}
