import { describe, expect, it } from 'vitest'
import { framePacer } from './frame-pacer'

/** simulate runs one second of display refreshes and returns the drawn times. */
function simulate(refreshHz: number, target: number, jitter = 0) {
  const due = framePacer(target)
  const drawn: number[] = []
  // Two warm-up seconds let the refresh estimate settle.
  for (let i = 1; i <= refreshHz * 3; i++) {
    const now = 1000 + (i * 1000) / refreshHz + (i % 2 ? jitter : -jitter)
    if (due(now) && i > refreshHz * 2) drawn.push(now)
  }
  return drawn
}

describe('framePacer', () => {
  it.each([
    [60, 60],
    [75, 75],
    [90, 90],
    [120, 60],
    [144, 72],
    [240, 60],
  ])('draws a %i Hz display at an even %i FPS', (refresh, expected) => {
    const drawn = simulate(refresh, 1000 / 60)
    expect(Math.abs(drawn.length - expected)).toBeLessThanOrEqual(1)
    const gaps = drawn.slice(1).map((time, i) => time - drawn[i])
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.01)
  })

  it('halves a 60 Hz display for the CPU tier despite timestamp jitter', () => {
    const drawn = simulate(60, 1000 / 30, 0.4)
    expect(Math.abs(drawn.length - 30)).toBeLessThanOrEqual(1)
  })

  it('draws every refresh when the display is slower than the target', () => {
    expect(simulate(20, 1000 / 30).length).toBeGreaterThanOrEqual(19)
  })

  it('skips no frame after one early callback', () => {
    const due = framePacer(1000 / 60)
    let now = 1000
    for (let i = 0; i < 120; i++) due((now += 1000 / 60))
    due((now += 5))
    let drawn = 0
    for (let i = 0; i < 20; i++) if (due((now += 1000 / 60))) drawn++
    expect(drawn).toBe(20)
  })

  it('keeps its refresh estimate across a suspended tab', () => {
    const due = framePacer(1000 / 60)
    let now = 1000
    for (let i = 0; i < 240; i++) due((now += 1000 / 120))
    now += 60_000
    let drawn = 0
    for (let i = 0; i < 120; i++) if (due((now += 1000 / 120))) drawn++
    expect(Math.abs(drawn - 60)).toBeLessThanOrEqual(1)
  })
})
