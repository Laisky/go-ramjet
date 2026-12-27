import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  makeAsteroidBelt,
  neutronStar,
  solarCorona,
  solarWind,
  spacecraft,
} from './scene-art'
import { orbitPoint } from './projection'

describe('GPU-accelerated scene art', () => {
  it('keeps all 1,210 grain parameters immutable across animation, with exact orbit basis', () => {
    const belt = makeAsteroidBelt(4.8, 780, 0x9baeba, 83)
    const g = belt.mesh.geometry
    const basisX = g.getAttribute('beltBasisX'),
      basisY = g.getAttribute('beltBasisY'),
      motion = g.getAttribute('beltMotion')
    expect(basisX.count).toBe(780)
    const before = belt.mesh.instanceMatrix.array.slice()
    const phase = motion.getX(0),
      speed = motion.getY(0),
      t = 123
    const x = new THREE.Vector3().fromBufferAttribute(basisX, 0),
      y = new THREE.Vector3().fromBufferAttribute(basisY, 0)
    const point = x
      .clone()
      .multiplyScalar(Math.cos(phase + speed * t))
      .addScaledVector(y, Math.sin(phase + speed * t))
    expect(point.length()).toBeCloseTo(x.length(), 5)
    const random = (seed: number) => {
      const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453
      return v - Math.floor(v)
    }
    const radius = 4.8 + (random(83) - 0.5) * 0.55,
      inc = -0.56 + (random(85) - 0.5) * 0.7,
      asc = 0.22 + (random(86) - 0.5) * 1.25
    const expected = orbitPoint(
      radius,
      random(84) * Math.PI * 2 + t * (0.003 + random(87) * 0.009),
      inc,
      asc,
    )
    expected.forEach((value, i) =>
      expect(point.toArray()[i]).toBeCloseTo(value, 5),
    )
    belt.update(t)
    belt.update(t + 1)
    expect(belt.mesh.instanceMatrix.array).toEqual(before)
    expect(belt.sprites.geometry.getAttribute('position').count).toBe(780)
  })
  it('uses the same grain count with overview impostors and original close-up geometry', () => {
    const belt = makeAsteroidBelt(4.8, 780, 0x9baeba, 83)
    const camera = new THREE.PerspectiveCamera(43, 1, 0.025, 100)
    camera.position.set(0, 4.5, 14.3)
    belt.setLOD(camera, 480)
    expect(belt.sprites.visible).toBe(true)
    expect(belt.mesh.visible).toBe(false)
    camera.position.set(4.8, 0, 0)
    belt.setLOD(camera, 480)
    expect(belt.mesh.visible).toBe(true)
    expect(belt.sprites.visible).toBe(false)
  })
  it('keeps all wind endpoints immutable, updates only time and preserves theme', () => {
    const wind = solarWind()
    const direction = wind.points.geometry.getAttribute('windDirection')
    const motion = wind.points.geometry.getAttribute('windMotion')
    expect(direction.count).toBe(88)
    expect(motion.count).toBe(88)
    expect(
      new THREE.Vector3().fromBufferAttribute(direction, 0).length(),
    ).toBeCloseTo(1, 6)
    expect(new THREE.Vector3().fromBufferAttribute(direction, 0)).toEqual(
      new THREE.Vector3().fromBufferAttribute(direction, 1),
    )
    expect(motion.getX(0)).toEqual(motion.getX(1))
    expect(motion.getY(0)).toEqual(motion.getY(1))
    expect(motion.getZ(0)).toBe(0)
    expect(motion.getZ(1)).toBe(1)
    const before = direction.array.slice()
    const initial = motion.array.slice()
    const pos = wind.points.geometry.getAttribute(
      'position',
    ) as THREE.BufferAttribute
    const color = wind.points.geometry.getAttribute(
      'color',
    ) as THREE.BufferAttribute
    const versions = [pos.version, color.version]
    wind.update(18)
    wind.update(100)
    wind.setTheme(true)
    expect(wind.points.material.blending).toBe(THREE.NormalBlending)
    expect(wind.points.material.opacity).toBe(0.72)
    wind.setTheme(false)
    expect(wind.points.material.blending).toBe(THREE.AdditiveBlending)
    expect(wind.points.material.opacity).toBe(0.58)
    expect(direction.array).toEqual(before)
    expect(motion.array).toEqual(initial)
    expect([pos.version, color.version]).toEqual(versions)
  })
  it('adds two compact polar beams to the existing public network material in one draw', () => {
    const material = new THREE.MeshLambertMaterial()
    const beam = neutronStar(material, 0.28)
    const g = beam.geometry
    const positions = g.getAttribute('position')
    expect(positions.count).toBe(44)
    expect(beam.material.transparent).toBe(true)
    expect(beam.material.depthWrite).toBe(false)
    g.computeBoundingBox()
    expect(g.boundingBox!.max.y).toBeCloseTo(-g.boundingBox!.min.y, 6)
    expect(g.boundingBox!.max.y).toBeCloseTo(0.28 * (0.82 + 2.15), 5)
    expect(material.customProgramCacheKey()).toBe('landing-neutron-star-v1')
    g.dispose()
    beam.material.dispose()
    material.dispose()
  })
  it('batches identical hull and corona geometry without omitting segments', () => {
    const craft = spacecraft(0x123456)
    expect(craft.children).toHaveLength(2)
    const corona = solarCorona(0.4)
    expect(corona.geometry.getAttribute('position').count).toBe(9 * 23 * 2)
  })
})
