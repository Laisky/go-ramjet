import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AllModels,
  DefaultModel,
  ModelCategories,
  ImageModelGptImage26Flare,
} from '../../models'
import { DefaultSessionConfig } from '../../types'
import {
  applyUrlOverridesToConfig,
  normalizeConfigNumericFields,
} from '../../utils/config-helpers'
import { useChat } from '../use-chat'

const mocks = vi.hoisted(() => ({
  stream: vi.fn().mockResolvedValue(undefined),
  streamingConfig: vi.fn(),
  save: vi.fn().mockResolvedValue(undefined),
  image: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/utils/storage', () => ({
  kvDel: vi.fn().mockResolvedValue(undefined),
  StorageKeys: {
    CHAT_DATA_PREFIX: 'chat_data_',
    SESSION_HISTORY_PREFIX: 'chat_user_session_',
  },
}))
vi.mock('../chat-storage', () => ({
  // useChatStorage supplies persistence doubles without issuing remote requests.
  useChatStorage: () => ({
    saveMessage: mocks.save,
    insertMessagePair: vi.fn().mockResolvedValue(undefined),
    loadMessages: vi.fn(),
    clearMessages: vi.fn(),
    deleteMessage: vi.fn(),
    markSessionMutation: vi.fn(),
  }),
}))
vi.mock('../chat-streaming', () => ({
  // useChatStreaming records the config passed to ordinary streaming.
  useChatStreaming: (options: { config: unknown }) => {
    mocks.streamingConfig(options.config)
    return { streamAssistantReply: mocks.stream }
  },
}))
vi.mock('../chat-media', () => ({
  runImageModelFlow: mocks.image,
  runMaskInpainting: vi.fn(),
}))

describe('llm-storm research retirement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.history.replaceState({}, '', '/')
  })

  it('removes the custom research model from every selectable catalog', () => {
    expect(AllModels).not.toContain('deep-research')
    expect(Object.values(ModelCategories).flat()).not.toContain('deep-research')
  })

  it('normalizes stored research selections while preserving ordinary settings', () => {
    const config = normalizeConfigNumericFields({
      ...DefaultSessionConfig,
      selected_model: 'deep-research',
      selected_chat_model: 'deep-research',
      selected_draw_model: ImageModelGptImage26Flare,
      chat_switch: { ...DefaultSessionConfig.chat_switch, enable_mcp: true },
    })
    expect(config.selected_model).toBe(DefaultModel)
    expect(config.selected_chat_model).toBe(DefaultModel)
    expect(config.selected_draw_model).toBe(ImageModelGptImage26Flare)
    expect(config.chat_switch.enable_mcp).toBe(true)
  })

  it('does not reintroduce retired research through a shared URL', () => {
    window.history.replaceState(
      {},
      '',
      '/?model=deep-research&selected_chat_model=deep-research',
    )
    const { config } = applyUrlOverridesToConfig({ ...DefaultSessionConfig })
    expect(config.selected_model).toBe(DefaultModel)
    expect(config.selected_chat_model).toBe(DefaultModel)
    expect(AllModels).not.toContain('deep-research')
  })

  it.each([
    'o3-deep-research',
    'o4-mini-deep-research',
    'o3-deepresearch',
    'o4-mini-deepresearch',
  ])('preserves provider model %s', (model) => {
    const config = normalizeConfigNumericFields({
      ...DefaultSessionConfig,
      selected_model: model,
    })
    expect(config.selected_model).toBe(model)
  })

  it('uses ordinary streaming for all four entry points with a stale research config', async () => {
    const { result } = renderHook(() =>
      useChat({
        sessionId: 1,
        config: { ...DefaultSessionConfig, selected_model: 'deep-research' },
      }),
    )
    await act(async () => {
      await result.current.sendMessage('Retained question')
    })
    const chatId = result.current.messages[0].chatID
    await act(async () => {
      await result.current.insertMessageAt(0, 'Inserted question')
    })
    await act(async () => {
      await result.current.regenerateMessage(chatId)
    })
    await act(async () => {
      await result.current.editAndRetry(chatId, 'Edited question')
    })
    expect(mocks.stream).toHaveBeenCalledTimes(4)
    expect(mocks.streamingConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ selected_model: DefaultModel }),
    )
    expect(mocks.image).not.toHaveBeenCalled()
  })

  it.each(['', 'DEFAULT_PROXY_TOKEN', 'FREETIER-browser-fixture'])(
    'keeps native free chat usable with saved paid preferences (%s)',
    async (apiToken) => {
      const config = {
        ...DefaultSessionConfig,
        api_token: apiToken,
        selected_model: ImageModelGptImage26Flare,
        chat_switch: {
          ...DefaultSessionConfig.chat_switch,
          disable_https_crawler: false,
          all_in_one: true,
          enable_mcp: true,
          enable_talk: true,
          enable_memory: true,
          agent_mode: true,
        },
      }
      const { result } = renderHook(() => useChat({ sessionId: 1, config }))
      await act(async () => {
        await result.current.sendMessage(
          'A plain URL: https://example.test/a',
          [
            {
              type: 'image',
              filename: 'image.png',
              contentB64: 'data:image/png;base64,eA==',
            },
          ],
        )
      })
      expect(mocks.streamingConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({
          api_token: apiToken || 'DEFAULT_PROXY_TOKEN',
          selected_model: DefaultModel,
          chat_switch: expect.objectContaining({
            disable_https_crawler: true,
            all_in_one: false,
            enable_mcp: false,
            enable_memory: false,
            agent_mode: false,
            enable_talk: false,
          }),
        }),
      )
      expect(mocks.stream).toHaveBeenCalledOnce()
      expect(JSON.stringify(mocks.stream.mock.calls[0])).toContain(
        'https://example.test/a',
      )
      expect(JSON.stringify(mocks.stream.mock.calls[0])).not.toContain(
        'image_url',
      )
      expect(mocks.image).not.toHaveBeenCalled()
      expect(config.chat_switch.enable_mcp).toBe(true)
    },
  )

  it('preserves image model dispatch', async () => {
    const { result } = renderHook(() =>
      useChat({
        sessionId: 1,
        config: {
          ...DefaultSessionConfig,
          api_token: 'sk-caller-owned-012345',
          selected_model: ImageModelGptImage26Flare,
        },
      }),
    )
    await act(async () => {
      await result.current.sendMessage('Draw a tree')
    })
    expect(mocks.image).toHaveBeenCalledOnce()
    expect(mocks.stream).not.toHaveBeenCalled()
  })
})

