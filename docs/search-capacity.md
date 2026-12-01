# Search capacity

These limits are per go-ramjet process and require no configuration or data changes.

| Cache | Entry limit | Estimated retained-byte limit | Fixed TTL |
| --- | ---: | ---: | ---: |
| Crawler search results | 256 | 8 MiB | 1 minute |
| JAV search results | 256 | 16 MiB | 1 hour |
| JAV movie details (also used by search) | 2,048 | 16 MiB | 1 hour |

The previous TTL-only cache had no entry or weight limit. The shared replacement
keeps the same TTLs and does not renew TTLs on hits. It evicts the oldest write
first when either budget is reached. An oversized result is returned to the caller
but is not cached. Expired entries are not returned; they are removed on the next
cache access or write. Explicit deletion still takes effect immediately. Search
results and cache keys are not normalized or truncated beyond existing behavior.

The byte figures estimate cache-owned payload and metadata, not process RSS or
memory used during DB queries. They include string contents and their headers,
slice/pointer storage, and an allowance for each key and cache node. Cached
slices and strings are copied to avoid retaining oversized backing allocations.
The three caches have separate budgets, including when they refer to the same
movie data.

Each process accepts up to 8 concurrent crawler misses and 4 concurrent JAV
search misses. Hits do not consume a slot. The JAV cap is for the entire miss,
including its existing 10-way document and 10-way nested actress fan-out. This
bounds work launched by these two search routes rather than reserving a share of
the MongoDB connection pool. Each route fails immediately when its own slots are
occupied, with HTTP 503 and Retry-After: 1. An overloaded request does not enter
MongoDB or trigger the handlers' backend-error logging. Other routes and callers
of movie detail do not consume a search slot. No additional request queue is used.

The opt-in BenchmarkCacheWorkingSet ran on Linux/amd64 with 64 distinct entries,
each weighted at 8 KiB, or about 0.52 MiB total. The fixture fit without eviction;
warm reads measured 164–182 ns/op with zero allocations. Admission tests show two
ordinary simultaneous requests can work independently and prove overload does
not block a cached response. These are synthetic checks, not production traffic
or MongoDB latency measurements. The default entry budgets leave 4x the fixture's
query cardinality, and the 8/4 admission limits are conservative initial limits
for the simpler crawler versus the more expensive JAV fan-out. Check real hit
rates, miss admission/rejections, eviction reasons, and Mongo latency before
raising them.

Process-local expvar map search_budget_events follows the existing metrics
convention. The fixed prefixes crawler, jav_search, and jav_movie have
capacity_eviction, expired, and oversized counters. crawler and jav_search also
have admitted and rejected counters. The map contains no queries, document
content, or variable-cardinality labels. No public debug route is added.
