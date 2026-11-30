package http

import (
	"net/http"

	"github.com/Laisky/errors/v2"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
	"github.com/Laisky/go-ramjet/library/web"
)

// mediaInferenceUser authenticates the caller before touching the media request.
func mediaInferenceUser(ctx *gin.Context) (*config.UserConfig, bool) {
	user, err := getUserByAuthHeader(ctx)
	if web.AbortErr(ctx, err) {
		return nil, false
	}
	if !allowMediaInference(ctx, user) {
		return nil, false
	}
	return user, true
}

// allowMediaInference denies inference without a caller-owned One API key.
func allowMediaInference(ctx *gin.Context, user *config.UserConfig) bool {
	if _, err := mediaInferenceBase(user); err != nil {
		ctx.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "A caller-provided One API token is required"})
		return false
	}
	if len(ctx.Request.Header.Values("X-Laisky-Api-Base")) != 0 ||
		len(ctx.Request.Header.Values("X-Laisky-Openai-Api-Base")) != 0 {
		ctx.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"error": "Custom model API bases are not supported"})
		return false
	}
	return true
}

// mediaInferenceBase returns the fixed One API destination for a BYOK account.
func mediaInferenceBase(user *config.UserConfig) (string, error) {
	if user == nil || !user.BYOK || !isCallerModelToken(user.OpenaiToken) {
		return "", errors.New("Media inference requires a caller-provided One API token")
	}
	return config.DefaultOneAPIBase, nil
}

// mediaInferenceClient sends model credentials only to their original origin.
func mediaInferenceClient(_ *config.UserConfig) *http.Client {
	noRedirect := *httpcli
	noRedirect.CheckRedirect = func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }
	return &noRedirect
}
