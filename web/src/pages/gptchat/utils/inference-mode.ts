import { DefaultModel, isImageModel, isRetiredFluxModel } from '../models'
import type { SessionConfig } from '../types'
import { describeApiTokenKind, usesOneAPIRelay } from './api-token'

/** isFreeInference reports whether the session lacks a caller-owned One API key. */
export function isFreeInference(config: SessionConfig): boolean {
  const kind = describeApiTokenKind(config.api_token)
  return (
    kind === 'missing' ||
    kind === 'legacy-default' ||
    kind === 'freetier' ||
    !usesOneAPIRelay(config.api_base)
  )
}

/**
 * isFreeTextModel allows ordinary text chat models, not models that can generate media.
 * Text models that support vision input remain selectable for plain-text prompts.
 */
export function isFreeTextModel(model: string): boolean {
  return (
    !isImageModel(model) &&
    !isRetiredFluxModel(model) &&
    !/(^|[-/])(image|audio|video|tts|whisper|realtime)([-./]|$)/i.test(model)
  )
}

/** nativeInferenceConfig returns effective request settings without mutating saved preferences. */
export function nativeInferenceConfig(config: SessionConfig): SessionConfig {
  if (!isFreeInference(config)) return config
  const kind = describeApiTokenKind(config.api_token)
  const model = config.selected_chat_model || DefaultModel
  return {
    ...config,
    api_token: kind === 'freetier' ? config.api_token : 'DEFAULT_PROXY_TOKEN',
    selected_model:
      config.selected_model && isFreeTextModel(config.selected_model)
        ? config.selected_model
        : isFreeTextModel(model)
          ? model
          : DefaultModel,
    chat_switch: {
      ...config.chat_switch,
      disable_https_crawler: true,
      all_in_one: false,
      enable_mcp: false,
      enable_memory: false,
      agent_mode: false,
      enable_talk: false,
    },
  }
}
