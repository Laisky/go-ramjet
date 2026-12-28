import * as THREE from 'three'
import atlasURL from './world-texture-atlas.webp'
import { atlasOrder, worldPixels, type World } from './world-pixels'
export { worldStyle } from './world-pixels'

let atlas: ImageBitmap | undefined
let loading: Promise<void> | undefined

/** preloadWorldTextures uses the original lossless texels, with a bounded
 * optional download. A slow or failed asset falls back to local generation. */
export function preloadWorldTextures(): Promise<void> {
  if (!loading)
    loading = (async () => {
      // Do not download a large optional asset on limited-data connections.
      const connection = (
        navigator as Navigator & {
          connection?: { saveData?: boolean; effectiveType?: string }
        }
      ).connection
      if (
        typeof createImageBitmap !== 'function' ||
        connection?.saveData ||
        /^(slow-2g|2g|3g)$/.test(connection?.effectiveType ?? '')
      )
        return
      const abort = new AbortController()
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        const decode = async () => {
          const response = await fetch(atlasURL, {
            signal: abort.signal,
            credentials: 'same-origin',
          })
          if (!response.ok) return
          const blob = await response.blob()
          if (abort.signal.aborted) return
          const bitmap = await createImageBitmap(blob)
          if (
            !abort.signal.aborted &&
            bitmap.width === 256 &&
            bitmap.height === 128 * atlasOrder.length
          )
            atlas = bitmap
          else bitmap.close()
        }
        await Promise.race([
          decode(),
          new Promise<void>((resolve) => {
            timeout = setTimeout(() => {
              abort.abort()
              resolve()
            }, 200)
          }),
        ])
      } catch {
        // WebP/decode/network unavailable; no external dependency is required.
      } finally {
        if (timeout !== undefined) clearTimeout(timeout)
        abort.abort()
      }
    })()
  return loading
}

/** worldTexture copies one exact low-resolution atlas tile or generates it locally. */
export function worldTexture(style: World) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  if (atlas) {
    ctx.drawImage(
      atlas,
      0,
      atlasOrder.indexOf(style) * 128,
      256,
      128,
      0,
      0,
      256,
      128,
    )
  } else {
    const image = ctx.createImageData(256, 128)
    image.data.set(worldPixels(style))
    ctx.putImageData(image, 0, 0)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}
