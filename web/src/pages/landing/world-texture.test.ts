import { afterEach, describe, expect, it, vi } from 'vitest'
import { atlasOrder, worldPixels } from './world-pixels'

const fnv = (data: Uint8ClampedArray) => {
  let hash = 2166136261
  for (const b of data) hash = Math.imul(hash ^ b, 16777619)
  return hash >>> 0
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.resetModules()
})

describe('lossless planet textures', () => {
  it('retains the original byte-level surface art for every original world', () => {
    expect(atlasOrder.map((world) => fnv(worldPixels(world)))).toEqual([
      2959733822, 1193902504, 1820797128, 1360012833, 1213488131, 687285238,
      2368980261, 1396575306, 253296945, 1204460823, 3662775559, 2924200697,
      3198754366, 2615172657, 2949492327, 2755861374,
    ])
  })

  const context = () => {
    const drawImage = vi.fn(),
      putImageData = vi.fn()
    const createImageData = (w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage,
      putImageData,
      createImageData,
    } as unknown as CanvasRenderingContext2D)
    return { drawImage, putImageData }
  }

  it('loads one optional atlas and copies the exact correct world tile', async () => {
    const ctx = context()
    const image = { width: 256, height: 2048, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image))
    const request = vi
      .fn()
      .mockResolvedValue({ ok: true, blob: async () => new Blob() })
    vi.stubGlobal('fetch', request)
    const m = await import('./world-texture')
    await Promise.all([m.preloadWorldTextures(), m.preloadWorldTextures()])
    m.worldTexture('Earth')
    expect(request).toHaveBeenCalledTimes(1)
    expect(ctx.drawImage).toHaveBeenCalledWith(
      image,
      0,
      384,
      256,
      128,
      0,
      0,
      256,
      128,
    )
    expect(ctx.putImageData).not.toHaveBeenCalled()
  })

  it('falls back to exact deterministic texture on timeout, ignoring a late image', async () => {
    const ctx = context()
    vi.useFakeTimers()
    const image = { width: 256, height: 2048, close: vi.fn() }
    let complete!: (image: typeof image) => void
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(
        () =>
          new Promise<typeof image>((r) => {
            complete = r
          }),
      ),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob() }),
    )
    const m = await import('./world-texture')
    const pending = m.preloadWorldTextures()
    await vi.advanceTimersByTimeAsync(200)
    await pending
    complete(image)
    await Promise.resolve()
    await Promise.resolve()
    m.worldTexture('Earth')
    expect(image.close).toHaveBeenCalledTimes(1)
    expect(ctx.drawImage).not.toHaveBeenCalled()
    expect(fnv(ctx.putImageData.mock.calls[0][0].data)).toBe(1360012833)
  })

  it('does not request a texture when decode support is missing', async () => {
    const ctx = context()
    vi.stubGlobal('createImageBitmap', undefined)
    const request = vi.fn()
    vi.stubGlobal('fetch', request)
    const m = await import('./world-texture')
    await m.preloadWorldTextures()
    m.worldTexture('Earth')
    expect(request).not.toHaveBeenCalled()
    expect(fnv(ctx.putImageData.mock.calls[0][0].data)).toBe(1360012833)
  })
})
