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
not touched. CV host-only routes for pricing, about, contact, privacy and
developer resources already return small server-rendered HTML without any
SPA JavaScript. They were inspected, left as-is and excluded from the browser
bundle timings, as were API and machine-document responses.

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

### All routes: one cold execution per entry point

Timings here are individual fixture runs, not percentiles; byte reductions are
the stronger and more repeatable signal.

| Site / URL | Ready before → after | Gzip bytes before → after |
| --- | ---: | ---: |
| default `/` | 2,382 → 1,529 ms | 365,220 → 175,224 |
| default `/cv` | 2,819 → 1,926 ms | 373,859 → 234,266 |
| default `/gptchat` | 3,352 → 1,956 ms | 550,610 → 300,920 |
| cv `/` | 2,848 → 1,974 ms | 373,859 → 234,266 |
| chat `/` | 3,388 → 1,955 ms | 550,610 → 300,920 |
| default `/not-found` | 2,430 → 1,463 ms | 365,220 → 175,224 |
| default `/tasks/unknown` | 2,462 → 1,923 ms | 366,386 → 176,376 |
| default `/tasks/arweave` | 3,156 → 1,936 ms | 366,386 → 176,376 |
| default `/tasks/auditlog` | 2,490 → 1,976 ms | 366,386 → 176,376 |
| default `/tasks/crawler` | 2,952 → 1,935 ms | 366,386 → 176,376 |
| default `/tasks/cv` | 2,960 → 1,930 ms | 366,386 → 176,376 |
| default `/tasks/elasticsearch` | 2,451 → 1,929 ms | 366,386 → 176,376 |
| default `/tasks/gitlab` | 2,445 → 1,933 ms | 366,386 → 176,376 |
| default `/tasks/gptchat` | 2,472 → 1,937 ms | 366,386 → 176,376 |
| default `/tasks/heartbeat` | 2,446 → 1,912 ms | 366,386 → 176,376 |
| default `/tasks/jav` | 2,494 → 1,918 ms | 366,386 → 176,376 |

The CV and Chat hostnames reuse the same corresponding root variant; Chat's
two public hostnames run the same UI. The 404 and unknown-task cases exercise
different fallbacks.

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
