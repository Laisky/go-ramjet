# Second optimization pass (2026-12-27)

This is a follow-up to the prior 42554ad result in the same draft #138. The true original baseline is 544e996bf84c0301051dbdc7215b7d34ec807959. This pass does not change deployment/routing, Sentry sampling, native tracing or the user-approved art/interaction.

## Changes retained

- Make the original 16 procedural planet textures available in one deterministic lossless WebP atlas (494,776 bytes, SHA256 40e7f10480385b8ac479186b877e11b41d1c66bd6337dc1765e8092544234061). Regenerate with `node --experimental-strip-types web/bench/generate-world-textures.mjs` from the repository root; ffmpeg/libwebp is a developer-only regeneration tool. The script independently decodes the result and verifies all RGBA bytes. The original algorithm remains the runtime fallback, with shared Float64 noise fields cached only when needed.
- Defer the 3D module and optional atlas until nearing the infrastructure viewport or explicit 3D selection. Stable loading placeholder matches the scene height. Save-Data and slow connections skip the optional image; a 200ms abortable deadline and bitmap-decoding fallback handle slow/corrupt/unavailable assets. No connection/GPU fingerprints are transmitted.
- Completely suspend the two independent RAF loops while offscreen or document-hidden. The 3D scene retains a 250ms rectangle check **only while offscreen** to recover stale IntersectionObserver reports on mobile; no hidden-tab timer. Reset the elapsed-time accumulator on resume and preserve explicit pause, hover keeps revolution, selection and all camera controls.
- The header's organic filaments now use one instanced GPU draw (21×78 segments desktop, same art formula, screen-space antialias coverage) plus the original Canvas2D pointer and category overlay. Major-performance-caveat unsupported WebGL2 paths and actual context loss fall back to the original Canvas2D field. Preserve DPR, line palette/theme, animation cadence and reduced motion. The shader has no remote assets, no readback in production, and stable uniforms are only refreshed when changed.

## Exact measurements

All times below are actual Chromium tests with the same physical viewport/DPR, same scene and art, no telemetry or resolution reduction. Hardware: isolated native Windows RTX 3060 D3D11 ANGLE. Software: Dev VM SwiftShader Vulkan, not a physical GPU. Raw JSON is retained in this directory.

| Case | Exact previous 42554ad | Final candidate | Interpretation |
|---|---:|---:|---|
| World texture CPU preparation, median of 3 fresh runs | 511.3 ms | 4.5 ms | 113.6× faster; 16 exact original tile hashes |
| Texture preparation including optional asset fetch/decode, median of 3 fresh runs | 511.3 ms | 67.9 ms | 7.53×; asset optional, bounded fallback |
| Wall first texture ready (navigation + scroll), median | 2551.5 ms | 1848.8 ms | 1.38×; includes bundle/browser setup |
| Offscreen RAF callbacks over ~2.5s, actual entrypoint | 268 / 302 | 0 / 0 | eliminated; ~4/s bounded scene visibility probes only |
| Native hero desktop CPU p50, interleaved two pairs | 1.3/1.5 ms | .2/.3 ms | 5.6× median; identical 80 draws/4s |
| Native hero mobile CPU p50, interleaved two pairs | .9/.9 ms | .1/.1 ms | 9×; identical 80 draws/4s, timer precision limits |
| Native uncapped 3D desktop GPU query p50, interleaved two pairs | 3.125/3.478 ms | .370/.374 ms | 8.88× median **elapsed query**, not physical shader work |
| Native uncapped 3D desktop GPU query p95 | 5.574/5.275 ms | .458/1.903 ms | 4.59× median; scheduling variance |
| Native uncapped 3D mobile GPU query p50 | .323/.327 ms | .322/.330 ms | unchanged |
| Native capped full 3D overview | ~.37 ms, ~30 FPS | ~.37 ms, ~30 FPS | unchanged; native uncapped ~60 FPS on both |
| SwiftShader desktop uncapped FPS, median | 9.97 | 9.53 | modestly lower in noisy software environment; no gain claimed |
| SwiftShader mobile uncapped FPS, median | 10.75 | 10.76 | unchanged |

