package http

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
)

// buildBYOKUpstreamRequest authenticates key the way a chat request does,
// with apiBase as X-Laisky-Api-Base when it is not empty, and returns the
// upstream Responses request the server would send for it. It builds the
// request without sending it, so the assertion does not depend on which
// HTTP client delivers caller-selected upstreams.
func buildBYOKUpstreamRequest(t *testing.T, key, apiBase string) (host, path, auth string) {
	t.Helper()
	ctx := newAuthContext(key)
	if apiBase != "" {
		ctx.Request.Header.Set("X-Laisky-Api-Base", apiBase)
	}
	user, err := getUserByAuthHeader(ctx)
	require.NoError(t, err)
	require.True(t, user.BYOK)

	req, err := buildResponsesHTTPRequestCtx(context.Background(), UpstreamDeps{
		User:          user,
		RequestHeader: ctx.Request.Header,
	}, []byte(`{"model":"test-model"}`))
	require.NoError(t, err)
	return req.URL.Host, req.URL.Path, req.Header.Get("Authorization")
}

// A stale custom base fails without authenticating an inference caller.
func TestBYOKApiBaseHeaderCannotRetargetUpstreamCredential(t *testing.T) {
	byokAuditSetup(t)
	ctx := newAuthContext("sk-SYNTHETIC-ONLY-RETARGET-0123456789")
	ctx.Request.Header.Set("X-Laisky-Api-Base", "https://fixture.invalid")
	_, err := getUserByAuthHeader(ctx)
	require.ErrorContains(t, err, "Custom inference endpoints are not supported")
}

// TestBYOKWithoutApiBaseHeaderUsesDefaultUpstream pins the other half: a
// BYOK request without X-Laisky-Api-Base keeps the server's default
// upstream, so a client that withholds an unconfirmed API base keeps the key
// on the endpoint it was stored for.
func TestBYOKWithoutApiBaseHeaderUsesDefaultUpstream(t *testing.T) {
	byokAuditSetup(t)
	const key = "sk-SYNTHETIC-ONLY-DEFAULT-0123456789"

	host, path, auth := buildBYOKUpstreamRequest(t, key, "")
	require.Equal(t, "oneapi.laisky.com", host)
	require.Equal(t, "/v1/responses", path)
	require.Equal(t, "Bearer "+key, auth)
}
