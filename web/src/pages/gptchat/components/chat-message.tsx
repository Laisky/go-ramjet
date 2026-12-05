/**
 * Chat message component for displaying user and assistant messages.
 */
import { Check, Copy, RotateCcw } from 'lucide-react'
import { lazy, memo, Suspense, useCallback, useEffect, useState } from 'react'

import { ErrorBoundary } from '@/components/error-boundary'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { splitReasoningContent } from '@/utils/chat-parser'
import { cn } from '@/utils/cn'
import type { MarkdownProps } from '@/components/markdown'
import { useTTS } from '../hooks/use-tts'
import type { ChatAttachment, ChatMessageData } from '../types'
import { markAssistantFormattingUnavailable } from '../utils/assistant-formatting-status'
import { formatCostUsd } from '../utils/format'
import { ChatMessageHeader } from './chat-message-header'
import { ChatMessageContent } from './chat-message-content'
import { TTSAudioPlayer } from './tts-audio-player'

// Do not pay for highlighting, math and diagrams while the composer is empty.
const Markdown = lazy<React.ComponentType<MarkdownProps>>(() =>
  import('@/components/markdown').then(
    ({ Markdown }) => ({ default: Markdown }),
    () => {
      markAssistantFormattingUnavailable()
      // Resolve the lazy component to safe text, rather than throw the same
      // failed import into every message's render error boundary.
      return {
        default: ({ children }) => <PlainAssistantText content={children} />,
      }
    },
  ),
)

/** PlainAssistantText keeps the message visible when rich formatting is unavailable. */
function PlainAssistantText({ content }: { content: string }) {
  return <p className="whitespace-pre-wrap break-words">{content}</p>
}

export interface ChatMessageProps {
  message: ChatMessageData
  onDelete?: (chatId: string) => void
  isStreaming?: boolean
  onRegenerate?: (chatId: string) => void
  onEditResend?: (payload: {
    chatId: string
    content: string
    attachments?: ChatAttachment[]
  }) => void
  onFork?: (chatId: string, role: string) => void
  pairedUserMessage?: ChatMessageData
  /** locked holds history rewrites while a voice call transcribes into this session. */
  locked?: boolean
  isSelected?: boolean
  /** Called when user clicks the message to toggle selection */
  onSelect?: (index: number) => void
  /** The index of this message in the list (used for selection) */
  messageIndex?: number
  /** API token for TTS functionality */
  apiToken?: string
  apiBase?: string
}

function ReasoningBlock({ content }: { content: string }) {
  const { thinking, toolEvents } = splitReasoningContent(content)

  return (
    <Card className="mb-2 border-dashed surface-reasoning p-3">
      <details
        className="text-xs text-muted-foreground"
        open={!!toolEvents.length}
      >
        <summary className="cursor-pointer font-medium hover:text-foreground transition-colors">
          💭 Reasoning & Tools
        </summary>

        <div className="mt-2 space-y-3">
          {/* Tool Events */}
          {toolEvents.length > 0 && (
            <div className="space-y-1 rounded bg-muted p-2 font-mono text-[10px]">
              {toolEvents.map((evt, i) => (
                <div key={i} className="flex gap-2">
                  <span className="shrink-0 opacity-50">🔧</span>
                  <span>{evt}</span>
                </div>
              ))}
            </div>
          )}

          {/* Thinking Content */}
          {thinking && (
            <pre className="whitespace-pre-wrap break-words font-sans text-muted-foreground">
              {thinking}
            </pre>
          )}
        </div>
      </details>
    </Card>
  )
}

/**
 * ChatMessage renders a single chat message with markdown support.
 * Memoized to prevent redundant re-renders of message history during streaming.
 */