Desktop uncapped native GPU time uses asynchronous WebGL2 timer queries; no forced synchronization. Identical scene geometry (41 calls, 6,404 triangles) means the desktop query gain likely involves changed concurrent hero/RAF/compositor/driver scheduling, not 8.88× less geometry or fragment work. This is an observation, not proven causal attribution. Capped timing and mobile corroborate that the original frame budget was not saturated. Display remains ~60 Hz; a 10× end-to-end FPS or universal per-frame GPU speedup is **not** claimed. Texture CPU and eliminated offscreen callbacks are meaningful scoped gains beyond 10×. Software tests show modest variation rather than another 10× interactive FPS gain.

## Experiments and diagnostic controls not retained

- A real WebGL2 texture-array prototype batched the 15 individually textured non-Sun bodies into four instanced sphere geometry groups preserving the original low/high LOD, surface and highlight. Calls fell from 41 to 28, triangles remained 6,404. Native uncapped desktop p50 was essentially unchanged (~3.19→3.22ms), mobile uncapped p50 .314→.379ms (slower); software desktop uncapped 11.07→9.96 FPS, mobile 10.64→7.97. Rejected despite the draw-call count. The actual measured prototype patch is provided for audit, not deployed.
- Shared procedural noise fields alone reduced texture CPU median ~505.8→267.4ms, exact hashes. Lossless PNG prototype reduced CPU+local request/decode ~12–15× but was ~649 KB; final smaller WebP + strict decode deadline uses the exact measurements above rather than extrapolating PNG.
- SwiftShader fixed-resolution ablations: full scene ~11 FPS; all geometry hidden only ~16.5 FPS despite zero calls and GPU query p50 ~.005ms (software compositing/driver/pacing ceiling). Removing bodies ~13.2 FPS; removing AA ~13 FPS (not retained). Native capped p50 normal .362–.368ms, Sun removed .359–.360, belts .337–.340, wind .316–.319, non-Sun bodies .299–.301, shuttles .357–.358, disabled AA .266ms (not retained). Uncapped individual visibility ablations remain ~2.87–3.37ms median/~5.36–5.76 p95 and ~60 FPS; p95 varies between passes. No individual dramatic expensive layer; no fidelity cuts.
- The GPU hero prototype rendered same procedural line shape in actual screenshots; desktop SwiftShader CPU p50 1.7/2.8→.6/.7ms, mobile 1.3/1.4→.2/.2ms, but software draw cadence was noisy. Native hardware benefit confirmed; final path opts out for major-performance-caveat contexts rather than forcing software GPU.

## Reproducibility and acceptance

Use disposable worktrees and never publish instrumented code. `instrument-render.py` times same scene update, renderer submission and CSS labels plus async GPU timings. `instrument-landing-startup.py` measures hero callbacks and per-world CPU generation/copy, and hashes original pixel bytes; `texture-startup-benchmark.cjs` compares repeated same-browser navigation/scroll. `instrument-ablation.py` is diagnostic-only and intentionally changes visible geometry/AA, never an accepted visual optimization. Run same native `render-benchmark-cdp.cjs` with isolated browser, BASELINE_URL and CANDIDATE_URL loopback; recorded raw files distinguish prototype/current/final and device. Benchmark-only query and data do not become public diagnostics. `texture-browser-check.cjs` tests 16 exact pixel readbacks through real browser atlas, normal mobile, delayed/failed resource and Save-Data, and saves screenshots; `idle-raf-check.cjs` asserts offscreen freeze, zero callbacks, resume and pause; `deferred-scene-check.cjs` asserts no context/atlas before viewport, one request when needed and stable placeholder dimensions. Existing stale-mobile-observer regression remains. Actual HMR browser tests verify day/night, shared System/Light/Dark and live OS, closer Earth/moon focus, zoom, moving pointer/orbit paths, zone/route selection, mobile 2D and reduced-motion. Actual isolated RTX browser context-loss simulation demonstrates original Canvas2D fallback and working category/reduced-motion controls. All 16 pixel hashes are from exact original procedural source; regenerate/check assets independently.

