# Third optimization pass (2026-12-28)

This pass targets the infrastructure 3D scene when the browser has no GPU and rasterizes on the CPU. Baselines:

- **original**: 544e996b, before any optimization
- **PR head**: 89225e3e, after passes 1 and 2

## Result

Cost of one animated frame on SwiftShader with 8 cores. Ratios are medians of paired rounds, with the lowest and highest round in parentheses. "CPU" is the CPU time of the browser's GPU process, where SwiftShader and page raster run.

| Run | Rounds | Original / PR head / pass 3 | Time vs original | CPU vs original | Time vs PR head | CPU vs PR head |
|---|---:|---:|---:|---:|---:|---:|
| Desktop, quiet machine | 5 | 162 / n/a / 16 ms | 10.9× (10.3–34.5) | 12.4× (11.6–29.2) | n/a | n/a |
| Desktop, busy machine, run 1 | 8 | 306 / 126 / 24 ms | 13.5× (10.5–21.6) | 14.9× (13.4–19.5) | 5.8× (4.0–11.6) | 6.0× (5.3–10.1) |
| Desktop, busy machine, run 2 | 5 | 452 / 246 / 23 ms | 19.7× (14.3–28.5) | 16.8× (15.6–18.4) | 9.1× (8.9–10.6) | 8.0× (7.1–8.7) |
| Mobile, busy machine, run 1 | 8 | 382 / 224 / 26 ms | 14.3× (13.6–21.3) | 16.6× (15.7–17.8) | 8.5× (6.8–11.1) | 8.5× (8.0–9.6) |
| Mobile, busy machine, run 2 | 9 | 359 / 199 / 23 ms | 16.0× (14.0–21.3) | 16.6× (15.0–17.3) | 8.4× (7.4–10.4) | 8.8× (8.4–9.4) |

**Against the original, use about 11× in time and 12× in CPU.** That is the quiet run. The busy runs show larger ratios because background load slows the original more than pass 3. All 35 rounds, quiet and busy, were above 10× in both measures.

**Against the PR head, 10× is not met.** The range is 4× to 12×, all from busy runs. In the ablation below, an empty scene still takes about half the time of a full one, so changes to the scene alone cannot reach much further.

Not claimed:

- **No real GPU was measured in this pass.** The development VM has none. On real hardware the scene draws the same content as the PR head, and pass 2 already measured about 0.3 ms of GPU time per frame there.
- **Main-thread cost fell by about 2× against the original, not 10×.** Most of the remainder is the browser's own work per animation frame.
- SwiftShader is a stand-in for CPU rasterizers. Current Chrome on Windows uses WARP instead when there is no GPU, and that was not measured.

## Cause

Passes 1 and 2 reduced draw calls and triangles, but those were not the main cost. `CSS2DRenderer` captions had no compositor layer, so moving them repainted and re-rasterized the page tiles above the canvas on every frame. Ablation, desktop, median of four complete rounds:

| Variant | Time per frame | GPU-process CPU |
|---|---:|---:|
| PR head, all WebGL draws removed | 176 ms | 875 ms |
| PR head, all WebGL draws and captions removed | 12.6 ms | 33 ms |
| Pass 3 | 29.8 ms | 126 ms |
| Pass 3, all WebGL draws removed | 15.0 ms | 40 ms |

The PR head cost about as much with an empty scene as with a full one. Nearly all of it was caption repaint.

## Changes

- `label-layer.ts` replaces `CSS2DRenderer`. Each caption owns a compositor layer, styles are written only when they change, sizes are cached, and positions snap to device pixels.
- `scene-context.ts` detects CPU rasterizers and gives them a single-sample canvas. SwiftShader divides its batch size of 128 triangles by the sample count, so 4× multisampling multiplies the work of every draw. Real GPUs keep multisampling. The renderer name is used only for this choice and is never stored or sent.
- `edge-smoothing.ts` replaces multisampling on that tier. One draw covers a thin ring around each outline, so planet surfaces keep their exact texture.
- `frame-pacer.ts` replaces the fixed 32 ms gate, which gave 30 FPS on 60, 90 and 120 Hz displays and 25 FPS on 75 and 100 Hz. Drawing every nth refresh keeps frames evenly spaced: 60 FPS at 60, 120 and 240 Hz, 72 at 144 Hz, 75 at 75 Hz, and 30 on a CPU rasterizer at 60 Hz. **Real GPUs therefore draw about twice as many frames as before.** To go back to 30 FPS, change the target in `planet-scene.tsx`.
- Routes that are not visible skip their curve math.
- Captions opt out of the global reduced-motion rule, which gives every element a 0.01 ms transition and held each caption move back until the next painted frame. `caption-check.cjs` covers this, hover captions and camera drags.

