import {
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'

export type TrackReloadWork = <T>(work: () => Promise<T>) => Promise<T>

/** Default for hook consumers that do not offer a document reload action. */
export const untrackedReloadWork: TrackReloadWork = (work) => work()

/** Hold one page-local lease per operation, including overlapping work. */
function createReloadSafety() {
  const leases = new Set<symbol>()
  const subscribers = new Set<() => void>()
  const isBlocked = () => leases.size > 0
  const notify = () => subscribers.forEach((read) => read())
  const acquire = () => {
    const lease = Symbol()
    const wasBlocked = isBlocked()
    leases.add(lease)
    if (!wasBlocked) notify()
    return () => {
      if (leases.delete(lease) && !isBlocked()) notify()
    }
  }
  const track: TrackReloadWork = async (work) => {
    const release = acquire()
    try {
      return await work()
    } finally {
      release()
    }
  }
  return {
    acquire,
    track,
    isBlocked,
    subscribe(read: () => void) {
      subscribers.add(read)
      return () => {
        subscribers.delete(read)
      }
    },
    tryReload() {
      if (!isBlocked()) window.location.reload()
    },
  }
}

export type ReloadSafety = ReturnType<typeof createReloadSafety>

/** Both reload buttons observe and enforce the same GPTChat lifecycle. */
export function useReloadSafety() {
  const [safety] = useState(createReloadSafety)
  return safety
}

export function useReloadBlocked(safety?: ReloadSafety) {
  return useSyncExternalStore(
    safety?.subscribe ?? noopSubscribe,
    safety?.isBlocked ?? notBlocked,
  )
}

const noopSubscribe = () => () => {}
const notBlocked = () => false

/** Transient UI state participates in the same guard as persistence work. */
export function useReloadBlocker(
  safety: ReloadSafety | undefined,
  blocked: boolean,
) {
  useLayoutEffect(() => {
    if (blocked) return safety?.acquire()
  }, [safety, blocked])
}

/** Keep each tracked action stable independently of the other actions. */
export function useReloadWork<A extends unknown[], T>(
  track: TrackReloadWork,
  work: (...args: A) => Promise<T>,
) {
  return useCallback((...args: A) => track(() => work(...args)), [track, work])
}
