package tasks

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/Laisky/laisky-blog-graphql/library/crawleregress"
	rlibs "github.com/Laisky/laisky-blog-graphql/library/db/redis"
	"github.com/Laisky/zap"
	"github.com/Laisky/zap/zapcore"
	"github.com/stretchr/testify/require"

	appLog "github.com/Laisky/go-ramjet/library/log"
)

// TestRendererBrowserHTTPStatusFidelity requires actual Chrome to display ordinary
// responses with both registered and unregistered HTTP status codes unchanged.
func TestRendererBrowserHTTPStatusFidelity(t *testing.T) {
	opts := rendererBrowserTestOptions(t)
	for _, status := range []int{200, 299, 404, 419, 499, 599} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			var hits atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "text/plain")
				w.WriteHeader(status)
				_, err := w.Write([]byte("synthetic upstream response"))
				require.NoError(t, err)
			}))
			t.Cleanup(srv.Close)
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			ctx, observation := newCrawlerContextObservation(ctx, "http://render.example/")
			body, receipt, err := renderVerifiedHTMLWithDependencies(ctx, rendererBrowserTestTask("http://render.example/", false), rendererTestDependencies(t, srv, "93.184.216.34", &hits), opts)
			require.GreaterOrEqual(t, hits.Load(), int32(1), "must actually reach the controlled origin")
			require.NoError(t, err)
			require.Contains(t, body, "synthetic upstream response")
			require.Len(t, receipt.Origins, 1)
			require.Equal(t, crawleregress.OriginDocument, receipt.Origins[0].Kind)
			require.NotNil(t, observation.snapshot().UpstreamStatus)
			require.EqualValues(t, status, *observation.snapshot().UpstreamStatus)
		})
	}
}

// TestRendererBrowserSubresourceHTTPStatus proves JavaScript sees the original
// unregistered status and ordinary registered reason phrase, not a fake 200.
func TestRendererBrowserSubresourceHTTPStatus(t *testing.T) {
	opts := rendererBrowserTestOptions(t)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/custom":
			w.WriteHeader(419)
			_, err := w.Write([]byte("synthetic custom status"))
			require.NoError(t, err)
		case "/known":
			w.WriteHeader(http.StatusNotFound)
			_, err := w.Write([]byte("synthetic known status"))
			require.NoError(t, err)
		case "/favicon.ico":
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Content-Type", "text/html")
			_, err := w.Write([]byte(`<html><body><div id="result">pending</div><script>Promise.all([fetch('/custom'),fetch('/known')]).then(async ([custom,known])=>{document.querySelector('#result').textContent=[custom.status,custom.ok,await custom.text(),known.status,known.statusText].join('|')})</script></body></html>`))
			require.NoError(t, err)
		}
	}))
	t.Cleanup(srv.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	body, receipt, err := renderVerifiedHTMLWithDependencies(ctx, rendererBrowserTestTask("http://render.example/", true), rendererTestDependencies(t, srv, "93.184.216.34", &hits), opts)
	require.NoError(t, err)
	require.Contains(t, body, "419|false|synthetic custom status|404|Not Found")
	require.GreaterOrEqual(t, len(receipt.Origins), 3)
}

// TestRendererResponsePhraseBounded verifies the adapter only supplies a
// neutral phrase for valid unregistered codes; all other CDP behavior remains
// unchanged, including codes outside the HTTP-defined 100-599 range.
func TestRendererResponsePhraseBounded(t *testing.T) {
	for _, status := range []int{-1, 0, 99, 100, 200, 404, 500, 600, 999} {
		require.Empty(t, rendererResponsePhrase(status))
	}
	for _, status := range []int{299, 419, 499, 599} {
		require.Equal(t, "Unknown Status", rendererResponsePhrase(status))
	}
}

