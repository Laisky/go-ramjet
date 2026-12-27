# Volatile public pulsar and independent deep-space theme

The public internet node now rapidly rotates around its own axis (8.5 radians per scene second, about 1.96 revolutions/real second). Its fixed conceptual orbital coordinate, hit target, route and trust-zone placement are identical. The original blue-white crust is turbulent and fractured, with smoothly varying magnetic beam intensity. Forty-eight deterministic ejecta profiles in four staggered burst windows create irregular bright/cooling fragments and short trails; the existing scene time drives them on the GPU in one point draw. The particle buffers never change, no new timers or fragment meshes, no screen-wide flashes, no live threat telemetry. Explicit pause, offscreen suspension and reduced motion all freeze the time.

The architecture explorer, including WebGL, CSS labels, loading, controls, detail and 2D fallback, always uses the same dark deep-space palette. The page outside the explorer still follows System/Light/Dark. Removed renderer theme prop and obsolete light-only material/shader branches. No model remount or camera reset on theme changes.

## Actual acceptance

- Real private HMR browser observed the public body spin advance >2π while its world coordinate stayed fixed; visible outward glowing fragments at close focus and overview screenshots inspected. Both explicit Light and live System preference changes preserved the same canvas DOM, camera distance, time, spin and dark map palette; paused Dark→Light canvas PNG bytes were identical. Mobile default 2D and forced reduced-motion 3D stay dark, spin/time zero. Existing actual WebGL planet/route/zone/pointer/keyboard/camera/hover and mobile checks pass.
- Scoped unit tests check fixed deterministic 48 fragment attributes, normalized directions, staggered windows, clock uniform identity, buffer version unchanged, depth-write behavior and rapid self-spin. Atlas pixels unaffected.
- No new assets, dependencies, production setting or observability changes; previous webpage animation, app themes and data remain intact.

## Performance

Exact prior head 9cd8a091ce7574c02f73c51ba86803329f86571e versus initial candidate: two interleaved native RTX and software pairs at same desktop 907×480/mobile 528×525 physical pixels. One extra point draw (42→43), unchanged 6,444 triangles. Native capped desktop GPU p50 .327/.330→.330/.330ms, uncapped .324/.330→.330/.330ms. Mobile uncapped .278/.278→.276/.280ms. Native cadence unchanged ~30 capped/~60 uncapped; software noisy (one mobile candidate 6.39fps), retain complete raw files rather than claiming a universal improvement.

After deleting the unused light shader branches, **exact final** native single paired desktop/mobile run again confirmed 43 calls, 6,444 triangles, ~30 capped/~60 uncapped FPS. Desktop GPU p50 capped .466→.322ms, uncapped .327→.779ms (variable sub-ms driver/queue timing; p95 1.164→1.561ms). Mobile capped .275→.276ms, uncapped .294→.276ms (p95 2.55→1.114ms). Exact final SwiftShader fixed-pixel desktop uncapped FPS 10.19→10.41; mobile 9.95→9.93. No broad cadence regression established; timings remain variable and no additional speedup claim.

Reproducible actual HMR regression: `neutron-volatile-check.cjs`. Static benchmarks use same `instrument-render.py` (now compatible with fixed theme), `render-benchmark.cjs`, `render-benchmark-cdp.cjs`. Raw `volatile-native.json`, `volatile-sw-*.json` are initial candidate; `volatile-final-native.json`, `volatile-final-sw-*.json` exact dark-only candidate. No production deployment.
