package http

import (
	"context"
	"io"
	nethttp "net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	glog "github.com/Laisky/go-utils/v7/log"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
	"github.com/Laisky/go-ramjet/library/writerdrain"
)

func TestAuditDrainTracksDetachedReportedWrite(t *testing.T) {
	old := persistConservation
	started := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	persistConservation = func(_ glog.Logger, _ *FrontendReq, _, _ string) {
		close(started)
		<-release
	}
	t.Cleanup(func() {
		once.Do(func() { close(release) })
		require.Eventually(t, func() bool { return conservationDrain.Status().ActiveWrites == 0 }, time.Second, time.Millisecond)
		persistConservation = old
	})
	router := gin.New()
	router.POST("/audit", SaveLlmConservationHandler)
	router.POST("/api", ChatHandler)
	router.GET("/unrelated", func(c *gin.Context) { c.String(nethttp.StatusOK, "ok") })
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)
	client := &nethttp.Client{Transport: &nethttp.Transport{DisableKeepAlives: true}, Timeout: 3 * time.Second}
	resp, err := client.Post(server.URL+"/audit", "application/json", strings.NewReader(`{`+conservationTestPrompt+`,"response":"fixture"}`))
	require.NoError(t, err)
	_, err = io.Copy(io.Discard, resp.Body)
	require.NoError(t, err)
	resp.Body.Close()
	require.Less(t, resp.StatusCode, 400)
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("audit writer not started")
	}
	status, err := conservationDrain.Pause(time.Now().Add(time.Minute))
	require.NoError(t, err)
	t.Cleanup(func() { _, _ = conservationDrain.Resume(status.Lease) })
	// Baseline HTTP shutdown returned while the detached writer was blocked.
	// The new gate exposes that work and rejects both new producer routes.
	require.Equal(t, 0, status.ActiveRequests)
	require.Equal(t, 1, status.ActiveWrites)
	for _, route := range []string{"/audit", "/api"} {
		rejected, e := client.Post(server.URL+route, "application/json", strings.NewReader("{}"))
		require.NoError(t, e)
		_, e = io.Copy(io.Discard, rejected.Body)
		require.NoError(t, e)
		rejected.Body.Close()
		require.Equal(t, nethttp.StatusServiceUnavailable, rejected.StatusCode)
		require.NotEmpty(t, rejected.Header.Get("Retry-After"))
	}
	unrelated, e := client.Get(server.URL + "/unrelated")
	require.NoError(t, e)
	_, e = io.Copy(io.Discard, unrelated.Body)
	require.NoError(t, e)
	unrelated.Body.Close()
	require.Equal(t, nethttp.StatusOK, unrelated.StatusCode)
	shutdown, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	require.NoError(t, server.Config.Shutdown(shutdown))
	require.Equal(t, 1, conservationDrain.Status().ActiveWrites)
	once.Do(func() { close(release) })
	require.Eventually(t, func() bool {
		s := conservationDrain.Status()
		return s.Paused && s.ActiveRequests == 0 && s.ActiveWrites == 0
	}, time.Second, time.Millisecond)
}

