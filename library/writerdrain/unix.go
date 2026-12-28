package writerdrain

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// Control is a local Unix-domain HTTP listener. It never binds a TCP port.
// The private directory and socket permissions are the authorization boundary.
type Control struct {
	server *http.Server
}

// ListenUnix requires an explicit absolute path within a private directory.
// The directory is created with mode 0700 if it does not yet exist.
func (g *Gate) ListenUnix(path string) (*Control, error) {
	if !filepath.IsAbs(path) {
		return nil, errors.New("drain socket path must be absolute")
	}
	dir := filepath.Dir(path)
	if err := os.Mkdir(dir, 0o700); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, errors.New("cannot prepare drain socket directory")
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0o077 != 0 {
		return nil, errors.New("drain socket directory is not private")
	}
	// A stale Unix socket can remain after an abrupt process exit. Remove only
	// a socket which cannot be connected to, never an active listener or file.
	if info, err = os.Lstat(path); err == nil {
		if info.Mode()&os.ModeSocket == 0 {
			return nil, errors.New("drain socket path already exists")
		}
		conn, dialErr := net.DialTimeout("unix", path, 200*time.Millisecond)
		if dialErr == nil {
			_ = conn.Close()
			return nil, errors.New("drain socket already active")
		}
		if !errors.Is(dialErr, syscall.ECONNREFUSED) {
			return nil, errors.New("cannot verify stale drain socket")
		}
		if err = os.Remove(path); err != nil {
			return nil, errors.New("cannot remove stale drain socket")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, errors.New("cannot inspect drain socket path")
	}
	listener, err := net.ListenUnix("unix", &net.UnixAddr{Name: path, Net: "unix"})
	if err != nil {
		return nil, errors.New("cannot open drain socket")
	}
	listener.SetUnlinkOnClose(true)
	if err = os.Chmod(path, 0o600); err != nil {
		_ = listener.Close()
		return nil, errors.New("cannot protect drain socket")
	}
	server := &http.Server{Handler: g.handler(), ReadHeaderTimeout: 2 * time.Second, ReadTimeout: 3 * time.Second, WriteTimeout: 3 * time.Second, IdleTimeout: 5 * time.Second, MaxHeaderBytes: 4096}
	go func() { _ = server.Serve(listener) }()
	return &Control{server: server}, nil
}

func (c *Control) Close() error { return c.server.Close() }

func decodeRequest(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(dst); err != nil {
		return errors.New("invalid drain request")
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return errors.New("invalid drain request")
	}
	return nil
}

func writeStatus(w http.ResponseWriter, s Status) {
	body, err := json.Marshal(s)
	if err != nil {
		http.Error(w, "cannot encode drain status", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if _, err = w.Write(body); err != nil {
		return
	}
}

func (g *Gate) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /status", func(w http.ResponseWriter, _ *http.Request) { writeStatus(w, g.Status()) })
	mux.HandleFunc("POST /pause", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Until time.Time `json:"until"`
		}
		if err := decodeRequest(w, r, &req); err != nil {
			http.Error(w, "invalid drain request", http.StatusBadRequest)
			return
		}
		s, err := g.Pause(req.Until)
		if err != nil {
			http.Error(w, "drain lease rejected", http.StatusConflict)
			return
		}
		writeStatus(w, s)
	})
	mux.HandleFunc("POST /resume", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Lease string `json:"lease"`
		}
		if err := decodeRequest(w, r, &req); err != nil {
			http.Error(w, "invalid drain request", http.StatusBadRequest)
			return
		}
		s, err := g.Resume(req.Lease)
		if err != nil {
			http.Error(w, "drain lease rejected", http.StatusConflict)
			return
		}
		writeStatus(w, s)
	})
	return mux
}
