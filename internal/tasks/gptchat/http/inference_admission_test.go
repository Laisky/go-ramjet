package http

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	gconfig "github.com/Laisky/go-config/v2"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

type fixtureInferenceLimiter struct {
	permit   bool
	calls    atomic.Int32
	lastCost atomic.Int64
}

// Allow consumes one unit from the test limiter.
func (l *fixtureInferenceLimiter) Allow() bool { return l.AllowN(1) }

// AllowN records an admission attempt and returns the configured result.
func (l *fixtureInferenceLimiter) AllowN(n int) bool {
	l.lastCost.Store(int64(n))
	l.calls.Add(1)
	return l.permit
}

// Len reports no residual tokens when simulating an exhausted bucket.
func (l *fixtureInferenceLimiter) Len() int { return 0 }

// stubInferenceLimiters isolates admission from Redis for synthetic handler tests.
func stubInferenceLimiters(t *testing.T, permit bool) *fixtureInferenceLimiter {
	t.Helper()
	oldFree, oldExpensive := freeModelRateLimiter, expensiveModelRateLimiter
	limiter := &fixtureInferenceLimiter{permit: permit}
	freeModelRateLimiter, expensiveModelRateLimiter = limiter, limiter
	onceLimiter = sync.Once{}
	onceLimiter.Do(func() {})
	t.Cleanup(func() {
		freeModelRateLimiter, expensiveModelRateLimiter = oldFree, oldExpensive
		onceLimiter = sync.Once{}
		if oldFree != nil || oldExpensive != nil {
			onceLimiter.Do(func() {})
		}
	})
	return limiter
}

// TestNativeCredentialRejection checks that absent and invalid credentials
// cannot be mistaken for the same native authentication state.
func TestNativeCredentialRejection(t *testing.T) {
	byokAuditSetup(t)
	for _, header := range [][]string{{""}, {"Bearer "}, {"Basic abcdefghijklmnopqrst"}, {"sk-fixture-caller", "sk-another-caller"}} {
		ctx := newAuthContext("")
		ctx.Request.Header["Authorization"] = header
		_, err := getUserByAuthHeader(ctx)
		require.Error(t, err)
	}
	ctx := newAuthContext("")
	user, err := getUserByAuthHeader(ctx)
	require.NoError(t, err)
	require.True(t, user.IsFree)
	require.Equal(t, "SERVER_OPENAI_TOKEN", user.OpenaiToken)
}

// TestFreeTierBudgetGuardsAllResponsesAttempts uses only a synthetic transport.
// Rounds share a single bounded parent and do not re-charge its limiter.
func TestFreeTierBudgetGuardsAllResponsesAttempts(t *testing.T) {
	byokAuditSetup(t)
	limiter := stubInferenceLimiters(t, true)
	gctx := newAuthContext(config.FreetierUserToken)
	user, err := getUserByAuthHeader(gctx)
	require.NoError(t, err)
	var calls int
	httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, "Bearer "+user.OpenaiToken, req.Header.Get("Authorization"))
		return byokAuditResponse(req, `{"id":"synthetic","output_text":"ok"}`), nil
	})}
	deps := UpstreamDeps{User: user}
	body := &OpenAIResponsesReq{Model: "gpt-4o-mini"}
	_, _, err = CallUpstreamResponsesCtx(context.Background(), deps, body)
	require.ErrorContains(t, err, "admitted parent")
	require.Zero(t, calls)

	require.NoError(t, IsModelAllowed(gctx, user, &FrontendReq{Model: body.Model}))
	grantInferenceBudget(gctx, user, body.Model)
	ctx := gctx.Request.Context()
	_, _, err = CallUpstreamResponsesCtx(ctx, deps, &OpenAIResponsesReq{Model: "unlisted"})
	require.ErrorContains(t, err, "not allowed")
	for range 1 {
		_, _, err = CallUpstreamResponsesCtx(ctx, deps, body)
		require.NoError(t, err)
	}
	_, _, err = CallUpstreamResponsesCtx(ctx, deps, body)
	require.ErrorContains(t, err, "budget exhausted")
	require.Equal(t, 1, calls)
	require.EqualValues(t, 1, limiter.calls.Load())
}

