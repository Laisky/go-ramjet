/**
 * Model constants and categories for GPTChat.
 * Ported from legacy chat.js for compatibility.
 */

// Chat models
// export const ChatModelGPT4Turbo = 'gpt-4-turbo'
// export const ChatModelGPT41 = 'gpt-4.1'
// export const ChatModelGPT41Mini = 'gpt-4.1-mini'
// export const ChatModelGPT41Nano = 'gpt-4.1-nano'
export const ChatModelGPT63Astra = 'gpt-6.3-astra'
export const ChatModelGPT62Astra = 'gpt-6.2-astra'
export const ChatModelGPT6Astra = 'gpt-6-astra'
export const ChatModelGPT5Dot6 = 'gpt-5.6'
export const ChatModelGPT62Sol = 'gpt-6.2-sol'
export const ChatModelGPT6Sol = 'gpt-6.1-sol'
export const ChatModelGPT6Dot1Terra = 'gpt-6.1-terra'
export const ChatModelGPT6Luna = 'gpt-6-luna'
// export const ChatModelGPT5Dot1 = 'gpt-5.1'
// export const ChatModelGPT5Dot1Codex = 'gpt-5.1-codex'
export const ChatModelGPT5Dot3Codex = 'gpt-5.3-codex'
// export const ChatModelGPT5Dot4Mini = 'gpt-5.4-mini'
// export const ChatModelGPT5Dot4Nano = 'gpt-5.4-nano'
// export const ChatModelGPT5Pro = 'gpt-5-pro'
export const ChatModelGPT4OMini = 'gpt-4o-mini'
export const ChatModelGPTOSS120B = 'openai/gpt-oss-120b'
export const ChatModelGPTOSS20B = 'openai/gpt-oss-20b'
// export const ChatModelGPTO1 = 'o1'
// export const ChatModelGPTO3 = 'o3'
// export const ChatModelGPTO3Pro = 'o3-pro'
// export const ChatModelGPTO3Deepresearch = 'o3-deep-research'
// export const ChatModelGPTO3Mini = 'o3-mini'
// export const ChatModelGPTO4Mini = 'o4-mini'
// export const ChatModelGPTO4MiniDeepresearch = 'o4-mini-deep-research'
export const ChatModelDeepSeekV4Flash = 'deepseek-v4-flash'
export const ChatModelDeepFlash = 'deepseek-flash'
export const ChatModelDeepSeekV4Pro = 'deepseek-v4-pro'
// export const ChatModelClaude47Opus = 'claude-opus-4-7'
// export const ChatModelClaude48Opus = 'claude-opus-4-8'
export const ChatModelClaudeOpus5Dot5 = 'claude-opus-5-5'
export const ChatModelClaudeFable52 = 'claude-fable-5-2'
export const ChatModelClaudeFable51 = 'claude-fable-5-1'
export const ChatModelClaudeMythos52 = 'claude-mythos-5-2'
export const ChatModelClaudeMythos51 = 'claude-mythos-5-1'
export const ChatModelClaudeSonnet5 = 'claude-sonnet-5-5'
export const ChatModelClaude55Haiku = 'claude-haiku-5-5'
export const ChatModelClaude45Haiku = 'claude-haiku-4-5'
// export const ChatModelGemini25Pro = 'gemini-2.5-pro'
export const ChatModelGemini4Hydrogen = 'gemini-4-hydrogen'
export const ChatModelGemini4Argon = 'gemini-4-argon'
export const ChatModelGemini35FlashLite = 'gemini-3.5-flash-lite'
export const ChatModelGemini38Flash = 'gemini-3.8-flash'
export const ChatModelGemini31FlashImageStable = 'gemini-3.1-flash-image'
export const ChatModelGemini31FlashImage = 'gemini-3.1-flash-image-preview'
export const ChatModelGemini3ProImage = 'gemini-3-pro-image'
export const ChatModelLlama33With70B =
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
export const ChatModelLlamaPromptGuard2 = 'meta-llama/llama-prompt-guard-2-86m'
export const ChatModelQwen38With27B = 'qwen/qwen3.8-27b'
export const ChatModelKimiK3 = 'kimi-k3'
export const ChatModelGlm5Dot3 = 'glm-5.3'
export const ChatModelGrok4Dot7 = 'grok-4.7'

