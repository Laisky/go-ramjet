import { describe, expect, it } from 'vitest'

import {
  AllModels,
  ChatModels,
  DefaultModel,
  getFirstAllowedModel,
  isChatModel,
  isFreeModel,
  isImageModel,
  isVisionModel,
  ModelCategories,
} from '../models'

describe('GPTChat catalog routing', () => {
  it.each([
    ['OpenAI', 'gpt-6.3-astra'],
    ['OpenAI', 'gpt-6.2-astra'],
    ['OpenAI', 'gpt-6.2-sol'],
    ['Anthropic', 'claude-haiku-5-5'],
    ['Anthropic', 'claude-fable-5-2'],
    ['Anthropic', 'claude-mythos-5-2'],
    ['Google', 'gemini-4-hydrogen'],
    ['Google', 'gemini-4-argon'],
    ['Google', 'gemini-4-neon'],
  ])('lists %s model %s for chat and vision', (category, model) => {
    expect(ModelCategories[category]).toContain(model)
    expect(isChatModel(model)).toBe(true)
    expect(isVisionModel(model)).toBe(true)
    expect(isImageModel(model)).toBe(false)
  })

  it.each([
    'gpt-image-2.6-flare',
    'gpt-image-2.6-sunburst',
    'gpt-image-2.5-flare',
  ])('routes %s to image generation, through One API', (model) => {
    expect(ModelCategories.Image).toContain(model)
    expect(isImageModel(model)).toBe(true)
    expect(isChatModel(model)).toBe(false)
  })

  it('does not offer historical Flux aliases as new model choices', () => {
    expect(ModelCategories.Image).not.toContain('black-forest-labs/flux-dev')
    expect(ModelCategories.Image).not.toContain('black-forest-labs/flux-2-dev')
  })

  it('offers only Argon, Hydrogen, and Neon in the Google picker', () => {
    expect(ModelCategories.Google).toEqual([
      'gemini-4-argon',
      'gemini-4-hydrogen',
      'gemini-4-neon',
    ])
  })

  it.each([
    'gemini-3.1-flash-image',
    'gemini-3.1-flash-image-preview',
    'gemini-3-pro-image',
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
  ])('retains %s for existing configurations without offering it', (model) => {
    expect(AllModels).toContain(model)
    expect(isChatModel(model)).toBe(true)
    expect(isVisionModel(model)).toBe(true)
    expect(ModelCategories.Google).not.toContain(model)
  })

  it.each(['gpt-6.3-astra', 'gemini-4-hydrogen', 'gemini-4-neon'])(
    'does not mark %s as a low-cost free model',
    (model) => {
      expect(isFreeModel(model)).toBe(false)
    },
  )

  it.each([
    ['gpt-6.2-astra', 'gpt-6.3-astra'],
    ['gemini-4-argon', 'gemini-4-hydrogen'],
  ])('preserves %s as the first fallback ahead of %s', (existing, added) => {
    expect(getFirstAllowedModel(ChatModels, [added, existing])).toBe(existing)
  })

  it('offers only the latest supported version in each Claude family', () => {
    expect(ModelCategories.Anthropic).toEqual([
      'claude-haiku-5-5',
      'claude-opus-5-5',
      'claude-fable-5-2',
      'claude-mythos-5-2',
      'claude-sonnet-5-5',
    ])
    for (const model of [
      'claude-haiku-4-5',
      'claude-fable-5-1',
      'claude-mythos-5-1',
    ]) {
      expect(AllModels).toContain(model)
      expect(isChatModel(model)).toBe(true)
      expect(isVisionModel(model)).toBe(true)
    }
  })

  it('offers only one DeepSeek Flash ID and keeps Pro distinct', () => {
    expect(ModelCategories.Deepseek).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
    ])
    expect(AllModels).toContain('deepseek-v4-flash')
    expect(isChatModel('deepseek-v4-flash')).toBe(true)
    expect(isFreeModel('deepseek-v4-flash')).toBe(true)
    expect(isFreeModel('deepseek-flash')).toBe(true)
  })

  it('omits GPT-5 from new choices but recognizes existing GPT-5 and keeps GPT-OSS', () => {
    expect(
      Object.values(ModelCategories)
        .flat()
        .filter((model) => /^gpt-5(?:[.-]|$)/.test(model)),
    ).toEqual([])
    for (const model of ['gpt-5.6', 'gpt-5.3-codex']) {
      expect(AllModels).toContain(model)
      expect(isChatModel(model)).toBe(true)
      expect(isVisionModel(model)).toBe(true)
    }
    expect(ModelCategories.OpenAI).toContain('openai/gpt-oss-120b')
    expect(ModelCategories.OpenAI).toContain('openai/gpt-oss-20b')
  })

  it('keeps the free default and legacy free classification', () => {
    expect(DefaultModel).toBe('gpt-4o-mini')
    expect(isFreeModel(DefaultModel)).toBe(true)
    expect(isFreeModel('gemini-3.5-flash-lite')).toBe(true)
  })
})
