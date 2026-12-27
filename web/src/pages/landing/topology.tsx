import { useState, useRef } from 'react'
import { colors, nodes, edges } from './data'

import { project } from './projection'

/** Topology renders a truly projected 3D scene with orbit, zoom and keyboard-accessible 2D mode. */
export function Topology() {
  const [mode, setMode] = useState<'3D' | '2D'>(() =>
    window.matchMedia('(max-width: 680px)').matches ? '2D' : '3D',
  )
  const [active, setActive] = useState<string>('edge')
  const [yaw, setYaw] = useState(-0.16),
    [pitch, setPitch] = useState(0.16),
    [zoom, setZoom] = useState(1)
  const dragging = useRef<{
    x: number
    y: number
    yaw: number
    pitch: number
  } | null>(null)
  const node = nodes.find((n) => n.id === active) ?? nodes[0]
  const positions = Object.fromEntries(
    nodes.map((n) => [n.id, project(n.pos, yaw, pitch, zoom)]),
  )
  const sorted = [...nodes].sort(
    (a, b) => positions[a.id].depth - positions[b.id].depth,
  )
  return (
    <div className="landing-map">
      <div className="landing-map-top">
        <b>
          <span className="landing-dot" /> Infrastructure explorer
        </b>
        <div className="landing-view-buttons">
          <button aria-pressed={mode === '3D'} onClick={() => setMode('3D')}>
            3D
          </button>
          <button aria-pressed={mode === '2D'} onClick={() => setMode('2D')}>
            2D
          </button>
          {mode === '3D' && (
            <>
              <button
                aria-label="Orbit left"
                onClick={() => setYaw((v) => v - 0.24)}
              >
                ←
              </button>
              <button
                aria-label="Orbit right"
                onClick={() => setYaw((v) => v + 0.24)}
              >
                →
              </button>
              <button
                aria-label="Zoom out"
                onClick={() => setZoom((v) => Math.max(0.65, v - 0.12))}
              >
                −
              </button>
              <button
                aria-label="Zoom in"
                onClick={() => setZoom((v) => Math.min(1.5, v + 0.12))}
              >
                +
              </button>
              <button
                onClick={() => {
                  setYaw(-0.16)
                  setPitch(0.16)
                  setZoom(1)
                }}
              >
                Reset
              </button>
            </>
          )}
        </div>
      </div>
      <div className="landing-map-grid">
        <div className="landing-visual">
          {mode === '3D' ? (
            <svg
              viewBox="0 0 800 470"
              className="landing-scene"
              role="img"
              aria-label="Interactive 3D topology. Orbit and zoom with controls; choose a node using the buttons below."
              onPointerDown={(e) => {
                if ((e.target as Element).closest('[data-node]')) return
                dragging.current = { x: e.clientX, y: e.clientY, yaw, pitch }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                const d = dragging.current
                if (d) {
                  setYaw(d.yaw + (e.clientX - d.x) * 0.008)
                  setPitch(
                    Math.max(
                      -1.2,
                      Math.min(1.2, d.pitch + (e.clientY - d.y) * 0.008),
                    ),
                  )
                }
              }}
              onPointerUp={() => {
                dragging.current = null
              }}
              onPointerCancel={() => {
                dragging.current = null
              }}
            >
              <defs>
                <radialGradient id="landingGlow">
                  <stop stopColor="#285451" />
                  <stop offset="1" stopColor="#111a24" />
                </radialGradient>
              </defs>
              <rect width="800" height="470" fill="url(#landingGlow)" />
              {Array.from({ length: 13 }, (_, i) => i - 6).flatMap((i) => {
                const a = project([i, -3.4, -6], yaw, pitch, zoom),
                  b = project([i, -3.4, 6], yaw, pitch, zoom),
                  c = project([-6, -3.4, i], yaw, pitch, zoom),
                  d = project([6, -3.4, i], yaw, pitch, zoom)
                return [
                  <line
                    key={'x' + i}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="#2d4b51"
                  />,
                  <line
                    key={'y' + i}
                    x1={c.x}
                    y1={c.y}
                    x2={d.x}
                    y2={d.y}
                    stroke="#2d4b51"
                  />,
                ]
              })}
              {edges.map(([a, b]) => (
                <line
                  key={a + b}
                  x1={positions[a].x}
                  y1={positions[a].y}
                  x2={positions[b].x}
                  y2={positions[b].y}
                  stroke={active === a || active === b ? '#8ae2c7' : '#537982'}
                  strokeOpacity={active === a || active === b ? 1 : 0.55}
                  strokeWidth={active === a || active === b ? 2.2 : 1.4}
                />
              ))}
              {sorted.map((n) => {
                const p = positions[n.id],
                  selected = active === n.id
                return (
                  <g
                    key={n.id}
                    data-node={n.id}
                    className="landing-graph-node"
                    onClick={() => setActive(n.id)}
                    transform={
                      'translate(' +
                      p.x +
                      ' ' +
                      p.y +
                      ') scale(' +
                      p.scale +
                      ')'
                    }
                  >
                    <ellipse
                      rx={selected ? 30 : 24}
                      ry="11"
                      cy="20"
                      fill="none"
                      stroke={colors[n.type]}
                      strokeOpacity=".8"
                    />
                    <path
                      d="M-20 -10 0 -22 20 -10 0 2Z"
                      fill={colors[n.type]}
                      fillOpacity=".95"
                    />
                    <path
                      d="M-20 -10 0 2 0 24 -20 12Z"
                      fill={colors[n.type]}
                      fillOpacity=".55"
                    />
                    <path
                      d="M20 -10 0 2 0 24 20 12Z"
                      fill={colors[n.type]}
                      fillOpacity=".72"
                    />
                    <rect
                      x="-66"
                      y="-47"
                      width="132"
                      height="23"
                      rx="6"
                      fill="#13242d"
                      stroke={selected ? colors[n.type] : '#42636a'}
                    />
                    <text
                      y="-31"
                      textAnchor="middle"
                      fontSize="12"
                      fill="#effaf6"
                      fontWeight={selected ? 700 : 500}
                    >
                      {n.label}
                    </text>
                  </g>
                )
              })}
            </svg>
          ) : (
            <div className="landing-flat">
              {nodes.map((n) => (
                <button
                  key={n.id}
                  aria-pressed={active === n.id}
                  onClick={() => setActive(n.id)}
                >
                  <span
                    className={'landing-node-dot ' + n.type.toLowerCase()}
                  />
                  <small>{n.type}</small>
                  <strong>{n.label}</strong>
                </button>
              ))}
            </div>
          )}
          <div className="landing-map-hint">
            {mode === '3D'
              ? 'Drag to orbit · controls to zoom · select a node'
              : 'Select a node · relationships appear in the detail panel'}
          </div>
        </div>
        <aside className="landing-detail" aria-live="polite">
          <div className="landing-kicker">Selected node</div>
          <span className={'landing-type ' + node.type.toLowerCase()}>
            {node.type}
          </span>
          <h3>{node.label}</h3>
          <p>{node.description}</p>
          <div className="landing-kicker">Connections</div>
          <div className="landing-connections">
            {edges
              .filter((e) => e[0] === active || e[1] === active)
              .map(([a, b, relation]) => {
                const id = a === active ? b : a
                return (
                  <button key={a + b} onClick={() => setActive(id)}>
                    {nodes.find((n) => n.id === id)?.label}
                    <small>{relation}</small>
                  </button>
                )
              })}
          </div>
        </aside>
      </div>
      <div
        className="landing-node-buttons"
        role="group"
        aria-label="Select infrastructure node"
      >
        {nodes.map((n) => (
          <button
            key={n.id}
            aria-pressed={active === n.id}
            onClick={() => setActive(n.id)}
          >
            {n.label}
          </button>
        ))}
      </div>
    </div>
  )
}
