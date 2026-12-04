const taskLinks = new Set([
  '/tasks/arweave',
  '/tasks/auditlog',
  '/tasks/crawler',
  '/tasks/cv',
  '/tasks/elasticsearch',
  '/tasks/gitlab',
  '/tasks/gptchat',
  '/tasks/heartbeat',
  '/tasks/jav',
])

/** identifyRoute accepts only the static, same-origin SPA navigation links. */
function identifyRoute(link: HTMLAnchorElement, origin: string) {
  if (link.target.toLowerCase() && link.target.toLowerCase() !== '_self') {
    return
  }
  if (link.hasAttribute('download') || link.relList.contains('external')) return
  const url = new URL(link.href)
  if (url.origin !== origin || url.search || url.hash) return
  if (url.pathname === '/gptchat') return 'chat'
  if (taskLinks.has(url.pathname)) return 'task'
}

/** readHints extracts only static JavaScript URLs from the local build. */
function readHints(document: Document): Map<string, string[]> {
  const result = new Map<string, string[]>()
  try {
    const data: unknown = JSON.parse(
      document.getElementById('ramjet-route-assets')?.textContent ?? '',
    )
    if (!data || typeof data !== 'object') return result
    for (const route of ['chat', 'task']) {
      const files = (data as Record<string, unknown>)[route]
      if (Array.isArray(files) && files.length <= 4) {
        result.set(
          route,
          files.filter(
            (file): file is string =>
              typeof file === 'string' && /^\/assets\/[\w-]+\.js$/.test(file),
          ),
        )
      }
    }
  } catch {
    // Development, older builds, and malformed hints all keep normal navigation.
  }
  return result
}

/**
 * installRouteWarming warms local built JavaScript on a deliberate link hover
 * or keyboard focus, after the document loads. It returns a cleanup callback.
 */
export function installRouteWarming(window: Window): () => void {
  const { document } = window
  const hints = readHints(document)
  const seen = new Set<string>()
  const MAX_REQUESTS = 4
  let warming = false
  let stopped = false
  let timer: number | undefined

  /** mayWarm protects first paint, background tabs and constrained connections. */
  function mayWarm() {
    const connection = (
      window.navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string }
      }
    ).connection
    return (
      document.readyState === 'complete' &&
      document.visibilityState === 'visible' &&
      window.navigator.onLine &&
      !connection?.saveData &&
      !/^(?:slow-)?2g$/.test(connection?.effectiveType ?? '')
    )
  }

  /** warm fetches bytes only, without evaluating modules, and fails open. */
  async function warm(link: HTMLAnchorElement) {
    if (warming || stopped || !link.isConnected || !mayWarm()) return
    const route = identifyRoute(link, window.location.origin)
    if (!route) return
    if (new URL(link.href).pathname === window.location.pathname) return
    const files = hints.get(route)
    if (!files) return
    warming = true
    try {
      for (const file of files) {
        if (stopped || !mayWarm() || seen.size >= MAX_REQUESTS) break
        if (seen.has(file)) continue
        seen.add(file)
        const response = await window.fetch(file, {
          priority: 'low',
          credentials: 'same-origin',
          redirect: 'error',
        })
        if (!response.ok) break
        await response.arrayBuffer()
      }
    } catch {
      // A network error must not affect the actual import on click.
    } finally {
      warming = false
    }
  }

  /** markedLink finds a navigation opt-in without following arbitrary anchors. */
  function markedLink(event: Event) {
    return (event.target as Element | null)?.closest?.<HTMLAnchorElement>(
      'a[data-route-warm]',
    )
  }

  /** cancelHover cancels a scheduled hover, but not an already-issued request. */
  function cancelHover() {
    window.clearTimeout(timer)
  }

  /** onHover starts one dwell timer on genuine mouse intent. */
  function onHover(event: PointerEvent) {
    if (!mayWarm() || event.pointerType !== 'mouse') return
    const link = markedLink(event)
    if (
      !link ||
      (event.relatedTarget instanceof Node &&
        link.contains(event.relatedTarget))
    )
      return
    cancelHover()
    timer = window.setTimeout(() => void warm(link), 150)
  }

  /** onLeave drops a candidate when the pointer leaves the entire link. */
  function onLeave(event: PointerEvent) {
    const link = markedLink(event)
    if (
      link &&
      !(
        event.relatedTarget instanceof Node &&
        link.contains(event.relatedTarget)
      )
    )
      cancelHover()
  }

  /** onFocus supports intentional keyboard navigation without scroll prefetch. */
  function onFocus(event: FocusEvent) {
    const link = markedLink(event)
    if (link?.matches(':focus-visible')) void warm(link)
  }

  if (hints.size) {
    document.addEventListener('pointerover', onHover)
    document.addEventListener('pointerout', onLeave)
    document.addEventListener('focusin', onFocus)
  }

  return () => {
    stopped = true
    cancelHover()
    document.removeEventListener('pointerover', onHover)
    document.removeEventListener('pointerout', onLeave)
    document.removeEventListener('focusin', onFocus)
  }
}
