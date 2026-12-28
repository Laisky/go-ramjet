import { useEffect, useState, useSyncExternalStore } from 'react'

export type ThemeMode = 'system' | 'light' | 'dark'

const storageKey = 'laisky-landing-theme'
const media = '(prefers-color-scheme: light)'

/** readThemeMode returns an explicit stored override or follows the system by default. */
function readThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(storageKey)
    return stored === 'light' || stored === 'dark' ? stored : 'system'
  } catch {
    return 'system'
  }
}

/** systemIsLight reads the current operating-system color preference. */
function systemIsLight(): boolean {
  return typeof window !== 'undefined' && window.matchMedia(media).matches
}

/** subscribeToSystem watches live preference changes and returns its cleanup. */
function subscribeToSystem(listener: () => void): () => void {
  const query = window.matchMedia(media)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

/** useLandingTheme keeps the selected mode, persisted explicit override and resolved appearance in sync. */
export function useLandingTheme() {
  const [mode, setMode] = useState<ThemeMode>(readThemeMode)
  const systemLight = useSyncExternalStore(
    subscribeToSystem,
    systemIsLight,
    () => false,
  )

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null)
        setMode(readThemeMode())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  /** selectMode saves an explicit preference or clears it to restore System. */
  function selectMode(next: ThemeMode) {
    setMode(next)
    try {
      if (next === 'system') localStorage.removeItem(storageKey)
      else localStorage.setItem(storageKey, next)
    } catch {
      /* storage unavailable; current selection still applies */
    }
  }

  return {
    mode,
    light: mode === 'system' ? systemLight : mode === 'light',
    selectMode,
  }
}
