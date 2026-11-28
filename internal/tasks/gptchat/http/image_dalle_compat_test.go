package http

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
)

// recordedUpstream is a model API fixture that records what it received.
type recordedUpstream struct {
	*httptest.Server
	hits          atomic.Int32
	path          atomic.Value
	authorization atomic.Value
}

// newRecordedUpstream starts a fixture answering every request with body.
func newRecordedUpstream(t *testing.T, body func(r *http.Request) string) *recordedUpstream {
	t.Helper()
	upstream := &recordedUpstream{}
	upstream.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upstream.hits.Add(1)
		upstream.path.Store(r.URL.Path)
		upstream.authorization.Store(r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, body(r))
	}))
	t.Cleanup(upstream.Close)
	return upstream
}

// TestDownloadImageBoundsBody stops a download at maxDownloadedImageBytes
// instead of reading an unbounded body into memory.
func TestDownloadImageBoundsBody(t *testing.T) {
	egressTestSetup(t, nil)
	for _, tc := range []struct {
		name string
		size int
		ok   bool
	}{
		{name: "at_limit", size: maxDownloadedImageBytes, ok: true},
		{name: "over_limit", size: maxDownloadedImageBytes + 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write(bytes.Repeat([]byte{'x'}, tc.size))
			}))
			t.Cleanup(server.Close)
			content, err := downloadImage(t.Context(), httpcli, server.URL+"/image.png")
			if tc.ok {
				require.NoError(t, err)
				require.Len(t, content, tc.size)
				return
			}
			require.ErrorContains(t, err, "image exceeds")
			require.Nil(t, content)
		})
	}
}
