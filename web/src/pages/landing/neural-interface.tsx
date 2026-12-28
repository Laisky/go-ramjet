import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { sites } from './data'
import { neuralGPU } from './neural-gpu'

const branches = [
  {
    id: 'personal',
    label: 'Knowledge',
    category: 'Personal',
    description: 'Writing, wiki, and my public profile.',
    angle: 3.9,
    color: '#9dc6ec',
  },
  {
    id: 'ai',
    label: 'AI / Dev',
    category: 'AI & developer',
    description: 'Model APIs, development tools, and experiments.',
    angle: 5.35,
    color: '#e5b879',
  },
  {
    id: 'tools',
    label: 'Tools',
    category: 'Tools',
    description: 'Everyday utilities, notes, and account access.',
    angle: 0.06,
    color: '#9dc6ec',
  },
  {
    id: 'media',
    label: 'Media',
    category: 'Storage & media',
    description: 'Object storage, file access, and media tools.',
    angle: 1.25,
    color: '#d3b884',
  },
  {
    id: 'infra',
    label: 'Systems',
    category: 'Infrastructure',
    description: 'Network services, gateways, and public status.',
    angle: 2.45,
    color: '#8eb8cf',
  },
] as const

type Point = { x: number; y: number; depth: number }

/** signalPoint projects an organic three-dimensional filament, not a static geometric logo. */
function signalPoint(
  angle: number,
  strand: number,
  time: number,
  width: number,
  height: number,
): Point {
  const v = (strand * Math.PI * 2) / 21
  const wave =
    0.29 * Math.sin(2 * angle + v + time * 0.22) + 0.1 * Math.cos(5 * angle - v)
  const r = 1.0 + wave
  const x = r * Math.cos(angle)
  const y =
    (0.7 + 0.09 * Math.cos(v)) * r * Math.sin(angle) +
    0.12 * Math.sin(3 * angle + v)
  const z = 0.4 * Math.sin(2 * angle + v) + 0.19 * Math.cos(angle * 3 - v)
  const yaw = 0.28 * Math.sin(time * 0.19),
    pitch = 0.25 + 0.11 * Math.sin(time * 0.15)
  const a = x * Math.cos(yaw) - z * Math.sin(yaw),
    b = x * Math.sin(yaw) + z * Math.cos(yaw)
  const c = y * Math.cos(pitch) - b * Math.sin(pitch),
    depth = y * Math.sin(pitch) + b * Math.cos(pitch)
  const scale = (Math.min(width, height) * 0.38) / (1 - depth * 0.18)
  return { x: width * 0.5 + a * scale, y: height * 0.51 + c * scale, depth }
}

/** Follow the exact piecewise-linear curve drawn by the GPU/Canvas2D. Screen
 * Y increases downwards, so decreasing phase travels counterclockwise. */
function markerPoint(
  angle: number,
  strand: number,
  time: number,
  width: number,
  height: number,
): Point {
  const segment = (Math.PI * 2) / 78
  const phase = angle - time * 0.36
  const lower = Math.floor(phase / segment) * segment
  const t = (phase - lower) / segment
  const a = signalPoint(lower, strand, time, width, height)
  const b = signalPoint(lower + segment, strand, time, width, height)
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    depth: a.depth + (b.depth - a.depth) * t,
  }
}