### Research sources

- Chrome's [Rendering scenes with thousands of different objects](https://developer.chrome.com/docs/modern-web-guidance/guides/performance/large-scene-rendering): bundles, indirect draws and GPU culling matter for substantial command counts; preserve fallback. This scene's 41 calls after first pass made speculative WebGPU bundle migration much less compelling than verified startup/visibility/hero improvements.
- [Three.js BatchedMesh](https://threejs.org/docs/pages/BatchedMesh), [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh), [WebGPURenderer](https://threejs.org/manual/pages/webgpurenderer), [DataArrayTexture](https://threejs.org/docs/pages/DataArrayTexture): shared geometry/materials/texture layers and WebGPU backend fallback; actual array-batched prototype rejected after native/software results.
- [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices): batch draws, minimize per-frame state calls/CPU uploads, non-blocking GPU timing, avoid sync pixel reads in production. Test pixel checksums are isolated browser qualification only.
- [WebGPU specification](https://gpuweb.github.io/gpuweb/): render bundle/indirect and timestamp mechanisms require compatible renderer and engine; no wholesale WebGPU rewrite on unproven benefit.

No public release, merge, infrastructure change, telemetry events or external paid service. Existing private HMR only.


## Direct original baseline 544e996b vs exact final, 2 interleaved native rounds

All 16 desktop/mobile capped/uncapped cases completed under the identical current native Chrome/RTX harness, viewport/DPR, flags and 4.5s measurement window. Raw `pass2-original-v-final-native.json` contains all samples/metrics. No cross-run multiplication.

| Direct comparison (median of per-run medians) | Original | Final |
|---|---:|---:|
| Desktop uncapped GPU query p50 | 3.0755ms (3.001, 3.150) | .372ms (.367, .377), 8.27× |
| Desktop uncapped GPU query p95 | 5.4575ms (4.297, 6.618) | 1.587ms (.387, 2.787), 3.44× |
| Desktop uncapped CPU p50 | 2.3ms (1.6, 3.0) | 1.0ms (.7, 1.3), 2.3× |
| Mobile uncapped GPU p50 | 1.837/.492ms | .34/.317ms, variable |
| Draw calls / triangles | 89 / 40,132 | 41 / 6,404 |
| Native uncapped actual display cadence | ~60 FPS | ~60 FPS |

Exact final full frontend test suite: 133 files, 1,336 passed; lint and normal TypeScript/Vite build passed. Existing Sentry/tracing integration unchanged.

## Targeted procedural solar wind follow-up

The 44 original line segments use immutable direction/phase/speed/endpoint attributes and one GPU time uniform. The original radial length/decay and theme blending are evaluated in the vertex shader; no per-frame position/color buffer uploads. Actual frozen time-zero desktop screenshots (dark/light) with identical physical pixels had mean absolute RGBA channel differences 0.000163/0.000258 across 1,745,068 channels; only 18/24 channels differed by more than two byte levels, and no shader error. Both the original and new animation use identical conceptual radial wind.

Two native interleaved runs vs known-good 7c61: desktop capped GPU p50 .368/.374→.322/.325ms; uncapped .368/.371→.318/.327ms (~14.6% median improvement). Mobile capped .314/.322→.268/.276ms, uncapped .316/.333→.324/.274ms (improved median, variable p95). Software uncapped desktop median 8.85→8.855 FPS and mobile 9.42→10.185 FPS; capped measurements noisy, including mobile slowdown in one run. No shader geometry/count reductions and same ~60 native FPS.

A **new direct** original 544e996b vs wind candidate comparison, all 16 native cases with same harness and physical pixels: desktop uncapped GPU p50 3.084/2.929→.324/.325ms (9.26× median), p95 6.242/6.212→1.679/.357ms (~6.12× median), CPU p50 2.7→.95ms (~2.84×). Original mobile capped GPU p50 1.321/1.430→.271/.275ms (~5× median). Native display cadence remains ~60 FPS. This is not a claim of 10× overall rendering or FPS. The actual 88 endpoints/no buffer version increments/theme behavioral test is part of the regression suite.
