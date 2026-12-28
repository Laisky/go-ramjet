/** RenderTier separates real GPUs from CPU rasterizers such as WARP or SwiftShader. */
export type RenderTier = 'hardware' | 'software'

const cpuRasterizer =
  /swiftshader|llvmpipe|softpipe|basic render|software rasterizer/i

/** rendererName reads the driver name; browsers expose it through one of two parameters. */
function rendererName(context: WebGL2RenderingContext): string {
  const debug = context.getExtension('WEBGL_debug_renderer_info')
  return String(
    context.getParameter(
      debug ? debug.UNMASKED_RENDERER_WEBGL : context.RENDERER,
    ),
  )
}

/** sceneContext creates a canvas with a WebGL2 context and reports which tier
 * backs it, or null when the browser cannot provide WebGL2.
 *
 * Multisampling is nearly free on a GPU, but a CPU rasterizer pays for all four
 * samples in every draw. That tier gets a single-sample canvas, and
 * edge-smoothing.ts smooths only the edges. Browsers do not reliably refuse a CPU
 * rasterizer through failIfMajorPerformanceCaveat, so the name is checked too. The
 * name is used only for this choice and is never stored or sent. */
export function sceneContext(): {
  canvas: HTMLCanvasElement
  context: WebGL2RenderingContext
  tier: RenderTier
} | null {
  const shared: WebGLContextAttributes = {
    alpha: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  }
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('webgl2', {
    ...shared,
    antialias: true,
    failIfMajorPerformanceCaveat: true,
  })
  if (context && !cpuRasterizer.test(rendererName(context)))
    return { canvas, context, tier: 'hardware' }
  // Sample count is fixed at creation, so the CPU tier needs a new canvas.
  context?.getExtension('WEBGL_lose_context')?.loseContext()
  const plain = document.createElement('canvas')
  const fallback = plain.getContext('webgl2', { ...shared, antialias: false })
  return fallback
    ? { canvas: plain, context: fallback, tier: 'software' }
    : null
}
