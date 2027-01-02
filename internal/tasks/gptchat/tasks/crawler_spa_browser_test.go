package tasks

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Laisky/laisky-blog-graphql/library/crawleregress"
	"github.com/stretchr/testify/require"
)

// TestRendererBrowserSPAContent distinguishes a denied SPA script from an admitted
// script whose asynchronous document content becomes available after the initial wait.
func TestRendererBrowserSPAContent(t *testing.T) {
	opts := rendererBrowserTestOptions(t)
	for _, allow := range []bool{false, true} {
		name := "denied"
		if allow {
			name = "permitted"
		}
		t.Run(name, func(t *testing.T) {
			var requests, scriptRequests atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/":
					w.Header().Set("Content-Type", "text/html")
					_, err := w.Write([]byte(`<!doctype html><html><head><script src="/app.js" defer></script></head><body><div id="app"></div></body></html>`))
					require.NoError(t, err)
				case "/app.js":
					scriptRequests.Add(1)
					w.Header().Set("Content-Type", "application/javascript")
					_, err := w.Write([]byte(`setTimeout(()=>document.querySelector('#app').textContent='Asynchronously loaded documentation',3500)`))
					require.NoError(t, err)
				default:
					w.WriteHeader(http.StatusNoContent)
				}
			}))
			defer server.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			task := rendererBrowserTestTask("http://render.example/#/api?id=synthetic", allow)
			ctx, observation := newCrawlerContextObservation(ctx, task.Url)
			html, receipt, err := renderVerifiedHTMLWithDependencies(ctx, task, rendererTestDependencies(t, server, "93.184.216.34", &requests), opts)
			require.NoError(t, err)
			require.NoError(t, crawleregress.VerifyReceipt(ctx, task.TaskID, task.Url, *task.Egress, receipt))
			require.Equal(t, task.Url, receipt.TargetURL)
			observed := observation.snapshot()
			require.NotNil(t, observed.RenderSubresourcesAllowed)
			require.Equal(t, allow, *observed.RenderSubresourcesAllowed)
			require.NotNil(t, observed.RenderBlockedScriptRequests)
			if !allow {
				require.EqualValues(t, 1, *observed.RenderBlockedScriptRequests)
				require.Zero(t, scriptRequests.Load())
				require.Positive(t, receipt.BlockedRequests)
				require.False(t, crawlerHTMLHasContent([]byte(html)))
				return
			}
			require.Zero(t, *observed.RenderBlockedScriptRequests)
			require.EqualValues(t, 1, scriptRequests.Load())
			require.Contains(t, html, "Asynchronously loaded documentation")
			require.True(t, crawlerHTMLHasContent([]byte(html)))
			_, markdown, err := extractVerifiedHTMLBody(ctx, html, true)
			require.NoError(t, err)
			require.Contains(t, markdown, "Asynchronously loaded documentation")
		})
	}
}

// TestRendererSPAWaitPolicy verifies the grace applies only to structurally empty
// script-driven snapshots and does not require a policy change for inline scripts.
func TestRendererSPAWaitPolicy(t *testing.T) {
	for _, tc := range []struct {
		name, document  string
		permitted, want bool
	}{
		{"static empty", "<html><body><div></div></body></html>", true, false},
		{"body text", "<html><head><script src='/a.js'></script></head><body>ready</body></html>", true, false},
		{"image content", "<html><head><script src='/a.js'></script></head><body><img src='a.png'></body></html>", true, false},
		{"canvas content", "<html><head><script src='/a.js'></script></head><body><canvas></canvas></body></html>", true, false},
		{"large shell", "<html><head><script>" + strings.Repeat(" ", rendererContentWaitMaxBytes) + "</script></head><body></body></html>", true, false},
		{"external denied", "<html><head><script src='/a.js'></script></head><body></body></html>", false, false},
		{"external permitted", "<html><head><script type='module' src='/a.js'></script></head><body></body></html>", true, true},
		{"inline permitted", "<html><body><script>document.body.textContent='ready'</script></body></html>", false, true},
		{"data script", "<html><body><script type='application/json'>{}</script></body></html>", true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, rendererShouldAwaitContent(tc.document, tc.permitted))
		})
	}
}

// TestRendererBrowserSPAGraceDoesNotInventContent ensures that a permitted, empty
// app shell still gives the ordinary conversion failure after the finite grace.
func TestRendererBrowserSPAGraceDoesNotInventContent(t *testing.T) {
	opts := rendererBrowserTestOptions(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, err := w.Write([]byte(`<html><body><div id="app"></div><script>setTimeout(()=>{},10)</script></body></html>`))
		require.NoError(t, err)
	}))
	defer server.Close()
	var hits atomic.Int32
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	task := rendererBrowserTestTask("http://render.example/#empty", true)
	start := time.Now()
	html, receipt, err := renderVerifiedHTMLWithDependencies(ctx, task, rendererTestDependencies(t, server, "93.184.216.34", &hits), opts)
	require.NoError(t, err)
	require.NoError(t, crawleregress.VerifyReceipt(ctx, task.TaskID, task.Url, *task.Egress, receipt))
	require.GreaterOrEqual(t, time.Since(start), rendererContentGrace)
	require.False(t, crawlerHTMLHasContent([]byte(html)))
	_, _, err = extractVerifiedHTMLBody(ctx, html, true)
	require.Error(t, err)
	code, stage := crawlerDiagnostic(err)
	require.Equal(t, "empty_markdown", code)
	require.Equal(t, "conversion", stage)
}
