# GPTChat models, access and billing

GPTChat sends all model inference to [One API](https://oneapi.laisky.com).
One API owns model permissions, routing, pricing, usage accounting, and
settlement. Go-ramjet does not calculate a model price, look up a billing
balance to admit a turn, or submit a second charge. Existing account, payment,
top-up, and storage functions remain separate.

## Free: native text chat only

The native anonymous/default identity and valid `FREETIER-` identities can use
plain text chat. The static picker can list supported text models; discovery
does not grant permission. The server admits each logical free turn before
calling a model or preparing optional features. It checks the existing
allowlist, free and expensive model limits (including the 10-minute
expensive-model interval), and per-request prompt and output caps. Requests
are independent; there is no rolling per-user token budget or output accounting.
The default limiter is process-local; Redis is optional and fails closed when selected.
If policy, credential, or the shared rate limiter is unavailable,
free inference fails closed.

A URL typed into free chat is literal text; GPTChat does not fetch it.
Free chat does not support images or vision, attachments, transcription,
speech, realtime audio, web search or URL enrichment, agent mode, MCP or
function calling, or model-powered memory or summaries. Explicit requests
for these features are rejected even when sent directly to the API. The
browser does not enable these options for free users.

## BYOK: use your own One API key

Use the original caller-owned One API key. GPTChat does not substitute a
shared key when the upstream rejects it, restrict BYOK to the free model list,
or forward it to a different provider. Arbitrary inference endpoints are
not supported; obsolete saved provider URLs do not route credentials.
Remove any endpoint override from an older client. For native features that
require a key, paste a One API key, not a Laisky account, session, or sync key.

GPTChat offers `gpt-6.3-astra` and the three Gemini 4 choices
`gemini-4-argon`, `gemini-4-hydrogen`, and `gemini-4-neon` for text and
image input with text output. The [One API model catalog](https://oneapi.laisky.com/models)
describes provider support, not permission for a particular key. Neon requires
a serving channel with provider eligibility. The picker no longer offers
Gemini 3, GPT-5, or the duplicate `deepseek-v4-flash` choice. It still offers
`deepseek-flash`, DeepSeek V4 Pro, and GPT-OSS. Saved chats keep their original
model IDs and can use them while One API still serves them. No default,
fallback order, or server free-tier allowlist changes. The Claude picker
offers one version per family: Haiku 5.5, Opus 5.5, Fable 5.2, Mythos 5.2,
and Sonnet 5.5. Existing selections using older versions are not rewritten.

- `POST /gptchat/chat/oneshot` stays public and BYOK-only. Its request and
  response formats are unchanged.
- `/gptchat/oneapi/*` is a BYOK-only proxy. Send exactly one
  `Authorization: Bearer <token>` header. One API authorizes the requested
  model and call; the proxy keeps the response status and retry headers.
- Use the standard One API-compatible image generation and edit APIs. The
  historical `/images/generations/flux/:model` and `/images/edit/flux/:model`
  aliases are removed. GPTChat application image routes that handle stored
  results also require BYOK. Existing stored images are not migrated or deleted.
- Image, transcription and speech models must be enabled for the caller in
  One API. The existing `GET /gptchat/audio/tts` route returns WAV; use
  `openai.voice.speech_model` and `openai.voice.speech_voice` to select the
  One API model and voice. The SPA may display usage reported for the
  caller's own One API key.

## Operator checklist

Reuse the existing `openai.token` for native free text, together with the
existing `DEFAULT_PROXY_TOKEN` entry in `openai.user_tokens`, explicit
`allowed_models`, and positive limiter settings. No new per-user token field,
endpoint setting, or storage migration is needed. Only the native free
text branch may use this token; no other inference endpoint may fall back
to it. If the free entry or policy is not valid, leave free inference disabled;
BYOK remains independent.

Set `limit_prompt_token_length` on the `DEFAULT_PROXY_TOKEN` entry to
cap each free text request. Omitted or zero uses 4,500 estimated input
tokens; a negative value is invalid. The text in every part counts. GPTChat
drops the oldest removable history first and retains the first system message
and final user message. If those alone exceed the limit, it rejects the
request without calling One API. BYOK is not subject to these local caps.

The existing `openai.rate_limit_image_models_interval_secs` key controls
the shared low-cost **text** model bucket (it is a legacy name). Omitting it
keeps the effective 3-second interval. Explicit positive values are now
honored (for example, `1` now means 1 second instead of the old hard-coded
3 seconds). The expensive-model bucket remains separate and defaults to
600 seconds. Both buckets retain one token per second of refill and the
existing 1.3× burst formula. Explicit non-positive intervals disable
free inference until corrected; BYOK is unaffected.

Before enabling free inference, confirm in One API that the existing shared
token has model restrictions enabled, is limited to the intended free text
models, has a finite quota, and has a serving channel for each enabled model.
Do not grant image, transcription, speech or agent use to the shared token.
Keep the token value out of the PR and logs. Model picker visibility is not
a health check.