// QA models
export const QAModelBasebit = 'qa-bbt-xego'
export const QAModelSecurity = 'qa-security'
export const QAModelImmigrate = 'qa-immigrate'
export const QAModelCustom = 'qa-custom'
export const QAModelShared = 'qa-shared'

// Image models
// export const ImageModelDalle3 = 'dall-e-3'
// export const ImageModelGptImage1 = 'gpt-image-1'
export const ImageModelGptImage26Flare = 'gpt-image-2.6-flare'
export const ImageModelGptImage25Flare = 'gpt-image-2.5-flare'
// export const ImageModelGptImage1dot5 = 'gpt-image-1.5'
export const ImageModelGptImage26Sunburst = 'gpt-image-2.6-sunburst'
export const ImageModelGptImage25Sunburst = 'gpt-image-2.5-sunburst'
export const ImageModelGptImageLatest = 'chatgpt-image-latest'
// export const ImageModelSdxlTurbo = 'sdxl-turbo'
const ImageModelFlux2Dev = 'black-forest-labs/flux-2-dev'
const ImageModelFluxDev = 'black-forest-labs/flux-dev'
const ImageModelFluxPro2 = 'black-forest-labs/flux-2-pro'
const ImageModelFluxKontextPro = 'black-forest-labs/flux-kontext-pro'
const ImageModelFluxSchnell = 'black-forest-labs/flux-schnell'
export const ImageModelImagen4 = 'imagen-4.0-generate-001'
export const ImageModelImagen4Fast = 'imagen-4.0-fast-generate-001'

// Completion models
export const CompletionModelDavinci3 = 'text-davinci-003'

// Default model
export const DefaultModel = ChatModelGPT4OMini

// Model collections
export const ChatModels = [
  // ChatModelGPT41,
  // ChatModelGPT41Mini,
  // ChatModelGPT41Nano,
  // ChatModelGPT5Dot1,
  ChatModelGPT62Astra,
  ChatModelGPT6Astra,
  ChatModelGPT5Dot6,
  ChatModelGPT62Sol,
  ChatModelGPT6Sol,
  ChatModelGPT6Dot1Terra,
  ChatModelGPT6Luna,
  // ChatModelGPT5Dot1Codex,
  ChatModelGPT5Dot3Codex,
  // ChatModelGPT5Dot4Mini,
  // ChatModelGPT5Dot4Nano,
  // ChatModelGPT5Pro,
  ChatModelGPT4OMini,
  // ChatModelGPT4Turbo,
  ChatModelGPTOSS120B,
  ChatModelGPTOSS20B,
  // ChatModelGPTO1,
  // ChatModelGPTO3,
  // ChatModelGPTO3Pro,
  // ChatModelGPTO3Deepresearch,
  // ChatModelGPTO3Mini,
  // ChatModelGPTO4Mini,
  // ChatModelGPTO4MiniDeepresearch,
  ChatModelDeepSeekV4Flash,
  ChatModelDeepFlash,
  ChatModelDeepSeekV4Pro,
  // ChatModelClaude47Opus,
  // ChatModelClaude48Opus,
  ChatModelClaudeOpus5Dot5,
  ChatModelClaudeFable52,
  ChatModelClaudeFable51,
  ChatModelClaudeMythos52,
  ChatModelClaudeMythos51,
  ChatModelClaudeSonnet5,
  ChatModelClaude55Haiku,
  ChatModelClaude45Haiku,
  ChatModelLlama33With70B,
  ChatModelLlamaPromptGuard2,
  ChatModelQwen38With27B,
  ChatModelKimiK3,
  ChatModelGlm5Dot3,
  ChatModelGrok4Dot7,
  // ChatModelGemini25Pro,
  ChatModelGemini4Argon,
  ChatModelGemini35FlashLite,
  ChatModelGemini38Flash,
  ChatModelGemini31FlashImageStable,
  ChatModelGemini31FlashImage,
  ChatModelGemini3ProImage,
  // Append so existing allowlist fallback order does not change.
  ChatModelGPT63Astra,
  ChatModelGemini4Hydrogen,
]

