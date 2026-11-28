import { Button } from '@/components/ui/button'
import { primaryModifierLabel } from '@/utils/keyboard'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatAttachment } from '../types'
import { MessageInput } from './message-input'

interface EditMessageModalProps {
  content: string
  allowAttachments?: boolean
  attachments?: ChatAttachment[]
  onClose: () => void
  onConfirm: (newContent: string, attachments?: ChatAttachment[]) => void
  apiToken: string
  title?: string
  submitLabel?: string
  placeholder?: string
}

/**
 * EditMessageModal allows users to edit a message and its attachments before resending.
 */
export function EditMessageModal({
  content,
  attachments,
  allowAttachments = true,
  onClose,
  onConfirm,
  apiToken,
  title = 'Edit Message',
  submitLabel = 'Retry with Edited Message',
  placeholder = 'Type a message...',
}: EditMessageModalProps) {
  const [editedContent, setEditedContent] = useState(content)
  const [editedAttachments, setEditedAttachments] = useState(attachments || [])
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    textareaRef.current?.focus()
    textareaRef.current?.select()
  }, [])

  const handleSubmit = useCallback(() => {
    const trimmed = String(editedContent || '').trim()
    if (trimmed) {
      onConfirm(trimmed, allowAttachments ? editedAttachments : undefined)
    }
  }, [editedContent, editedAttachments, allowAttachments, onConfirm])

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      // Ignore keyboard events when composition is in progress (IME)
      if (e.nativeEvent.isComposing) return

      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        handleSubmit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    },
    [handleSubmit, onClose],
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="mx-4 w-full max-w-2xl rounded-lg border theme-border theme-elevated p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="mb-4 text-lg font-semibold">{title}</h3>

        <MessageInput
          textareaRef={textareaRef}
          value={editedContent}
          onChange={setEditedContent}
          allowAttachments={allowAttachments}
          attachments={allowAttachments ? editedAttachments : []}
          onAttachmentsChange={setEditedAttachments}
          apiToken={apiToken}
          placeholder={placeholder}
          onKeyDown={handleKeyDown}
          className="mb-4"
          rows={10}
        />

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!String(editedContent || '').trim()}
          >
            {submitLabel}
          </Button>
        </div>
        <p className="mt-2 text-xs theme-text-muted">
          {primaryModifierLabel()}+Enter to submit • Esc to cancel
        </p>
      </div>
    </div>
  )
}
