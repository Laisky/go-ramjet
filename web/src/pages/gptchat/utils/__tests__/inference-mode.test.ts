import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendStreamingChatRequest } from '@/utils/api'
import { DefaultSessionConfig } from '../../types'
import {
  inferenceMode,
  isFreeTextModel,
  nativeInferenceConfig,
} from '../inference-mode'

describe('One API inference boundary', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['gpt-4o-mini', true],
    ['claude-haiku-5.5', true],
    ['gpt-image-2.6-flare', false],
    ['gemini-3.1-flash-image', false],
    ['gpt-4o-audio-preview', false],
    ['text-embedding-3-small', false],
    ['gpt-4o-transcribe', false],
    ['whisper-1', false],
    ['black-forest-labs/flux.2-dev', false],
  ])('presents %s only when it is a text model', (model, allowed) => {
    expect(isFreeTextModel(model)).toBe(allowed)
  })

  it.each([401, 403, 402, 429, 0])(
    'never changes the caller key after HTTP %s',
    async (status) => {
      const key = 'sk-original-EXACT-caller-12345'
      const saved = { ...DefaultSessionConfig, api_token: key }
      expect(inferenceMode(saved)).toBe('byok')
      const spy = vi.fn(async () => {
        if (!status) throw new Error('fixture transport failure')
        return new Response('fixture provider error', { status })
      })
      vi.stubGlobal('fetch', spy)
      await new Promise<void>((resolve) => {
        sendStreamingChatRequest(
          { model: 'fixture', messages: [{ role: 'user', content: 'hello' }] },
          nativeInferenceConfig(saved).api_token,
          { onError: () => resolve() },
        )
      })
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith(
        expect.stringContaining('/api'),
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: 'Bearer ' + key }),
        }),
      )
    },
  )
})