export const VisionModels = [
  ChatModelGPT63Astra,
  ChatModelGemini4Hydrogen,
  // ChatModelGPT4Turbo,
  // ChatModelGPT41,
  // ChatModelGPT41Mini,
  // ChatModelGPT41Nano,
  // ChatModelGPT5Dot1,
  ChatModelGPT62Astra,
  ChatModelGPT6Astra,
  ChatModelGPT5Dot6,
  ChatModelGPT62Sol,
  ChatModelGPT6Sol,
  ChatModelGPT6Dot1Terra,
  ChatModelGPT6Luna,
  // ChatModelGPT5Dot1Codex,
  ChatModelGPT5Dot3Codex,
  // ChatModelGPT5Dot4Mini,
  // ChatModelGPT5Dot4Nano,
  // ChatModelGPT5Pro,
  ChatModelGPT4OMini,
  // ChatModelGemini25Pro,
  ChatModelGemini4Argon,
  ChatModelGemini35FlashLite,
  ChatModelGemini38Flash,
  ChatModelGemini31FlashImageStable,
  ChatModelGemini31FlashImage,
  ChatModelGemini3ProImage,
  // ChatModelClaude47Opus,
  // ChatModelClaude48Opus,
  ChatModelClaudeOpus5Dot5,
  ChatModelClaudeFable52,
  ChatModelClaudeFable51,
  ChatModelClaudeMythos52,
  ChatModelClaudeMythos51,
  ChatModelClaudeSonnet5,
  ChatModelClaude55Haiku,
  ChatModelClaude45Haiku,
  // ChatModelGPTO1,
  // ChatModelGPTO3,
  // ChatModelGPTO3Pro,
  // ChatModelGPTO3Deepresearch,
  // ImageModelGptImage1,
  ImageModelGptImage26Flare,
  ImageModelGptImage25Flare,
  ImageModelGptImage26Sunburst,
  ImageModelGptImage25Sunburst,
  ImageModelGptImageLatest,
]

export const QaModels = [
  QAModelBasebit,
  QAModelSecurity,
  QAModelImmigrate,
  QAModelCustom,
  QAModelShared,
]

export const ImageModels = [
  // ImageModelDalle3,
  // ImageModelGptImage1,
  ImageModelGptImage26Flare,
  ImageModelGptImage25Flare,
  ImageModelGptImage26Sunburst,
  ImageModelGptImage25Sunburst,
  ImageModelGptImageLatest,
  // ImageModelSdxlTurbo,
  ImageModelImagen4,
  ImageModelImagen4Fast,
]

export const CompletionModels = [CompletionModelDavinci3]

export const FreeModels = [
  ChatModelLlama33With70B,
  ChatModelLlamaPromptGuard2,
  ChatModelQwen38With27B,
  ChatModelGPT4OMini,
  // ChatModelGPT41Nano,
  // ChatModelGPT5Dot4Nano,
  ChatModelGPTOSS120B,
  ChatModelGPTOSS20B,
  ChatModelDeepSeekV4Flash,
  ChatModelDeepFlash,
  ChatModelGemini35FlashLite,
  // ChatModelGemini38Flash,
  QAModelBasebit,
  QAModelSecurity,
  QAModelImmigrate,
  // ImageModelSdxlTurbo,
]

export const AllModels = [
  ...ChatModels,
  ...QaModels,
  ...ImageModels,
  ...CompletionModels,
]

