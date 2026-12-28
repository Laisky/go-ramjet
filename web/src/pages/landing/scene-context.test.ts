import { afterEach, expect, it, vi } from 'vitest'
import { sceneContext } from './scene-context'

/** fakeContexts makes canvases return WebGL2 contexts that report renderer. */
function fakeContexts(
  renderer: string | null,
  refuse: (attributes: WebGLContextAttributes) => boolean = () => false,
) {
  const requests: WebGLContextAttributes[] = []
  const loseContext = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
    _kind: string,
    attributes: WebGLContextAttributes,
  ) => {
    requests.push(attributes)
    if (renderer === null || refuse(attributes)) return null
    return {
      RENDERER: 1,
      getParameter: () => renderer,
      getExtension: (name: string) =>
        name === 'WEBGL_lose_context' ? { loseContext } : null,
    }
  }) as unknown as HTMLCanvasElement['getContext'])
  return { requests, loseContext }
}
afterEach(() => vi.restoreAllMocks())

it('keeps multisampling on a real GPU and creates only one context', () => {
  const { requests, loseContext } = fakeContexts(
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)',
  )
  expect(sceneContext()?.tier).toBe('hardware')
  expect(requests.map(({ antialias }) => antialias)).toEqual([true])
  expect(loseContext).not.toHaveBeenCalled()
})

it.each([
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))',
  'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)',
  'Mesa llvmpipe (LLVM 20.1.2, 256 bits)',
])('uses a single-sample canvas on %s and frees the probe', (renderer) => {
  const { requests, loseContext } = fakeContexts(renderer)
  expect(sceneContext()?.tier).toBe('software')
  expect(requests.map(({ antialias }) => antialias)).toEqual([true, false])
  expect(loseContext).toHaveBeenCalledOnce()
})

it('uses the CPU tier when the browser refuses a performance caveat', () => {
  fakeContexts('unknown', (a) => a.failIfMajorPerformanceCaveat === true)
  expect(sceneContext()?.tier).toBe('software')
})

it('returns null without WebGL2, so the page falls back to 2D', () => {
  fakeContexts(null)
  expect(sceneContext()).toBeNull()
})
