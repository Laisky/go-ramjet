import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDraft } from '../use-draft'
import { useReloadBlocked, useReloadSafety } from '../use-reload-safety'

const storage = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }))
vi.mock('@/utils/storage', () => ({
  kvGet: storage.read,
  kvSet: storage.write,
  StorageKeys: { SESSION_DRAFTS: 'chat_session_drafts' },
}))

function deferred() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

describe('GPTChat reload lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    storage.read.mockReset().mockResolvedValue(null)
    storage.write.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => vi.useRealTimers())

  it('blocks synchronously and retains other leases when an operation fails', async () => {
    const { result } = renderHook(() => {
      const guard = useReloadSafety()
      return { guard, blocked: useReloadBlocked(guard) }
    })
    const { guard } = result.current
    const a = deferred()
    const b = deferred()
    let observedA!: Promise<unknown>
    let observedB!: Promise<unknown>
    act(() => {
      observedA = guard
        .track(() => {
          expect(guard.isBlocked()).toBe(true)
          return a.promise
        })
        .catch((error) => error)
      observedB = guard.track(() => b.promise)
    })
    expect(result.current.blocked).toBe(true)

    const failure = new Error('write failed')
    await act(async () => a.reject(failure))
    await expect(observedA).resolves.toBe(failure)
    expect(result.current.blocked).toBe(true)

    await act(async () => b.resolve())
    await observedB
    expect(result.current.blocked).toBe(false)
  })

  it('keeps the debounce and ordered clear write protected without overwriting the legacy draft on read', async () => {
    storage.read.mockResolvedValue({ 1: 'Legacy draft' })
    const first = deferred()
    const cleared = deferred()
    storage.write
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(cleared.promise)
    const { result } = renderHook(() => {
      const guard = useReloadSafety()
      return { ...useDraft(guard.acquire), blocked: useReloadBlocked(guard) }
    })
    await act(async () => {})
    expect(result.current.globalDraft).toBe('Legacy draft')
    expect(storage.write).not.toHaveBeenCalled()

    act(() => result.current.setGlobalDraft('New draft'))
    expect(result.current.blocked).toBe(true)
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(storage.write).toHaveBeenCalledWith(
      'chat_session_drafts',
      'New draft',
    )

    act(() => result.current.setGlobalDraft(''))
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(storage.write).toHaveBeenCalledTimes(1)
    await act(async () => first.resolve())
    expect(storage.write).toHaveBeenLastCalledWith('chat_session_drafts', '')
    expect(result.current.blocked).toBe(true)
    await act(async () => cleared.resolve())
    expect(result.current.blocked).toBe(false)
  })
})
