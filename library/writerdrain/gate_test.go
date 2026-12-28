package writerdrain

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestAdmissionAndDetachedDrain(t *testing.T) {
	g := New()
	lease, ok := g.Admit()
	require.True(t, ok)
	status, err := g.Pause(time.Now().Add(time.Minute))
	require.NoError(t, err)
	require.True(t, status.Paused)
	require.Equal(t, 1, status.ActiveRequests)
	_, ok = g.Admit()
	require.False(t, ok)
	entered := make(chan struct{})
	release := make(chan struct{})
	lease.Go(func() { close(entered); <-release })
	<-entered
	lease.Done()
	status = g.Status()
	require.Equal(t, 0, status.ActiveRequests)
	require.Equal(t, 1, status.ActiveWrites)
	close(release)
	require.Eventually(t, func() bool { s := g.Status(); return s.ActiveWrites == 0 && s.Paused }, time.Second, time.Millisecond)
	_, ok = g.Admit()
	require.False(t, ok)
	_, err = g.Resume("stale")
	require.Error(t, err)
	_, err = g.Resume(status.Lease)
	require.NoError(t, err)
	next, ok := g.Admit()
	require.True(t, ok)
	next.Done()
}

func TestConcurrentAdmissionCannotCrossDrain(t *testing.T) {
	g := New()
	const n = 64
	start := make(chan struct{})
	var wg sync.WaitGroup
	for range n {
		wg.Go(func() {
			<-start
			lease, ok := g.Admit()
			if !ok {
				return
			}
			lease.Go(func() {})
			lease.Done()
		})
	}
	close(start)
	_, err := g.Pause(time.Now().Add(time.Minute))
	require.NoError(t, err)
	wg.Wait()
	require.Eventually(t, func() bool { s := g.Status(); return s.Paused && s.ActiveRequests == 0 && s.ActiveWrites == 0 }, time.Second, time.Millisecond)
	for range n {
		_, ok := g.Admit()
		require.False(t, ok)
	}
}

func TestExpiryAndRestartIdentity(t *testing.T) {
	g := New()
	now := time.Now()
	g.now = func() time.Time { return now }
	_, err := g.Pause(now.Add(MaxPause + time.Second))
	require.Error(t, err)
	s, err := g.Pause(now.Add(time.Second))
	require.NoError(t, err)
	_, err = g.Pause(now.Add(time.Second))
	require.Error(t, err)
	g.RecordFailure()
	require.Equal(t, uint64(1), g.Status().FailedWrites)
	now = now.Add(2 * time.Second)
	require.False(t, g.Status().Paused)
	_, err = g.Resume(s.Lease)
	require.Error(t, err)
	l, ok := g.Admit()
	require.True(t, ok)
	l.Done()
	l.Done()
	require.Equal(t, 0, g.Status().ActiveRequests)
	require.NotEqual(t, g.Status().Process, New().Status().Process)
}

func TestUnixPrivateControl(t *testing.T) {
	g := New()
	dir := filepath.Join(t.TempDir(), "private")
	path := filepath.Join(dir, "drain.sock")
	control, err := g.ListenUnix(path)
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, control.Close()) })
	d, err := os.Stat(dir)
	require.NoError(t, err)
	require.Equal(t, os.FileMode(0o700), d.Mode().Perm())
	s, err := os.Stat(path)
	require.NoError(t, err)
	require.Equal(t, os.FileMode(0o600), s.Mode().Perm())
	_, err = g.ListenUnix(path)
	require.Error(t, err)
	transport := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "unix", path)
	}}
	client := &http.Client{Transport: transport, Timeout: time.Second}
	t.Cleanup(transport.CloseIdleConnections)
	get := func(method, url, body string, code int) Status {
		req, err := http.NewRequestWithContext(context.Background(), method, "http://unix"+url, strings.NewReader(body))
		require.NoError(t, err)
		resp, err := client.Do(req)
		require.NoError(t, err)
		defer resp.Body.Close()
		require.Equal(t, code, resp.StatusCode)
		var status Status
		if code == http.StatusOK {
			require.NoError(t, json.NewDecoder(resp.Body).Decode(&status))
		}
		return status
	}
	get("POST", "/pause", `{"until":"invalid"}`, http.StatusBadRequest)
	pauseBody, _ := json.Marshal(map[string]time.Time{"until": time.Now().Add(time.Minute)})
	frozen := get("POST", "/pause", string(pauseBody), http.StatusOK)
	require.True(t, frozen.Paused)
	require.Equal(t, frozen.Lease, get("GET", "/status", "", http.StatusOK).Lease)
	get("POST", "/resume", `{"lease":"stale"}`, http.StatusConflict)
	resumeBody, _ := json.Marshal(map[string]string{"lease": frozen.Lease})
	require.False(t, get("POST", "/resume", string(resumeBody), http.StatusOK).Paused)
	public := filepath.Join(t.TempDir(), "public")
	require.NoError(t, os.Mkdir(public, 0o755))
	_, err = g.ListenUnix(filepath.Join(public, "socket"))
	require.Error(t, err)
	file := filepath.Join(dir, "ordinary")
	require.NoError(t, os.WriteFile(file, []byte("fixture"), 0o600))
	_, err = g.ListenUnix(file)
	require.Error(t, err)
	data, err := os.ReadFile(file)
	require.NoError(t, err)
	require.Equal(t, []byte("fixture"), data)
}
