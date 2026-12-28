import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'

type Placed = {
  label: CSS2DObject
  shown: boolean
  transform: string
  order: number
  width: number
  height: number
  distance: number
}

/** labelLayer replaces CSS2DRenderer for the CSS2DObject captions of one scene.
 * Every caption owns a compositor layer (will-change in interface.css), so moving
 * it only changes a transform. CSS2DRenderer captions share the page's layer: each
 * moved caption repaints and re-rasterizes the page tiles above the canvas on every
 * frame, which costs far more than drawing the WebGL scene. Styles are written only
 * when they change, and caption sizes are cached to avoid layout reads. onResize
 * runs after a caption changes size, for example when the web font arrives. */
export function labelLayer(onResize: () => void) {
  const domElement = document.createElement('div')
  const placed: Placed[] = []
  const world = new THREE.Vector3()
  const cameraPosition = new THREE.Vector3()
  let width = 1
  let height = 1
  const measure = (item: Placed) => {
    item.width = item.label.element.offsetWidth
    item.height = item.label.element.offsetHeight
  }
  const sizes = new ResizeObserver(() => {
    for (const item of placed) if (item.shown) measure(item)
    onResize()
  })
  /** collect registers the scene's captions once; the scene never adds more. */
  const collect = (scene: THREE.Scene) => {
    scene.traverse((label) => {
      if (!(label instanceof CSS2DObject)) return
      label.element.style.display = 'none'
      domElement.append(label.element)
      sizes.observe(label.element)
      placed.push({
        label,
        shown: false,
        transform: '',
        order: 0,
        width: 0,
        height: 0,
        distance: 0,
      })
    })
  }
  return {
    domElement,
    /** setSize stores the layer size in CSS pixels. */
    setSize(nextWidth: number, nextHeight: number) {
      width = nextWidth
      height = nextHeight
    },
    /** render places visible captions. Call it after WebGLRenderer.render, which
     * updates the world matrices. Captions snap to device pixels for crisp text. */
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
      if (placed.length === 0) collect(scene)
      const ratio = window.devicePixelRatio || 1
      const snap = (value: number) => Math.round(value * ratio) / ratio
      cameraPosition.setFromMatrixPosition(camera.matrixWorld)
      for (const item of placed) {
        const { label } = item
        let shown = label.visible && label.parent?.visible !== false
        if (shown) {
          world.setFromMatrixPosition(label.matrixWorld)
          item.distance = world.distanceToSquared(cameraPosition)
          world.project(camera)
          shown = world.z >= -1 && world.z <= 1
        }
        if (shown !== item.shown) {
          item.shown = shown
          label.element.style.display = shown ? '' : 'none'
        }
        if (!shown) continue
        if (item.width === 0) measure(item)
        const x = snap((world.x * 0.5 + 0.5) * width - item.width / 2)
        const y = snap((-world.y * 0.5 + 0.5) * height - item.height / 2)
        const transform = `translate(${x}px, ${y}px)`
        if (transform === item.transform) continue
        item.transform = transform
        label.element.style.transform = transform
      }
      // Nearer captions overlap farther ones.
      const drawn = placed.filter((item) => item.shown)
      drawn.sort((a, b) => b.distance - a.distance)
      drawn.forEach((item, index) => {
        if (item.order === index + 1) return
        item.order = index + 1
        item.label.element.style.zIndex = String(item.order)
      })
    },
    /** dispose stops observing and removes the layer with every caption. */
    dispose() {
      sizes.disconnect()
      domElement.remove()
      placed.length = 0
    },
  }
}
