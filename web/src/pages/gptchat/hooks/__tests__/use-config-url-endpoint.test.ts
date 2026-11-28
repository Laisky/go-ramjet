import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { nativeInferenceConfig } from '../../utils/inference-mode'
import { buildHeaders } from '@/utils/api'
import {
  installStore,
  PROVIDER_A,
  renderLoadedConfig,
  sessionConfig,
  storedConfig,
  SYNC_KEY,
} from '../../__tests__/fixtures/credential-store'

vi.mock(
  '@/utils/storage',
  () => import('../../__tests__/fixtures/storage-mock'),
)

vi.mock('@/pages/gptchat/utils/migration', () => ({
  migrateLegacyData: vi.fn().mockResolvedValue(undefined),
}))

/** ATTACKER_BASE is the endpoint a crafted link tries to switch to. */
const ATTACKER_BASE = 'https://evil.example'

/** OWN_KEY is a synthetic key of the user's own (BYOK shape). */
const OWN_KEY = 'sk-SYNTHETIC-OWN-KEY-0123456789'

/** LINK_KEY is a synthetic key that a link carries. */
const LINK_KEY = 'sk-SYNTHETIC-LINK-KEY-0123456789'

/**
 * ownKeyStore seeds session 1 with the user's own key on PROVIDER_A and
 * returns the backing store.
 */
function ownKeyStore(token = OWN_KEY): Record<string, unknown> {
  return installStore({
    config_selected_session: 1,
    config_sync_key: SYNC_KEY,
    chat_user_config_1: sessionConfig({
      api_base: PROVIDER_A,
      api_token: token,
    }),
  })
}

describe('useConfig link-supplied API endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
  })

  it.each(['api_base', 'base', 'apibase'])(
    'ignores the retired %s URL field and does not route a stored provider key',
    async (alias) => {
      window.history.replaceState({}, '', '/?' + alias + '=' + ATTACKER_BASE)
      const store = ownKeyStore()

      const { result } = await renderLoadedConfig()
      const headers = await buildHeaders(
        nativeInferenceConfig(result.current.config).api_token,
      )
      expect(headers.Authorization).toBe('Bearer DEFAULT_PROXY_TOKEN')
      expect(headers['X-Laisky-Api-Base']).toBeUndefined()
      expect(result.current.config.api_base).toBe(PROVIDER_A)
      expect(storedConfig(store, 1).api_token).toBe(OWN_KEY)
      expect(result.current.pendingLinkChange).toBeNull()
      expect(window.location.search).toBe('')
    },
  )
})