// TestFreeTierDenialStopsChatBeforeModelPreparation verifies request-level admission.
func TestFreeTierDenialStopsChatBeforeModelPreparation(t *testing.T) {
	byokAuditSetup(t)
	limiter := stubInferenceLimiters(t, false)
	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(
		`{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hello"}]}`))
	ctx.Request.Header.Set("Authorization", "Bearer "+config.FreetierUserToken)
	ChatHandler(ctx)
	require.Equal(t, http.StatusBadRequest, w.Code)
	require.EqualValues(t, 1, limiter.calls.Load())
	require.Contains(t, w.Body.String(), "choose another permitted text model")
	require.Contains(t, w.Body.String(), "use your own One API key")
	require.NotContains(t, w.Body.String(), "paid membership")
}

// TestOneShotPublicCredentialContract uses the public handler with mock
// provider results and verifies that no response triggers key substitution.
func TestOneShotPublicCredentialContract(t *testing.T) {
	byokAuditSetup(t)
	const callerKey = "sk-Synthetic_One_Shot_Original"
	config.Config.Token = testSharedOneAPIToken
	var statuses []int
	var calls int
	httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
		require.Equal(t, "https://oneapi.laisky.com/v1/chat/completions", req.URL.String())
		require.Equal(t, "Bearer "+callerKey, req.Header.Get("Authorization"))
		calls++
		resp := byokAuditResponse(req, "{\"choices\":[{\"message\":{\"content\":\"synthetic answer\"}}]}")
		resp.StatusCode = statuses[0]
		statuses = statuses[1:]
		return resp, nil
	})}
	router := gin.New()
	router.POST("/gptchat/chat/oneshot", OneShotChatHandler)
	invoke := func(auth ...string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/gptchat/chat/oneshot", strings.NewReader("{\"user_prompt\":\"synthetic\"}"))
		req.Header.Set("Content-Type", "application/json")
		req.Header["Authorization"] = auth
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	for _, auth := range [][]string{nil, {""}, {"Bearer "}, {config.FreetierUserToken},
		{"Bearer FREETIER-synthetic-client"}, {"Bearer " + testSharedOneAPIToken}, {"Bearer eyJ.synthetic.session"}, {"Bearer " + callerKey, "Bearer " + callerKey}} {
		require.Equal(t, http.StatusUnauthorized, invoke(auth...).Code)
	}
	require.Zero(t, calls)
	statuses = []int{200, 401, 403, 429, 402}
	success := invoke("bearer " + callerKey)
	require.Equal(t, http.StatusOK, success.Code)
	require.JSONEq(t, "{\"response\":\"synthetic answer\"}", success.Body.String())
	for range 4 {
		require.GreaterOrEqual(t, invoke(callerKey).Code, 400)
	}
	require.Equal(t, 5, calls)
	require.Empty(t, statuses)
}

// TestFreeTierPolicyRejectsUnsafeConfiguration checks model policy and the
// shared credential are required even for the existing anonymous identity.
func TestFreeTierPolicyRejectsUnsafeConfiguration(t *testing.T) {
	for _, mutate := range []func(*config.OpenAI){
		func(c *config.OpenAI) { c.Token = "" },
		func(c *config.OpenAI) { c.UserTokens[0].AllowedModels = []string{"*"} },
		func(c *config.OpenAI) { c.UserTokens[0].NoLimitExpensiveModels = true },
		func(c *config.OpenAI) { c.UserTokens[0].BYOK = true },
		func(c *config.OpenAI) { c.RateLimitExpensiveModelsIntervalSeconds = 0 },
		func(c *config.OpenAI) { c.RateLimitFreeModelsIntervalSeconds = 0 },
	} {
		byokAuditSetup(t)
		mutate(config.Config)
		_, err := getUserByAuthHeader(newAuthContext(config.FreetierUserToken))
		require.Error(t, err)
	}
}

