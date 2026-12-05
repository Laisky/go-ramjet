/**
 * Chat input component with file attachments and feature toggles.
 */
import { Bot, Brain, Image, Link, Send, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { TooltipWrapper } from '@/components/ui/tooltip-wrapper'
import { primaryModifierLabel } from '@/utils/keyboard'
import type { AudioPluginProps } from '../audio/plugin-types'
import { VoiceControls } from '../audio/voice-controls'
import { TOOLBAR_BUTTON_LAYOUT, toolbarControlClasses } from './toolbar-control'
import { useAssistantFormattingUnavailable } from '../utils/assistant-formatting-status'
import { inferenceMode } from '../utils/inference-mode'
import { useUser } from '../hooks/use-user'
import {
  useReloadBlocked,
  useReloadBlocker,
  type ReloadSafety,
} from '../hooks/use-reload-safety'
import { isImageModel } from '../models'
import type { ChatAttachment, SelectionData, SessionConfig } from '../types'
import { MessageInput } from './message-input'

export interface ChatInputProps {
  onSend: (message: string, attachments?: ChatAttachment[]) => void
  onStop?: () => void
  isLoading?: boolean
  disabled?: boolean
  config: SessionConfig
  // Numeric to match useConfig's session id; the voice call pins it for its lifetime.
  sessionId?: number
  onVoiceMessage?: AudioPluginProps['onVoiceMessage']
  /** onCallSessionChange reports which session a live voice call is recording into. */
  onCallSessionChange?: (pinnedSessionId: number | null) => void
  /** locked disables sending while a voice call records into the displayed session. */
  locked?: boolean
  isSidebarOpen?: boolean
  reloadSafety?: ReloadSafety
  onConfigChange?: (updates: Partial<SessionConfig['chat_switch']>) => void
  placeholder?: string
  prefillDraft?: { id: string; text: string }
  onPrefillUsed?: (id: string) => void
  draftMessage?: string
  onDraftChange?: (value: string) => void
  onSelectionChange?: (selection: SelectionData | null) => void
}

/**
 * ChatInput provides the message input area with feature toggles.
 */
export function ChatInput({
  onSend,
  onStop,
  isLoading,
  disabled,
  config,
  sessionId,
  onVoiceMessage,
  onCallSessionChange,
  locked,
  isSidebarOpen,
  reloadSafety,
  onConfigChange,
  placeholder = 'Type a message...',
  prefillDraft,
  onPrefillUsed,
  draftMessage,
  onDraftChange,
  onSelectionChange,
}: ChatInputProps) {
  const { user } = useUser(config.api_token)
  const mode = inferenceMode(config)
  const canUsePaidInference = mode === 'byok'
  const [message, setMessage] = useState(() => draftMessage ?? '')
  const messageRef = useRef(message)
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [audioBusy, setAudioBusy] = useState(false)
  const [audioActive, setAudioActive] = useState(false)
  const [processingAttachments, setProcessingAttachments] = useState(false)
  const [audioStatus, setAudioStatus] = useState<string | null>(null)
  const [inputError, setInputError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastPrefillIdRef = useRef<string | null>(null)
  const formattingUnavailable = useAssistantFormattingUnavailable()
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null)

  // Helper to update message and sync to parent
  const updateMessage = useCallback(
    (newValue: string | ((prev: string) => string)) => {
      const prev = messageRef.current
      const next = typeof newValue === 'function' ? newValue(prev) : newValue
      if (next === prev) return
      messageRef.current = next
      setMessage(next)
      onDraftChange?.(next)
    },
    [onDraftChange],
  )

  const appendAudioDraft = useCallback(
    (text: string) => {
      updateMessage((prev) => (prev ? `${prev}\n${text}` : text))
    },
    [updateMessage],
  )

  // Sync from external draftMessage changes (e.g., switching sessions)
  useEffect(() => {
    if (draftMessage !== undefined && draftMessage !== message) {
      messageRef.current = draftMessage
      // eslint-disable-next-line react-hooks/set-state-in-effect -- synchronize an externally owned draft after session changes.
      setMessage(draftMessage)
    }
  }, [draftMessage]) // eslint-disable-line react-hooks/exhaustive-deps -- intentionally sync only on external draft changes

  useEffect(() => {
    if (!prefillDraft || prefillDraft.id === lastPrefillIdRef.current) {
      return
    }
    lastPrefillIdRef.current = prefillDraft.id
    updateMessage(prefillDraft.text)
    requestAnimationFrame(() => {
      textareaRef.current?.focus()
    })
    if (onPrefillUsed) {
      onPrefillUsed(prefillDraft.id)
    }
  }, [prefillDraft, onPrefillUsed, updateMessage])

  // Auto-focus when input becomes enabled or session/model/config changes
  useEffect(() => {
    if (!disabled && !isLoading && !audioBusy && !isSidebarOpen) {
      const timer = setTimeout(() => {
        textareaRef.current?.focus()
      }, 50)
      return () => clearTimeout(timer)
    }
  }, [
    disabled,
    isLoading,
    audioBusy,
    isSidebarOpen,
    sessionId,
    config,
    draftMessage,
  ])

  const handleSend = useCallback(() => {
    const trimmed = String(message || '').trim()
    // `locked` holds text sends while a voice call records into this session, so a
    // typed turn cannot land in the middle of one being transcribed.
    if (!trimmed || disabled || isLoading || audioBusy || locked) return
    onSend(
      trimmed,
      canUsePaidInference && attachments.length > 0 ? attachments : undefined,
    )
    updateMessage('')
    setAttachments([])
  }, [
    message,
    attachments,
    canUsePaidInference,
    disabled,
    isLoading,
    audioBusy,
    onSend,
    updateMessage,
    locked,
  ])

  /**
   * emitInputSelection reports a text selection in the textarea to the parent.
   */
  const emitInputSelection = useCallback(
    (position?: { top: number; left: number }) => {
      if (!onSelectionChange) return
      const textarea = textareaRef.current
      if (!textarea) return
      const start = textarea.selectionStart ?? 0
      const end = textarea.selectionEnd ?? 0
      if (start === end) {
        onSelectionChange(null)
        return
      }

      const text = textarea.value.slice(start, end)
      if (!text.trim()) {
        onSelectionChange(null)
        return
      }

      const rect = textarea.getBoundingClientRect()
      const fallbackPosition = {
        top: rect.top + 8,
        left: rect.left + rect.width / 2,
      }

      onSelectionChange({
        text,
        copyText: text,
        source: 'input',
        position: position ?? fallbackPosition,
      })
    },
    [onSelectionChange],
  )

  /**
   * handleInputMouseUp captures pointer coordinates and emits selection data.
   */
  const handleInputMouseUp = useCallback(
    (e: React.MouseEvent<HTMLTextAreaElement>) => {
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
      emitInputSelection({ top: e.clientY, left: e.clientX })
    },
    [emitInputSelection],
  )

  /**
   * handleInputKeyUp emits selection data for keyboard-based selections.
   */
  const handleInputKeyUp = useCallback(() => {
    const lastPointer = lastPointerRef.current
    emitInputSelection(
      lastPointer ? { top: lastPointer.y, left: lastPointer.x } : undefined,
    )
  }, [emitInputSelection])

  /**
   * handleInputSelect emits selection data when the textarea selection changes.
   */
  const handleInputSelect = useCallback(() => {
    const lastPointer = lastPointerRef.current
    emitInputSelection(
      lastPointer ? { top: lastPointer.y, left: lastPointer.x } : undefined,
    )
  }, [emitInputSelection])

  /**
   * handleInputBlur clears selection data when the textarea loses focus.
   */
  const handleInputBlur = useCallback(() => {
    if (onSelectionChange) {
      onSelectionChange(null)
    }
  }, [onSelectionChange])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing) return

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        handleSend()
      }
    },
    [handleSend],
  )

  const toggleSwitch = useCallback(
    (key: keyof SessionConfig['chat_switch']) => {
      if (onConfigChange) {
        const currentValue = config.chat_switch[key]
        if (typeof currentValue === 'boolean') {
          onConfigChange({ [key]: !currentValue })
        }
      }
    },
    [config.chat_switch, onConfigChange],
  )

  useReloadBlocker(
    reloadSafety,
    Boolean(
      isLoading ||
      locked ||
      isSidebarOpen ||
      audioBusy ||
      audioActive ||
      processingAttachments ||
      message ||
      draftMessage ||
      prefillDraft ||
      attachments.length,
    ),
  )
  const reloadBlocked = useReloadBlocked(reloadSafety)

  return (
    <>
      <div className="theme-surface w-full p-1">
        {formattingUnavailable && (
          <div className="mb-1 flex flex-wrap items-center gap-x-2 rounded-md bg-muted px-2 py-1 text-xs">
            <p role="status">
              <span>Rich formatting unavailable.</span>{' '}
              {reloadBlocked
                ? 'Finish active work and clear or copy any unsent draft before reloading.'
                : 'Answers are readable as plain text. Reloading keeps saved chats.'}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={reloadBlocked || !reloadSafety}
              onClick={reloadSafety?.tryReload}
            >
              Reload to restore formatting
            </Button>
          </div>
        )}
        <div className="flex items-start gap-1.5">
          <MessageInput
            textareaRef={textareaRef}
            value={message}
            onChange={updateMessage}
            attachments={canUsePaidInference ? attachments : []}
            allowAttachments={canUsePaidInference}
            onAttachmentsChange={setAttachments}
            onAttachmentProcessingChange={setProcessingAttachments}
            onKeyDown={handleKeyDown}
            onKeyUp={handleInputKeyUp}
            onMouseUp={handleInputMouseUp}
            onSelect={handleInputSelect}
            onBlur={handleInputBlur}
            placeholder={
              locked
                ? 'Voice call in progress — recording to this chat'
                : placeholder
            }
            disabled={disabled || audioBusy || locked}
            apiToken={config.api_token}
            className="flex-1"
          />

          <div className="flex shrink-0 self-stretch items-stretch gap-1">
            <div className="flex flex-col gap-1">
              {isLoading ? (
                <TooltipWrapper content="Stop generation" side="left">
                  <Button
                    onClick={onStop}
                    variant="destructive"
                    className="flex-1 w-12 rounded-md p-0 shadow-sm"
                    aria-label="Stop generation"
                  >
                    <Square className="h-5 w-5" />
                  </Button>
                </TooltipWrapper>
              ) : (
                <TooltipWrapper
                  content={
                    locked
                      ? 'Unavailable while a voice call is recording to this chat'
                      : `Send message (${primaryModifierLabel()}+Enter)`
                  }
                  side="left"
                >
                  <Button
                    onClick={handleSend}
                    disabled={
                      !String(message || '').trim() ||
                      disabled ||
                      audioBusy ||
                      locked
                    }
                    className="flex-1 w-12 rounded-md bg-primary p-0 text-primary-foreground shadow-md transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-primary/20"
                    aria-label="Send message"
                  >
                    <Send className="h-5 w-5" />
                  </Button>
                </TooltipWrapper>
              )}
            </div>
          </div>
        </div>

        {inputError && (
          <div
            role="alert"
            className="mt-1 flex items-center justify-between rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive"
          >
            <span>{inputError}</span>
            <button
              onClick={() => setInputError(null)}
              className="ml-2 shrink-0 text-destructive/70 hover:text-destructive"
              aria-label="Dismiss error"
            >
              ✕
            </button>
          </div>
        )}

        {canUsePaidInference && (
          <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            <ToggleButton
              active={!config.chat_switch.disable_https_crawler}
              onClick={() => toggleSwitch('disable_https_crawler')}
              icon={<Link className="h-3 w-3" />}
              label="URL Fetch"
              title="Automatically fetch content from URLs in your message"
            />

            <ToggleButton
              active={config.chat_switch.enable_mcp}
              onClick={() => toggleSwitch('enable_mcp')}
              icon={<span className="text-xs">🔧</span>}
              label="MCP"
              title="Enable MCP tools"
            />

            <ToggleButton
              active={config.chat_switch.all_in_one}
              onClick={() => toggleSwitch('all_in_one')}
              icon={<Image className="h-3 w-3" />}
              label="Draw"
              title="Combine chat and image generation"
            />

            <ToggleButton
              active={config.chat_switch.enable_memory}
              onClick={() => toggleSwitch('enable_memory')}
              icon={<Brain className="h-3 w-3" />}
              label="Memory"
              title="Enable long-term memory for this session"
            />

            <ToggleButton
              active={config.chat_switch.agent_mode}
              onClick={() => toggleSwitch('agent_mode')}
              icon={<Bot className="h-3 w-3" />}
              label="Agent"
              title="Run a server-side ReAct agent loop with auto-injected tools (web search/fetch, file I/O, memory). The model iterates with tools until it has enough information, then sends the final answer."
            />

            <VoiceControls
              config={config}
              user={user}
              sessionId={sessionId}
              onVoiceMessage={onVoiceMessage}
              onCallSessionChange={onCallSessionChange}
              onConfigChange={onConfigChange}
              disabled={Boolean(disabled || isLoading)}
              onDraftText={appendAudioDraft}
              onError={setInputError}
              onBusyChange={setAudioBusy}
              onActivityChange={setAudioActive}
              onStatusChange={setAudioStatus}
            />

            {(isImageModel(config.selected_model) ||
              config.chat_switch.all_in_one) && (
              <div className="flex items-center gap-1 rounded-md bg-muted px-2 py-1">
                <span className="text-[10px] sm:text-[11px] font-medium">
                  Images:
                </span>
                <select
                  value={config.chat_switch.draw_n_images}
                  onChange={(e) =>
                    onConfigChange?.({
                      draw_n_images: parseInt(e.target.value, 10),
                    })
                  }
                  aria-label="Number of images to generate"
                  className="cursor-pointer bg-transparent text-[11px] focus:outline-none disabled:cursor-not-allowed"
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="ml-auto flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
              {audioStatus && (
                <span
                  className="max-w-[20rem] truncate text-primary"
                  title={audioStatus}
                >
                  {audioStatus}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

interface ToggleButtonProps {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  label: string
  title: string
}

function ToggleButton({
  active,
  onClick,
  icon,
  label,
  title,
}: ToggleButtonProps) {
  return (
    <TooltipWrapper content={title}>
      <button
        onClick={onClick}
        role="switch"
        aria-checked={active}
        aria-label={label}
        className={toolbarControlClasses(
          active ? 'active' : 'idle',
          TOOLBAR_BUTTON_LAYOUT,
        )}
      >
        {icon}
        <span className="hidden sm:inline">{label}</span>
      </button>
    </TooltipWrapper>
  )
}
