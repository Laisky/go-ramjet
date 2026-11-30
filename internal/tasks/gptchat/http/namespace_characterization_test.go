//go:build namespace_characterization

package http

// These opt-in tests retain the original reproduction matrix as repaired proxy
// acceptance criteria for server-managed account metadata.

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/Laisky/errors/v2"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// namespaceDenyHTTP rejects and counts any HTTP before an explicit local fixture.
func namespaceDenyHTTP() *int {
	calls := new(int)
	httpcli = &http.Client{Transport: byokAuditTransport(func(_ *http.Request) (*http.Response, error) {
		*calls++
		return nil, errors.New("unexpected HTTP in namespace characterization")
	})}
	return calls
}

// TestNamespaceCharacterizationDatasetScope verifies isolated private scopes and untrusted header handling through the actual proxy.
func TestNamespaceCharacterizationDatasetScope(t *testing.T) {
	keys := []string{"sk-SYNTHETIC-01-A", "sk-SYNTHETIC-01-B", "sk-SYNTHETIC-02-C"}
	require.NotEqual(t, keys[0], keys[1])
	require.Equal(t, keys[0][:15], keys[1][:15])
	require.NotEqual(t, keys[0][:15], keys[2][:15])
	scopes := make(map[string]string)
	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		for keyIndex, key := range keys {
			for _, freeHeader := range []string{"", "true", "false"} {
				t.Run(fmt.Sprintf("%s/key%d/isFree=%s", method, keyIndex, freeHeader), func(t *testing.T) {
					byokAuditSetup(t)
					unexpectedHTTP := namespaceDenyHTTP()
					config.Config.RamjetURL = "http://ramjet.fixture"
					recorder := httptest.NewRecorder()
					ctx, _ := gin.CreateTestContext(recorder)
					body := ""
					if method == http.MethodDelete {
						body = `{"datasets":["synthetic-dataset"]}`
					}
					ctx.Request = httptest.NewRequest(method, "/gptchat/ramjet/gptchat/files", strings.NewReader(body))
					ctx.Request.Header.Set("Authorization", "Bearer "+key)
					ctx.Request.Header.Set("X-Laisky-User-Id", "forged-other-namespace")
					requireRamjetSession(t, ctx.Request.Header, []string{ramjetTestAccountA, ramjetTestAccountB, ramjetTestAccountC}[keyIndex])
					if freeHeader != "" {
						ctx.Request.Header.Set("X-Laisky-User-Is-Free", freeHeader)
					}
					user, err := getUserByAuthHeader(ctx)
					require.NoError(t, err)
					require.True(t, user.BYOK)
					require.False(t, user.IsFree, "incoming header is not Go free-tier authority")
					require.Equal(t, key[:15], user.UserName)
					require.NoError(t, err)
					require.Zero(t, *unexpectedHTTP, "authentication must make no HTTP call")
					calls := 0
					httpcli = &http.Client{Transport: byokAuditTransport(func(req *http.Request) (*http.Response, error) {
						calls++
						require.Equal(t, "ramjet.fixture", req.URL.Host)
						require.Equal(t, "/gptchat/files", req.URL.Path)
						require.Equal(t, method, req.Method)
						require.Empty(t, req.Header.Get("Authorization"), "account metadata must not forward model keys")
						require.Equal(t, []string{ramjetTestAccountA, ramjetTestAccountB, ramjetTestAccountC}[keyIndex], req.Header.Get("X-Laisky-User-Id"))
						require.NotEqual(t, "forged-other-namespace", req.Header.Get("X-Laisky-User-Id"))
						require.Equal(t, "true", req.Header.Get("X-Laisky-User-Is-Free"))
						payload, readErr := io.ReadAll(req.Body)
						require.NoError(t, readErr)
						require.Equal(t, body, string(payload))
						scopes[fmt.Sprintf("%s/%d/%s", method, keyIndex, freeHeader)] = req.Header.Get("X-Laisky-User-Id")
						return byokAuditResponse(req, "{}"), nil
					})}
					RamjetProxyHandler(ctx)
					require.Equal(t, http.StatusOK, recorder.Code)
					require.Equal(t, 1, calls)
					require.Equal(t, key, GetRawUserToken(ctx))
				})
			}
		}
	}
	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		for _, freeHeader := range []string{"", "true", "false"} {
			require.NotEqual(t, scopes[fmt.Sprintf("%s/0/%s", method, freeHeader)], scopes[fmt.Sprintf("%s/1/%s", method, freeHeader)])
			require.NotEqual(t, scopes[fmt.Sprintf("%s/0/%s", method, freeHeader)], scopes[fmt.Sprintf("%s/2/%s", method, freeHeader)])
		}
	}
}
