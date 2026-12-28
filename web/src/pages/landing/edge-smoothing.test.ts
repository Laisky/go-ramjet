import * as THREE from 'three'
import { expect, it, vi } from 'vitest'
import { edgeSmoothing, type Smoothed } from './edge-smoothing'

/** setup returns a fake renderer that captures the rings of each pass as
 * [view x, view y, view z, outer radius, solid radius]. */
function setup(objects: Smoothed[]) {
  const passes: number[][] = []
  const renderer = {
    autoClear: true,
    getDrawingBufferSize: (size: THREE.Vector2) => size.set(1000, 500),
    copyFramebufferToTexture: vi.fn(),
    render: vi.fn((scene: THREE.Scene) => {
      expect(renderer.autoClear).toBe(false)
      expect(scene.children).toHaveLength(1)
      const { geometry, material } = scene.children[0] as THREE.Mesh<
        THREE.BufferGeometry,
        THREE.RawShaderMaterial
      >
      // CPU rasterizers run an instanced draw as one full draw per instance.
      expect(geometry).not.toBeInstanceOf(THREE.InstancedBufferGeometry)
      // A 90° view is 2 units high at distance 1, spread over 500 pixels.
      expect(material.uniforms.pixel.value).toBeCloseTo(2 / 500)
      const region = geometry.getAttribute('region')
      const solid = geometry.getAttribute('solid')
      const index = geometry.getIndex()!
      const { start, count } = geometry.drawRange
      const seen = new Set<string>()
      for (let i = start; i < start + count; i++) {
        const v = index.getX(i)
        const ring = [
          region.getX(v),
          region.getY(v),
          region.getZ(v),
          region.getW(v),
          solid.getX(v),
        ]
        if (seen.has(String(ring))) continue
        seen.add(String(ring))
        passes.push(ring)
      }
    }),
  }
  const camera = new THREE.PerspectiveCamera(90, 2, 0.1, 100)
  camera.position.z = 10
  camera.updateMatrixWorld()
  const smoothing = edgeSmoothing(objects)
  const apply = () => {
    passes.length = 0
    objects.forEach(({ object }) => object.updateWorldMatrix(true, true))
    smoothing.apply(renderer as unknown as THREE.WebGLRenderer, camera)
    return passes
  }
  return { renderer, apply }
}

/** ball returns a unit sphere at x with an oversized pointer hit volume, a wide
 * cloud of point sprites and a hidden selection ring of radius 2. */
function ball(x: number) {
  const object = new THREE.Group()
  object.add(new THREE.Mesh(new THREE.SphereGeometry(1)))
  const hit = new THREE.Mesh(new THREE.SphereGeometry(5))
  hit.userData.nodeId = 'x'
  object.add(hit, new THREE.Points(new THREE.SphereGeometry(7)))
  const ring = new THREE.LineLoop(new THREE.CircleGeometry(2))
  ring.visible = false
  object.add(ring)
  object.position.x = x
  return { object, solid: 1, ring }
}

it('rings each body in view space and ignores hit volumes and sprites', () => {
  const { apply, renderer } = setup([ball(0), ball(4)])
  const rings = apply()
  expect(rings).toHaveLength(2)
  const [center, right] = rings
  expect(center).toEqual([0, 0, -10, expect.closeTo(1, 5), 1])
  expect(right.slice(0, 3)).toEqual([4, 0, -10])
  expect(renderer.autoClear).toBe(true)
})

it('widens the ring only while a larger part is visible', () => {
  const body = ball(0)
  const { apply } = setup([body])
  expect(apply()[0][3]).toBeCloseTo(1)
  body.ring.visible = true
  expect(apply()[0][3]).toBeCloseTo(2)
})

it('skips hidden, off-screen and rear objects without copying the frame', () => {
  const hidden = ball(0)
  hidden.object.visible = false
  const behind = ball(0)
  behind.object.position.z = 20
  const { apply, renderer } = setup([hidden, behind, ball(60)])
  expect(apply()).toEqual([])
  expect(renderer.copyFramebufferToTexture).not.toHaveBeenCalled()
})
