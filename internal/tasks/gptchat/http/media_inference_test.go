package http

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

type unreadMediaBody struct{ t *testing.T }

// Read fails the test if an unauthenticated request's body is consumed.
func (b unreadMediaBody) Read([]byte) (int, error) {
	b.t.Fatal("attempted to read a free-tier media body")
	return 0, io.EOF
}

// Close satisfies io.ReadCloser without reading the body.
func (b unreadMediaBody) Close() error { return nil }

// TestFreeMediaDeniedBeforeWork verifies neither uploads nor model calls run
// under the shared key, even if a stale local allowlist permits the model.
func TestFreeMediaDeniedBeforeWork(t *testing.T) {
	for _, tc := range []struct {
		name    string
		handler gin.HandlerFunc
	}{
		{"image generations", DrawByDalleHandler},
		{"image edits", EditImageHandler},
		{"audio transcriptions", AudioTranscriptionHandler},
		{"audio speech", TTSHanler},
	} {
		t.Run(tc.name, func(t *testing.T) {
			byokAuditSetup(t)
			calls := 0
			httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				return byokAuditResponse(req, "{}"), nil
			})}
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat", nil)
			ctx.Request.Body = unreadMediaBody{t}
			ctx.Set(ctxKeyUser, &config.UserConfig{IsFree: true, APIBase: config.DefaultOneAPIBase,
				OpenaiToken: "sk-shared-free-test-token", AllowedModels: []string{"tts", "whisper-1", "dall-e-3"}})
			tc.handler(ctx)
			require.Equal(t, http.StatusUnauthorized, recorder.Code)
			require.Zero(t, calls)
		})
	}
}

// TestAudioTranscriptionUsesCallerOneAPIKey checks the exact outbound
// destination, credential, multipart body, and upstream status propagation.
func TestAudioTranscriptionUsesCallerOneAPIKey(t *testing.T) {
	for _, override := range []string{"", "https://retired.test"} {
		t.Run("override="+override, func(t *testing.T) {
			byokAuditSetup(t)
			const key = "sk-caller-oneapi-fixture-12345"
			var input bytes.Buffer
			form := multipart.NewWriter(&input)
			part, err := form.CreateFormFile("file", "fixture.wav")
			require.NoError(t, err)
			_, err = io.WriteString(part, "synthetic-audio")
			require.NoError(t, err)
			require.NoError(t, form.WriteField("model", "caller-selected-transcription"))
			require.NoError(t, form.WriteField("language", "en"))
			require.NoError(t, form.Close())
			wire := input.String()

			calls := 0
			httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				require.Equal(t, config.DefaultOneAPIBase+"/v1/audio/transcriptions", req.URL.String())
				require.Equal(t, "Bearer "+key, req.Header.Get("Authorization"))
				require.Empty(t, req.Header.Get("Cookie"))
				got, err := io.ReadAll(req.Body)
				require.NoError(t, err)
				require.Equal(t, wire, string(got))
				response := byokAuditResponse(req, `{"error":"upstream cooldown"}`)
				response.StatusCode = http.StatusTooManyRequests
				response.Header.Set("Retry-After", "4")
				return response, nil
			})}

			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/gptchat/audio/transcriptions", strings.NewReader(wire))
			ctx.Request.Header.Set("Authorization", "Bearer "+key)
			ctx.Request.Header.Set("Cookie", "session=synthetic")
			ctx.Request.Header.Set("Content-Type", form.FormDataContentType())
			if override != "" {
				ctx.Request.Header.Set("X-Laisky-Api-Base", override)
			}
			AudioTranscriptionHandler(ctx)
			if override != "" {
				require.Equal(t, http.StatusBadRequest, recorder.Code)
				require.Zero(t, calls)
				return
			}
			require.Equal(t, http.StatusTooManyRequests, recorder.Code)
			require.Equal(t, "4", recorder.Header().Get("Retry-After"))
			require.Equal(t, 1, calls)
		})
	}
}

// TestSpeechDoesNotReplayCredentialOnRedirect verifies a model redirect cannot
// cause a second outbound call, even to a One API subdomain.
func TestSpeechDoesNotReplayCredentialOnRedirect(t *testing.T) {
	byokAuditSetup(t)
	const key = "sk-caller-oneapi-speech-fixture"
	calls := 0
	httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, config.DefaultOneAPIBase+"/v1/audio/speech", req.URL.String())
		require.Equal(t, "Bearer "+key, req.Header.Get("Authorization"))
		response := byokAuditResponse(req, "{}")
		response.StatusCode = http.StatusTemporaryRedirect
		response.Header.Set("Location", "https://other.oneapi.laisky.com/speech")
		return response, nil
	})}
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/gptchat/audio/tts?text=hello", nil)
	ctx.Request.Header.Set("Authorization", "Bearer "+key)
	TTSHanler(ctx)
	require.Equal(t, http.StatusBadGateway, recorder.Code)
	require.Equal(t, 1, calls)
}
