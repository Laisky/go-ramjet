import * as THREE from 'three'
import { orbitPoint } from './projection'

/** curvedRoute creates a smooth spatial path between conceptual relationship endpoints. */
export function curvedRoute(
  a: THREE.Vector3,
  b: THREE.Vector3,
): THREE.CubicBezierCurve3 {
  const delta = b.clone().sub(a)
  const normal = delta.clone().cross(new THREE.Vector3(0, 1, 0))
  if (normal.lengthSq() < 0.01)
    normal.copy(delta).cross(new THREE.Vector3(1, 0, 0))
  normal
    .normalize()
    .multiplyScalar(Math.min(1.35, Math.max(0.28, delta.length() * 0.22)))
  return new THREE.CubicBezierCurve3(
    a.clone(),
    a.clone().addScaledVector(delta, 0.28).add(normal),
    a.clone().addScaledVector(delta, 0.72).add(normal),
    b.clone(),
  )
}

/** spacecraft creates an original silver spacecraft silhouette with tapered nose, fins and a subtle engine trail. */
export function spacecraft(color: number): THREE.Group {
  const group = new THREE.Group()
  const hull = new THREE.MeshStandardMaterial({
    color: 0xd7ded8,
    roughness: 0.48,
    metalness: 0.68,
  })
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 0.23, 12),
    hull,
  )
  group.add(body)
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.1, 12), hull)
  nose.position.y = 0.165
  group.add(nose)
  for (let i = 0; i < 3; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.017), hull)
    const angle = (i * Math.PI * 2) / 3
    fin.position.set(Math.cos(angle) * 0.055, -0.08, Math.sin(angle) * 0.055)
    fin.rotation.y = -angle
    group.add(fin)
  }
  const trailMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  })
  const trail = new THREE.Mesh(
    new THREE.ConeGeometry(0.036, 0.16, 9),
    trailMaterial,
  )
  trail.position.y = -0.2
  trail.rotation.x = Math.PI
  group.add(trail)
  group.scale.setScalar(1.15)
  return group
}

/** random derives a deterministic fractional value for repeatable decorative asteroid placement. */
function random(seed: number): number {
  const v = Math.sin(seed * 127.1 + 311.7) * 43758.5453
  return v - Math.floor(v)
}

/** makeAsteroidBelt creates a low-overhead 3D debris band to mark a conceptual trust radius. */
export function makeAsteroidBelt(
  radius: number,
  count: number,
  color: number,
  seed: number,
) {
  const geometry = new THREE.IcosahedronGeometry(1, 0)
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0.36,
  })
  const mesh = new THREE.InstancedMesh(geometry, material, count)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.frustumCulled = false
  const dummy = new THREE.Object3D()
  const profile = Array.from({ length: count }, (_, i) => {
    const s = seed + i * 9
    return {
      radius: radius + (random(s) - 0.5) * (radius < 3 ? 0.32 : 0.55),
      phase: random(s + 1) * Math.PI * 2,
      inclination: (radius < 3 ? 0.42 : -0.56) + (random(s + 2) - 0.5) * 0.7,
      ascending: (radius < 3 ? 0.1 : 0.22) + (random(s + 3) - 0.5) * 1.25,
      speed: 0.003 + random(s + 4) * 0.009,
      size: 0.012 + random(s + 5) * 0.023,
      rx: random(s + 6) * Math.PI,
      ry: random(s + 7) * Math.PI,
      stretch: 0.65 + random(s + 8) * 0.65,
    }
  })
  const update = (seconds: number) => {
    for (const [i, p] of profile.entries()) {
      dummy.position.set(
        ...orbitPoint(
          p.radius,
          p.phase + p.speed * seconds,
          p.inclination,
          p.ascending,
        ),
      )
      dummy.rotation.set(p.rx + seconds * 0.015, p.ry + seconds * 0.018, 0)
      dummy.scale.set(p.size, p.size * p.stretch, p.size * 0.8)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  /** hitDistance samples the actual drifting belt in projected screen space for aggregate zone selection. */
  const hitDistance = (
    camera: THREE.Camera,
    x: number,
    y: number,
    width: number,
    height: number,
    seconds: number,
  ) => {
    let nearest = Infinity
    const point = new THREE.Vector3()
    for (let i = 0; i < profile.length; i += 4) {
      const p = profile[i]
      point
        .set(
          ...orbitPoint(
            p.radius,
            p.phase + p.speed * seconds,
            p.inclination,
            p.ascending,
          ),
        )
        .project(camera)
      if (point.z < -1 || point.z > 1) continue
      nearest = Math.min(
        nearest,
        Math.hypot(((point.x - x) * width) / 2, ((point.y - y) * height) / 2),
      )
    }
    return nearest
  }
  let lightTheme = false
  const setTheme = (light: boolean) => {
    lightTheme = light
    material.color.set(light ? (radius < 3 ? 0x607991 : 0x64768c) : color)
  }
  const highlight = (selected: boolean) => {
    material.opacity = selected ? 0.76 : lightTheme ? 0.48 : 0.36
  }
  update(0)
  return { mesh, update, hitDistance, highlight, setTheme }
}

/** solarWind draws a sparse, gently expanding point field from the symbolic creator. */
export function solarWind() {
  const count = 44
  const geometry = new THREE.BufferGeometry()
  const positions = new THREE.BufferAttribute(new Float32Array(count * 6), 3)
  const colors = new THREE.BufferAttribute(new Float32Array(count * 6), 3)
  geometry.setAttribute('position', positions)
  geometry.setAttribute('color', colors)
  const points = new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  )
  points.frustumCulled = false
  const profiles = Array.from({ length: count }, (_, i) => {
    const z = 1 - (2 * (i + 0.5)) / count,
      a = i * 2.39996323
    return {
      direction: new THREE.Vector3(
        Math.sqrt(1 - z * z) * Math.cos(a),
        z,
        Math.sqrt(1 - z * z) * Math.sin(a),
      ),
      phase: (i * 0.61803399) % 1,
      speed: 0.09 + (i % 5) * 0.006,
    }
  })
  let lightTheme = false
  const background = new THREE.Color(0xe3e9f0),
    gold = new THREE.Color(0xa47528),
    head = new THREE.Color()
  const update = (seconds: number) => {
    profiles.forEach(({ direction, phase, speed }, i) => {
      const t = (phase + seconds * speed) % 1,
        radius = 0.48 + t * 8.25,
        glow = Math.sin(t * Math.PI) ** 0.65
      const tail = Math.max(0.45, radius - (0.1 + t * 0.24))
      positions.setXYZ(
        i * 2,
        direction.x * tail,
        direction.y * tail,
        direction.z * tail,
      )
      positions.setXYZ(
        i * 2 + 1,
        direction.x * radius,
        direction.y * radius,
        direction.z * radius,
      )
      if (lightTheme) {
        head.copy(background).lerp(gold, glow * 0.83)
        colors.setXYZ(i * 2, background.r, background.g, background.b)
        colors.setXYZ(i * 2 + 1, head.r, head.g, head.b)
      } else {
        colors.setXYZ(i * 2, glow * 0.08, glow * 0.05, glow * 0.01)
        colors.setXYZ(i * 2 + 1, glow * 0.78, glow * 0.51, glow * 0.1)
      }
    })
    positions.needsUpdate = true
    colors.needsUpdate = true
  }
  update(0)
  const setTheme = (light: boolean) => {
    lightTheme = light
    points.material.blending = light
      ? THREE.NormalBlending
      : THREE.AdditiveBlending
    points.material.opacity = light ? 0.72 : 0.58
    points.material.needsUpdate = true
  }
  return { points, update, setTheme }
}