describe('inference credential boundary', () => {
  it.each([
    {
      api_token: 'sk-retired-provider-fixture',
      api_base: 'https://old.invalid',
    },
    { api_token: 'unsupported-key' },
    { api_token: '    ' },
    { api_token: 'FREETIER-repaired-fixture', api_token_reset_required: true },
    {
      api_token: 'sk-equal-to-sync-fixture',
      sync_key: 'sk-equal-to-sync-fixture',
    },
  ])(
    'blocks sends, retries, uploads and media while unresolved',
    async (patch) => {
      vi.clearAllMocks()
      const config = {
        ...DefaultSessionConfig,
        ...patch,
        selected_model: ImageModelGptImage26Flare,
      }
      const { result, rerender } = renderHook(
        ({ source }) => useChat({ sessionId: 1, config: source }),
        { initialProps: { source: config } },
      )
      await act(async () => {
        await result.current.sendMessage('hello')
        await result.current.insertMessageAt(0, 'hello')
        await result.current.regenerateMessage('fixture')
        await result.current.editAndRetry('fixture', 'hello')
      })
      expect(mocks.stream).not.toHaveBeenCalled()
      expect(mocks.image).not.toHaveBeenCalled()
      expect(mocks.save).not.toHaveBeenCalled()
      expect(result.current.error).toContain('Inference is blocked')
      rerender({
        source: {
          ...config,
          api_token: 'DEFAULT_PROXY_TOKEN',
          api_token_reset_required: false,
        },
      })
      await act(async () => {
        await result.current.sendMessage('explicitly selected free')
      })
      expect(mocks.stream).toHaveBeenCalledTimes(1)
      expect(mocks.streamingConfig).toHaveBeenLastCalledWith(
        expect.objectContaining({ api_token: 'DEFAULT_PROXY_TOKEN' }),
      )
    },
  )
})
