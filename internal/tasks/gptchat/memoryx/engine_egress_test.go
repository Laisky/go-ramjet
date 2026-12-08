package memoryx

import (
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/Laisky/errors/v2"
	"github.com/Laisky/go-utils/v7/agents/files"
	"github.com/Laisky/go-utils/v7/agents/memory"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// memoryAuditTransport observes model requests without making network calls.
type memoryAuditTransport func(*http.Request) (*http.Response, error)

// RoundTrip returns the synthetic response for req.
func (transport memoryAuditTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	return transport(req)
}

// runMemoryTurn builds the engine for user and runs one after-turn, which asks
// the memory model to extract facts. It returns the first error.
func runMemoryTurn(t *testing.T, user *config.UserConfig, caller files.ToolCaller) error {
	t.Helper()
	engineCacheMu.Lock()
	engineCache = map[string]memory.Engine{}
	engineCacheMu.Unlock()
	t.Cleanup(func() {
		engineCacheMu.Lock()
		engineCache = map[string]memory.Engine{}
		engineCacheMu.Unlock()
	})
	conf := &config.OpenAI{EnableMemory: true, MemoryProject: "gptchat", MemoryStorageMCPURL: "https://mcp.example.com",
		MemoryModel: "synthetic-model", MemoryLLMTimeoutSeconds: 5, MemoryLLMMaxOutputTokens: 64}
	engine, err := getEngine(t.Context(), conf, user, caller)
	if err != nil {
		return errors.WithStack(err)
	}
	return errors.WithStack(engine.AfterTurn(t.Context(), memory.AfterTurnInput{
		Project: "gptchat", SessionID: "session", UserID: "user", TurnID: "turn",
		InputItems: []memory.ResponseItem{{Type: "message", Role: "user",
			Content: []memory.ResponseContentPart{{Type: "input_text", Text: "my name is alice and I live in Paris"}}}},
		OutputItems: BuildAssistantOutputItems("Nice to meet you, Alice."),
	}))
}

// TestMemoryModelUsesCanonicalOneAPI verifies extraction cannot send a model
// credential or memory data to an old tenant-selected model endpoint.
func TestMemoryModelUsesCanonicalOneAPI(t *testing.T) {
	const key = "sk-SYNTHETIC-ONLY-MEMORY-0123"
	oldTransport := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = oldTransport })
	var calls int
	http.DefaultTransport = memoryAuditTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, config.DefaultOneAPIBase+"/v1/responses", req.URL.String())
		require.Equal(t, "Bearer "+key, req.Header.Get("Authorization"))
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"application/json"}},
			Body: io.NopCloser(strings.NewReader(`{"id":"resp","output":[]}`)), Request: req}, nil
	})
	user := &config.UserConfig{UserName: "byok", OpenaiToken: key, BYOK: true,
		APIBase: "https://retired.test"}
	require.NoError(t, runMemoryTurn(t, user, &mockToolCaller{}))
	require.Positive(t, calls)
	calls = 0
	user.BYOK, user.IsFree = false, true
	require.NoError(t, runMemoryTurn(t, user, &mockToolCaller{}))
	require.Zero(t, calls)
}
