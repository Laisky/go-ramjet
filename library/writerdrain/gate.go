// Package writerdrain coordinates bounded operator-only write quiescence.
package writerdrain

import (
	"errors"
	"sync"
	"time"

	"github.com/google/uuid"
)

const MaxPause = 2 * time.Hour

// Status contains operational counts only. Process and lease IDs let an
// operator detect restart, expiry or intervention during a migration.
type Status struct {
	Process        string    `json:"process"`
	Lease          string    `json:"lease,omitempty"`
	Until          time.Time `json:"until,omitempty"`
	Paused         bool      `json:"paused"`
	ActiveRequests int       `json:"active_requests"`
	ActiveWrites   int       `json:"active_writes"`
	FailedWrites   uint64    `json:"failed_writes"`
}

// Gate locks request admission and detached write registration together. A
// pause rejects new requests but never cancels or loses already admitted work.
type Gate struct {
	mu       sync.Mutex
	now      func() time.Time
	process  string
	lease    string
	until    time.Time
	requests int
	writes   int
	failures uint64
}

func New() *Gate { return &Gate{now: time.Now, process: uuid.NewString()} }

func (g *Gate) statusLocked() Status {
	if g.lease != "" && !g.now().Before(g.until) {
		g.lease = ""
		g.until = time.Time{}
	}
	return Status{Process: g.process, Lease: g.lease, Until: g.until, Paused: g.lease != "",
		ActiveRequests: g.requests, ActiveWrites: g.writes, FailedWrites: g.failures}
}

func (g *Gate) Status() Status {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.statusLocked()
}

// Pause closes admission, but does not wait or cancel existing requests.
func (g *Gate) Pause(until time.Time) (Status, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	s := g.statusLocked()
	now := g.now()
	if s.Paused || !until.After(now) || until.Sub(now) > MaxPause {
		return s, errors.New("invalid or overlapping drain lease")
	}
	g.lease = uuid.NewString()
	g.until = until
	return g.statusLocked(), nil
}

// Resume requires the matching lease. A stale operator cannot reopen a newer gate.
func (g *Gate) Resume(lease string) (Status, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	s := g.statusLocked()
	if !s.Paused || lease != s.Lease {
		return s, errors.New("drain lease no longer matches")
	}
	g.lease = ""
	g.until = time.Time{}
	return g.statusLocked(), nil
}

// RecordFailure counts a persistence failure without recording its content.
// Existing fail-open request semantics are unchanged; operators must not
// claim a lossless drain if this counter changes during quiescence.
func (g *Gate) RecordFailure() {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.failures++
}

// Lease represents one admitted request, even if its write is detached.
type Lease struct {
	g    *Gate
	done bool // guarded by g.mu
}

func (g *Gate) Admit() (*Lease, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.statusLocked().Paused {
		return nil, false
	}
	g.requests++
	return &Lease{g: g}, true
}

// Done releases the request; any already registered write is tracked separately.
func (l *Lease) Done() {
	g := l.g
	g.mu.Lock()
	defer g.mu.Unlock()
	if !l.done {
		l.done = true
		g.requests--
	}
}

// Go registers the detached write synchronously before spawning it. It is
// legal after Pause if the request was already admitted, never after Done.
func (l *Lease) Go(fn func()) {
	g := l.g
	g.mu.Lock()
	if l.done {
		g.mu.Unlock()
		panic("writer registered after request release")
	}
	g.writes++
	g.mu.Unlock()
	go func() {
		defer func() { g.mu.Lock(); g.writes--; g.mu.Unlock() }()
		fn()
	}()
}
