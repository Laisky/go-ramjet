import { useEffect, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { edgeSmoothing } from './edge-smoothing'
import { framePacer } from './frame-pacer'
import { labelLayer } from './label-layer'
import { sceneContext } from './scene-context'
import {
  nodes,
  edges,
  nodeColor,
  positionAt,
  isPrivateInterZone,
  type OrbitNode,
  type ZoneId,
} from './orbit-data'
import { orbitPoint } from './projection'
import { recordLandingFrame } from '@/telemetry/landing-diagnostics'
import {
  curvedRoute,
  spacecraft,
  makeAsteroidBelt,
  solarWind,
  solarCorona,
  neutronStar,
  neutronFragments,
  neutronSpin,
  voyagerProbe,
  spaceStation,
} from './scene-art'
import { worldTexture, worldStyle } from './world-texture'

export type SceneControls = {
  orbit: (angle: number) => void
  zoom: (factor: number) => void
  focus: (id: string) => void
  reset: () => void
}
type SceneProps = {
  selected: string
  showSelected: boolean
  focused: string | null
  selectedRoute: string | null
  selectedZone: ZoneId | null
  focusedZone: ZoneId | null
  onZoneSelect: (zone: ZoneId) => void
  onRouteSelect: (id: string) => void
  running: boolean
  controllerRef: RefObject<SceneControls | null>
  onSelect: (id: string) => void
  onUnavailable: () => void
}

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

/** PlanetScene renders local Three.js WebGL host planets and nested service moons. */
export function PlanetScene({
  selected,
  showSelected,
  focused,
  selectedRoute,
  selectedZone,
  focusedZone,
  onZoneSelect,
  onRouteSelect,
  running,
  controllerRef,
  onSelect,
  onUnavailable,
}: SceneProps) {
  const root = useRef<HTMLDivElement>(null)
  const zoneFocus = useRef(selectedZone),
    zoneKeyboard = useRef(focusedZone),
    zoneSelect = useRef(onZoneSelect)
  useEffect(() => {
    zoneFocus.current = selectedZone
  }, [selectedZone])
  useEffect(() => {
    zoneKeyboard.current = focusedZone
  }, [focusedZone])
  useEffect(() => {
    zoneSelect.current = onZoneSelect
  }, [onZoneSelect])
  const routeFocus = useRef(selectedRoute),
    routeSelect = useRef(onRouteSelect)
  useEffect(() => {
    routeFocus.current = selectedRoute
  }, [selectedRoute])
  useEffect(() => {
    routeSelect.current = onRouteSelect
  }, [onRouteSelect])
  const explicit = useRef(showSelected),
    keyboardFocus = useRef(focused)
  useEffect(() => {
    explicit.current = showSelected
  }, [showSelected])
  useEffect(() => {
    keyboardFocus.current = focused
  }, [focused])
  const active = useRef(selected),
    runningRef = useRef(running),
    selectRef = useRef(onSelect),
    unavailableRef = useRef(onUnavailable)
  useEffect(() => {
    active.current = selected
  }, [selected])
  useEffect(() => {
    runningRef.current = running
  }, [running])
  useEffect(() => {
    selectRef.current = onSelect
  }, [onSelect])
  useEffect(() => {
    unavailableRef.current = onUnavailable
  }, [onUnavailable])
  useEffect(() => {
    const element = root.current
    if (!element) return
    const diagnostics =
      import.meta.env.DEV &&
      new URLSearchParams(location.search).has('landingDiagnostics')
    let renderer: THREE.WebGLRenderer
    const backing = sceneContext()
    try {
      if (!backing) throw new Error('WebGL2 is unavailable')
      renderer = new THREE.WebGLRenderer(backing)
    } catch {
      unavailableRef.current()
      return
    }
    // A CPU rasterizer keeps half the frame rate, so a decorative animation does
    // not occupy every core.
    const onCPU = backing?.tier === 'software'
    const frameDue = framePacer(1000 / (onCPU ? 30 : 60))
    element.dataset.tier = backing?.tier
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    renderer.setClearColor(0x161d29)
    element.dataset.theme = 'dark'
    renderer.domElement.tabIndex = 0
    renderer.domElement.setAttribute(
      'aria-label',
      '3D host planets and satellite services; select nodes with the controls below',
    )
    element.append(renderer.domElement)
    const labels = labelLayer(() => {
      dirty = true
    })
    labels.domElement.className = 'planet-label-layer'
    element.append(labels.domElement)
    const scene = new THREE.Scene()
    const wind = solarWind()
    scene.add(wind.points)
    const camera = new THREE.PerspectiveCamera(43, 1, 0.025, 100)
    camera.position.set(0, 4.5, 14.3)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 0, 0)
    controls.enableDamping = true
    controls.dampingFactor = 0.1
    controls.minDistance = 0.26
    controls.maxDistance = 40
    controls.enablePan = true
    controls.zoomToCursor = true
    controls.update()
    controls.saveState()
    // The symbolic central Sun produces the actual light direction for every body.
    const ambient = new THREE.AmbientLight(0xe5edf1, 0.37)
    const solarLight = new THREE.PointLight(0xffe5b9, 3.5, 0, 0)
    solarLight.position.set(0, 0, 0)
    scene.add(ambient, solarLight)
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
    const sunTime = { value: 0 }
    let ejecta: ReturnType<typeof neutronFragments> | undefined
    for (const n of nodes) {
      const color = nodeColor(n),
        group = new THREE.Group()
      const style = worldStyle(n.id)
      const texture =
        style === 'Neutron Star' || (n.kind === 'external' && n.id !== 'owner')
          ? null
          : worldTexture(style)
      if (texture) textureList.push(texture)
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
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(
          n.size,
          n.kind === 'planet' ? 32 : 16,
          n.kind === 'planet' ? 20 : 12,
        ),
        material,
      )
      const fullGeometry = mesh.geometry
      const lowSegments = n.kind === 'planet' ? 20 : 12
      const lowGeometry = new THREE.SphereGeometry(
        n.size,
        lowSegments,
        n.kind === 'planet' ? 12 : 8,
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
      caption.dataset.worldStyle = station
        ? 'International Space Station'
        : style
      const label = new CSS2DObject(caption)
      label.position.set(
        0,
        n.id === 'owner' ? -n.size - 0.22 : n.size + 0.14,
        0,
      )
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
    // Sparse independently drifting asteroid bands mark the two trust radii without fixed ring graphics.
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
    ].map((belt) => {
      const caption = document.createElement('span')
      caption.className = 'planet-label zone-belt'
      caption.textContent = belt.label
      caption.dataset.zoneBelt = belt.id
      const label = new CSS2DObject(caption)
      label.position.set(
        belt.id === 'homelab' ? -1.75 : 4.1,
        belt.id === 'homelab' ? -0.65 : 2.8,
        0,
      )
      scene.add(belt.mesh, belt.sprites, label)
      return { ...belt, label }
    })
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
    const smoothing = onCPU
      ? edgeSmoothing([
          ...[...bodies.values()].map((body) => ({
            object: body.group,
            // Only a visible, bare sphere hides everything inside its outline.
            solid:
              body.mesh.visible &&
              !['Neutron Star', 'Saturn'].includes(worldStyle(body.node.id))
                ? body.node.size
                : 0,
          })),
          ...links.flatMap(({ craft }) =>
            craft ? { object: craft, solid: 0 } : [],
          ),
        ])
      : null
    let dirty = true,
      visible = true,
      time = 0,
      last = 0,
      lastDraw = 0,
      pointerInside = false,
      dragging = false,
      hovered: string | null = null,
      hoveredRoute: string | null = null,
      hoveredZone: ZoneId | null = null
    let animationId = 0
    let probeTimer: ReturnType<typeof setTimeout> | undefined
    let disposed = false
    let following: string | null = null
    const followedPosition = new THREE.Vector3()
    let sceneWidth = 1,
      sceneHeight = 1
    const resize = () => {
      const width = element.clientWidth,
        height = element.clientHeight
      if (width <= 0 || height <= 0) return
      sceneWidth = width
      sceneHeight = height
      renderer.setSize(width, height, false)
      labels.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      dirty = true
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    // Suspend RAF completely outside the viewport. A bounded fallback handles
    // stale IntersectionObserver notifications after mobile 2D/3D switching.
    const stopAnimation = () => {
      if (animationId) cancelAnimationFrame(animationId)
      animationId = 0
      last = 0
      if (probeTimer !== undefined) clearTimeout(probeTimer)
      probeTimer = undefined
    }
    const scheduleAnimation = () => {
      if (disposed || document.hidden || !visible || animationId) return
      animationId = requestAnimationFrame(animate)
    }
    const scheduleProbe = () => {
      if (disposed || document.hidden || visible || probeTimer !== undefined)
        return
      probeTimer = setTimeout(() => {
        probeTimer = undefined
        if (disposed || document.hidden || visible) return
        const rect = element.getBoundingClientRect()
        if (
          rect.bottom > 0 &&
          rect.top < innerHeight &&
          rect.right > 0 &&
          rect.left < innerWidth
        ) {
          visible = true
          dirty = true
          scheduleAnimation()
        } else scheduleProbe()
      }, 250)
    }
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      dirty = true
      if (visible) {
        if (probeTimer !== undefined) clearTimeout(probeTimer)
        probeTimer = undefined
        scheduleAnimation()
      } else {
        stopAnimation()
        scheduleProbe()
      }
    })
    intersection.observe(element)
    const onVisibilityChange = () => {
      if (document.hidden) stopAnimation()
      else {
        dirty = true
        if (visible) scheduleAnimation()
        else scheduleProbe()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    resize()
    controls.addEventListener('change', () => {
      dirty = true
    })
    controls.addEventListener('start', () => {
      dragging = true
    })
    controls.addEventListener('end', () => {
      dragging = false
      dirty = true
    })
    const ray = new THREE.Raycaster(),
      pointer = new THREE.Vector2()
    const getHit = (event: Pick<PointerEvent, 'clientX' | 'clientY'>) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        (-(event.clientY - rect.top) / rect.height) * 2 + 1,
      )
      ray.setFromCamera(pointer, camera)
      const candidates = [
        ...bodyMeshes,
        ...links.flatMap((link) =>
          link.craft?.visible && link.hit ? [link.hit] : [],
        ),
      ]
      const hits = ray.intersectObjects(candidates, false)
      // Prefer the nearest projected center when generous invisible hit volumes overlap.
      const screenDistance = (object: THREE.Object3D) => {
        const center = object
          .getWorldPosition(new THREE.Vector3())
          .project(camera)
        return (center.x - pointer.x) ** 2 + (center.y - pointer.y) ** 2
      }
      hits.sort((a, b) => screenDistance(a.object) - screenDistance(b.object))
      if (hits[0])
        return hits[0].object.userData as {
          nodeId?: string
          routeId?: string
          zoneId?: ZoneId
        }
      const zone = belts
        .map((belt) => ({
          zoneId: belt.id,
          distance: belt.hitDistance(
            camera,
            pointer.x,
            pointer.y,
            rect.width,
            rect.height,
            time,
          ),
        }))
        .sort((a, b) => a.distance - b.distance)[0]
      return zone && zone.distance < 18 ? { zoneId: zone.zoneId } : undefined
    }
    let lastPointer: Pick<PointerEvent, 'clientX' | 'clientY'> | null = null
    let down: { x: number; y: number } | null = null
    const enter = () => {
      pointerInside = true
      dirty = true
    }
    const leave = () => {
      pointerInside = false
      lastPointer = null
      hovered = null
      hoveredRoute = null
      hoveredZone = null
      dirty = true
    }
    const pointerDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY }
    }
    const pointerMove = (event: PointerEvent) => {
      lastPointer = { clientX: event.clientX, clientY: event.clientY }
      if (!dragging) {
        const hit = getHit(event)
        hovered = hit?.nodeId ?? null
        hoveredRoute = hit?.routeId ?? null
        hoveredZone = hit?.zoneId ?? null
        renderer.domElement.style.cursor =
          hovered || hoveredRoute || hoveredZone ? 'pointer' : 'grab'
        dirty = true
      }
    }
    const pointerUp = (event: PointerEvent) => {
      if (
        down &&
        Math.hypot(event.clientX - down.x, event.clientY - down.y) < 6
      ) {
        const hit = getHit(event)
        if (hit?.nodeId) selectRef.current(hit.nodeId)
        else if (hit?.routeId) routeSelect.current(hit.routeId)
        else if (hit?.zoneId) zoneSelect.current(hit.zoneId)
      }
      down = null
      dirty = true
    }
    renderer.domElement.addEventListener('pointerenter', enter)
    renderer.domElement.addEventListener('pointerleave', leave)
    renderer.domElement.addEventListener('pointerdown', pointerDown)
    renderer.domElement.addEventListener('pointermove', pointerMove)
    renderer.domElement.addEventListener('pointerup', pointerUp)
    const contextLost = (event: Event) => {
      event.preventDefault()
      unavailableRef.current()
    }
    renderer.domElement.addEventListener('webglcontextlost', contextLost)
    controllerRef.current = {
      orbit(angle) {
        const offset = camera.position.clone().sub(controls.target)
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)
        camera.position.copy(controls.target).add(offset)
        controls.update()
        dirty = true
      },
      zoom(factor) {
        const offset = camera.position.clone().sub(controls.target)
        offset.setLength(
          THREE.MathUtils.clamp(
            offset.length() * factor,
            controls.minDistance,
            controls.maxDistance,
          ),
        )
        camera.position.copy(controls.target).add(offset)
        controls.update()
        dirty = true
      },
      focus(id) {
        const body = bodies.get(id)
        if (!body) return
        following = id
        followedPosition.set(...positionAt(id, time))
        const direction = camera.position
          .clone()
          .sub(controls.target)
          .normalize()
        controls.target.copy(followedPosition)
        camera.position
          .copy(followedPosition)
          .addScaledVector(direction, Math.max(body.node.size * 3.8, 0.75))
        controls.update()
        dirty = true
      },
      reset() {
        following = null
        controls.reset()
        dirty = true
      },
    }
    let previousActive = ''
    let previousHighlight: string | null = null
    let previousRoute: string | null = null
    let previousZone: ZoneId | null = null
    const animate = (now: number) => {
      animationId = 0
      if (disposed || document.hidden || !visible) return
      scheduleAnimation()
      const delta = last ? Math.max(0, Math.min((now - last) / 1000, 0.08)) : 0
      last = now
      const moving = runningRef.current
      if (moving) {
        time += delta * 1.45
        dirty = true
      }
      if (previousActive !== active.current) {
        previousActive = active.current
        if (following !== active.current) following = null
        dirty = true
      }
      if (following) {
        const current = new THREE.Vector3(...positionAt(following, time))
        const delta = current.clone().sub(followedPosition)
        controls.target.add(delta)
        camera.position.add(delta)
        followedPosition.copy(current)
      }
      const highlight =
        hovered ??
        keyboardFocus.current ??
        (explicit.current ? active.current : null)
      if (previousHighlight !== highlight) {
        previousHighlight = highlight
        dirty = true
      }
      const highlightedZone =
        hoveredZone ?? zoneKeyboard.current ?? zoneFocus.current
      if (previousZone !== highlightedZone) {
        previousZone = highlightedZone
        dirty = true
      }
      const highlightedRoute = hoveredRoute ?? routeFocus.current
      if (previousRoute !== highlightedRoute) {
        previousRoute = highlightedRoute
        dirty = true
      }
      controls.update()
      camera.updateMatrixWorld()
      const due = frameDue(now)
      if (!dirty || !due) return
      if (moving && lastDraw > 0) recordLandingFrame(now - lastDraw)
      lastDraw = now
      dirty = false
      const positions = new Map<string, THREE.Vector3>()
      for (const n of nodes)
        positions.set(n.id, new THREE.Vector3(...positionAt(n.id, time)))
      // Prevent a cursor-centered dolly from entering a solid body's surface.
      for (const n of nodes) {
        const center = positions.get(n.id)!
        const offset = camera.position.clone().sub(center)
        const minimum = n.size + 0.12
        if (offset.length() < minimum) {
          if (offset.lengthSq() < 1e-8) offset.set(0, 0, 1)
          camera.position.copy(center).add(offset.setLength(minimum))
        }
      }
      camera.updateMatrixWorld()

      for (const [id, body] of bodies) {
        body.group.position.copy(positions.get(id)!)
        const distance = body.group.position.distanceTo(camera.position)
        const projectedRadius =
          (body.node.size * sceneHeight * renderer.getPixelRatio()) /
          (2 *
            Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) *
            Math.max(0.03, distance - body.node.size))
        const error =
          projectedRadius * (1 - Math.cos(Math.PI / body.lowSegments))
        body.mesh.geometry = error < 0.45 ? body.lowGeometry : body.fullGeometry
        const isSelected = id === highlight
        body.mesh.material.emissiveIntensity =
          id === 'owner'
            ? isSelected
              ? 1.32
              : 1.08
            : isSelected
              ? 0.13
              : hovered === id
                ? 0.09
                : 0.025
        body.mesh.rotation.y =
          id === 'web'
            ? neutronSpin(time)
            : time * (body.node.kind === 'planet' ? 0.22 : 0.45)
        if (body.station) body.station.rotation.y = 0.2 + time * 0.22
        body.ring.visible = isSelected && !orbits.has(id)
        body.ring.rotation.y = time * 0.25
        const showLabel =
          (body.node.kind !== 'moon' &&
            id !== 'owner' &&
            !id.startsWith('voyager-')) ||
          isSelected ||
          hovered === id
            ? true
            : false
        body.label.visible = diagnostics || showLabel
        if (diagnostics)
          body.label.element.style.visibility = showLabel ? 'visible' : 'hidden'
        body.label.element.classList.toggle('selected', isSelected)
        if (diagnostics) {
          body.label.element.dataset.spin = body.mesh.rotation.y.toFixed(3)
          body.label.element.dataset.world = positions
            .get(id)!
            .toArray()
            .map((v) => v.toFixed(3))
            .join(',')
          const projected = positions.get(id)!.clone().project(camera)
          body.label.element.dataset.screen = [
            (projected.x * 0.5 + 0.5) * sceneWidth,
            (-projected.y * 0.5 + 0.5) * sceneHeight,
          ]
            .map((v) => v.toFixed(1))
            .join(',')
        }
        const orbit = orbits.get(id)
        if (orbit && body.node.parent)
          orbit.position.copy(positions.get(body.node.parent)!)
        if (orbit) {
          orbit.visible = isSelected
          ;(orbit.material as THREE.LineBasicMaterial).opacity = 0.94
          if (diagnostics) {
            body.label.element.dataset.orbitCenter = orbit.position
              .toArray()
              .map((v) => v.toFixed(3))
              .join(',')
            body.label.element.dataset.orbitRadius =
              body.node.orbit.radius.toFixed(3)
          }
        }
      }
      sunTime.value = time
      if (ejecta)
        ejecta.pixelScale.value = sceneHeight * renderer.getPixelRatio()
      wind.update(time)
      belts.forEach((belt) => {
        belt.update(time)
        belt.setLOD(camera, sceneHeight * renderer.getPixelRatio())
        belt.highlight(belt.id === highlightedZone)
        belt.label.element.classList.toggle(
          'highlighted',
          belt.id === highlightedZone,
        )
      })
      for (const link of links) {
        const a = positions.get(link.a)!,
          b = positions.get(link.b)!
        const selectedLink = link.id === highlightedRoute
        const connected = link.a === highlight || link.b === highlight
        link.curveLine.visible = selectedLink
        const craftVisible =
          selectedLink || connected || link.publicLink || link.privateLink
        if (link.craft) link.craft.visible = craftVisible
        // A hidden route needs no curve; diagnostics still report every position.
        if (!craftVisible && !diagnostics) {
          if (link.label) {
            link.label.visible = false
            link.label.element.dataset.shuttleVisible = 'false'
          }
          continue
        }
        const path = curvedRoute(a, b)
        if (selectedLink) {
          const data = link.curveLine.geometry.getAttribute(
            'position',
          ) as THREE.BufferAttribute
          for (let i = 0; i < 25; i++) {
            const p = path.getPoint(i / 24)
            data.setXYZ(i, p.x, p.y, p.z)
          }
          data.needsUpdate = true
        }
        if (link.craft) {
          const cycle = (time * 0.14 + link.offset) % 2
          const forward = cycle <= 1,
            t = forward ? cycle : 2 - cycle
          const point = path.getPoint(t)
          const tangent = path
            .getTangent(t)
            .normalize()
            .multiplyScalar(forward ? 1 : -1)
          link.craft.position.copy(point)
          link.craft.quaternion.setFromUnitVectors(
            new THREE.Vector3(0, 1, 0),
            tangent,
          )
          if (link.label) {
            link.label.element.dataset.shuttleVisible = String(
              link.craft.visible,
            )
            link.label.visible = diagnostics || selectedLink
            if (diagnostics)
              link.label.element.style.visibility = selectedLink
                ? 'visible'
                : 'hidden'
            if (diagnostics) {
              const projected = point.clone().project(camera)
              link.label.element.dataset.screen = [
                (projected.x * 0.5 + 0.5) * sceneWidth,
                (-projected.y * 0.5 + 0.5) * sceneHeight,
              ]
                .map((v) => v.toFixed(1))
                .join(',')
            }
          }
        }
      }
      if (pointerInside && lastPointer && !dragging) {
        scene.updateMatrixWorld(true)
        const hit = getHit(lastPointer),
          next = hit?.nodeId ?? null,
          nextRoute = hit?.routeId ?? null,
          nextZone = hit?.zoneId ?? null
        if (
          next !== hovered ||
          nextRoute !== hoveredRoute ||
          nextZone !== hoveredZone
        ) {
          hovered = next
          hoveredRoute = nextRoute
          hoveredZone = nextZone
          dirty = true
        }
        renderer.domElement.style.cursor =
          hovered || hoveredRoute || hoveredZone ? 'pointer' : 'grab'
      }
      renderer.render(scene, camera)
      smoothing?.apply(renderer, camera)
      labels.render(scene, camera)
      element.dataset.sceneTime = time.toFixed(2)
      element.dataset.lightPosition = solarLight.position.toArray().join(',')
      element.dataset.cameraDistance = camera.position
        .distanceTo(controls.target)
        .toFixed(3)
      element.dataset.following = following ?? ''
      element.dataset.shuttles = String(
        links.filter((link) => link.craft?.visible).length,
      )
      element.dataset.hoveredRoute = hoveredRoute ?? ''
      element.dataset.highlightedZone = highlightedZone ?? ''
      element.dataset.hoveredZone = hoveredZone ?? ''
      element.dataset.hoveredNode = hovered ?? ''
      element.dataset.visibleRoutes = String(
        links.filter((link) => link.curveLine.visible).length,
      )
      element.dataset.asteroidBands = String(belts.length)
      element.dataset.visibleOrbits = String(
        [...orbits.values()].filter((orbit) => orbit.visible).length,
      )
    }
    scheduleAnimation()
    return () => {
      disposed = true
      visible = false
      stopAnimation()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      observer.disconnect()
      intersection.disconnect()
      controls.dispose()
      renderer.domElement.removeEventListener('webglcontextlost', contextLost)
      renderer.domElement.removeEventListener('pointerenter', enter)
      renderer.domElement.removeEventListener('pointerleave', leave)
      renderer.domElement.removeEventListener('pointerdown', pointerDown)
      renderer.domElement.removeEventListener('pointermove', pointerMove)
      renderer.domElement.removeEventListener('pointerup', pointerUp)
      const geometries = new Set<THREE.BufferGeometry>()
      const materials = new Set<THREE.Material>()
      scene.traverse((object) => {
        if (object instanceof THREE.InstancedMesh) object.dispose()
        if (
          object instanceof THREE.Mesh ||
          object instanceof THREE.Line ||
          object instanceof THREE.Points
        ) {
          geometries.add(object.geometry)
          const values = Array.isArray(object.material)
            ? object.material
            : [object.material]
          values.forEach((material) => materials.add(material))
        }
      })
      bodies.forEach((body) => {
        geometries.add(body.fullGeometry)
        geometries.add(body.lowGeometry)
      })
      geometries.forEach((geometry) => geometry.dispose())
      materials.forEach((material) => material.dispose())
      textureList.forEach((texture) => texture.dispose())
      smoothing?.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      labels.dispose()
      controllerRef.current = null
    }
  }, [controllerRef])
  return (
    <div
      ref={root}
      className="landing-planet-scene"
      data-renderer="three"
      aria-label="Interactive three-dimensional planetary architecture"
    />
  )
}
