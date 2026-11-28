package gptchat

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// TestImageRoutesRemoveFluxAliases verifies the production router no longer
// dispatches the old Flux-only paths, while standard media paths remain active.
func TestImageRoutesRemoveFluxAliases(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previous := config.Config
	config.Config = &config.OpenAI{}
	t.Cleanup(func() { config.Config = previous })
	router := gin.New()
	registerGPTChatRoutes(router.Group("/gptchat"), func(c *gin.Context) {
		c.AbortWithStatus(http.StatusTeapot)
	})
	for path, expected := range map[string]int{
		"/gptchat/images/generations":              http.StatusTeapot,
		"/gptchat/images/edits":                    http.StatusTeapot,
		"/gptchat/images/generations/flux/fixture": http.StatusNotFound,
		"/gptchat/images/edit/flux/fixture":        http.StatusNotFound,
	} {
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, nil))
		require.Equal(t, expected, recorder.Code, path)
	}
}
