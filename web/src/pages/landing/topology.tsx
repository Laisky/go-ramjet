import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Info, Maximize2, Minimize2 } from 'lucide-react'
import {
  zones,
  nodes,
  edges,
  isPrivateInterZone,
  type ZoneId,
} from './orbit-data'
import type { SceneControls } from './planet-scene'
import { setLandingRenderMode } from '@/telemetry/landing-diagnostics'

const PlanetScene = lazy(() =>
  Promise.all([
    import('./planet-scene'),
    import('./world-texture').then((m) => m.preloadWorldTextures()),
  ]).then(([module]) => ({ default: module.PlanetScene })),
)

/** Topology renders a conceptual volumetric host universe with an accessible grouped service list. */
export function Topology() {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [mode, setMode] = useState<'3D' | '2D'>(() =>
    window.matchMedia('(max-width: 680px)').matches ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? '2D'
      : '3D',
  )
  useEffect(() => {
    setLandingRenderMode(mode === '3D' ? 'webgl2' : '2d')
  }, [mode])
  const map = useRef<HTMLDivElement>(null)
  const expandButton = useRef<HTMLButtonElement>(null)
  const [nativeExpanded, setNativeExpanded] = useState(false)
  const [overlayExpanded, setOverlayExpanded] = useState(false)
  const expanded = nativeExpanded || overlayExpanded
  const [fullscreenDetails, setFullscreenDetails] = useState(false)
  const detailsButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let wasExpanded = false
    const synchronize = () => {
      const isExpanded = document.fullscreenElement === map.current
      setNativeExpanded(isExpanded)
      if (wasExpanded && !isExpanded) {
        setFullscreenDetails(false)
        expandButton.current?.focus({ preventScroll: true })
      }
      wasExpanded = isExpanded
    }
    document.addEventListener('fullscreenchange', synchronize)
    return () => document.removeEventListener('fullscreenchange', synchronize)
  }, [])
  useEffect(() => {
    if (!overlayExpanded) return
    const saved = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = saved
    }
  }, [overlayExpanded])
  async function toggleFullscreen() {
    if (document.fullscreenElement === map.current) {
      await document.exitFullscreen()
      return
    }
    if (overlayExpanded) {
      setOverlayExpanded(false)
      setFullscreenDetails(false)
      expandButton.current?.focus({ preventScroll: true })
      return
    }
    setFullscreenDetails(false)
    if (map.current?.requestFullscreen) {
      try {
        await map.current.requestFullscreen()
        return
      } catch {
        // Unsupported/denied native fullscreen falls back to an in-page overlay.
      }
    }
    setOverlayExpanded(true)
  }
  const visual = useRef<HTMLDivElement>(null)
  const [sceneRequested, requestScene] = useState(
    () => typeof IntersectionObserver === 'undefined',
  )
  useEffect(() => {
    const element = visual.current
    if (sceneRequested || !element) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          requestScene(true)
          observer.disconnect()
        }
      },
      { rootMargin: '480px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [sceneRequested])

  const [active, setActive] = useState('hosted')
  const [engaged, setEngaged] = useState(false)
  const [route, setRoute] = useState<string | null>(null)
  const [zoneSelected, setZoneSelected] = useState<ZoneId | null>(null)
  const [zoneFocused, setZoneFocused] = useState<ZoneId | null>(null)
  const chosenRoute = edges.find(([a, b]) => a + ':' + b === route)
  const [focused, setFocused] = useState<string | null>(null)
  const detail = useRef<HTMLElement>(null)
  useEffect(() => {
    if (detail.current) detail.current.scrollTop = 0
  }, [active, route, zoneSelected])
  const select = (id: string) => {
    setRoute(null)
    setZoneSelected(null)
    setActive(id)
    setEngaged(true)
  }
  const chooseZone = (id: ZoneId) => {
    setZoneSelected(id)
    setRoute(null)
    setEngaged(false)
    setFocused(null)
  }
  const chooseRoute = (id: string) => {
    setRoute(id)
    setZoneSelected(null)
    setEngaged(false)
    setFocused(null)
    setZoneFocused(null)
  }
  const clearSelection = () => {
    setActive('')
    setEngaged(false)
    setFocused(null)
    setRoute(null)
    setZoneSelected(null)
    setZoneFocused(null)
  }
  const [playing, setPlaying] = useState(true)
  const [unavailable, setUnavailable] = useState(false)
  const scene = useRef<SceneControls | null>(null)
  const node = nodes.find((n) => n.id === active) ?? nodes[0]
  const parent = node.parent
    ? nodes.find((n) => n.id === node.parent)
    : undefined
  const host = parent ?? node
  const satellites = nodes.filter((n) => n.parent === host.id)
  const roots = nodes.filter((n) => !n.parent)
  const zone = zones.find((z) => z.id === node.zone)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => setReduced(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  const renderNodeButton = (n: typeof node) => (
    <button
      key={n.id}
      aria-pressed={!!active && !zoneSelected && !route && active === n.id}
      onClick={() => select(n.id)}
    >
      <span className={'landing-node-dot ' + n.type.toLowerCase()} />
      <small>
        {n.kind === 'planet'
          ? 'Host planet'
          : n.kind === 'moon'
            ? 'Service moon'
            : n.kind === 'exoplanet'
              ? 'Exoplanet'
              : n.id === 'web'
                ? 'Public star'
                : n.type}
      </small>
      <strong>{n.label}</strong>
    </button>
  )
  return (
    <div
      ref={map}
      role={overlayExpanded ? 'dialog' : undefined}
      aria-modal={overlayExpanded || undefined}
      aria-label={overlayExpanded ? 'Infrastructure explorer' : undefined}
      className={
        'landing-map' +
        (overlayExpanded ? ' landing-map-expanded' : '') +
        (expanded && fullscreenDetails ? ' landing-map-details-open' : '')
      }
      onKeyDown={(event) => {
        // Overlay fallback must keep keyboard focus inside the expanded explorer.
        if (overlayExpanded && event.key === 'Tab') {
          const items = Array.from(
            map.current?.querySelectorAll<HTMLElement>(
              'button:not(:disabled), a[href], summary, [tabindex="0"]',
            ) ?? [],
          ).filter((item) => item.getClientRects().length > 0)
          const first = items[0],
            last = items[items.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last?.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first?.focus()
          }
        }
        if (event.key === 'Escape' && !event.defaultPrevented) {
          if (document.fullscreenElement === map.current) return
          event.preventDefault()
          if (overlayExpanded) {
            if (fullscreenDetails) {
              setFullscreenDetails(false)
              detailsButton.current?.focus({ preventScroll: true })
            } else {
              setOverlayExpanded(false)
              expandButton.current?.focus({ preventScroll: true })
            }
            return
          }
          clearSelection()
        }
      }}
    >
      <div className="landing-map-top">
        <b>Infrastructure explorer</b>
        <div className="landing-view-buttons">
          <button
            aria-pressed={mode === '3D'}
            disabled={unavailable}
            onClick={() => {
              requestScene(true)
              setMode('3D')
            }}
          >
            3D
          </button>
          <button aria-pressed={mode === '2D'} onClick={() => setMode('2D')}>
            2D
          </button>
          {mode === '3D' && (
            <>
              <button
                disabled={reduced}
                aria-label={
                  playing ? 'Pause orbital animation' : 'Play orbital animation'
                }
                onClick={() => setPlaying(!playing)}
              >
                {reduced ? 'Reduced motion' : playing ? 'Pause' : 'Play'}
              </button>
              <button
                aria-label="Orbit left"
                onClick={() => scene.current?.orbit(-0.24)}
              >
                ←
              </button>
              <button
                aria-label="Orbit right"
                onClick={() => scene.current?.orbit(0.24)}
              >
                →
              </button>
              <button
                aria-label="Zoom out"
                onClick={() => scene.current?.zoom(1.12)}
              >
                −
              </button>
              <button
                aria-label="Zoom in"
                onClick={() => scene.current?.zoom(0.89)}
              >
                +
              </button>
              <button
                disabled={!active || !!route || !!zoneSelected}
                aria-label="Focus selected body"
                onClick={() => scene.current?.focus(active)}
              >
                Focus
              </button>
              <button onClick={() => scene.current?.reset()}>Reset</button>
            </>
          )}
          {expanded && (
            <button
              ref={detailsButton}
              aria-label={
                fullscreenDetails
                  ? 'Hide infrastructure details'
                  : 'Show infrastructure details'
              }
              title={fullscreenDetails ? 'Hide details' : 'Show details'}
              aria-pressed={fullscreenDetails}
              className="landing-fullscreen-button"
              onClick={() => setFullscreenDetails(!fullscreenDetails)}
            >
              <Info size={16} aria-hidden="true" />
            </button>
          )}
          <button
            ref={expandButton}
            aria-label={expanded ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={expanded ? 'Exit fullscreen' : 'Enter fullscreen'}
            aria-pressed={expanded}
            className="landing-fullscreen-button"
            onClick={() => void toggleFullscreen()}
          >
            {expanded ? (
              <Minimize2 size={16} aria-hidden="true" />
            ) : (
              <Maximize2 size={16} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      <div
        className="landing-zone-legend"
        aria-label="Trust zones and network boundaries"
      >
        <button
          className="landing-zone-key hosted"
          aria-label="Inspect Hosted VPS trust zone"
          aria-pressed={zoneSelected === 'hosted'}
          onFocus={() => setZoneFocused('hosted')}
          onBlur={() => setZoneFocused(null)}
          onClick={() => chooseZone('hosted')}
        >
          Hosted VPS / outer belt
        </button>
        <button
          className="landing-zone-key homelab"
          aria-label="Inspect Homelab trust zone"
          aria-pressed={zoneSelected === 'homelab'}
          onFocus={() => setZoneFocused('homelab')}
          onBlur={() => setZoneFocused(null)}
          onClick={() => chooseZone('homelab')}
        >
          Homelab / inner belt
        </button>
        <button
          className="landing-zone-key public"
          aria-label="Inspect Public internet trust zone"
          aria-pressed={zoneSelected === 'public'}
          onFocus={() => setZoneFocused('public')}
          onBlur={() => setZoneFocused(null)}
          onClick={() => chooseZone('public')}
        >
          Public network / separate system
        </button>
        <span>
          <i className="landing-link-key public" />
          Public HTTPS ingress
        </span>
        <span>
          <i className="landing-link-key private" />
          Private routes (Tailscale)
        </span>
      </div>
      <div className="landing-map-grid">
        <div className="landing-visual" ref={visual}>
          {mode === '3D' && !sceneRequested ? (
            <div className="landing-map-loading landing-map-loading-3d">
              3D universe loads when in view.
            </div>
          ) : mode === '3D' ? (
            <Suspense
              fallback={
                <div className="landing-map-loading landing-map-loading-3d">
                  Loading 3D universe…
                </div>
              }
            >
              <PlanetScene
                selected={active}
                showSelected={engaged}
                focused={focused}
                selectedRoute={route}
                selectedZone={zoneSelected}
                focusedZone={zoneFocused}
                onZoneSelect={chooseZone}
                onRouteSelect={chooseRoute}
                running={playing && !reduced}
                controllerRef={scene}
                onSelect={select}
                onUnavailable={() => {
                  setUnavailable(true)
                  setMode('2D')
                }}
              />
            </Suspense>
          ) : (
            <div
              className="landing-flat"
              tabIndex={0}
              aria-label="Scrollable infrastructure map"
            >
              {unavailable && (
                <p className="landing-map-loading">
                  Interactive 3D is unavailable; all host and service details
                  remain accessible here.
                </p>
              )}
              {zones.map((z) => (
                <section
                  className={'landing-flat-zone ' + z.id}
                  key={z.id}
                  data-zone={z.id}
                  aria-label={z.label}
                >
                  <div className="landing-flat-zone-head">
                    <strong>{z.label}</strong>
                    <small>{z.description}</small>
                  </div>
                  {roots
                    .filter((n) => n.zone === z.id)
                    .map((n) => (
                      <div key={n.id} className="landing-flat-planet">
                        {renderNodeButton(n)}
                        {nodes.some((child) => child.parent === n.id) && (
                          <div className="landing-flat-nodes">
                            {nodes
                              .filter((child) => child.parent === n.id)
                              .map(renderNodeButton)}
                          </div>
                        )}
                      </div>
                    ))}
                  {z.id === 'hosted' && (
                    <div className="landing-flat-boundary">
                      Public HTTPS ends at ingress · private Tailscale link to
                      Homelab
                    </div>
                  )}
                </section>
              ))}
            </div>
          )}
          <div className="landing-map-hint">
            {mode === '3D'
              ? 'Planets: hosts · moons: services · exoplanets: public links · drag to orbit · scroll to inspect'
              : 'Select a host, service or public profile · details appear alongside'}
          </div>
        </div>
        <aside
          ref={detail}
          className="landing-detail"
          tabIndex={0}
          aria-label="Infrastructure details"
          aria-live="polite"
        >
          {zoneSelected ? (
            <>
              <div className="landing-kicker">Selected trust zone</div>
              <h3>
                {zones.find((z) => z.id === zoneSelected)?.label} trust zone
              </h3>
              <p>
                {zoneSelected === 'hosted'
                  ? 'Outer hosted boundary contains public VPS ingress, applications and storage roles. The public HTTPS edge is the only internet entry represented.'
                  : zoneSelected === 'homelab'
                    ? 'Inner private Homelab boundary contains local tools, storage and centralized telemetry. Public requests reach the lab only through the hosted edge and private network.'
                    : 'Independent public neutron-star system. Its exoplanets are externally hosted public profiles, not private hosts, deployments or observed network connections.'}
              </p>
              <p>
                The asteroid band marks the conceptual trust radius, not
                physical objects, addresses, or live network data.
              </p>
              <div className="landing-kicker">
                {zoneSelected === 'public'
                  ? 'Public star system'
                  : 'Hosts in this zone'}
              </div>
              <div className="landing-connections">
                {roots
                  .filter((n) => n.zone === zoneSelected)
                  .map((n) => (
                    <button key={n.id} onClick={() => select(n.id)}>
                      {n.label}
                      <small>
                        {n.id === 'web' ? 'Neutron star' : 'Host planet'}
                      </small>
                    </button>
                  ))}
              </div>
            </>
          ) : chosenRoute ? (
            <>
              <div className="landing-kicker">Selected spacecraft route</div>
              <h3>{chosenRoute[2]}</h3>
              <p>
                Conceptual relationship between these endpoints; spacecraft
                animation is illustrative, not observed traffic or flow
                direction.
              </p>
              <div className="landing-connections">
                {chosenRoute.slice(0, 2).map((id) => (
                  <button key={id} onClick={() => select(id)}>
                    {nodes.find((n) => n.id === id)?.label}
                    <small>Endpoint</small>
                  </button>
                ))}
              </div>
            </>
          ) : !active ? (
            <>
              <div className="landing-kicker">Explore the universe</div>
              <h3>No selection</h3>
              <p>
                Select a planet, service moon, external exoplanet, spacecraft
                route, or trust-zone belt. Use Escape to clear your selection.
              </p>
            </>
          ) : (
            <>
              <div className="landing-kicker">
                Selected{' '}
                {node.id === 'owner'
                  ? 'creator'
                  : node.zone === 'exploration'
                    ? 'mission'
                    : node.kind === 'moon'
                      ? 'service'
                      : node.kind === 'planet'
                        ? 'host'
                        : node.kind === 'exoplanet'
                          ? 'external exoplanet'
                          : node.id === 'web'
                            ? 'public star system'
                            : 'external link'}
              </div>
              <span className={'landing-type ' + node.type.toLowerCase()}>
                {node.type}
              </span>
              <h3>{node.label}</h3>
              <div className={'landing-detail-zone ' + node.zone}>
                {zone?.label}
              </div>
              <p>{node.description}</p>
              {node.source && (
                <p>
                  <a href={node.source} target="_blank" rel="noreferrer">
                    NASA mission distance table ↗
                  </a>
                </p>
              )}
              {node.href && (
                <p>
                  <a
                    className="landing-external-profile"
                    href={node.href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open {node.label} ↗
                  </a>
                </p>
              )}
              {parent && (
                <div className="landing-connections">
                  <button onClick={() => select(parent.id)}>
                    {parent.label}
                    <small>
                      {node.kind === 'exoplanet'
                        ? 'Parent star system'
                        : 'Parent host'}
                    </small>
                  </button>
                </div>
              )}
              {!parent && satellites.length > 0 && (
                <>
                  <div className="landing-kicker">
                    {node.id === 'web'
                      ? 'External exoplanets'
                      : 'Service moons'}
                  </div>
                  <div className="landing-connections">
                    {satellites.map((n) => (
                      <button key={n.id} onClick={() => select(n.id)}>
                        {n.label}
                        <small>{n.type}</small>
                      </button>
                    ))}
                  </div>
                </>
              )}
              {edges.some((e) => e[0] === active || e[1] === active) && (
                <>
                  <div className="landing-kicker landing-link-heading">
                    Network relationships
                  </div>
                  <div className="landing-connections">
                    {edges
                      .filter((e) => e[0] === active || e[1] === active)
                      .map(([a, b, relation]) => {
                        const id = a === active ? b : a
                        return (
                          <button
                            key={a + b}
                            onClick={() => {
                              setRoute(a + ':' + b)
                              setEngaged(false)
                              setFocused(null)
                            }}
                          >
                            {nodes.find((n) => n.id === id)?.label}
                            <small>
                              {isPrivateInterZone(a, b) ? 'Private / ' : ''}
                              {relation}
                            </small>
                          </button>
                        )
                      })}
                  </div>
                </>
              )}
            </>
          )}
          {expanded && fullscreenDetails && (
            <>
              <div className="landing-kicker landing-link-heading">
                Explore another body
              </div>
              <div
                className="landing-connections"
                role="group"
                aria-label="Select infrastructure node"
              >
                {roots.map((n) => (
                  <button
                    key={n.id}
                    aria-pressed={
                      !!active && !zoneSelected && !route && host.id === n.id
                    }
                    onClick={() => select(n.id)}
                  >
                    {n.label}
                  </button>
                ))}
                {satellites.map((n) => (
                  <button
                    key={n.id}
                    aria-pressed={active === n.id}
                    onClick={() => select(n.id)}
                  >
                    {n.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </aside>
      </div>
      <div
        className="landing-node-buttons"
        role="group"
        aria-label="Select infrastructure node"
      >
        {roots.map((n) => (
          <button
            key={n.id}
            aria-pressed={
              !!active && !zoneSelected && !route && host.id === n.id
            }
            onFocus={() => setFocused(n.id)}
            onBlur={() => setFocused(null)}
            onClick={() => select(n.id)}
          >
            {n.label}
          </button>
        ))}
      </div>
      {!zoneSelected && !route && !!active && satellites.length > 0 ? (
        <div
          className="landing-node-buttons landing-moon-buttons"
          role="group"
          aria-label={
            'Select ' +
            host.label +
            (host.id === 'web' ? ' exoplanet' : ' service')
          }
        >
          {satellites.map((n) => (
            <button
              key={n.id}
              aria-pressed={
                !!active && !zoneSelected && !route && active === n.id
              }
              onFocus={() => setFocused(n.id)}
              onBlur={() => setFocused(null)}
              onClick={() => select(n.id)}
            >
              {n.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="landing-node-buttons landing-moon-buttons">
          <span className="landing-moon-placeholder">
            Select a host or the public star to explore its orbiting bodies.
          </span>
        </div>
      )}
      <details className="landing-route-list">
        <summary>Conceptual network routes</summary>
        <div>
          {edges
            .filter(([a, b]) => {
              const source = nodes.find((n) => n.id === a)!,
                dest = nodes.find((n) => n.id === b)!
              return (source.parent ?? source.id) !== (dest.parent ?? dest.id)
            })
            .map(([a, b, relation]) => (
              <button
                key={a + b}
                aria-pressed={route === a + ':' + b}
                onClick={() => chooseRoute(a + ':' + b)}
              >
                {nodes.find((n) => n.id === a)?.label} →{' '}
                {nodes.find((n) => n.id === b)?.label}
                <small>{relation}</small>
              </button>
            ))}
        </div>
      </details>
    </div>
  )
}
