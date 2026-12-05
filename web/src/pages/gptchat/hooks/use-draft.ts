import { createLatestValueWriter } from '@/utils/latest-value-writer'
import { kvGet, kvSet, StorageKeys } from '@/utils/storage'
import { useCallback, useEffect, useRef, useState } from 'react'

const noopAcquire = () => () => {}

/** Manage the debounced global input draft without allowing reload to drop its pending write. */
export function useDraft(acquireReloadBlock = noopAcquire) {
  const [globalDraft, setDraft] = useState('')
  const changed = useRef(false)
  const pending = useRef<{
    timer: ReturnType<typeof setTimeout>
    release: () => void
  } | null>(null)
  const [writer] = useState(() => createLatestValueWriter<string>(kvSet))

  useEffect(() => {
    let active = true
    void kvGet<unknown>(StorageKeys.SESSION_DRAFTS)
      .then((draft) => {
        if (!active || changed.current) return
        if (typeof draft === 'string') {
          setDraft(draft)
        } else if (draft && typeof draft === 'object') {
          // Preserve the legacy per-session draft fallback.
          const first = Object.values(draft).find(
            (value) => typeof value === 'string',
          )
          if (typeof first === 'string') setDraft(first)
        }
      })
      .catch((error) => {
        console.error('Failed to read chat draft:', error)
      })
    return () => {
      active = false
      if (pending.current) {
        clearTimeout(pending.current.timer)
        pending.current.release()
        pending.current = null
      }
    }
  }, [])

  const setGlobalDraft = useCallback(
    (text: string) => {
      changed.current = true
      setDraft(text)
      // Acquire the new lease before clearing an obsolete debounce. In-flight
      // writes keep their own lease and the existing writer serializes them.
      const release = acquireReloadBlock()
      if (pending.current) {
        clearTimeout(pending.current.timer)
        pending.current.release()
      }
      const timer = setTimeout(() => {
        pending.current = null
        void writer
          .write(StorageKeys.SESSION_DRAFTS, text)
          .catch((error) => {
            console.error('Failed to save chat draft:', error)
          })
          .finally(release)
      }, 1000)
      pending.current = { timer, release }
    },
    [acquireReloadBlock, writer],
  )

  return { globalDraft, setGlobalDraft }
}