// Model categories for UI grouping
export const ModelCategories: Record<string, string[]> = {
  OpenAI: [
    ChatModelGPT4OMini,
    ChatModelGPTOSS120B,
    ChatModelGPTOSS20B,
    // ChatModelGPT41,
    // ChatModelGPT41Mini,
    // ChatModelGPT41Nano,
    // ChatModelGPT5Dot1,
    ChatModelGPT63Astra,
    ChatModelGPT62Astra,
    ChatModelGPT6Astra,
    ChatModelGPT5Dot6,
    ChatModelGPT62Sol,
    ChatModelGPT6Sol,
    ChatModelGPT6Dot1Terra,
    ChatModelGPT6Luna,
    // ChatModelGPT5Dot1Codex,
    ChatModelGPT5Dot3Codex,
    // ChatModelGPT5Dot4Mini,
    // ChatModelGPT5Dot4Nano,
    // ChatModelGPT5Pro,
    // ChatModelGPT4Turbo,
    // ChatModelGPTO1,
    // ChatModelGPTO3,
    // ChatModelGPTO3Mini,
    // ChatModelGPTO3Pro,
    // ChatModelGPTO3Deepresearch,
    // ChatModelGPTO4Mini,
    // ChatModelGPTO4MiniDeepresearch,
  ],
  Anthropic: [
    ChatModelClaude55Haiku,
    ChatModelClaude45Haiku,
    // ChatModelClaude47Opus,
    // ChatModelClaude48Opus,
    ChatModelClaudeOpus5Dot5,
    ChatModelClaudeFable52,
    ChatModelClaudeFable51,
    ChatModelClaudeMythos52,
    ChatModelClaudeMythos51,
    ChatModelClaudeSonnet5,
  ],
  Google: [
    // ChatModelGemini25Pro,
    ChatModelGemini4Argon,
    ChatModelGemini4Hydrogen,
    ChatModelGemini35FlashLite,
    ChatModelGemini38Flash,
    ChatModelGemini31FlashImageStable,
    ChatModelGemini31FlashImage,
    ChatModelGemini3ProImage,
  ],
  Deepseek: [
    ChatModelDeepSeekV4Flash,
    ChatModelDeepFlash,
    ChatModelDeepSeekV4Pro,
  ],
  Others: [
    ChatModelLlama33With70B,
    ChatModelLlamaPromptGuard2,
    ChatModelQwen38With27B,
    ChatModelKimiK3,
    ChatModelGlm5Dot3,
    ChatModelGrok4Dot7,
  ],
  Image: [
    // ImageModelDalle3,
    // ImageModelGptImage1,
    ImageModelGptImage26Flare,
    ImageModelGptImage25Flare,
    ImageModelGptImage26Sunburst,
    ImageModelGptImage25Sunburst,
    ImageModelGptImageLatest,
    // ImageModelSdxlTurbo,
    ImageModelImagen4,
    ImageModelImagen4Fast,
  ],
}

// Helper functions
export function isChatModel(model: string): boolean {
  return ChatModels.includes(model)
}

export function isQaModel(model: string): boolean {
  return QaModels.includes(model)
}

/** isRetiredFluxModel recognizes stored image choices that no longer have a native route. */
export function isRetiredFluxModel(model?: string): boolean {
  return (
    !!model &&
    [
      ImageModelFlux2Dev,
      ImageModelFluxDev,
      ImageModelFluxPro2,
      ImageModelFluxKontextPro,
      ImageModelFluxSchnell,
      'black-forest-labs/flux-1.1-pro-ultra',
    ].includes(model)
  )
}

export function isImageModel(model: string): boolean {
  return ImageModels.includes(model)
}

export function isCompletionModel(model: string): boolean {
  return CompletionModels.includes(model)
}

export function isVisionModel(model: string): boolean {
  return VisionModels.includes(model)
}

export function isFreeModel(model: string): boolean {
  return FreeModels.includes(model)
}

/**
 * isRetiredResearchModel returns whether model names the retired llm-storm feature.
 * Provider research models retain their ordinary routing and are not retired here.
 */
export function isRetiredResearchModel(model?: string): boolean {
  return model === 'deep-research'
}

/**
 * isModelAllowed reports whether the current user may select and use the model.
 */
export function isModelAllowed(
  model: string,
  allowedModels?: string[],
): boolean {
  if (isRetiredResearchModel(model)) return false
  if (!allowedModels || allowedModels.length === 0) {
    return true
  }

  if (allowedModels.includes('*')) {
    return true
  }

  return allowedModels.includes(model)
}

/**
 * getFirstAllowedModel returns the first permitted model from an ordered list.
 */
export function getFirstAllowedModel(
  models: string[],
  allowedModels?: string[],
): string | undefined {
  return models.find((model) => isModelAllowed(model, allowedModels))
}

/**
 * Get the category for a model
 */
export function getModelCategory(model: string): string | undefined {
  for (const [category, models] of Object.entries(ModelCategories)) {
    if (models.includes(model)) {
      return category
    }
  }
  return undefined
}