/** solarCorona sketches a few fine magnetic plasma loops just above the visible limb. */
export function solarCorona(radius: number) {
  const group = new THREE.Group()
  for (let i = 0; i < 9; i++) {
    const azimuth = i * 2.39996323,
      polar = 0.65 + (i % 4) * 0.65
    const normal = new THREE.Vector3(
      Math.sin(polar) * Math.cos(azimuth),
      Math.cos(polar),
      Math.sin(polar) * Math.sin(azimuth),
    )
    const tangent = new THREE.Vector3(-Math.sin(azimuth), 0, Math.cos(azimuth))
    const points = Array.from({ length: 24 }, (_, j) => {
      const t = j / 23,
        theta = (t - 0.5) * 0.59,
        altitude = Math.sin(t * Math.PI) * radius * (0.12 + (i % 3) * 0.08)
      return normal
        .clone()
        .multiplyScalar(Math.cos(theta) * (radius + altitude))
        .addScaledVector(tangent, Math.sin(theta) * (radius + altitude))
    })
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({
        color: i % 3 === 0 ? 0xff8b25 : 0xffd36a,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    )
    group.add(line)
  }
  return group
}

/** voyagerProbe creates a tiny original dish-and-boom silhouette for the NASA homage. */
export function voyagerProbe() {
  const group = new THREE.Group()
  const metal = new THREE.MeshStandardMaterial({
    color: 0xcac5b4,
    roughness: 0.62,
    metalness: 0.25,
  })
  const gold = new THREE.MeshStandardMaterial({
    color: 0xc39250,
    roughness: 0.76,
  })
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(
      0.15,
      18,
      8,
      0,
      Math.PI * 2,
      Math.PI * 0.64,
      Math.PI * 0.36,
    ),
    metal,
  )
  dish.rotation.x = Math.PI
  group.add(dish)
  const bus = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.1), gold)
  bus.position.y = -0.13
  group.add(bus)
  const mast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 0.19, 6),
    metal,
  )
  mast.position.y = 0.065
  group.add(mast)
  const boom = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.008, 0.32, 6),
    metal,
  )
  boom.rotation.z = Math.PI * 0.46
  boom.position.set(0.17, -0.13, 0)
  group.add(boom)
  group.rotation.set(0.65, 0, 0.6)
  return group
}
