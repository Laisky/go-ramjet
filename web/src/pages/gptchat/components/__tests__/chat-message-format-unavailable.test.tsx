import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DefaultSessionConfig } from '../../types'
import { ChatInput } from '../chat-input'
import { ChatMessage } from '../chat-message'

const { unavailableRenderer, rejectRenderer, capture } = vi.hoisted(() => {
  const unavailableRenderer = vi.fn()
  const capture = vi.fn()
  let rejectRenderer!: (error: Error) => void
  const attempt = new Promise<never>((_, reject) => {
    rejectRenderer = reject
  })
  unavailableRenderer.mockReturnValue(attempt)
  return { unavailableRenderer, rejectRenderer, capture }
})

vi.mock('@/components/markdown', () => unavailableRenderer())
vi.mock('@/telemetry/browser-sentry', () => ({ browserTelemetry: { capture } }))

const text = '**Fixture answer** <details>Literal text</details>'

function fixture({
  id,
  streaming = false,
  editing = false,
}: {
  id?: string
  streaming?: boolean
  editing?: boolean
}) {
  return (
    <>
      {id && (
        <ChatMessage
          key={id}
          message={{ chatID: id, role: 'assistant', content: text }}
        />
      )}
      <ChatInput
        config={DefaultSessionConfig}
        onSend={vi.fn()}
        isLoading={streaming}
        formattingReloadBlocked={editing}
      />
    </>
  )
}

describe('Chat message without rich rendering', () => {
  it('keeps pending and failed answers readable, and guards the single document recovery action', async () => {
    const { rerender } = render(fixture({}))
    const recovery = screen.queryByRole('button', {
      name: 'Reload to restore formatting',
    })
    expect(recovery).not.toBeInTheDocument()
    expect(unavailableRenderer).not.toHaveBeenCalled()

    rerender(fixture({ id: 'first', streaming: true }))
    await waitFor(() => expect(unavailableRenderer).toHaveBeenCalledTimes(1))
    expect(screen.getByText(text)).toBeVisible()
    expect(
      screen.queryByText('Rich formatting unavailable.'),
    ).not.toBeInTheDocument()

    await act(async () => {
      rejectRenderer(new Error('Fixture details are private'))
    })
    expect(screen.getByText(text)).toBeVisible()
    expect(screen.getByText(text).querySelector('details')).toBeNull()
    expect(screen.getByText('Rich formatting unavailable.')).toBeVisible()
    const reload = screen.getByRole('button', {
      name: 'Reload to restore formatting',
    })
    expect(reload).toBeDisabled()

    rerender(fixture({ id: 'other-session', editing: true }))
    expect(reload).toBeDisabled()
    expect(screen.getByText(text)).toBeVisible()
    expect(unavailableRenderer).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture.mock.calls[0]?.[0].message).not.toContain('Fixture details')

    rerender(fixture({ id: 'other-session' }))
    expect(reload).toBeEnabled()
    const composer = screen.getByRole('textbox')
    fireEvent.change(composer, { target: { value: 'Unsent draft' } })
    expect(reload).toBeDisabled()
    expect(composer).toHaveValue('Unsent draft')
    fireEvent.change(composer, { target: { value: '' } })
    expect(reload).toBeEnabled()
  })
})
