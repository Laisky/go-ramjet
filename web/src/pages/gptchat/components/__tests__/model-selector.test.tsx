import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ChatModelGPT6Sol } from '../../models'
import { isFreeTextModel } from '../../utils/inference-mode'
import { ModelSelector } from '../model-selector'

// A model that is in the OpenAI category but not in the narrow allowlist below.
// Imported rather than hardcoded so catalog updates cannot silently break this.
const otherModel = ChatModelGPT6Sol

describe('ModelSelector availability states', () => {
  it('hides image-generation models from the native free picker only', async () => {
    const user = userEvent.setup()
    const props = {
      label: 'Chat',
      categories: ['Google', 'Image'],
      selectedModel: 'gemini-3.1-pro-preview',
      onModelChange: vi.fn(),
    }
    const { rerender } = render(
      <ModelSelector {...props} showModel={isFreeTextModel} />,
    )
    await user.click(screen.getByRole('button', { name: /chat/i }))
    expect(screen.queryByText('gpt-image-2.6-flare')).not.toBeInTheDocument()
    rerender(<ModelSelector {...props} />)
    expect(screen.getByText('gpt-image-2.6-flare')).toBeInTheDocument()
  })

  it('shows disallowed models as disabled instead of hiding them', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()

    render(
      <ModelSelector
        label="Chat"
        categories={['OpenAI']}
        selectedModel="gpt-4o-mini"
        onModelChange={onModelChange}
        allowedModels={['gpt-4o-mini']}
      />,
    )

    await user.click(screen.getByRole('button', { name: /chat/i }))

    expect(screen.getAllByText('gpt-4o-mini').length).toBeGreaterThan(0)
    const disallowedItem = screen
      .getByText(otherModel)
      .closest('[role="menuitem"]')
    expect(disallowedItem).toHaveAttribute('data-disabled')
    expect(disallowedItem).toHaveTextContent('Unavailable')

    await user.click(screen.getByText(otherModel))
    expect(onModelChange).not.toHaveBeenCalled()
  })

  it('keeps full model list when wildcard allowlist is used', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()

    render(
      <ModelSelector
        label="Chat"
        categories={['OpenAI']}
        selectedModel="gpt-4o-mini"
        onModelChange={onModelChange}
        allowedModels={['*']}
      />,
    )

    await user.click(screen.getByRole('button', { name: /chat/i }))

    expect(screen.getAllByText('gpt-4o-mini').length).toBeGreaterThan(0)
    expect(screen.getAllByText(otherModel).length).toBeGreaterThan(0)

    await user.click(screen.getByText(otherModel))
    expect(onModelChange).toHaveBeenCalledWith(otherModel)
  })
})

describe('ModelSelector retired research', () => {
  it('offers ordinary models without the retired custom research option', async () => {
    const user = userEvent.setup()
    render(
      <ModelSelector
        label="Chat"
        selectedModel="gpt-4o-mini"
        onModelChange={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: /chat/i }))
    expect(screen.queryByText('deep-research')).not.toBeInTheDocument()
    expect(screen.getAllByText('gpt-4o-mini').length).toBeGreaterThan(0)
  })
})

