/**
 * Local, bounded render diagnostic. No timers, network, identifiers or scene data.
 * The browser error sanitizer reads the bucket only if an error is reported.
 */
let mode: '2d' | 'webgl2' | 'uninitialized' = 'uninitialized'
let mean = 0
let samples = 0

export function setLandingRenderMode(value: '2d' | 'webgl2') {
  if (mode === value) return
  mode = value
  mean = 0
  samples = 0
}
export function recordLandingFrame(intervalMs: number) {
  if (mode !== 'webgl2' || !Number.isFinite(intervalMs) || intervalMs <= 0)
    return
  const bounded = Math.min(120, intervalMs)
  mean = samples ? mean * 0.9 + bounded * 0.1 : bounded
  samples = Math.min(30, samples + 1)
}
export function landingRenderDiagnostic() {
  return {
    renderer: mode,
    frame_interval:
      samples < 8
        ? 'unknown'
        : mean <= 17
          ? 'within-60hz'
          : mean <= 34
            ? 'within-30hz'
            : 'over-budget',
  }
}
