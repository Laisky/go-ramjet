package http

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// TestCatalogModelsForwardThroughNativeChat checks exact model IDs, supported
// image input, caller credentials and no shared-key retry on a provider refusal.
func TestCatalogModelsForwardThroughNativeChat(t *testing.T) {
	for _, model := range []string{"gpt-6.3-astra", "gemini-4-argon", "gemini-4-hydrogen", "gemini-4-neon"} {
		t.Run(model, func(t *testing.T) {
			byokAuditSetup(t)
			isolateResponsesChatGlobals(t)
			limiter := stubInferenceLimiters(t, true)
			calls := 0
			for _, status := range []int{http.StatusOK, http.StatusForbidden} {
				before := calls
				prompt := fmt.Sprintf("fixture %d", status)
				httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
					calls++
					require.Equal(t, config.DefaultOneAPIBase+"/v1/responses", req.URL.String())
					require.Equal(t, "Bearer "+testCallerOneAPIToken, req.Header.Get("Authorization"))
					var body struct {
						Model string `json:"model"`
						Input []struct {
							Content []map[string]any `json:"content"`
						} `json:"input"`
					}
					require.NoError(t, json.NewDecoder(req.Body).Decode(&body))
					require.Equal(t, model, body.Model)
					require.Len(t, body.Input, 1)
					require.Equal(t, []map[string]any{
						{"type": "input_text", "text": prompt},
						{"type": "input_image", "image_url": "data:image/png;base64,c3ludGhldGlj"},
					}, body.Input[0].Content)
					resp := byokAuditResponse(req, `{"id":"fixture","output_text":"ok"}`)
					if status == http.StatusForbidden {
						resp = byokAuditResponse(req, `{"error":{"message":"model not enabled for token"}}`)
					}
					resp.StatusCode = status
					return resp, nil
				})}
				w := httptest.NewRecorder()
				ctx, _ := gin.CreateTestContext(w)
				payload := fmt.Sprintf(`{"model":%q,"messages":[{"role":"user","content":[{"type":"text","text":%q},{"type":"image_url","image_url":{"url":"data:image/png;base64,c3ludGhldGlj"}}]}]}`, model, prompt)
				ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(payload))
				ctx.Request.Header.Set("Authorization", "Bearer "+testCallerOneAPIToken)
				ChatHandler(ctx)
				require.Equal(t, before+1, calls, "each case must reach One API exactly once")
				if status == http.StatusOK {
					require.Equal(t, http.StatusOK, w.Code)
				} else {
					require.Equal(t, http.StatusBadRequest, w.Code)
					require.Contains(t, w.Body.String(), "model not enabled for token")
				}
			}
			w := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(w)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(
				fmt.Sprintf(`{"model":%q,"messages":[{"role":"user","content":"free fixture"}]}`, model)))
			ctx.Request.Header.Set("Authorization", "Bearer "+config.FreetierUserToken)
			ChatHandler(ctx)
			require.GreaterOrEqual(t, w.Code, 400)
			require.Contains(t, w.Body.String(), "not allowed for free-tier inference")
			require.Equal(t, 2, calls)
			require.Zero(t, limiter.calls.Load())
		})
	}
}