func TestAuditDrainAdmittedGeneratedResponseFinishes(t *testing.T) {
	for _, stream := range []bool{false, true} {
		t.Run(map[bool]string{false: "buffered", true: "streaming"}[stream], func(t *testing.T) {
			isolateResponsesChatGlobals(t)
			t.Setenv("DISABLE_LLM_CONSERVATION_AUDIT", "false")
			gin.SetMode(gin.TestMode)
			upstreamStarted := make(chan struct{})
			upstreamRelease := make(chan struct{})
			auditStarted := make(chan struct{})
			auditRelease := make(chan struct{})
			var upOnce, auditOnce sync.Once
			oldPersist := persistConservation
			persistConservation = func(_ glog.Logger, _ *FrontendReq, _, _ string) { close(auditStarted); <-auditRelease }
			t.Cleanup(func() {
				upOnce.Do(func() { close(upstreamRelease) })
				auditOnce.Do(func() { close(auditRelease) })
				require.Eventually(t, func() bool { s := conservationDrain.Status(); return s.ActiveRequests == 0 && s.ActiveWrites == 0 }, 2*time.Second, time.Millisecond)
				persistConservation = oldPersist
			})
			upstream := httptest.NewServer(nethttp.HandlerFunc(func(w nethttp.ResponseWriter, _ *nethttp.Request) {
				if stream {
					w.Header().Set("content-type", "text/event-stream")
					_, _ = w.Write([]byte("data: {\"type\":\"response.output_text.delta\",\"delta\":\"fixture\"}\n\n"))
					w.(nethttp.Flusher).Flush()
					close(upstreamStarted)
					<-upstreamRelease
					_, _ = w.Write([]byte("data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_stream\",\"output\":[]}}\n\n"))
				} else {
					close(upstreamStarted)
					<-upstreamRelease
					w.Header().Set("content-type", "application/json")
					_, _ = w.Write([]byte(`{"id":"resp-1","output_text":"fixture","output":[]}`))
				}
			}))
			t.Cleanup(func() { upOnce.Do(func() { close(upstreamRelease) }); upstream.Close() })
			oldCli := httpcli
			httpcli = upstream.Client()
			t.Cleanup(func() { httpcli = oldCli })
			oldConfig := config.Config
			config.Config = &config.OpenAI{API: upstream.URL, RateLimitExpensiveModelsIntervalSeconds: 600}
			t.Cleanup(func() { config.Config = oldConfig })
			user := &config.UserConfig{Token: "sk-synthetic-drain-user", UserName: "fixture", APIBase: upstream.URL, OpenaiToken: "sk-synthetic-drain-user", AllowedModels: []string{"*"}, NoLimitExpensiveModels: true, BYOK: true}
			require.NoError(t, user.Valid())
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			ctx.Set(ctxKeyUser, user)
			streamJSON := "false"
			if stream {
				streamJSON = "true"
			}
			ctx.Request = httptest.NewRequest(nethttp.MethodPost, "/gptchat/api", strings.NewReader(`{"stream":`+streamJSON+`,`+conservationTestPrompt+`}`))
			ctx.Request.Header.Set("content-type", "application/json")
			ctx.Request.Header.Set("authorization", "Bearer "+user.Token)
			finished := make(chan error, 1)
			go func() { finished <- sendChatWithResponsesToolLoop(ctx) }()
			select {
			case <-upstreamStarted:
			case <-time.After(3 * time.Second):
				t.Fatal("generated request did not reach upstream")
			}
			status, err := conservationDrain.Pause(time.Now().Add(time.Minute))
			require.NoError(t, err)
			t.Cleanup(func() { _, _ = conservationDrain.Resume(status.Lease) })
			require.Equal(t, 1, status.ActiveRequests)
			pausedRec := httptest.NewRecorder()
			pausedCtx, _ := gin.CreateTestContext(pausedRec)
			pausedCtx.Request = httptest.NewRequest(nethttp.MethodPost, "/gptchat/api", strings.NewReader("{}"))
			require.ErrorIs(t, sendChatWithResponsesToolLoop(pausedCtx), errConservationDrainPaused)
			require.Equal(t, nethttp.StatusServiceUnavailable, pausedRec.Code)
			upOnce.Do(func() { close(upstreamRelease) })
			select {
			case err := <-finished:
				require.NoError(t, err)
			case <-time.After(3 * time.Second):
				t.Fatal("admitted response did not finish")
			}
			select {
			case <-auditStarted:
			case <-time.After(3 * time.Second):
				t.Fatal("admitted response audit was lost")
			}
			require.Equal(t, 0, conservationDrain.Status().ActiveRequests)
			require.Equal(t, 1, conservationDrain.Status().ActiveWrites)
			auditOnce.Do(func() { close(auditRelease) })
			require.Eventually(t, func() bool {
				s := conservationDrain.Status()
				return s.Paused && s.ActiveRequests == 0 && s.ActiveWrites == 0
			}, time.Second, time.Millisecond)
		})
	}
}

func TestConservationDrainStartupPause(t *testing.T) {
	gate := writerdrain.New()
	until := time.Now().Add(time.Minute).Format(time.RFC3339)
	_, err := startConservationDrainControl(gate, "", until)
	require.Error(t, err)
	require.False(t, gate.Status().Paused)
	path := filepath.Join(t.TempDir(), "private", "drain.sock")
	control, err := startConservationDrainControl(gate, path, until)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, control.Close()) })
	status := gate.Status()
	require.True(t, status.Paused)
	require.NotEmpty(t, status.Process)
	_, ok := gate.Admit()
	require.False(t, ok)
	_, err = gate.Resume(status.Lease)
	require.NoError(t, err)
	lease, ok := gate.Admit()
	require.True(t, ok)
	lease.Done()

	restarted := writerdrain.New()
	expired := time.Now().Add(-time.Minute).Format(time.RFC3339)
	otherPath := filepath.Join(t.TempDir(), "private", "drain.sock")
	otherControl, err := startConservationDrainControl(restarted, otherPath, expired)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, otherControl.Close()) })
	require.False(t, restarted.Status().Paused)
	require.NotEqual(t, status.Process, restarted.Status().Process)
}
