import { DefaultModel, isImageModel, isRetiredFluxModel } from '../models'
import type { SessionConfig } from '../types'
import {
  describeApiTokenKind,
  isGeneratedSyncKey,
  usesOneAPIRelay,
} from './api-token'

export const invalidInferenceMessage =
  'Inference is blocked. Enter a One API key in Settings or explicitly choose free tier.'

/** Resolve inference and presentation from the same saved credential state. */
export function inferenceMode(
  config: SessionConfig,
): 'free' | 'byok' | 'invalid' {
  const key = config.api_token
  if (config.api_token_reset_required) return 'invalid'
  if (
    key === undefined ||
    key === null ||
    key === '' ||
    key === 'DEFAULT_PROXY_TOKEN'
  )
    return 'free'
  if (key !== key.trim() || key === config.sync_key || isGeneratedSyncKey(key))
    return 'invalid'
  if (/^FREETIER-[A-Za-z0-9_-]{6,}$/.test(key)) return 'free'
  if (
    key.length >= 15 &&
    key.length <= 4096 &&
    /^(sk-|laisky-)[A-Za-z0-9_-]+$/.test(key) &&
    usesOneAPIRelay(config.api_base) &&
    !/[@?#\\]/.test(config.api_base || '')
  )
    return 'byok'
  return 'invalid'
}

export function isFreeInference(config: SessionConfig): boolean {
  return inferenceMode(config) === 'free'
}

/**
 * isFreeTextModel allows ordinary text chat models, not models that can generate media.
 * Text models that support vision input remain selectable for plain-text prompts.
 */
export function isFreeTextModel(model: string): boolean {
  return (
    !isImageModel(model) &&
    !isRetiredFluxModel(model) &&
    !/flux\.|-image|audio|video|tts|whisper|realtime|embedding|transcribe/i.test(
      model,
    )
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
