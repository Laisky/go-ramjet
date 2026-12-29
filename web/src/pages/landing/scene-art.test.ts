import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  makeAsteroidBelt,
  neutronStar,
  neutronFragments,
  neutronSpin,
  solarCorona,
  solarWind,
  spacecraft,
  spaceStation,
} from './scene-art'
import { orbitPoint, overviewDistance } from './projection'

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
  it('picks and scopes LOD of a translated external belt at its own system center', () => {
    const center: [number, number, number] = [-9.4, 0.45, 0]
    const belt = makeAsteroidBelt(3.4, 48, 0x96baf0, 211, center)
    const camera = new THREE.PerspectiveCamera(43, 1.5, 0.025, 100)
    camera.position.set(-2.65, 5.8, 18.2)
    camera.lookAt(-2.65, 0, 0)
    camera.updateMatrixWorld()
    const g = belt.mesh.geometry
    const motion = g.getAttribute('beltMotion')
    const basisX = g.getAttribute('beltBasisX')
    const basisY = g.getAttribute('beltBasisY')
    const phase = motion.getX(0) + motion.getY(0) * 10
    const grain = new THREE.Vector3()
      .fromBufferAttribute(basisX, 0)
      .multiplyScalar(Math.cos(phase))
      .addScaledVector(
        new THREE.Vector3().fromBufferAttribute(basisY, 0),
        Math.sin(phase),
      )
      .add(new THREE.Vector3(...center))
      .project(camera)
    expect(belt.mesh.position.toArray()).toEqual(center)
    expect(belt.sprites.position.toArray()).toEqual(center)
    expect(
      belt.hitDistance(camera, grain.x, grain.y, 800, 480, 10),
    ).toBeLessThan(0.001)
    belt.setLOD(camera, 480)
    expect(belt.sprites.visible).toBe(true)
    camera.position.set(center[0] + 3.4, center[1], center[2])
    belt.setLOD(camera, 480)
    expect(belt.mesh.visible).toBe(true)
  })
  it('keeps a full two-system overview and clamps narrow-screen camera distance', () => {
    const wide = overviewDistance(1.6, 43, 11.25, 19)
    const narrow = overviewDistance(0.7, 43, 11.25, 19)
    expect(wide).toBeGreaterThanOrEqual(19)
    expect(narrow).toBeGreaterThan(wide)
    expect(narrow).toBeLessThanOrEqual(40)
    expect(wide * Math.tan((43 * Math.PI) / 360) * 1.6).toBeGreaterThanOrEqual(
      11.25,
    )
  })
  it('keeps all wind endpoints immutable, updates only time and keeps deep-space blending', () => {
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
    expect(wind.points.material.blending).toBe(THREE.AdditiveBlending)
    expect(wind.points.material.opacity).toBe(0.58)
    expect(direction.array).toEqual(before)
    expect(motion.array).toEqual(initial)
    expect([pos.version, color.version]).toEqual(versions)
  })
  it('adds two compact polar beams to the existing public network material in one draw', () => {
    const material = new THREE.MeshLambertMaterial()
    const beam = neutronStar(material, 0.28, { value: 0 })
    const g = beam.geometry
    const positions = g.getAttribute('position')
    expect(positions.count).toBe(44)
    expect(beam.material.transparent).toBe(true)
    expect(beam.material.depthWrite).toBe(false)
    g.computeBoundingBox()
    expect(g.boundingBox!.max.y).toBeCloseTo(-g.boundingBox!.min.y, 6)
    expect(g.boundingBox!.max.y).toBeCloseTo(0.28 * (0.82 + 2.15), 5)
    expect(material.customProgramCacheKey()).toBe('landing-neutron-star-v2')
    g.dispose()
    beam.material.dispose()
    material.dispose()
  })
  it('rapidly self-rotates and retains deterministic immutable staggered ejecta', () => {
    const clock = { value: 0 }
    const effect = neutronFragments(0.28, clock)
    const g = effect.points.geometry
    const direction = g.getAttribute('ejectDirection')
    const motion = g.getAttribute('ejectMotion')
    expect(direction.count).toBe(48)
    expect(motion.count).toBe(48)
    expect(neutronSpin(1)).toBeGreaterThan(2 * Math.PI)
    for (let i = 0; i < 48; i++) {
      expect(
        new THREE.Vector3().fromBufferAttribute(direction, i).length(),
      ).toBeCloseTo(1, 6)
      expect(motion.getX(i)).toBeGreaterThanOrEqual(
        Math.floor(i / 12) * 1.4 - 1e-6,
      )
      expect(motion.getY(i)).toBeLessThan(1.1)
    }
    const before = motion.array.slice()
    clock.value = 4.2
    expect(effect.points.material.uniforms.neutronTime).toBe(clock)
    expect(motion.array).toEqual(before)
    expect((motion as THREE.BufferAttribute).version).toBe(0)
    expect(effect.points.material.depthWrite).toBe(false)
    g.dispose()
    effect.points.material.dispose()
  })
  it('batches the ISS model into one color-vertex mesh within the node hit radius', () => {
    const radius = 0.27
    const station = spaceStation(radius)
    const positions = station.geometry.getAttribute('position')
    const colors = station.geometry.getAttribute('color')
    expect(station.material.vertexColors).toBe(true)
    expect(colors.count).toBe(positions.count)
    let blue = 0,
      metal = 0
    for (let i = 0; i < positions.count; i++) {
      expect(
        new THREE.Vector3().fromBufferAttribute(positions, i).length(),
      ).toBeLessThan(radius)
      if (colors.getZ(i) > colors.getX(i) * 2) blue++
      else metal++
    }
    expect(blue).toBeGreaterThan(0)
    expect(metal).toBeGreaterThan(0)
  })
  it('places the single cyan exhaust draw behind the nose in both route directions', () => {
    const craft = spacecraft()
    const flame = craft.children[1] as THREE.Mesh<
      THREE.ConeGeometry,
      THREE.ShaderMaterial
    >
    expect(flame.material).toBeInstanceOf(THREE.ShaderMaterial)
    expect(flame.material.depthWrite).toBe(false)
    expect(flame.material.transparent).toBe(true)
    const half = flame.geometry.parameters.height / 2
    for (const direction of [
      new THREE.Vector3(1, 2, 3).normalize(),
      new THREE.Vector3(-1, -2, -3).normalize(),
    ]) {
      craft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction)
      craft.updateMatrixWorld(true)
      const tip = flame.localToWorld(new THREE.Vector3(0, half, 0))
      const base = flame.localToWorld(new THREE.Vector3(0, -half, 0))
      expect(base.dot(direction)).toBeCloseTo(-0.115 * craft.scale.y)
      expect(tip.dot(direction)).toBeLessThan(base.dot(direction))
    }
  })
  it('batches identical hull and corona geometry without omitting segments', () => {
    const craft = spacecraft()
    expect(craft.children).toHaveLength(2)
    const corona = solarCorona(0.4)
    expect(corona.geometry.getAttribute('position').count).toBe(9 * 23 * 2)
  })
})
