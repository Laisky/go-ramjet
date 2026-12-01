// Package searchbudget bounds retained search data and concurrently admitted work.
package searchbudget

import (
	"container/list"
	"errors"
	"expvar"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// ErrBusy means a cache miss was rejected before starting backend work.
var ErrBusy = errors.New("search capacity exhausted")

var events = expvar.NewMap("search_budget_events")

// RejectHTTP reports intentional overload without logging it as a backend error.
func RejectHTTP(ctx *gin.Context, errorField string) {
	ctx.Header("Retry-After", "1")
	ctx.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{errorField: ErrBusy.Error()})
}

// Gate is a fail-fast concurrency bound with no waiting queue.
type Gate struct {
	slots chan struct{}
	name  string
}

// NewGate makes a gate with a maximum of limit active searches.
func NewGate(name string, limit int) *Gate {
	return &Gate{slots: make(chan struct{}, limit), name: name}
}

// Try admits one search. Call Release only after a successful admission.
func (g *Gate) Try() bool {
	select {
	case g.slots <- struct{}{}:
		events.Add(g.name+"_admitted", 1)
		return true
	default:
		events.Add(g.name+"_rejected", 1)
		return false
	}
}

// Release frees one slot.
func (g *Gate) Release() { <-g.slots }

type entry[V any] struct {
	key     string
	value   V
	weight  int
	expires time.Time
}

// Cache retains at most maxEntries and maxWeight estimated bytes. It evicts
// oldest writes first; reads never extend TTL. Values must be treated as immutable.
type Cache[V any] struct {
	mu                            sync.Mutex
	items                         map[string]*list.Element
	order                         list.List
	name                          string
	maxEntries, maxWeight, weight int
	ttl                           time.Duration
	now                           func() time.Time
}

// NewCache returns an empty fixed-TTL cache. It needs no background goroutine.
func NewCache[V any](name string, maxEntries, maxWeight int, ttl time.Duration) *Cache[V] {
	return &Cache[V]{items: make(map[string]*list.Element), name: name, maxEntries: maxEntries, maxWeight: maxWeight, ttl: ttl, now: time.Now}
}

func (c *Cache[V]) remove(el *list.Element, reason string) {
	item := el.Value.(entry[V])
	delete(c.items, item.key)
	c.order.Remove(el)
	c.weight -= item.weight
	if reason != "" {
		events.Add(c.name+"_"+reason, 1)
	}
}

func (c *Cache[V]) expire(now time.Time) {
	for el := c.order.Front(); el != nil; el = c.order.Front() {
		if now.Before(el.Value.(entry[V]).expires) {
			return
		}
		c.remove(el, "expired")
	}
}

// Load returns a cached value only while its original TTL is valid.
func (c *Cache[V]) Load(key string) (value V, ok bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.expire(c.now())
	if el := c.items[key]; el != nil {
		return el.Value.(entry[V]).value, true
	}
	return value, false
}

// Store adds a value with the supplied byte estimate. A separate fixed allowance
// covers the key and bookkeeping overhead. Oversized values are not retained.
func (c *Cache[V]) Store(key string, value V, valueWeight int) {
	c.StoreCopy(key, value, valueWeight, nil)
}

// StoreCopy retains an owned copy when clone is non-nil. Oversized values do
// not invoke clone. clone must not block or access this cache.
func (c *Cache[V]) StoreCopy(key string, value V, valueWeight int, clone func(V) V) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	c.expire(now)
	if el := c.items[key]; el != nil {
		c.remove(el, "")
	}
	overhead := 192 + len(key)
	if c.maxEntries <= 0 || valueWeight < 0 || valueWeight > c.maxWeight-overhead {
		events.Add(c.name+"_oversized", 1)
		return
	}
	weight := overhead + valueWeight
	for len(c.items) >= c.maxEntries || c.weight > c.maxWeight-weight {
		c.remove(c.order.Front(), "capacity_eviction")
	}
	key = strings.Clone(key)
	if clone != nil {
		value = clone(value)
	}
	c.items[key] = c.order.PushBack(entry[V]{key: key, value: value, weight: weight, expires: now.Add(c.ttl)})
	c.weight += weight
}

// Delete invalidates a key immediately.
func (c *Cache[V]) Delete(key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el := c.items[key]; el != nil {
		c.remove(el, "")
	}
}
