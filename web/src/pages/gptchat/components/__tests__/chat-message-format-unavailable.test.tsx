import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  useReloadBlocker,
  useReloadSafety,
} from '../../hooks/use-reload-safety'
import { DefaultSessionConfig } from '../../types'
import { ChatInput } from '../chat-input'
import { ChatMessage } from '../chat-message'
import { UpgradeNotification } from '../upgrade-notification'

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

vi.mock('../../hooks/use-user', () => ({ useUser: () => ({}) }))
vi.mock('@/components/markdown', () => unavailableRenderer())
vi.mock('@/telemetry/browser-sentry', () => ({ browserTelemetry: { capture } }))

const text = '**Fixture answer** <details>Literal text</details>'

function Fixture({
  id,
  streaming = false,
  editing = false,
  voice = false,
}: {
  id?: string
  streaming?: boolean
  editing?: boolean
  voice?: boolean
}) {
  const reloadSafety = useReloadSafety()
  useReloadBlocker(reloadSafety, editing || voice)
  return (
    <>
      {id && (
        <ChatMessage
          key={id}
          message={{ chatID: id, role: 'assistant', content: text }}
        />
      )}
      <ChatInput
        config={{
          ...DefaultSessionConfig,
          api_token: 'sk-synthetic-unusable-fixture',
          api_base: 'https://oneapi.laisky.com',
        }}
        onSend={vi.fn()}
        isLoading={streaming}
        reloadSafety={reloadSafety}
      />
      <UpgradeNotification
        from="old"
        to="new"
        onClose={vi.fn()}
        onIgnore={vi.fn()}
        reloadSafety={reloadSafety}
      />
    </>
  )
}

describe('Chat message without rich rendering', () => {
  it('keeps pending and failed answers readable, and guards the single document recovery action', async () => {
    const { container, rerender } = render(<Fixture />)
    const recovery = screen.queryByRole('button', {
      name: 'Reload to restore formatting',
    })
    expect(recovery).not.toBeInTheDocument()
    expect(unavailableRenderer).not.toHaveBeenCalled()

    rerender(<Fixture id="first" streaming />)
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

    rerender(<Fixture id="other-session" editing />)
    expect(reload).toBeDisabled()
    expect(screen.getByText(text)).toBeVisible()
    expect(unavailableRenderer).toHaveBeenCalledTimes(1)
    expect(capture).toHaveBeenCalledTimes(1)
    expect(capture.mock.calls[0]?.[0].message).not.toContain('Fixture details')

    rerender(<Fixture id="other-session" />)
    expect(reload).toBeEnabled()
    const upgrade = screen.getByRole('button', { name: 'Reload now' })
    expect(upgrade).toBeEnabled()
    rerender(<Fixture id="other-session" voice />)
    expect(reload).toBeDisabled()
    expect(upgrade).toBeDisabled()
    rerender(<Fixture id="other-session" />)
    const composer = screen.getByRole('textbox')
    fireEvent.change(composer, { target: { value: 'Unsent draft' } })
    expect(reload).toBeDisabled()
    expect(upgrade).toBeDisabled()
    expect(composer).toHaveValue('Unsent draft')
    fireEvent.change(composer, { target: { value: '' } })
    expect(reload).toBeEnabled()
    const input = container.querySelector('input[type="file"]')
    expect(input).not.toBeNull()
    fireEvent.change(input!, {
      target: {
        files: [new File(['fixture'], 'fixture.png', { type: 'image/png' })],
      },
    })
    expect(reload).toBeDisabled()
    expect(upgrade).toBeDisabled()
    const remove = await screen.findByRole('button', {
      name: 'Remove attachment',
    })
    expect(reload).toBeDisabled()
    expect(upgrade).toBeDisabled()
    fireEvent.click(remove)
    expect(reload).toBeEnabled()
    expect(upgrade).toBeEnabled()
  })
})
