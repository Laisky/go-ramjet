import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ChatMessage } from '../chat-message'

const { unavailableRenderer } = vi.hoisted(() => ({
  unavailableRenderer: vi.fn(),
}))

vi.mock('@/components/markdown', () => {
  unavailableRenderer()
  throw new Error('Fixture: rich renderer unavailable')
})

describe('Chat message without rich rendering', () => {
  it('keeps the original answer readable if its renderer cannot load', async () => {
    render(
      <ChatMessage
        message={{
          chatID: 'plain',
          role: 'assistant',
          content: '**Fixture answer**',
        }}
      />,
    )

    await waitFor(() => expect(unavailableRenderer).toHaveBeenCalled())
    expect(screen.getByText('**Fixture answer**')).toBeVisible()
  })
})