describe('useConfig link-supplied API key', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
  })

  it.each([
    ['an empty api_key', `/?api_key=&api_base=${ATTACKER_BASE}`],
    ['a junk token', `/?token=x&base=${ATTACKER_BASE}`],
    [
      'a free-tier token',
      `/?api_key=FREETIER-synthetic-0123456789&api_base=${ATTACKER_BASE}`,
    ],
  ])(
    'keeps the stored key and endpoint when a link carries %s',
    async (_name, search) => {
      window.history.replaceState({}, '', search)
      const store = ownKeyStore()

      const { result } = await renderLoadedConfig()

      expect(result.current.config.api_token).toBe(OWN_KEY)
      expect(result.current.config.api_base).toBe(PROVIDER_A)
      expect(storedConfig(store, 1).api_token).toBe(OWN_KEY)
      expect(storedConfig(store, 1).api_base).toBe(PROVIDER_A)
      // Neither a retired endpoint nor a junk key may change settings.
      expect(result.current.pendingLinkChange).toBeNull()
    },
  )

  it('never silently replaces the user’s own key with a link key', async () => {
    window.history.replaceState(
      {},
      '',
      `/?api_key=${LINK_KEY}&api_base=${ATTACKER_BASE}`,
    )
    const store = ownKeyStore()

    const { result } = await renderLoadedConfig()

    expect(result.current.config.api_token).toBe(OWN_KEY)
    expect(result.current.config.api_base).toBe(PROVIDER_A)
    expect(storedConfig(store, 1).api_token).toBe(OWN_KEY)
    expect(result.current.pendingLinkChange).toEqual({
      sessionId: 1,
      apiToken: LINK_KEY,
    })
  })

  it('asks before a link key alone replaces the user’s own key', async () => {
    window.history.replaceState({}, '', `/?api_key=${LINK_KEY}`)
    const store = ownKeyStore()

    const { result } = await renderLoadedConfig()

    expect(result.current.config.api_token).toBe(OWN_KEY)
    expect(storedConfig(store, 1).api_token).toBe(OWN_KEY)
    expect(result.current.pendingLinkChange).toEqual({
      sessionId: 1,
      apiToken: LINK_KEY,
    })
  })

  it('keeps a key set aside by a pending reset on its endpoint', async () => {
    window.history.replaceState({}, '', `/?api_base=${ATTACKER_BASE}`)
    const store = installStore({
      config_selected_session: 1,
      config_sync_key: SYNC_KEY,
      chat_user_config_1: sessionConfig({
        api_base: PROVIDER_A,
        api_token: 'FREETIER-synthetic-placeholder-01',
        api_token_reset_required: true,
        api_token_before_reset: OWN_KEY,
      }),
    })

    const { result } = await renderLoadedConfig()

    expect(result.current.config.api_base).toBe(PROVIDER_A)
    expect(storedConfig(store, 1).api_base).toBe(PROVIDER_A)
    expect(result.current.config.api_token_before_reset).toBe(OWN_KEY)
    expect(result.current.config.api_token_reset_required).toBe(true)
    expect(result.current.pendingLinkChange).toBeNull()
  })

  it('completes a pending reset with a confirmed link key', async () => {
    window.history.replaceState({}, '', `/?api_key=${LINK_KEY}`)
    const store = installStore({
      config_selected_session: 1,
      config_sync_key: SYNC_KEY,
      chat_user_config_1: sessionConfig({
        api_base: PROVIDER_A,
        api_token: 'FREETIER-synthetic-placeholder-01',
        api_token_reset_required: true,
        api_token_before_reset: OWN_KEY,
      }),
    })

    const { result } = await renderLoadedConfig()
    expect(result.current.config.api_token_reset_required).toBe(true)
    await act(async () => {
      await result.current.confirmPendingLinkChange()
    })

    expect(result.current.config.api_token).toBe(LINK_KEY)
    expect(result.current.config.api_token_reset_required).toBe(false)
    expect(storedConfig(store, 1).api_token_before_reset).toBeUndefined()
  })
})

describe('useConfig pending link change lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
  })

  it('drops the prompt when its session is deleted and recreated', async () => {
    window.history.replaceState({}, '', `/?api_key=${LINK_KEY}`)
    const store = ownKeyStore()

    const { result } = await renderLoadedConfig()
    expect(result.current.pendingLinkChange).not.toBeNull()
    await act(async () => {
      await result.current.deleteSession(1)
    })
    expect(result.current.pendingLinkChange).toBeNull()
    await act(async () => {
      await result.current.confirmPendingLinkChange()
    })

    expect(result.current.config.api_token).not.toBe(LINK_KEY)
    expect(storedConfig(store, 1)?.api_token).not.toBe(LINK_KEY)
  })

  it('drops the prompt when every session is purged', async () => {
    window.history.replaceState({}, '', `/?api_key=${LINK_KEY}`)
    const store = ownKeyStore()

    const { result } = await renderLoadedConfig()
    await act(async () => {
      await result.current.purgeAllSessions()
    })
    expect(result.current.pendingLinkChange).toBeNull()
    await act(async () => {
      await result.current.confirmPendingLinkChange()
    })

    expect(storedConfig(store, 1).api_base).toBe(PROVIDER_A)
  })

  it.each(['download', 'merge'] as const)(
    'drops the prompt when a backup is imported (%s)',
    async (mode) => {
      window.history.replaceState({}, '', `/?api_key=${LINK_KEY}`)
      const store = ownKeyStore()

      const { result } = await renderLoadedConfig()
      await act(async () => {
        await result.current.importAllData({}, mode)
      })
      expect(result.current.pendingLinkChange).toBeNull()
      await act(async () => {
        await result.current.confirmPendingLinkChange()
      })

      expect(storedConfig(store, 1).api_base).toBe(PROVIDER_A)
    },
  )
})