/** NeuralInterface draws an original living projected signal field linked to real directory categories. */
export function NeuralInterface({
  onExplore,
}: {
  onExplore: (category: string) => void
}) {
  const [selected, setSelected] = useState<string>('personal')
  const current =
    branches.find((branch) => branch.id === selected) ?? branches[0]
  const count = sites.filter(
    (site) => site.category === current.category,
  ).length
  const canvas = useRef<HTMLCanvasElement>(null)
  const active = useRef(selected)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const anchors = useRef<Point[]>([])
  useEffect(() => {
    active.current = selected
  }, [selected])
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    let ctx: CanvasRenderingContext2D | null
    try {
      ctx = element.getContext('2d')
    } catch {
      return
    }
    if (!ctx) return
    const context = ctx
    const diagnostics =
      import.meta.env.DEV &&
      new URLSearchParams(location.search).has('landingDiagnostics')
    const gpuCanvas = document.createElement('canvas')
    gpuCanvas.className = 'neural-gpu-field'
    gpuCanvas.setAttribute('aria-hidden', 'true')
    let gpu: ReturnType<typeof neuralGPU> = null
    try {
      gpu = neuralGPU(gpuCanvas)
    } catch {
      /* original canvas fallback */
    }
    if (gpu) element.before(gpuCanvas)
    const contextLost = () => {
      gpu?.dispose()
      gpu = null
      gpuCanvas.remove()
      previous = ''
    }
    gpuCanvas.addEventListener('webglcontextlost', contextLost)

    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 1,
      height = 1,
      dpr = 1,
      time = 0,
      last = performance.now(),
      lastDraw = 0,
      visible = true,
      frame = 0,
      previous = ''
    const resize = () => {
      width = element.clientWidth
      height = element.clientHeight
      dpr = Math.min(devicePixelRatio, 1.5)
      element.width = Math.max(1, Math.round(width * dpr))
      element.height = Math.max(1, Math.round(height * dpr))
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (gpu) {
        gpuCanvas.width = element.width
        gpuCanvas.height = element.height
      }
      previous = ''
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    let disposed = false
    const suspend = () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      last = performance.now()
    }
    const schedule = () => {
      if (!disposed && visible && !document.hidden && !frame)
        frame = requestAnimationFrame(draw)
    }
    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      previous = ''
      if (visible) schedule()
      else suspend()
    })
    intersection.observe(element)
    const onVisibilityChange = () => {
      if (document.hidden) suspend()
      else {
        previous = ''
        last = performance.now()
        schedule()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    const draw = (now: number) => {
      frame = 0
      if (disposed || !visible || document.hidden) return
      schedule()
      const elapsed = Math.max(0, Math.min((now - last) / 1000, 0.08))
      last = now
      if (width <= 0 || height <= 0) return
      const moving = !media.matches
      if (moving) time += elapsed
      const marker =
        active.current +
        JSON.stringify(pointer.current) +
        width +
        height +
        moving +
        Boolean(element.closest('.landing-light'))
      if (now - lastDraw < 40 || (!moving && marker === previous)) return
      lastDraw = now
      previous = marker
      context.clearRect(0, 0, width, height)
      const light = element.closest('.landing-light') !== null
      const selectedIndex = Math.max(
        0,
        branches.findIndex((branch) => branch.id === active.current),
      )
      const primary = light ? '#4a729d' : '#a1c2e2'
      const highlight = light ? '#79551f' : branches[selectedIndex].color
      // Draw fine curves as depth-weighted segments. The shape and flow are original procedural art.
      if (gpu) gpu.draw(time, width, height, selectedIndex, primary, highlight)
      else {
        const segments: { a: Point; b: Point; strand: number }[] = []
        const strands = width < 320 ? 15 : 21
        for (let strand = 0; strand < strands; strand++) {
          let a = signalPoint(0, strand, time, width, height)
          for (let j = 1; j <= 78; j++) {
            const b = signalPoint(
              (j / 78) * Math.PI * 2,
              strand,
              time,
              width,
              height,
            )
            segments.push({ a, b, strand })
            a = b
          }
        }
        segments.sort((a, b) => a.a.depth + a.b.depth - (b.a.depth + b.b.depth))
        for (const segment of segments) {
          const depth = (segment.a.depth + segment.b.depth) * 0.5
          const signal = segment.strand === selectedIndex * 3
          context.strokeStyle = signal ? highlight : primary
          context.globalAlpha = signal
            ? 0.62
            : Math.max(0.06, Math.min(0.31, 0.14 + depth * 0.13))
          context.lineWidth = signal ? 1.05 : 0.55
          context.beginPath()
          context.moveTo(segment.a.x, segment.a.y)
          context.lineTo(segment.b.x, segment.b.y)
          context.stroke()
        }
      }
      // Real category anchors are attached to different points in the same living field.
      anchors.current = branches.map((branch, index) =>
        index === selectedIndex
          ? markerPoint(branch.angle, index * 3, time, width, height)
          : signalPoint(branch.angle, index * 3, time, width, height),
      )
      if (diagnostics) {
        const chosen = anchors.current[selectedIndex]
        element.dataset.selectedMarker = [
          selectedIndex,
          time,
          chosen.x,
          chosen.y,
        ].join(',')
      }
      for (const [index, point] of anchors.current.entries()) {
        const chosen = index === selectedIndex
        context.globalAlpha = chosen ? 1 : 0.56
        context.fillStyle = chosen ? highlight : primary
        context.beginPath()
        context.arc(point.x, point.y, chosen ? 3.3 : 2, 0, Math.PI * 2)
        context.fill()
        if (chosen) {
          context.globalAlpha = 0.57
          context.strokeStyle = highlight
          context.lineWidth = 0.8
          context.beginPath()
          context.arc(point.x, point.y, 10, 0, Math.PI * 1.6)
          context.stroke()
          context.globalAlpha = 0.9
          context.font = '500 10px "IBM Plex Sans", sans-serif'
          const text = branches[index].label
          const offset =
            point.x > width * 0.65 ? -context.measureText(text).width - 17 : 17
          context.fillText(text, point.x + offset, point.y - 10)
        }
      }
      if (pointer.current) {
        context.globalAlpha = 0.38
        context.strokeStyle = highlight
        context.lineWidth = 0.65
        context.beginPath()
        context.arc(pointer.current.x, pointer.current.y, 15, 0, Math.PI * 2)
        context.stroke()
        const a = anchors.current[selectedIndex]
        context.setLineDash([3, 6])
        context.beginPath()
        context.moveTo(pointer.current.x, pointer.current.y)
        context.lineTo(a.x, a.y)
        context.stroke()
        context.setLineDash([])
      }
      context.globalAlpha = 1
      element.dataset.motion = moving ? 'animated' : 'still'
    }
    schedule()
    return () => {
      disposed = true
      gpuCanvas.removeEventListener('webglcontextlost', contextLost)
      gpu?.dispose()
      gpuCanvas.remove()
      suspend()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      observer.disconnect()
      intersection.disconnect()
    }
  }, [])
  return (
    <div
      className="landing-art landing-neural"
      role="group"
      aria-label="Personal matrix explorer"
    >
      <canvas
        ref={canvas}
        className="neural-field"
        aria-hidden="true"
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect()
          const here = {
            x: event.clientX - bounds.left,
            y: event.clientY - bounds.top,
          }
          pointer.current = here
          const nearest = anchors.current
            .map((point, index) => ({
              index,
              distance: Math.hypot(here.x - point.x, here.y - point.y),
            }))
            .sort((a, b) => a.distance - b.distance)[0]
          if (nearest && nearest.distance < 34)
            setSelected(branches[nearest.index].id)
        }}
        onPointerLeave={() => {
          pointer.current = null
        }}
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect()
          const nearest = anchors.current
            .map((point, index) => ({
              index,
              distance: Math.hypot(
                event.clientX - bounds.left - point.x,
                event.clientY - bounds.top - point.y,
              ),
            }))
            .sort((a, b) => a.distance - b.distance)[0]
          if (nearest) setSelected(branches[nearest.index].id)
        }}
      />
      <div
        className="neural-choices"
        role="group"
        aria-label="Inspect project categories"
      >
        {branches.map((branch) => (
          <button
            key={branch.id}
            aria-label={'Inspect ' + branch.category}
            aria-pressed={branch.id === selected}
            onFocus={() => setSelected(branch.id)}
            onPointerEnter={() => setSelected(branch.id)}
            onClick={() => setSelected(branch.id)}
          >
            {branch.label}
          </button>
        ))}
      </div>
      <div className="neural-readout" aria-live="polite">
        <div>
          <span className="neural-readout-kicker">
            Selected link / {count} sites
          </span>
          <strong>{current.category}</strong>
          <p>{current.description}</p>
        </div>
        <button
          aria-label={'Explore ' + current.category}
          onClick={() => onExplore(current.category)}
        >
          <ArrowUpRight size={17} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
