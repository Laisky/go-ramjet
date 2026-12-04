import { useSyncExternalStore } from 'react'

import { browserTelemetry } from '@/telemetry/browser-sentry'

// A failed module/preload can stay cached for the lifetime of the document,
// including when switching chats. Neither a boundary reset nor a new
// React.lazy wrapper reliably restarts the browser's module load.
let unavailable = false
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Expose one failure notice for the chat, not one notice per answer. */
export function useAssistantFormattingUnavailable() {
  return useSyncExternalStore(
    subscribe,
    () => unavailable,
    () => false,
  )
}

/** Report the failure once without including a URL or conversation content. */
export function markAssistantFormattingUnavailable() {
  if (unavailable) return
  unavailable = true
  browserTelemetry.capture(
    new Error('GPTChat rich formatting assets unavailable'),
    undefined,
    true,
    'gptchat-rich-formatting-load',
  )
  listeners.forEach((listener) => listener())
}
