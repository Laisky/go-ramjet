package searchbudget

import (
	"strconv"
	"testing"
	"time"
)

func TestCacheEntryBudget(t *testing.T) {
	c := NewCache[string]("test_entries", 2, 1<<20, time.Minute)
	c.Store("a", "one", 3)
	c.Store("b", "two", 3)
	if got, ok := c.Load("a"); !ok || got != "one" {
		t.Fatalf("normal hit = %q, %v", got, ok)
	}
	c.Store("c", "three", 5)
	if _, ok := c.Load("a"); ok {
		t.Fatal("oldest write survived entry budget eviction")
	}
	for _, key := range []string{"b", "c"} {
		if _, ok := c.Load(key); !ok {
			t.Fatalf("unrelated entry %s was evicted", key)
		}
	}
}

func TestCacheWeightAndOversized(t *testing.T) {
	c := NewCache[string]("test_weight", 10, 600, time.Minute)
	c.Store("a", "a", 120)
	c.Store("b", "b", 120)
	if _, ok := c.Load("a"); ok {
		t.Fatal("weight budget did not evict oldest entry")
	}
	c.StoreCopy("heavy", "heavy", 601, func(string) string {
		t.Fatal("oversized value was copied")
		return ""
	})
	if _, ok := c.Load("heavy"); ok {
		t.Fatal("oversized value was retained")
	}
	if got, ok := c.Load("b"); !ok || got != "b" {
		t.Fatal("oversized insert affected a healthy entry")
	}
}

func TestCacheExpiryOverwriteAndDelete(t *testing.T) {
	c := NewCache[[]string]("test_expiration", 20, 1<<20, time.Minute)
	now := time.Unix(0, 0)
	c.now = func() time.Time { return now }
	c.Store("a", nil, 0)
	c.Store("b", []string{"old"}, 19)
	now = now.Add(time.Minute / 2)
	if got, ok := c.Load("a"); !ok || got != nil {
		t.Fatalf("nil result should be cached: %v, %v", got, ok)
	}
	c.Store("b", []string{"new"}, 19)
	now = now.Add(time.Minute / 2)
	if _, ok := c.Load("a"); ok {
		t.Fatal("read extended fixed TTL")
	}
	if got, ok := c.Load("b"); !ok || len(got) != 1 || got[0] != "new" {
		t.Fatalf("overwrite failed: %v, %v", got, ok)
	}
	c.Delete("b")
	if _, ok := c.Load("b"); ok {
		t.Fatal("delete failed")
	}
	if c.weight != 0 {
		t.Fatalf("expired/deleted weight not reclaimed: %d", c.weight)
	}
}

func TestGateFailsFastAndRecovers(t *testing.T) {
	g := NewGate("test_gate", 2)
	entered, release, done := make(chan bool, 2), make(chan struct{}), make(chan struct{}, 2)
	for range 2 {
		go func() {
			ok := g.Try()
			entered <- ok
			<-release
			if ok {
				g.Release()
			}
			done <- struct{}{}
		}()
	}
	first, second := <-entered, <-entered
	if !first || !second {
		close(release)
		t.Fatal("ordinary concurrent searches did not both enter")
	}
	if g.Try() {
		t.Fatal("overload was admitted")
	}
	close(release)
	<-done
	<-done
	if !g.Try() {
		t.Fatal("gate did not recover after work completed")
	}
	g.Release()
}

// BenchmarkCacheWorkingSet exercises a fixture of 64 distinct search terms with
// 8 KiB result estimates, then repeated reads. It is not a production load test.
func BenchmarkCacheWorkingSet(b *testing.B) {
	c := NewCache[string]("bench_working_set", 256, 8<<20, time.Minute)
	var keys [64]string
	for i := range keys {
		keys[i] = strconv.Itoa(i)
		c.Store(keys[i], "result", 8<<10)
	}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, ok := c.Load(keys[i%len(keys)]); !ok {
			b.Fatal("fixture working set unexpectedly evicted")
		}
	}
}