// Each direct API attempt must be denied before rate admission, fetches or model traffic.
func TestFreeNativeChatRejectsNonTextBeforePreparation(t *testing.T) {
	byokAuditSetup(t)
	limiter := stubInferenceLimiters(t, true)
	var calls int
	httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		return byokAuditResponse(req, `{"output_text":"unexpected"}`), nil
	})}
	for name, fields := range map[string]string{
		"agent":       `"laisky_extra":{"chat_switch":{"agent_mode":true}}`,
		"enrichment":  `"laisky_extra":{"chat_switch":{"disable_https_crawler":false}}`,
		"search":      `"laisky_extra":{"chat_switch":{"enable_google_search":true}}`,
		"memory":      `"laisky_extra":{"chat_switch":{"enable_memory":true}}`,
		"mcp":         `"enable_mcp":true`,
		"tool":        `"tools":[{"type":"function","function":{"name":"synthetic"}}]`,
		"vision":      `"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"https://fixture.invalid"}}]}]`,
		"attachment":  `"messages":[{"role":"user","content":"hi","files":[{}]}]`,
		"image model": `"model":"gpt-image-2.6-flare"`,
		"audio model": `"model":"whisper-1"`,
	} {
		t.Run(name, func(t *testing.T) {
			ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
			ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api",
				strings.NewReader(`{"model":"gpt-4o-mini","messages":[{"role":"user","content":"plain"}],`+fields+`}`))
			err := sendChatWithResponsesToolLoop(ctx)
			require.ErrorIs(t, err, errFreeTextOnly)
			require.Equal(t, http.StatusForbidden, ctx.Writer.Status())
		})
	}
	require.Zero(t, calls)
	require.Zero(t, limiter.calls.Load())
}

// Free requests use the old operator key at the fixed endpoint and ignore URL
// text, response-side tools, and implicit memory defaults.
func TestFreeNativeChatUsesSharedKeyForOneTextSend(t *testing.T) {
	byokAuditSetup(t)
	config.Config.EnableMemory = true
	config.Config.RamjetURL = "https://fixture.invalid"
	limiter := stubInferenceLimiters(t, true)
	var calls int
	httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, config.DefaultOneAPIBase+"/v1/responses", req.URL.String())
		require.Equal(t, "Bearer "+config.Config.Token, req.Header.Get("Authorization"))
		var body OpenAIResponsesReq
		require.NoError(t, json.NewDecoder(req.Body).Decode(&body))
		require.Empty(t, body.Tools)
		require.Nil(t, body.ToolChoice)
		require.Equal(t, "gpt-4o-mini", body.Model)
		return byokAuditResponse(req, `{"id":"fixture","output_text":"hello","output":[{"type":"function_call","call_id":"fixture","name":"unexpected","arguments":"{}"}]}`), nil
	})}
	for _, identity := range []string{"", config.FreetierUserToken, "FREETIER-fixture-identity-12345"} {
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(
			`{"model":"gpt-4o-mini","messages":[{"role":"user","content":"read https://example.invalid as text"}]}`))
		if identity != "" {
			ctx.Request.Header.Set("Authorization", "Bearer "+identity)
		}
		require.NoError(t, sendChatWithResponsesToolLoop(ctx))
		require.Equal(t, http.StatusOK, ctx.Writer.Status())
	}
	require.Equal(t, 3, calls)
	require.EqualValues(t, 3, limiter.calls.Load())
}

// TestNativeBYOKUsesOriginalKeyOnAllResults is independent of the free-tier
// policy and verifies that error and redirect responses never retry the key.
func TestNativeBYOKUsesOriginalKeyOnAllResults(t *testing.T) {
	byokAuditSetup(t)
	config.Config.Token = testSharedOneAPIToken
	config.Config.UserTokens = nil
	const key = "sk-synthetic-original-native"
	var calls int
	const body = `{"model":"caller-model-not-on-free-list","messages":[{"role":"user","content":"fixture case %d"}]}`
	run := func(auth string, override bool, status int) *httptest.ResponseRecorder {
		httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
			calls++
			require.Equal(t, config.DefaultOneAPIBase+"/v1/responses", req.URL.String())
			require.Equal(t, "Bearer "+key, req.Header.Get("Authorization"))
			if status == 0 {
				return nil, fmt.Errorf("synthetic transport failure")
			}
			resp := byokAuditResponse(req, `{"id":"fixture","output_text":"ok"}`)
			resp.StatusCode = status
			resp.Header.Set("Location", "https://fixture.invalid")
			return resp, nil
		})}
		w := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(w)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(fmt.Sprintf(body, status)))
		ctx.Request.Header.Set("Authorization", "Bearer "+auth)
		if override {
			ctx.Request.Header.Set("X-Laisky-Api-Base", "https://fixture.invalid")
		}
		ChatHandler(ctx)
		return w
	}
	require.GreaterOrEqual(t, run(key, true, 200).Code, 400)
	require.GreaterOrEqual(t, run(testSharedOneAPIToken, false, 200).Code, 400)
	require.Zero(t, calls)
	for _, status := range []int{0, 200, 307, 401, 402, 403, 429} {
		before := calls
		w := run(key, false, status)
		if status == 200 {
			require.Equal(t, 200, w.Code)
		} else {
			require.GreaterOrEqual(t, w.Code, 400)
		}
		require.Equal(t, before+1, calls)
	}
}