export const ChatMessage = memo(function ChatMessage({
  message,
  onDelete,
  isStreaming,
  onRegenerate,
  onEditResend,
  onFork,
  pairedUserMessage,
  locked,
  isSelected,
  onSelect,
  messageIndex,
  apiToken,
  apiBase,
}: ChatMessageProps) {
  const [copiedCitation, setCopiedCitation] = useState<number | null>(null)
  const isUser = message.role === 'user'
  const isAssistant = message.role === 'assistant'

  // Render speech through the selected GPTChat provider.
  const {
    isLoading: ttsLoading,
    audioUrl: ttsAudioUrl,
    error: ttsError,
    requestTTS,
    stopTTS,
  } = useTTS({
    apiToken: apiToken || '',
    apiBase,
  })

  // Cleanup TTS when message changes
  useEffect(() => {
    return () => {
      stopTTS()
    }
  }, [message.chatID]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleCopyReference = async (url: string, index: number) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedCitation(index)
      setTimeout(() => setCopiedCitation(null), 2000)
    } catch (err) {
      console.error('Failed to copy reference:', err)
    }
  }

  const handleRegenerate = useCallback(() => {
    if (onRegenerate) {
      onRegenerate(message.chatID)
    }
  }, [message.chatID, onRegenerate])

  const handleCardClick = useCallback(
    (e: React.MouseEvent) => {
      // Don't toggle selection if clicking on interactive elements
      // Note: We allow clicks on <pre> (user message content) and inline <code>
      // Only block clicks on code blocks that might have copy buttons, etc.
      const target = e.target as HTMLElement
      if (
        target.closest('button') ||
        target.closest('a') ||
        target.closest('details')
      ) {
        return
      }

      // If there's a selection, don't toggle message selection
      const selection = window.getSelection()
      if (selection && selection.toString().trim().length > 0) {
        return
      }

      if (onSelect !== undefined && messageIndex !== undefined) {
        onSelect(messageIndex)
      }
    },
    [onSelect, messageIndex],
  )

  return (
    <div
      id={`chat-message-${message.chatID}-${message.role}`}
      className={cn(
        'w-full',
        isUser ? 'flex justify-end' : 'flex justify-start',
      )}
    >
      <Card
        onClick={handleCardClick}
        className={cn(
          'group/message relative w-full max-w-full rounded-md border px-2 py-1.5 transition-all sm:w-fit sm:max-w-[92%] sm:px-2.5 sm:py-2 md:max-w-[880px]',
          isUser
            ? 'ml-auto rounded-br-sm border-primary/30 surface-user text-foreground'
            : 'surface-assistant text-card-foreground border-border/60 mr-auto rounded-bl-sm',
          isStreaming &&
            !message.content &&
            !message.reasoningContent &&
            'animate-pulse',
          isSelected &&
            'ring-2 ring-primary ring-offset-2 dark:ring-offset-background',
          onSelect && 'cursor-pointer',
        )}
      >
        <div className="space-y-1">
          <ChatMessageHeader
            message={message}
            onDelete={onDelete}
            isStreaming={isStreaming}
            onRegenerate={onRegenerate}
            onEditResend={onEditResend}
            onFork={onFork}
            pairedUserMessage={pairedUserMessage}
            locked={locked}
            apiToken={apiToken}
            className={cn(isAssistant && 'sticky top-12 z-10 backdrop-blur-sm')}
            tooltipSide={isAssistant ? 'bottom' : 'top'}
            ttsStatus={{
              isLoading: ttsLoading,
              audioUrl: ttsAudioUrl,
              error: ttsError,
              requestTTS,
              stopTTS,
            }}
          />

          {isAssistant && message.reasoningContent && (
            <ReasoningBlock content={message.reasoningContent} />
          )}

          {isUser ? (
            <div className="space-y-2">
              {message.content && (
                <ChatMessageContent content={message.content} variant="user">
                  <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground opacity-90">
                    {message.content}
                  </div>
                </ChatMessageContent>
              )}
              {!message.content && message.attachments?.length && (
                <div className="text-[11px] text-muted-foreground italic">
                  Image prompt
                </div>
              )}
              {message.attachments && message.attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {message.attachments.map((att, i) =>
                    att.type === 'image' && att.contentB64 ? (
                      <div
                        key={i}
                        className="relative group/img max-w-[300px] rounded-lg overflow-hidden border border-border bg-muted"
                      >
                        <img
                          src={att.contentB64}
                          alt={att.filename || 'image'}
                          className="w-full h-auto object-contain max-h-[300px]"
                          loading="lazy"
                          decoding="async"
                          onError={(e) => {
                            console.error('Image failed to load', att.filename)
                            e.currentTarget.style.display = 'none'
                          }}
                        />
                      </div>
                    ) : null,
                  )}
                </div>
              )}
            </div>
          ) : message.error ? (
            <div className="space-y-3">
              <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive border border-destructive/20">
                <p className="font-semibold mb-1">Error</p>
                {message.error}
              </div>
              {onRegenerate && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRegenerate}
                  disabled={locked}
                  className="flex items-center gap-2"
                >
                  <RotateCcw className="h-4 w-4" />
                  Retry
                </Button>
              )}
            </div>
          ) : message.content ? (
            <ChatMessageContent
              content={message.content}
              variant="assistant"
              isStreaming={isStreaming}
            >
              <ErrorBoundary
                fallback={<PlainAssistantText content={message.content} />}
              >
                <Suspense
                  fallback={<PlainAssistantText content={message.content} />}
                >
                  <Markdown className="prose prose-sm max-w-none break-words leading-relaxed dark:prose-invert sm:prose-base text-foreground">
                    {message.content}
                  </Markdown>
                </Suspense>
              </ErrorBoundary>
            </ChatMessageContent>
          ) : isStreaming && !message.reasoningContent ? (
            <div
              aria-live="polite"
              aria-busy="true"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <div className="h-2 w-2 animate-bounce rounded-full bg-current motion-reduce:hidden" />
              <div
                className="h-2 w-2 animate-bounce rounded-full bg-current motion-reduce:hidden"
                style={{ animationDelay: '0.1s' }}
              />
              <div
                className="h-2 w-2 animate-bounce rounded-full bg-current motion-reduce:hidden"
                style={{ animationDelay: '0.2s' }}
              />
              <span
                className={
                  message.loadingLabel ? '' : 'hidden motion-reduce:inline'
                }
              >
                {message.loadingLabel || 'Generating…'}
              </span>
            </div>
          ) : null}

          {isAssistant &&
            message.references &&
            message.references.length > 0 && (
              <Card className="mt-2 border-0 bg-transparent p-0 text-xs sm:rounded-xl sm:border sm:bg-muted sm:p-3">
                <p className="font-semibold text-muted-foreground">
                  References
                </p>
                <ol className="mt-2 space-y-1">
                  {message.references.map((ref) => (
                    <li key={ref.index} className="flex items-start gap-2">
                      <span className="text-muted-foreground">
                        [{ref.index}]
                      </span>
                      <a
                        href={ref.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 truncate text-primary hover:underline"
                      >
                        {ref.title || ref.url}
                      </a>
                      <button
                        className="text-muted-foreground/50 transition hover:text-foreground"
                        onClick={() => handleCopyReference(ref.url, ref.index)}
                        aria-label="Copy reference URL"
                      >
                        {copiedCitation === ref.index ? (
                          <Check className="h-3 w-3 text-success" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </li>
                  ))}
                </ol>
              </Card>
            )}

          {/* TTS Audio Player - shown when audio is loaded */}
          {isAssistant && ttsAudioUrl && (
            <TTSAudioPlayer audioUrl={ttsAudioUrl} onClose={stopTTS} />
          )}

          {/* TTS Error Message */}
          {isAssistant && ttsError && (
            <div className="mt-1 text-xs text-destructive">
              TTS Error: {ttsError}
            </div>
          )}

          {(isAssistant || message.timestamp) && (
            <div className="mt-1 flex items-center justify-end gap-2 text-[10px] text-muted-foreground/60">
              {isAssistant && message.model && <span>{message.model}</span>}
              {isAssistant &&
                (() => {
                  const formattedCost = formatCostUsd(message.costUsd)
                  return formattedCost ? <span>${formattedCost}</span> : null
                })()}
              {message.timestamp && (
                <span>{new Date(message.timestamp).toLocaleTimeString()}</span>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  )
})