describe('ModelSelector current One API models', () => {
  it.each([
    ['OpenAI', 'gpt-6.2-astra', 'gpt-6.3-astra'],
    ['Google', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
    ['Google', 'gemini-3.5-flash-lite', 'gemini-4-neon'],
  ])(
    'offers %s model upgrades without changing the saved selection',
    async (category, previous, latest) => {
      const user = userEvent.setup()
      const onModelChange = vi.fn()
      render(
        <ModelSelector
          label="Chat"
          categories={[category]}
          selectedModel={previous}
          onModelChange={onModelChange}
          allowedModels={['*']}
        />,
      )

      expect(screen.getByRole('button', { name: /chat/i })).toHaveTextContent(
        previous,
      )
      expect(onModelChange).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button', { name: /chat/i }))
      if (category === 'Google') {
        expect(
          screen.getAllByRole('menuitem').map((item) => item.textContent),
        ).toEqual(['gemini-4-argon', 'gemini-4-hydrogen', 'gemini-4-neon'])
      }
      await user.click(screen.getByRole('menuitem', { name: latest }))
      expect(onModelChange).toHaveBeenCalledExactlyOnceWith(latest)
    },
  )

  it('shows a saved DeepSeek V4 Flash choice while offering the single Flash alias', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    render(
      <ModelSelector
        label="Chat"
        categories={['Deepseek']}
        selectedModel="deepseek-v4-flash"
        onModelChange={onModelChange}
        allowedModels={['deepseek-v4-flash', 'deepseek-flash']}
        showModel={isFreeTextModel}
      />,
    )

    expect(screen.getByRole('button', { name: /chat/i })).toHaveTextContent(
      'deepseek-v4-flash',
    )
    expect(onModelChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /chat/i }))
    expect(
      screen.queryByRole('menuitem', { name: /deepseek-v4-flash/ }),
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: /deepseek-flash/ }))
    expect(onModelChange).toHaveBeenCalledExactlyOnceWith('deepseek-flash')
  })

  it('shows a saved GPT-5 choice but offers GPT-6 and GPT-OSS, not GPT-5', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    render(
      <ModelSelector
        label="Chat"
        categories={['OpenAI']}
        selectedModel="gpt-5.6"
        onModelChange={onModelChange}
        allowedModels={['*']}
      />,
    )

    expect(screen.getByRole('button', { name: /chat/i })).toHaveTextContent(
      'gpt-5.6',
    )
    expect(onModelChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /chat/i }))
    expect(screen.queryAllByRole('menuitem', { name: /^gpt-5/ })).toHaveLength(
      0,
    )
    expect(
      screen.getByRole('menuitem', { name: 'gpt-6.3-astra' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: /openai\/gpt-oss-120b/ }),
    ).toBeInTheDocument()
  })

  it('keeps the new models unavailable to an account restricted to the free default', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    render(
      <ModelSelector
        label="Chat"
        categories={['OpenAI', 'Google']}
        selectedModel="gpt-4o-mini"
        onModelChange={onModelChange}
        allowedModels={['gpt-4o-mini']}
        showModel={isFreeTextModel}
      />,
    )

    await user.click(screen.getByRole('button', { name: /chat/i }))
    for (const model of [
      'gpt-6.3-astra',
      'gemini-4-hydrogen',
      'gemini-4-neon',
    ]) {
      const item = screen.getByRole('menuitem', { name: new RegExp(model) })
      expect(item).toHaveAttribute('data-disabled')
      await user.click(item)
    }
    expect(onModelChange).not.toHaveBeenCalled()
  })
  it('selects the current Sol ID and preserves the previous selection', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    render(
      <ModelSelector
        label="Chat"
        categories={['OpenAI']}
        selectedModel="gpt-6.1-sol"
        onModelChange={onModelChange}
        allowedModels={['gpt-6.1-sol', 'gpt-6.2-sol']}
      />,
    )

    expect(screen.getByRole('button', { name: /chat/i })).toHaveTextContent(
      'gpt-6.1-sol',
    )
    expect(onModelChange).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: /chat/i }))
    await user.click(screen.getByRole('menuitem', { name: 'gpt-6.2-sol' }))
    expect(onModelChange).toHaveBeenCalledExactlyOnceWith('gpt-6.2-sol')
  })

  it('does not grant the successor to an account restricted to the previous ID', async () => {
    const user = userEvent.setup()
    const onModelChange = vi.fn()
    render(
      <ModelSelector
        label="Chat"
        categories={['Anthropic']}
        selectedModel="claude-haiku-4-5"
        onModelChange={onModelChange}
        allowedModels={['claude-haiku-4-5']}
      />,
    )

    await user.click(screen.getByRole('button', { name: /chat/i }))
    const successor = screen.getByRole('menuitem', { name: 'claude-haiku-5-5' })
    expect(successor).toHaveAttribute('data-disabled')
    await user.click(successor)
    expect(onModelChange).not.toHaveBeenCalled()
  })
})
