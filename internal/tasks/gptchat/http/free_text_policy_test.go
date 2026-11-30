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

// TestFreeNativeChatTextContract checks the exact outgoing Responses text and
// per-request bounds with a synthetic provider, without network I/O.
func TestFreeNativeChatTextContract(t *testing.T) {
	byokAuditSetup(t)
	stubInferenceLimiters(t, true)
	type wirePart struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	type wireMessage struct {
		Role    string     `json:"role"`
		Content []wirePart `json:"content"`
	}
	type wireRequest struct {
		Input           []wireMessage `json:"input"`
		MaxOutputTokens uint          `json:"max_output_tokens"`
	}
	var sent []wireRequest
	var auths []string
	httpcli = &http.Client{Transport: byokAuditTransport(func(r *http.Request) (*http.Response, error) {
		var body wireRequest
		require.NoError(t, json.NewDecoder(r.Body).Decode(&body))
		sent = append(sent, body)
		auths = append(auths, r.Header.Get("Authorization"))
		return byokAuditResponse(r, `{"output_text":"ok"}`), nil
	})}
	router := gin.New()
	router.POST("/gptchat/api", ChatHandler)
	var serial int
	invoke := func(key, messages string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(fmt.Sprintf(`{"model":"gpt-4o-mini","max_tokens":9000,"messages":%s}`, messages)))
		if key == config.FreetierUserToken {
			serial++
			key = fmt.Sprintf("FREETIER-fixture-policy-%d", serial)
		}
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+key)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	for _, tc := range []struct {
		name, content string
		parts         []string
	}{
		{"string", `"Hello, world!"`, []string{"Hello, world!"}},
		{"text", `[{"type":"text","text":"Hello, world!"}]`, []string{"Hello, world!"}},
		{"input text", `[{"type":"input_text","text":"Hello, world!"}]`, []string{"Hello, world!"}},
		{"mixed", `[{"type":"text","text":"a"},{"type":"input_text","text":"b"}]`, []string{"a", "b"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var cost int
			var parts []wirePart
			for _, part := range tc.parts {
				cost += CountTextTokens(part)
				parts = append(parts, wirePart{"input_text", part})
			}
			for _, delta := range []int{1, 0, -1} {
				config.Config.UserTokens[0].LimitPromptTokenLength = cost + delta
				before := len(sent)
				w := invoke(config.FreetierUserToken, `[{"role":"user","content":`+tc.content+`}]`)
				if delta < 0 {
					require.Equal(t, 400, w.Code, w.Body.String())
					require.Len(t, sent, before)
					continue
				}
				require.Equal(t, 200, w.Code, w.Body.String())
				require.Len(t, sent, before+1)
				require.Equal(t, []wireMessage{{"user", parts}}, sent[before].Input)
				require.EqualValues(t, freeUserMaxTokens, sent[before].MaxOutputTokens)
			}
		})
	}
	const history = `[{"role":"assistant","content":"outdated context"},{"role":"system","content":"rules"},{"role":"user","content":"older request"},{"role":"assistant","content":"older answer"},{"role":"user","content":[{"type":"input_text","text":"hello"}]}]`
	config.Config.UserTokens[0].LimitPromptTokenLength = CountTextTokens("rules") + CountTextTokens("hello")
	require.Equal(t, 200, invoke(config.FreetierUserToken, history).Code)
	require.Equal(t, []wireMessage{{"system", []wirePart{{"input_text", "rules"}}}, {"user", []wirePart{{"input_text", "hello"}}}}, sent[len(sent)-1].Input)

	config.Config.UserTokens[0].LimitPromptTokenLength = 0
	effective, err := config.Config.FreeTierPolicy()
	require.NoError(t, err)
	require.Equal(t, 4500, effective.LimitPromptTokenLength)
	require.Zero(t, config.Config.UserTokens[0].LimitPromptTokenLength)
	require.Equal(t, 200, invoke(config.FreetierUserToken, history).Code)
	config.Config.UserTokens[0].LimitPromptTokenLength = -1
	before := len(sent)
	require.Equal(t, 400, invoke(config.FreetierUserToken, history).Code)
	require.Len(t, sent, before)

	const caller = "sk-Synthetic_Prompt_Bounds_Control"
	w := invoke(caller, history)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.Len(t, sent, before+1)
	require.Equal(t, "Bearer "+caller, auths[before])
	require.Len(t, sent[before].Input, 5)
	require.EqualValues(t, 9000, sent[before].MaxOutputTokens)
}

// TestModelRateIntervals checks configured cost and capacity for both model buckets.
func TestModelRateIntervals(t *testing.T) {
	byokAuditSetup(t)
	limiter := stubInferenceLimiters(t, false)
	ctx := newAuthContext(config.FreetierUserToken)
	user, err := getUserByAuthHeader(ctx)
	require.NoError(t, err)
	for _, tc := range []struct{ interval, burst int }{{1, 2}, {3, 4}, {8, 11}} {
		config.Config.RateLimitFreeModelsIntervalSeconds = tc.interval
		for _, m := range []struct {
			model       string
			cost, burst int
		}{{"gpt-4o-mini", tc.interval, tc.burst}, {"gpt-5-mini", 600, 780}} {
			args := modelRateLimiterArgs(m.cost)
			require.Equal(t, m.burst, args.Max)
			require.Equal(t, 1, args.NPerSec)
			err = IsModelAllowed(ctx, user, &FrontendReq{Model: m.model})
			require.ErrorContains(t, err, "use your own One API key")
			require.EqualValues(t, m.cost, limiter.lastCost.Load())
		}
	}
}

// TestApplyFreeRequestBoundsWithoutProtectedRoles checks oldest-first compaction without a user or system message.
func TestApplyFreeRequestBoundsWithoutProtectedRoles(t *testing.T) {
	old := FrontendReqMessage{Role: "assistant", Content: FrontendReqMessageContent{StringContent: "obsolete history"}}
	latest := FrontendReqMessage{Role: "developer", Content: FrontendReqMessageContent{StringContent: "latest"}}
	req := &FrontendReq{Messages: []FrontendReqMessage{old, latest}}
	limit := CountTextTokens("latest")
	dropped, total, changed, err := applyFreeRequestBounds(req, limit)
	require.NoError(t, err)
	require.Equal(t, 1, dropped)
	require.Equal(t, limit, total)
	require.True(t, changed)
	require.Equal(t, []FrontendReqMessage{latest}, req.Messages)
}

// BenchmarkFreeRequestBoundsLongHistory measures truncation as the conversation grows.
func BenchmarkFreeRequestBoundsLongHistory(b *testing.B) {
	for _, n := range []int{128, 1024, 8192} {
		b.Run(fmt.Sprint(n), func(b *testing.B) {
			msg := FrontendReqMessage{Role: "user", Content: FrontendReqMessageContent{StringContent: "historical prompt"}}
			history := make([]FrontendReqMessage, n)
			for i := range history {
				history[i] = msg
			}
			limit := CountTextTokens(msg.Content.String())
			b.ReportAllocs()
			for b.Loop() {
				req := &FrontendReq{Messages: append([]FrontendReqMessage(nil), history...)}
				dropped, _, _, err := applyFreeRequestBounds(req, limit)
				if err != nil || dropped != n-1 {
					b.Fatalf("dropped %d of %d: %v", dropped, n, err)
				}
			}
		})
	}
}
