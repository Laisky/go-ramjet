import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect } from 'vitest'
import { LandingPage } from './index'
import { project } from './projection'

describe('landing site', () => {
  it('filters by category and search, and exposes external service links', () => {
    render(<LandingPage />)
    expect(screen.getByRole('link', { name: /Blog Writing/ })).toHaveAttribute(
      'href',
      'https://blog.laisky.com',
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Personal', exact: true }),
    )
    expect(screen.getByText('3 / 23 sites')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'wiki' },
    })
    expect(screen.getByText('1 / 23 sites')).toBeInTheDocument()
  })
  it('projects 3D coordinates with changing camera angles and accessible detailing', () => {
    expect(project([1, 2, 3], 0, 0, 1).x).not.toEqual(
      project([1, 2, 3], 0.4, 0, 1).x,
    )
    render(<LandingPage />)
    fireEvent.click(screen.getByRole('button', { name: '2D', exact: true }))
    fireEvent.click(
      screen
        .getByRole('group', { name: 'Select infrastructure node' })
        .querySelector('button:last-child')!,
    )
    expect(
      screen.getByRole('heading', { name: 'Observability' }),
    ).toBeInTheDocument()
  })
})
