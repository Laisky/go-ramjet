import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { nodes, nodeColor, type OrbitNode } from './orbit-data'
import { orbitPoint } from './projection'
import {
  solarCorona,
  neutronStar,
  neutronFragments,
  voyagerProbe,
  spaceStation,
} from './scene-art'
import { worldTexture, worldStyle } from './world-texture'

/** loopGeometry builds a genuine independently inclined 3D orbit line. */
function loopGeometry(radius: number, inclination: number, ascending: number) {
  const points = Array.from(
    { length: 96 },
    (_, i) =>
      new THREE.Vector3(
        ...orbitPoint(radius, (i * Math.PI * 2) / 96, inclination, ascending),
      ),
  )
  return new THREE.BufferGeometry().setFromPoints(points)
}

/** createBodyLayer builds all shared body geometry, orbit lines, captions and pick volumes. */
export function createBodyLayer(scene: THREE.Scene) {
  const bodyMeshes: THREE.Mesh[] = []
  const bodies = new Map<
    string,
    {
      node: OrbitNode
      mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshLambertMaterial>
      label: CSS2DObject
      group: THREE.Group
      ring: THREE.LineLoop
      texture: THREE.Texture | null
      fullGeometry: THREE.SphereGeometry
      lowGeometry: THREE.SphereGeometry
      lowSegments: number
      station?: ReturnType<typeof spaceStation>
    }
  >()
  const orbits = new Map<string, THREE.LineLoop>()
  const textureList: THREE.Texture[] = []
  const textureCache = new Map<string, THREE.Texture | null>()
  const sunTime = { value: 0 }
  let ejecta: ReturnType<typeof neutronFragments> | undefined
  for (const n of nodes) {
    const color = nodeColor(n),
      group = new THREE.Group()
    const style = worldStyle(n.id)
    let texture: THREE.Texture | null = null
    if (
      style !== 'Neutron Star' &&
      (n.kind !== 'external' || n.id === 'owner')
    ) {
      if (!textureCache.has(style)) {
        const tile = worldTexture(style)
        textureCache.set(style, tile)
        if (tile) textureList.push(tile)
      }
      texture = textureCache.get(style) ?? null
    }
    const material = new THREE.MeshLambertMaterial({
      color: texture ? '#ffffff' : color,
      map: texture,
      emissive: color,
      emissiveIntensity: 0.11,
    })
    if (n.id === 'owner') {
      material.emissive.set('#ff8d18')
      material.onBeforeCompile = (shader) => {
        shader.uniforms.solarTime = sunTime
        shader.fragmentShader =
          'uniform float solarTime;\n' + shader.fragmentShader
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float a=sin(vMapUv.x*51.0+sin(vMapUv.y*32.0+solarTime*.48)*4.2+cos(vMapUv.x*17.0-vMapUv.y*21.0)*2.3+solarTime*.62);
          float b=sin(vMapUv.y*67.0+cos(vMapUv.x*38.0-solarTime*.34)*3.0-solarTime*.41);
          float c=sin(vMapUv.x*99.0+vMapUv.y*83.0+a*2.0+b*2.0);
          float fire=smoothstep(-.7,1.7,a+b*.65+c*.40);
          diffuseColor.rgb=mix(diffuseColor.rgb*.62,vec3(1.0,.72,.075),fire);
        `,
        )
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          totalEmissiveRadiance *= .56 + fire*.85;
        `,
        )
      }
    }
    const major = n.kind === 'planet' || n.kind === 'exoplanet'
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(n.size, major ? 32 : 16, major ? 20 : 12),
      material,
    )
    const fullGeometry = mesh.geometry
    const lowSegments = major ? 20 : 12
    const lowGeometry = new THREE.SphereGeometry(
      n.size,
      lowSegments,
      major ? 12 : 8,
    )
    group.add(mesh)
    if (n.id === 'web') {
      mesh.add(neutronStar(material, n.size, sunTime))
      ejecta = neutronFragments(n.size, sunTime)
      group.add(ejecta.points)
    }
    const station = n.id === 'secrets' ? spaceStation(n.size) : undefined
    if (station) {
      mesh.visible = false
      group.add(station)
    }
    if (n.id.startsWith('voyager-')) {
      mesh.visible = false
      group.add(voyagerProbe())
    }
    if (n.id === 'owner') {
      const glow = new THREE.Mesh(
        new THREE.SphereGeometry(n.size * 1.19, 24, 16),
        new THREE.MeshBasicMaterial({
          color: 0xffb32d,
          transparent: true,
          opacity: 0.22,
          side: THREE.BackSide,
          depthWrite: false,
        }),
      )
      group.add(glow)
      mesh.add(solarCorona(n.size))
    }
    if (style === 'Saturn') {
      const bands = new THREE.Mesh(
        new THREE.RingGeometry(n.size * 1.28, n.size * 1.8, 56),
        new THREE.MeshBasicMaterial({
          color: 0xcbb28b,
          transparent: true,
          opacity: 0.53,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      )
      bands.rotation.x = Math.PI * 0.36
      bands.rotation.z = 0.27
      group.add(bands)
    }
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(n.size * 1.5, 0.3), 12, 8),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        colorWrite: false,
      }),
    )
    hit.visible = false
    hit.userData.nodeId = n.id
    group.add(hit)
    bodyMeshes.push(hit)
    const caption = document.createElement('span')
    caption.className = 'planet-label ' + n.kind
    caption.textContent = n.label
    caption.dataset.node = n.id
    caption.dataset.kind = n.kind
    caption.dataset.zone = n.zone
    caption.dataset.worldStyle = station ? 'International Space Station' : style
    const label = new CSS2DObject(caption)
    label.position.set(0, n.id === 'owner' ? -n.size - 0.22 : n.size + 0.14, 0)
    group.add(label)
    const ring = new THREE.LineLoop(
      loopGeometry(n.size * 1.65, 0.35, 0.4),
      new THREE.LineDashedMaterial({
        color,
        transparent: true,
        opacity: 0.94,
        dashSize: 0.1,
        gapSize: 0.07,
      }),
    )
    ring.computeLineDistances()
    group.add(ring)
    ring.visible = false
    scene.add(group)
    bodies.set(n.id, {
      node: n,
      mesh,
      label,
      group,
      ring,
      texture,
      fullGeometry,
      lowGeometry,
      lowSegments,
      station,
    })
    if (n.orbit.speed !== 0) {
      const line = new THREE.LineLoop(
        loopGeometry(n.orbit.radius, n.orbit.inclination, n.orbit.ascending),
        new THREE.LineBasicMaterial({
          color,
          transparent: true,
          opacity: n.kind === 'moon' ? 0.3 : 0.35,
        }),
      )
      line.visible = false
      scene.add(line)
      orbits.set(n.id, line)
    }
  }
  return { bodies, orbits, bodyMeshes, textureList, sunTime, ejecta }
}
