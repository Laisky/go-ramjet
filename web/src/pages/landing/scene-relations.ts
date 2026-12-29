import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import {
  edges,
  nodes,
  isPrivateInterZone,
  publicBeltRadius,
} from './orbit-data'
import { makeAsteroidBelt, spacecraft } from './scene-art'

/** createBelts builds three sparse trust-region asteroid bands, including the independently centered public system. */
export function createBelts(
  scene: THREE.Scene,
  publicCenter: [number, number, number],
) {
  // Sparse independently drifting asteroid bands mark the distinct trust regions without fixed ring graphics.
  const belts = [
    {
      id: 'homelab' as const,
      label: 'Homelab trust belt',
      ...makeAsteroidBelt(2.0, 430, 0xa5b9d0, 23),
    },
    {
      id: 'hosted' as const,
      label: 'Hosted VPS trust belt',
      ...makeAsteroidBelt(4.8, 780, 0x9baeba, 83),
    },
    {
      id: 'public' as const,
      label: 'Public star system',
      ...makeAsteroidBelt(publicBeltRadius, 390, 0x96baf0, 211, publicCenter),
    },
  ].map((belt) => {
    const caption = document.createElement('span')
    caption.className = 'planet-label zone-belt'
    caption.textContent = belt.label
    caption.dataset.zoneBelt = belt.id
    const label = new CSS2DObject(caption)
    if (belt.id === 'public') {
      label.position.set(
        publicCenter[0],
        publicCenter[1] + publicBeltRadius + 0.2,
        publicCenter[2],
      )
    } else {
      label.position.set(
        belt.id === 'homelab' ? -1.75 : 4.1,
        belt.id === 'homelab' ? -0.65 : 2.8,
        0,
      )
    }
    scene.add(belt.mesh, belt.sprites, label)
    return { ...belt, label }
  })
  return belts
}

/** createLinks builds only declared infrastructure connections and their conceptual spacecraft, not profile orbits. */
export function createLinks(scene: THREE.Scene) {
  const links = edges.map(([a, b, relation], index) => {
    const privateLink = isPrivateInterZone(a, b),
      publicLink = a === 'web'
    const source = nodes.find((n) => n.id === a)!,
      dest = nodes.find((n) => n.id === b)!
    const interPlanet =
      (source.parent ?? source.id) !== (dest.parent ?? dest.id)
    const color = publicLink ? 0xe5b879 : privateLink ? 0xa6c8e0 : 0x9baeba
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(25 * 3), 3),
    )
    const curveLine = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0.45,
      }),
    )
    curveLine.visible = false
    curveLine.frustumCulled = false
    scene.add(curveLine)
    const craft = interPlanet ? spacecraft() : null
    let hit: THREE.Mesh | null = null,
      label: CSS2DObject | null = null
    if (craft) {
      craft.visible = false
      hit = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 12, 8),
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          colorWrite: false,
          depthWrite: false,
        }),
      )
      hit.visible = false
      hit.userData.routeId = a + ':' + b
      craft.add(hit)
      const caption = document.createElement('span')
      caption.className = 'planet-label route'
      caption.textContent = relation
      caption.dataset.route = a + ':' + b
      label = new CSS2DObject(caption)
      label.position.set(0, 0.22, 0)
      craft.add(label)
      scene.add(craft)
    }
    return {
      a,
      b,
      id: a + ':' + b,
      relation,
      curveLine,
      craft,
      hit,
      label,
      privateLink,
      publicLink,
      offset: index * 0.193,
    }
  })
  return links
}
