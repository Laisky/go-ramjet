import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { HomePage } from './home'
import { TaskPage } from './task'

describe('task navigation', () => {
  it('keeps the existing homepage card order, copy, icons and destinations', () => {
    const { container } = render(
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>,
    )
    const cards = [
      ...container.querySelectorAll<HTMLAnchorElement>('a[data-route-warm]'),
    ]

    expect(
      cards.map((card) => [
        card.getAttribute('href'),
        within(card).getByRole('heading', { level: 3 }).textContent,
        card.querySelector('p')?.textContent,
        [...(card.querySelector('svg')?.classList ?? [])].find((name) =>
          name.startsWith('lucide-'),
        ),
      ]),
    ).toEqual([
      [
        '/gptchat',
        'GPT Chat',
        'Chat with AI models including GPT-4, Claude, Gemini, and more. Supports streaming, image generation, and MCP tools.',
        'lucide-message-square',
      ],
      [
        '/tasks/auditlog',
        'Audit Log',
        'Receive and list audit logs via HTTP API.',
        'lucide-file-text',
      ],
      [
        '/tasks/cv',
        'CV',
        'Single-page resume editor with live markdown preview.',
        'lucide-user',
      ],
      ['/tasks/jav', 'JAV', 'Search endpoint for the JAV task.', 'lucide-film'],
      [
        '/tasks/arweave',
        'Arweave',
        'Gateway/DNS and local cache utilities.',
        'lucide-globe',
      ],
      [
        '/tasks/crawler',
        'Crawler',
        'Search endpoint for crawler service.',
        'lucide-search',
      ],
      [
        '/tasks/gitlab',
        'GitLab',
        'Fetch files from GitLab via API.',
        'lucide-git-branch',
      ],
      [
        '/tasks/heartbeat',
        'Heartbeat',
        'Quick health endpoint with goroutine stats.',
        'lucide-heart',
      ],
      [
        '/tasks/elasticsearch',
        'Elasticsearch',
        'Rollover info and password generator endpoints.',
        'lucide-database',
      ],
    ])
    expect(within(cards[0]).getByText('Open Chat →')).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Other Services' }),
    ).toBeVisible()
  })

  it('keeps the direct GPTChat task route and the link to the featured Chat UI', () => {
    render(
      <MemoryRouter initialEntries={['/tasks/gptchat']}>
        <Routes>
          <Route path="/tasks/:task" element={<TaskPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { name: 'GPT Chat' })).toBeVisible()
    expect(
      screen.getByText(
        'Chat UI and related endpoints (existing UI remains at /gptchat).',
      ),
    ).toBeVisible()
    expect(
      screen.getByRole('link', { name: /Open GPTChat UI/ }),
    ).toHaveAttribute('href', '/gptchat')
  })
})
