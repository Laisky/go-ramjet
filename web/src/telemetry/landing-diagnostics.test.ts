import { expect, it } from 'vitest'
import {
  setLandingRenderMode,
  recordLandingFrame,
  landingRenderDiagnostic,
} from './landing-diagnostics'
it('produces bounded render buckets only, resetting when the renderer changes', () => {
  setLandingRenderMode('2d')
  expect(landingRenderDiagnostic()).toEqual({
    renderer: '2d',
    frame_interval: 'unknown',
  })
  setLandingRenderMode('webgl2')
  for (let i = 0; i < 30; i++) recordLandingFrame(16)
  expect(landingRenderDiagnostic()).toEqual({
    renderer: 'webgl2',
    frame_interval: 'within-60hz',
  })
  for (let i = 0; i < 100; i++) recordLandingFrame(5000)
  expect(landingRenderDiagnostic()).toEqual({
    renderer: 'webgl2',
    frame_interval: 'over-budget',
  })
  setLandingRenderMode('2d')
  recordLandingFrame(1)
  expect(landingRenderDiagnostic()).toEqual({
    renderer: '2d',
    frame_interval: 'unknown',
  })
})
