import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { labelLayer } from './label-layer'

let resized: () => void
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('devicePixelRatio', 2)
})
afterEach(() => vi.unstubAllGlobals())

/** setup builds two captioned groups in front of a camera and a spy on each style. */
function setup() {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(43, 2, 0.1, 100)
  camera.position.z = 10
  const make = (text: string, x: number, z: number) => {
    const group = new THREE.Group()
    group.position.set(x, 0, z)
    const element = document.createElement('span')
    element.textContent = text
    Object.defineProperty(element, 'offsetWidth', { value: 41 })
    Object.defineProperty(element, 'offsetHeight', { value: 20 })
    const label = new CSS2DObject(element)
    group.add(label)
    scene.add(group)
    return { group, element, label }
  }
  const near = make('near', 0, 2)
  const far = make('far', 1, -2)
  const onResize = vi.fn()
  const layer = labelLayer(onResize)
  layer.setSize(800, 400)
  const render = () => {
    camera.updateMatrixWorld()
    scene.updateMatrixWorld()
    layer.render(scene, camera)
  }
  return { near, far, layer, render, onResize }
}

it('centers captions on their anchor and snaps them to device pixels', () => {
  const { near, far, render } = setup()
  render()
  // 400 - 41 / 2 = 379.5, which is a whole device pixel at ratio 2.
  expect(near.element.style.transform).toBe('translate(379.5px, 190px)')
  const x = Number(
    /translate\(([\d.]+)px/.exec(far.element.style.transform)?.[1],
  )
  expect(x * 2).toBe(Math.round(x * 2))
  expect(x).toBeGreaterThan(379.5)
})

it('stacks nearer captions above farther ones', () => {
  const { near, far, render } = setup()
  render()
  expect(Number(near.element.style.zIndex)).toBeGreaterThan(
    Number(far.element.style.zIndex),
  )
})

it('writes no style while nothing on screen moves', async () => {
  const { layer, render, far } = setup()
  render()
  const observer = new MutationObserver(() => {})
  observer.observe(layer.domElement, { attributes: true, subtree: true })
  render()
  expect(observer.takeRecords()).toHaveLength(0)
  far.group.position.x += 1
  render()
  expect(observer.takeRecords()).toHaveLength(1)
  observer.disconnect()
})

it('hides captions that are invisible, have a hidden anchor, or leave the view', () => {
  const { near, far, render } = setup()
  render()
  near.label.visible = false
  far.group.visible = false
  render()
  expect(near.element.style.display).toBe('none')
  expect(far.element.style.display).toBe('none')
  near.label.visible = true
  near.group.position.z = 20
  far.group.visible = true
  render()
  expect(near.element.style.display).toBe('none')
  expect(far.element.style.display).toBe('')
})

it('asks for a redraw when a web font changes caption sizes', () => {
  const { layer, render, onResize } = setup()
  render()
  resized()
  expect(onResize).toHaveBeenCalledOnce()
  layer.dispose()
  expect(layer.domElement.isConnected).toBe(false)
})
