import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Tasks } from '@/pages/tasks'

import { installRouteWarming } from './route-warming'

vi.mock('@/pages/tasks', async (importOriginal) => {
  const registry = await importOriginal<typeof import('@/pages/tasks')>()
  return {
    ...registry,
    Tasks: [
      ...registry.Tasks,
      {
        key: 'registry-fixture',
        title: 'Fixture task',
        description:
          'Only the authoritative registry is changed in this fixture.',
      },
    ],
  }
})

const routeFiles = {
  chat: [
    '/assets/chat-abc.js',
    '/assets/key-abc.js',
    '/assets/chunk-one.js',
    '/assets/chunk-two.js',
  ],
  task: ['/assets/task-abc.js'],
}

/** link appends a representative marked or unmarked navigation anchor. */
function link(path: string, marked = true) {
  const anchor = document.createElement('a')
  anchor.href = path
  if (marked) anchor.setAttribute('data-route-warm', '')
  document.body.append(anchor)
  return anchor
}

/** pointer dispatches one typed pointing-device event to the fixture link. */
function pointer(anchor: HTMLAnchorElement, type: string, device = 'mouse') {
  const event = new MouseEvent(type, { bubbles: true })
  Object.defineProperty(event, 'pointerType', { value: device })
  anchor.dispatchEvent(event)
}

describe('route asset warming', () => {
  let cleanup: () => void
  const fetchFile = vi.fn()
  let saveData = false
  let effectiveType = '4g'
  let visibility: DocumentVisibilityState = 'visible'
  let ready: DocumentReadyState = 'complete'

  beforeEach(() => {
    vi.useFakeTimers()
    saveData = false
    effectiveType = '4g'
    visibility = 'visible'
    ready = 'complete'
    vi.spyOn(document, 'readyState', 'get').mockImplementation(() => ready)
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
      () => visibility,
    )
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      get: () => ({ saveData, effectiveType }),
    })
    fetchFile.mockReset().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    })
    vi.stubGlobal('fetch', fetchFile)
    document.body.innerHTML = `<script id="ramjet-route-assets" type="application/json">${JSON.stringify(routeFiles)}</script>`
    cleanup = installRouteWarming(window)
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(navigator, 'connection')
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('makes no automatic or initial-load fetch and cancels transient hover', async () => {
    const chat = link('/gptchat')
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchFile).not.toHaveBeenCalled()
    ready = 'loading'
    pointer(chat, 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).not.toHaveBeenCalled()
    ready = 'complete'
    pointer(chat, 'pointerover')
    await vi.advanceTimersByTimeAsync(140)
    pointer(chat, 'pointerout')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it.each(Tasks.map(({ key }) => key))(
    'warms the shared task chunk for the registered task %s',
    async (key) => {
      pointer(link(`/tasks/${key}`), 'pointerover')
      await vi.advanceTimersByTimeAsync(200)
      expect(fetchFile).toHaveBeenCalledExactlyOnceWith(
        '/assets/task-abc.js',
        expect.anything(),
      )
    },
  )

  it('warms only local static assets and shares a single task chunk across cards', async () => {
    for (const path of ['/tasks/cv', '/tasks/heartbeat', '/cv', '/gptchat']) {
      pointer(link(path), 'pointerover')
      await vi.advanceTimersByTimeAsync(200)
    }
    expect(fetchFile.mock.calls.map(([file]) => file)).toEqual([
      '/assets/task-abc.js',
      '/assets/chat-abc.js',
      '/assets/key-abc.js',
      '/assets/chunk-one.js',
    ])
    expect(fetchFile.mock.calls[0]?.[1]).toMatchObject({
      priority: 'low',
      credentials: 'same-origin',
      redirect: 'error',
    })
  })

  it('leaves API, credential, external, unavailable and unmarked links alone', async () => {
    for (const path of [
      '/cv',
      '/cv/content',
      '/gptchat/payment',
      '/cv?sso_code=fixture',
      '/tasks/not-defined',
      '/tasks/heartbeat/extra',
      '/tasks/heartbeat?fixture=1',
      '/tasks/heartbeat#fixture',
      'https://other.test/tasks/heartbeat',
      'https://other.test/cv',
    ]) {
      pointer(link(path), 'pointerover')
      await vi.advanceTimersByTimeAsync(200)
    }
    pointer(link('/gptchat', false), 'pointerover')
    pointer(link('/tasks/heartbeat', false), 'pointerover')
    const download = link('/tasks/heartbeat')
    download.download = 'fixture'
    pointer(download, 'pointerover')
    const tab = link('/gptchat')
    tab.target = '_blank'
    pointer(tab, 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it('respects data saving, 2G, hidden pages, and touch scrolling', async () => {
    const chat = link('/gptchat')
    saveData = true
    pointer(chat, 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    saveData = false
    effectiveType = 'slow-2g'
    pointer(chat, 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    effectiveType = '4g'
    visibility = 'hidden'
    pointer(chat, 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    visibility = 'visible'
    pointer(chat, 'pointerover', 'touch')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it('warms on explicit keyboard-visible focus only', async () => {
    const chat = link('/gptchat')
    const matches = vi.spyOn(chat, 'matches').mockReturnValue(false)
    chat.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).not.toHaveBeenCalled()
    matches.mockReturnValue(true)
    chat.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).toHaveBeenCalledTimes(4)
  })

  it('rejects non-static and external files even if present in the manifest', async () => {
    cleanup()
    const manifest = document.getElementById('ramjet-route-assets')!
    manifest.textContent = JSON.stringify({
      task: [
        '/cv/content',
        '/assets/secret?fixture',
        'https://other.test/assets/x.js',
      ],
    })
    cleanup = installRouteWarming(window)
    pointer(link('/tasks/cv'), 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).not.toHaveBeenCalled()
  })

  it('leaves navigation intact after a speculative failure', async () => {
    fetchFile.mockRejectedValueOnce(new Error('offline'))
    const chat = link('/gptchat')
    pointer(chat, 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).toHaveBeenCalledTimes(1)
    expect(chat.pathname).toBe('/gptchat')
    pointer(link('/tasks/cv'), 'pointerover')
    await vi.advanceTimersByTimeAsync(200)
    expect(fetchFile).toHaveBeenLastCalledWith(
      '/assets/task-abc.js',
      expect.anything(),
    )
  })
})