## Picture

Nine static views were compared with the PR head: overview, five close-ups, mobile, a mobile close-up and fullscreen. Captions were hidden for this comparison.

- **Real-GPU path** (renderer name masked, still rasterized by SwiftShader): zero differing pixels in all nine views.
- **CPU path** against 4× multisampling: PSNR 35.3–46.4 dB, at most 0.3% of pixels off by more than 48 of 255 levels. In every view it is closer than the same frame without smoothing.
- Captions can move by up to about one device pixel because they now snap to the pixel grid.

## Tried and not kept

- Smoothing with instanced rectangles or rings: SwiftShader runs an instanced draw as one full draw per instance. One merged draw cut the pass from about 30 to 12 ms of CPU with the same picture quality. This is probably also why the instanced texture-array prototype of pass 2 did not help in software.
- A longer FXAA search: smoother, but blurrier and further from multisampling (41.6 against 44.1 dB).
- An opaque canvas, one layer for all captions, and captions without rounded borders: no gain beyond noise.
- `WebGPURenderer`: still documented as experimental, larger, and slower on the CPU for scenes with many meshes.
- An `OffscreenCanvas` worker: moves the work to another thread but does not reduce it.

## Method

`frame-cost.mjs` measures the whole pipeline, including page raster and compositing, which timers inside the scene cannot see.

- One DevTools BeginFrame command runs exactly one frame. All variants stay open, and an idle page does no work.
- Each round takes one short window per variant, seconds apart. Reading one pixel at the end waits for queued work, so it cannot leak into the next window.
- A window is repeated when other processes used too much CPU, whatever its result. The recorded runs allowed 12% of the pinned cores. That missed load on the other cores, which can share a physical core, so the script now checks the whole machine.
- The two later runs of each kind and the quiet run use the final caption style. The first runs and the ablation predate it; it only affects reduced-motion mode, and the quiet run compared both builds directly (`measured` and `final`).
- The first round of the quiet run is an outlier (34.5×) from shader compilation. The script now runs one unmeasured window first.

Raw data: `pass3-desktop-quiet.json`, `pass3-desktop-1.json`, `pass3-desktop-2.json`, `pass3-mobile-1.json`, `pass3-mobile-2.json`, `pass3-ablation.json`.

To measure a real GPU, build both revisions, serve them on loopback and select the native backend:

```sh
SHELL_BIN=/path/to/chrome-headless-shell ANGLE=d3d11 \
  node docs/bench/landing/frame-cost.mjs result.json \
  before=http://127.0.0.1:18801/ after=http://127.0.0.1:18803/
```

Check that the `renderer` field in the result names the GPU.

## Sources

- SwiftShader: [draw loop over instances](https://github.com/google/swiftshader/blob/master/src/Vulkan/VkCommandBuffer.cpp), [batch and cluster sizes](https://github.com/google/swiftshader/blob/master/src/Device/Renderer.cpp)
- web.dev: [compositor-only properties and layer count](https://web.dev/articles/stick-to-compositor-only-properties-and-manage-layer-count)
- three.js: [CSS2DRenderer source](https://github.com/mrdoob/three.js/blob/dev/examples/jsm/renderers/CSS2DRenderer.js), [WebGPURenderer manual](https://github.com/mrdoob/three.js/blob/dev/manual/pages/webgpurenderer.html), [WebGPURenderer CPU cost report](https://discourse.threejs.org/t/webgpurenderer-2x-slower-cpu-and-5-10x-slower-first-frame-than-webglrenderer-on-many-mesh-scenes-r183-same-on-both-backends/91904)
- Chromium: [SwiftShader fallback removal](https://chromestatus.com/feature/5166674414927872)
- Apple: [frame pacing on variable refresh displays](https://developer.apple.com/videos/play/wwdc2021/10147/)

### Benchmark input boundary

The diagnostic harness accepts only named loopback HTTP(S) variants. Ablations are bounded, allowlisted URL fragment data interpreted by a fixed authored browser function, not dynamically constructed JavaScript. The fragment is removed before app initialization. The ordinary and diagnostic draw semantics remain unchanged. Run the standalone parser/draw regression with
\`node --test docs/bench/landing/frame-cost-options.test.mjs\`
and the actual local WebGL fixture with
\`node docs/bench/landing/frame-cost-browser-check.mjs\`
(setting PLAYWRIGHT_MODULE and CHROME_BIN if needed). The fixture verifies normal draws, a bounded index filter, suppressed draws, extra draws, and preservation of ordinary URL state. Neither test visits an external site. The previous paired measurements and source renderer are untouched.