func TestFreeRequestsHaveIndependentBounds(t *testing.T) {
	byokAuditSetup(t)
	stubInferenceLimiters(t, true)
	config.Config.UserTokens[0].LimitPromptTokenLength = 32
	var calls int
	httpcli = &http.Client{Transport: byokAuditTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		var req OpenAIResponsesReq
		require.NoError(t, json.NewDecoder(r.Body).Decode(&req))
		require.EqualValues(t, freeUserMaxTokens, req.MaxOutputTokens)
		return byokAuditResponse(r, `{"output_text":"fixture"}`), nil
	})}
	invoke := func(key, prompt string) int {
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(fmt.Sprintf(
			`{"model":"gpt-4o-mini","max_tokens":9999,"messages":[{"role":"user","content":%q}]}`, prompt)))
		ctx.Request.Header.Set("Authorization", "Bearer "+key)
		ChatHandler(ctx)
		return rec.Code
	}
	for i := range 5 {
		identity := "FREETIER-identity-original"
		if i == 4 {
			identity = "FREETIER-identity-other"
		}
		require.Equal(t, http.StatusOK, invoke(identity, fmt.Sprintf("text %d", i)))
	}
	require.Equal(t, http.StatusBadRequest, invoke("FREETIER-identity-original", strings.Repeat(" word", 1024)))
	require.Equal(t, 5, calls)
}

func TestFreeChatMemoryRateAllowanceWithoutRedis(t *testing.T) {
	byokAuditSetup(t)
	const key = "openai.rate_limiter_backend"
	previous := gconfig.Shared.GetString(key)
	gconfig.Shared.Set(key, "legacy")
	t.Cleanup(func() { gconfig.Shared.Set(key, previous) })
	oldFree, oldExpensive := freeModelRateLimiter, expensiveModelRateLimiter
	freeModelRateLimiter, expensiveModelRateLimiter = nil, nil
	onceLimiter = sync.Once{}
	t.Cleanup(func() {
		freeModelRateLimiter, expensiveModelRateLimiter = oldFree, oldExpensive
		onceLimiter = sync.Once{}
		if oldFree != nil || oldExpensive != nil {
			onceLimiter.Do(func() {})
		}
	})
	var calls int
	httpcli = &http.Client{Transport: byokAuditTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		return byokAuditResponse(r, `{"output_text":"fixture"}`), nil
	})}
	for i, model := range []string{"not-granted", "gpt-5-mini", "gpt-5-mini"} {
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/api", strings.NewReader(fmt.Sprintf(
			`{"model":%q,"messages":[{"role":"user","content":"case %d"}]}`, model, i)))
		ChatHandler(ctx)
		if i == 1 {
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
		} else {
			require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
		}
	}
	require.Equal(t, 1, calls)
}

func TestFreeTextModelFamilies(t *testing.T) {
	for model, allow := range map[string]bool{"gpt-4o-mini": true, "claude-haiku-5.5": true, "gpt-image-2.6-flare": false, "gemini-3.1-flash-image": false, "gpt-4o-audio-preview": false, "text-embedding-3-small": false, "gpt-4o-transcribe": false, "whisper-1": false, "black-forest-labs/flux.2-dev": false} {
		require.Equal(t, allow, isFreeTextModel(model), model)
	}
}
