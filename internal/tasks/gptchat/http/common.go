package http

import (
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/Laisky/errors/v2"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

const (
	ctxKeyUser     string = "ctx_user"
	ctxKeyUserAuth string = "ctx_user_auth"
)

// GetRawUserToken returns the original user token from the Authorization header.
//
// It is cached into the gin context by getUserByAuthHeader.
func GetRawUserToken(gctx *gin.Context) string {
	if gctx == nil {
		return ""
	}
	if v, ok := gctx.Get(ctxKeyUserAuth); ok {
		if s, ok := v.(string); ok {
			return strings.TrimSpace(s)
		}
	}
	if gctx.Request == nil {
		return ""
	}
	token, ok := modelAuthorizationToken(gctx.Request.Header)
	if !ok {
		return ""
	}
	return token
}

func getUserByAuthHeader(gctx *gin.Context) (*config.UserConfig, error) {
	if cached, ok := gctx.Get(ctxKeyUser); ok {
		return cached.(*config.UserConfig), nil
	}

	header := gctx.Request.Header
	if hasModelEndpointOverride(header) {
		return nil, errUnsupportedModelEndpoint
	}
	token, ok := modelAuthorizationToken(header)
	if !ok {
		return nil, errors.New("Invalid model authorization")
	}
	if token == "" {
		token = config.FreetierUserToken
	}
	user, err := getUserByToken(gctx, token)
	if err != nil {
		return nil, errors.Wrap(err, "authenticate model user")
	}
	gctx.Set(ctxKeyUserAuth, token)
	gctx.Set(ctxKeyUser, user)
	return user, nil
}

// getUserByToken resolves an explicit native session or caller-provided key.
// Only a recognized native free session may select an operator-owned key.
func getUserByToken(gctx *gin.Context, token string) (*config.UserConfig, error) {
	if !validModelToken(gctx.Request.Header, token) || config.Config == nil {
		return nil, errors.New("Invalid model credential")
	}

	if cached, ok := gctx.Get(ctxKeyUser); ok {
		user := cached.(*config.UserConfig)
		if subtle.ConstantTimeCompare([]byte(user.Token), []byte(token)) == 1 &&
			(!user.BYOK || subtle.ConstantTimeCompare([]byte(user.OpenaiToken), []byte(token)) == 1) {
			return user, nil
		}
		return nil, errors.New("Model credential does not match the authenticated request")
	}

	var user config.UserConfig
	switch {
	case token == config.FreetierUserToken || strings.HasPrefix(token, "FREETIER-"):
		if len(token) < 15 {
			return nil, errors.New("Invalid free-tier credential")
		}
		free, err := config.Config.FreeTierPolicy()
		if err != nil {
			return nil, errors.Wrap(err, "resolve free-tier policy")
		}
		if free == nil {
			return nil, errors.New("Free-tier inference is not configured")
		}
		user = *free
		user.IsFree = true
		user.Token = token
		user.OpenaiToken = config.Config.Token
		user.UserName = token[:15]
		user.APIBase = config.Config.ManagedAPIBase()
	case isCallerModelToken(token):
		user = config.UserConfig{
			UserName: token[:15], Token: token, OpenaiToken: token, BYOK: true,
			AllowedModels: []string{"*"}, APIBase: config.Config.ManagedAPIBase(),
		}
	default:
		return nil, errors.New("Invalid model credential")
	}

	if err := user.Valid(); err != nil {
		return nil, errors.Wrap(err, "validate model user")
	}
	return &user, nil
}

// hasModelEndpointOverride rejects obsolete explicit overrides. Stored
// preferences and the legacy operator API setting do not choose an origin.
func hasModelEndpointOverride(header http.Header) bool {
	for _, name := range []string{"X-Laisky-Api-Base", "X-Laisky-Openai-Api-Base", "X-OpenAI-Base-URL", "OpenAI-Base-URL", "X-Api-Base", "X-Laisky-Api-Provider"} {
		if len(header.Values(name)) != 0 {
			return true
		}
	}
	return false
}

var errUnsupportedModelEndpoint = errors.New("Custom inference endpoints are not supported; use One API")
