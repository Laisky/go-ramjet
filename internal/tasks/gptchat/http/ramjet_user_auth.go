package http

import (
	"crypto/subtle"

	"github.com/Laisky/errors/v2"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// resolveRamjetUser resolves a caller-owned One API key without server-key
// substitution or provider overrides. It conveys no account ownership.
func resolveRamjetUser(ctx *gin.Context) (*config.UserConfig, error) {
	if ctx == nil || ctx.Request == nil {
		return nil, errors.New("Ramjet requires a caller-provided One API key")
	}
	if len(ctx.Request.Header.Values("X-Laisky-Api-Base")) != 0 ||
		len(ctx.Request.Header.Values("X-Laisky-Openai-Api-Base")) != 0 {
		return nil, errors.New("Custom model API bases are not supported")
	}
	key, ok := callerOneAPIToken(ctx.Request.Header)
	if !ok {
		return nil, errors.New("Ramjet requires a caller-provided One API key")
	}
	user, err := getUserByAuthHeader(ctx)
	if err != nil {
		return nil, errors.Wrap(err, "resolve Ramjet caller credentials")
	}
	if !user.BYOK || subtle.ConstantTimeCompare([]byte(user.Token), []byte(key)) != 1 ||
		subtle.ConstantTimeCompare([]byte(user.OpenaiToken), []byte(key)) != 1 {
		return nil, errors.New("Ramjet requires matching caller-owned credentials")
	}
	resolved := *user
	resolved.UserName = "public"
	resolved.APIBase = config.DefaultOneAPIBase
	resolved.APIBaseUserSelected = false
	return &resolved, nil
}
