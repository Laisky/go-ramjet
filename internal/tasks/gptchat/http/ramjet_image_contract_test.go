package http

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// TestRamjetLegacyImageRouteRetired verifies the proxy rejects the old route without dispatching to Python ramjet.
func TestRamjetLegacyImageRouteRetired(t *testing.T) {
	byokAuditSetup(t)
	config.Config.RamjetURL = "http://ramjet.fixture"
	const key = "sk-SYNTHETIC-IMAGE-PROFILE-CALLER-KEY"

	calls := 0
	httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		return byokAuditResponse(req, "{}"), nil
	})}

	router := gin.New()
	router.Any("/gptchat/ramjet/*any", RamjetProxyHandler)
	for _, tc := range []struct{ name, authorization string }{
		{"anonymous", ""},
		{"byok", "Bearer " + key},
	} {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/gptchat/ramjet/gptchat/image/dalle", strings.NewReader("{\"prompt\":\"synthetic image\"}"))
			req.Header.Set("Content-Type", "application/json")
			if tc.authorization != "" {
				req.Header.Set("Authorization", tc.authorization)
			}

			router.ServeHTTP(recorder, req)

			require.Equal(t, http.StatusBadRequest, recorder.Code, recorder.Body.String())
			require.JSONEq(t, "{\"error\":\"A recognized Ramjet operation is required\"}", recorder.Body.String())
			require.Zero(t, calls)
		})
	}
}
