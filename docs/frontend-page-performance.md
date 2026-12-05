# Frontend page performance

## Problem and reproduction

The landing, task and 404 pages never render Markdown, but the production entry
chunk's static dependency graph included shared Markdown/math styles and
packages. CV needs its own smaller renderer; an empty Chat composer does not
need the rich assistant renderer. Confirm by comparing the built manifest and
by opening each route from a fresh browser context with the fixture below.

The shared CV stylesheet also imported Google Fonts synchronously. With
external DNS blocked, Chromium could not resolve the font stylesheet and the
baseline home page never reached its heading before the 12-second test
timeout. The changed build displays both the home page and CV under the same
condition, with CV falling back to system fonts.

## Solution

- Let Vite split feature dependencies by their import graph, keeping the shared
  React vendor chunk. Defer existing assistant Markdown to an actual answer.
  Pending formatting, React renders escaped plain text instead of hiding the
  answer. The same rich renderer is used once available, and a failed import
  leaves the answer visible as plain text.
- Load CV styles with CV. Optional Google Fonts use the same families and
  `display=swap`, but no longer gate SPA bootstrap or CV content.
- Adapt the [Hugo prefetch case study](https://liudon.com/posts/hugo-blog-prefetch-practice/)
  and [Chrome's speculation guidance](https://developer.chrome.com/docs/web-platform/implementing-speculation-rules)
  to an SPA with one shared HTML document. Warm only Vite's generated
  same-origin JavaScript for eligible links from the default landing page. Wait for page load,
  then 150 ms mouse dwell or explicit keyboard focus. No viewport crawl,
  document downloads, module execution, or API calls. Skip offline, hidden,
  Save-Data and 2G clients. Allow a single fetch at a time, at most four assets
  per document, with each route's build allowlist capped at 140 KiB gzip and
  512 KiB decoded. A failure leaves ordinary navigation in control.

## Impact after merge

The same pages, native links, URLs, metadata, auth flows and API requests
remain in place. Chat model/history/settings/tool policies are unchanged; the
existing renderer handles assistant content, math and diagrams on demand. CV
owner, PDF and machine-agent paths remain unchanged. The task pages only link
to services: their downstream APIs and links are not prefetched. The old
payment page component is not registered in the SPA, and its POST endpoint is
not touched. The server-rendered CV information routes are mounted by the origin for both CV and generic hosts. They already return small HTML without SPA JavaScript and are verified separately below. API and machine-document responses are not included in the browser bundle timings.

### Reproduce the measurements

Run `corepack pnpm install --frozen-lockfile` and
`corepack pnpm build --manifest --outDir /tmp/ramjet-before` in `web` on
baseline `76a942d3`, and equivalent in this checkout with
`/tmp/ramjet-after`. With Python Playwright available, run:

```sh
python web/bench/pages.py /tmp/ramjet-before /tmp/ramjet-after \
  --chromium /path/to/chrome-headless-shell --repeat 3
python web/bench/pages.py /tmp/ramjet-before /tmp/ramjet-after \
  --chromium /path/to/chrome-headless-shell --check-offline-fonts
```

The loopback-only fixture uses Chromium 151.0.7922.34, 120 ms simulated RTT,
250,000 bytes/s downstream, 125,000 bytes/s upstream, and a new browser context
per sample. It serves gzip JS/CSS with a Last-Modified header and a local font
substitute for both builds (except for the separate unmodified offline-font
test). The byte metric is compressed same-origin JS/CSS body size at the
destination-ready marker, not total page weight. Time is navigation or click
to a visible route heading, Chat composer or CV fixture content. Click-only
and hover tests wait the same 1.3 s before clicking. This is a cold SPA
synthetic baseline, not an estimate of production Core Web Vitals, SSO,
authenticated history, inference, CDN, or mobile-browser latency.

### All SPA entry points: three paired cold runs

Each row reports the median of three fresh contexts per build. We alternated
baseline/candidate order within each pair on the same throttled loopback
fixture and used identical dependency lockfiles. These are fixture medians,
not production or mobile-device timings. All 16 medians fell by 16–42%, and every route transferred fewer compressed JS/CSS bytes.

| Site / URL | Median ready before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| default `/` | 2,330 → 1,446 ms | 365,220 → 175,224 |
| default `/cv` | 2,906 → 1,969 ms | 373,859 → 234,266 |
| default `/gptchat` | 3,314 → 1,923 ms | 550,610 → 300,920 |
| cv `/` | 2,913 → 1,932 ms | 373,859 → 234,266 |
| chat `/` | 3,334 → 1,923 ms | 550,610 → 300,920 |
| default `/not-found` | 2,303 → 1,417 ms | 365,220 → 175,224 |
| default `/tasks/unknown` | 2,316 → 1,917 ms | 366,386 → 176,376 |
| default `/tasks/arweave` | 2,314 → 1,929 ms | 366,386 → 176,376 |
| default `/tasks/auditlog` | 2,326 → 1,926 ms | 366,386 → 176,376 |
| default `/tasks/crawler` | 2,308 → 1,931 ms | 366,386 → 176,376 |
| default `/tasks/cv` | 2,313 → 1,927 ms | 366,386 → 176,376 |
| default `/tasks/elasticsearch` | 2,317 → 1,948 ms | 366,386 → 176,376 |
| default `/tasks/gitlab` | 2,310 → 1,930 ms | 366,386 → 176,376 |
| default `/tasks/gptchat` | 2,313 → 1,931 ms | 366,386 → 176,376 |
| default `/tasks/heartbeat` | 2,345 → 1,927 ms | 366,386 → 176,376 |
| default `/tasks/jav` | 2,321 → 1,926 ms | 366,386 → 176,376 |

The CV and Chat hostnames reuse the same corresponding root variant; Chat's
two public hostnames run the same UI. The 404 and unknown-task cases exercise
different fallbacks.

### Functional parity on desktop and touch layouts

The [paired audit](../web/bench/page_parity.py) compares all 16 SPA entry
points on desktop and 390-pixel touch layouts. All 32 route/layout comparisons matched.
It checks visible content, document title/description, links and form
controls, and the method, path and count of app reads. It exercises:

- All eight Home task links, featured Chat, and return navigation.
- Each task page and both not-found paths, including the Back to home action.
  Downstream task APIs are not followed.
- Chat settings open/close and composing a draft without sending it.
  Fresh per-context generated key hints are normalized, not compared as values.
- CV Markdown and PDF download, guest controls, owner editor access, and
  denial for a fixture non-owner session.

Authentication, initial account reads and PDF downloads are local synthetic
fixtures. This does not perform live SSO, inference, payments, or external
navigation. Existing frontend tests separately cover deferred rich assistant
rendering and its failure fallback.

Run the optional paired audit against the production builds:

```sh
python web/bench/page_parity.py /tmp/ramjet-before /tmp/ramjet-after \
  --chromium /path/to/chrome-headless-shell --repeat 3 --output /tmp/ramjet-audit.json
```

Use `--parity-only` or `--timing-only` to rerun one part. The audit is not
added to mandatory CI.

### Intent navigation: one comparative Chromium pass

| Click path | Baseline click / hover | Candidate click / hover | Requests before click, candidate hover |
| --- | ---: | ---: | ---: |
| `/` → `/tasks/heartbeat` | 225 / 232 ms | 210 / 47 ms | 1 |
| `/` → `/gptchat` | 1382 / 1345 ms | 815 / 96 ms | 2 |
| `/tasks/cv` → `/cv` | 1104 / 1131 ms | 992 / 968 ms | 0 |

All observed speculative requests were built same-origin JS files. No
pre-click requests were observed in the click-only controls or on the baseline.
The click timings depend on dwell, cacheability and connection conditions.
An earlier trial that warmed the standalone CV link was discarded: it issued
four requests and showed variable improvements: 993 → 982 ms in one
execution and 1,314 → 1,021 ms across three executions. The released scope
keeps CV cold-load improvements without speculation on its full-document link.

### Regression validation

- Production build and full ESLint passed on the changed tree.
- 1,270 tests passed across 127 Vitest files, plus 29 private Sentry artifact contracts.
- Added behavioral cases for hover and keyboard intent, cancellation, per-page
  limits, network and visibility checks, normal recovery on warm failures,
  optional fonts, rich assistant formatting, and plain text after a failed
  renderer import.
- Both builds were exercised with the loopback-only browser fixture. Blocking
  external fonts caused the untouched baseline landing to time out after
  12 seconds; the untouched candidate rendered landing and CV.

## Server-rendered public CV information pages

Verified the production Go/Gin discovery route registration and default
middleware with Go 1.27.4, against baseline `76a942d3` and PR head
`31431687`. The Go SSR sources are byte-identical between revisions.
No live site, proxy, CDN, auth provider, PDF service or storage was contacted.

| URL | Origin HTML bytes, before → after | Warm loopback median, before → after | Warm loopback p95, before → after |
| --- | ---: | ---: | ---: |
| `/pricing` | 554 → 554 | 75.20 → 44.20 µs | 149.81 → 157.46 µs |
| `/about` | 660 → 660 | 74.02 → 36.43 µs | 168.95 → 138.50 µs |
| `/contact` | 642 → 642 | 65.94 → 56.70 µs | 188.93 → 155.43 µs |
| `/privacy` | 992 → 992 | 71.42 → 61.57 µs | 184.14 → 211.04 µs |
| `/developer` | 948 → 948 | 66.48 → 66.11 µs | 145.22 → 161.36 µs |
| `/docs` (alias of `/developer`) | 948 → 948 | 67.58 → 63.06 µs | 148.27 → 198.72 µs |

The body SHA-256 and normalized status/headers are identical for all 60
comparisons: six URLs, CV host and generic host, identity GET, gzip/br GET,
conditional GET, HEAD, and trailing-slash GET. Dynamic Date and trace IDs
were excluded from equality. The origin returns uncompressed HTML and emits
no GET cache-control or validators here; edge caching/compression were not
tested. Each page keeps its heading, canonical URL, and links to Home,
Developer and OpenAPI, with no scripts, CSS, images, or other subresources.
The fixture verified the Home and OpenAPI targets return 200. Trailing slashes
retain their 301 destination. HEAD still takes the existing SPA fallback for
HTML Accept requests in this fixture; its placeholder index is not a claim
about production SPA HEAD response size.

Timing uses 300 serial requests per route on a reused local HTTP connection,
excluding a 10-request warmup. It includes the fixture's response read and
snapshot calculation. Both revisions have the same SSR code and response
size; the microsecond variation is fixture noise, not a performance gain or
a proven regression. At 554–992 bytes and zero subresource requests, none
justified a production change, extra speculation, or a caching-policy change.

Reproduce by copying [`web/bench/cv_ssr_parity_test.go.txt`](../web/bench/cv_ssr_parity_test.go.txt) to
`internal/tasks/cv/frontend_ssr_parity_test.go` in independent checkouts of
both SHAs, then run:

```sh
go test ./internal/tasks/cv -run '^TestCVPublicHTMLParityAudit$' -count=1 -v
```

Compare the `SSR_CONTRACT` records by host/URL/variant; the fixture drops only Date and Uber-Trace-Id.
route handlers and server middleware; the loopback transport excludes the
edge proxy and uses a synthetic fallback index solely for navigation/HEAD
qualification.

## Review regressions: task registry and deferred Chat formatting

The comparison below uses the reviewed PR revision `81caa44c`, not the
pre-optimization baseline above. Both candidates were tested as production
Vite builds against local Chromium fixtures; no inference provider was called.

| Finding | Reviewed behavior | Revised behavior |
| --- | --- | --- |
| Registry drift | A fixture added only to the task registry was a valid route but made zero warm requests after hovering its marked link. | That link warms the same static task chunk as other registered routes. The registry also drives the existing homepage order; labels, descriptions, icons, and both Chat URLs are unchanged. Unknown and otherwise ineligible links still do not warm. |
| Geometry after formatting | The fixture answer grew 1,339 px after its chunk arrived. In restored history, after a completed reply, and during regeneration, the selected anchor ended about 1,308 px below the footer. | The selected anchor remained 8 px above the footer in all three cases. Regeneration followed the active answer with the unchanged tail still below the viewport. Manual wheel mode and viewport lock kept the same scroll position on both revisions. |
| Formatting chunk fails | An aborted JS request, a missing JS chunk, and a missing required CSS preload each left subsequent answers in plain text after the network became available, with no recovery within the document. | Plain text stays readable. One status and an explicit reload action restore rich formatting for saved and new answers without resubmitting existing requests. Reload is unavailable during a stream or while transient edits, drafts, voice, or attachments are present. Persistent failures never cause automatic reloads. |

The scroll observer uses the existing anchor calculation and applies the
correction in one cancellable animation frame. It checks the scroll mode in
that frame and clamps rather than auto-follows in manual or locked mode.
The render path still imports Markdown only for an assistant answer; an empty
composer does not fetch it. The reload button does not change storage, and
there is no cache-busting retry or alternate Markdown parser.

Run both regression harnesses with the built `web/dist` (Python Playwright and
Chromium required):

```sh
python web/bench/chat_scroll_parity.py web/dist --chromium /path/to/chrome-headless-shell
python web/bench/chat_markdown_recovery.py web/dist --chromium /path/to/chrome-headless-shell
```

Use `--observe` on the scroll harness or `--demonstrate` on the recovery
harness to inspect the earlier build without enforcing the new behavior.
The frontend unit suite separately covers renderer pending/failure states,
escaped fallback, reload guards, task registry eligibility, and an observer
callback cancelled on session switch/unmount.

## Review regression: GPTChat reload safety

Compare against `f5b56bb3`. In Chromium, the harness fails the real Markdown
chunk and announces a new version, exposing both reload actions. It delays
notification of selected real IndexedDB commits without mocking inference
beyond local fixture responses. In the previous build, both actions could
reload while send/insert still had to index the new message, or after
regenerate/edit deleted the old reply but before the new one could start.
The new turn or previous reply was missing after reopening. A separate Stop
case reached an enabled reload while final commit acknowledgement was held;
the answer in that fixture was already durable, so it demonstrates premature
enablement, not loss on its own.

Both actions now share a page-local reload guard. Every operation holds its own
lease from entry through persistence and cancellation cleanup, independent of
the loading indicator. Composer and page blockers preserve existing protection
for drafts, prefill, attachments, audio, edits and settings. Debounced draft
writes retain their lease until settled and use the existing ordered writer.
A rejected operation releases its lease but is not converted to a success.
The guard changes neither storage keys/schema nor inference requests, costs,
cancellation, or the Markdown rendering policy.

The browser regression checks both actions for send, edit, regenerate, middle
insertion, Stop during final commit acknowledgement, and overlapping send and
draft writes. It checks persisted order and rich formatting after a safe
reload, with no duplicate inference requests. Unit coverage includes overlapping
work with rejection, ordered debounced draft writes, voice and attachment
guards, and the escaped plain-text fallback.

```sh
python web/bench/chat_reload_safety.py /path/to/previous/dist --baseline \
  --chromium /path/to/chrome-headless-shell
python web/bench/chat_reload_safety.py web/dist \
  --chromium /path/to/chrome-headless-shell
```

The page parity harness excludes immutable built JS fetched by route warming
from its API-read comparison; actual application reads and visible UI still
must match. In three paired cold runs against the previous PR head, home
used 175,338 → 175,335 gzipped JS/CSS bytes (median ready 1,503 → 1,421 ms)
and empty Chat on the main host used 301,559 → 302,191 bytes (+0.21%; median
1,959 → 1,950 ms). These are local fixture measurements, not production timing
claims.