// TestRendererBrowserHTTPStatusWorkerOutcome follows native renderer work
// through the actual worker, terminal queue wire and local alert transport.
// A valid 419 body succeeds while a true decode failure at 419 still alerts.
func TestRendererBrowserHTTPStatusWorkerOutcome(t *testing.T) {
	preserveVerifiedWorkerSeams(t)
	opts := rendererBrowserTestOptions(t)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/broken" {
			w.Header().Set("Content-Encoding", "gzip")
		}
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(419)
		_, err := w.Write([]byte("synthetic ordinary upstream body"))
		require.NoError(t, err)
	}))
	t.Cleanup(srv.Close)
	messages := make(chan string, 4)
	sink := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() { require.NoError(t, r.Body.Close()) }()
		var envelope struct {
			Variables struct {
				Message string `json:"msg"`
			} `json:"variables"`
		}
		require.NoError(t, json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&envelope))
		messages <- envelope.Variables.Message
		w.Header().Set("Content-Type", "application/json")
		_, err := fmt.Fprint(w, `{"data":{"TelegramMonitorAlert":{"name":"accepted"}}}`)
		require.NoError(t, err)
	}))
	t.Cleanup(sink.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	alert, err := glog.NewAlert(ctx, sink.URL, glog.WithAlertType("synthetic"), glog.WithAlertToken("synthetic-only"))
	require.NoError(t, err)
	t.Cleanup(func() {
		alert.Close()
		select {
		case <-alert.Done():
		case <-time.After(3 * time.Second):
			t.Error("alert sender failed to stop")
		}
	})
	var logs bytes.Buffer
	core := zapcore.NewCore(zapcore.NewJSONEncoder(zap.NewProductionEncoderConfig()), zapcore.AddSync(&logs), zap.DebugLevel)
	logger, err := glog.NewWithName("go-ramjet", glog.LevelDebug, zap.WrapCore(func(zapcore.Core) zapcore.Core { return core }), zap.HooksWithFields(appLog.CrawlerDiagnosticAlertHook(alert.GetZapHook())))
	require.NoError(t, err)
	previous := appLog.Logger
	appLog.Logger = logger
	t.Cleanup(func() { appLog.Logger = previous })
	deps := rendererTestDependencies(t, srv, "93.184.216.34", &hits)
	fetchVerifiedHTMLContent = func(renderCtx context.Context, task *rlibs.HTMLCrawlerTask) (string, *crawleregress.Receipt, error) {
		return renderVerifiedHTMLWithDependencies(renderCtx, task, deps, opts)
	}
	var published []string
	var terminal []*rlibs.HTMLCrawlerTask
	publishHTMLCrawlerTask = func(publishCtx context.Context, task *rlibs.HTMLCrawlerTask) error {
		payload, encodeErr := encodeHTMLCrawlerTaskResult(publishCtx, task)
		require.NoError(t, encodeErr)
		decoded, decodeErr := rlibs.NewHTMLCrawlerTaskFromString(payload)
		require.NoError(t, decodeErr)
		published = append(published, decoded.Status)
		if decoded.Status != rlibs.TaskStatusRunning {
			terminal = append(terminal, decoded)
		}
		return nil
	}
	persisted := 0
	persistVerifiedCrawlRecord = func(context.Context, *CrawlRecord) error { persisted++; return nil }
	normal := rendererBrowserTestTask("http://render.example/", false)
	original := *normal
	require.NoError(t, processHTMLCrawlerTask(ctx, normal))
	require.Equal(t, rlibs.TaskStatusSuccess, normal.Status)
	require.Len(t, terminal, 1)
	require.Equal(t, rlibs.TaskStatusSuccess, terminal[0].Status)
	require.NotNil(t, terminal[0].EgressReceipt)
	require.Contains(t, string(terminal[0].ResultHTML), "synthetic ordinary upstream body")
	loadVerifiedHTMLCrawlerTask = func(context.Context, string) (*rlibs.HTMLCrawlerTask, error) { return terminal[0], nil }
	accepted, consumerErr := waitVerifiedHTMLCrawlerTask(ctx, &original)
	require.NoError(t, consumerErr)
	require.Contains(t, string(accepted), "synthetic ordinary upstream body")
	broken := rendererBrowserTestTask("http://render.example/broken", false)
	require.NoError(t, processHTMLCrawlerTask(ctx, broken))
	require.Equal(t, []string{rlibs.TaskStatusRunning, rlibs.TaskStatusSuccess, rlibs.TaskStatusRunning, rlibs.TaskStatusFailed}, published)
	require.Len(t, terminal, 2)
	require.Nil(t, terminal[1].EgressReceipt)
	require.Equal(t, 1, persisted)
	require.Contains(t, logs.String(), normal.TaskID)
	require.Contains(t, logs.String(), broken.TaskID)
	select {
	case message := <-messages:
		require.Contains(t, message, broken.TaskID)
		require.NotContains(t, message, normal.TaskID)
		require.Contains(t, message, `"upstream_status":419`)
	case <-time.After(3 * time.Second):
		t.Fatal("genuine decode error must alert at the same upstream status")
	}
	select {
	case unexpected := <-messages:
		t.Fatalf("unexpected extra alert: %s", unexpected)
	case <-time.After(200 * time.Millisecond):
	}
}
