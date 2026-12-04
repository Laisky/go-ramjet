import { afterEach, describe, expect, it } from 'vitest'
import { loadCvFonts } from './cv-fonts.ts'

describe('CV fonts', () => {
  afterEach(() => document.getElementById('ramjet-cv-fonts')?.remove())

  it('does not apply a failed font stylesheet and keeps repeated mounts idempotent', () => {
    loadCvFonts(document)
    loadCvFonts(document)
    const links = document.querySelectorAll<HTMLLinkElement>('#ramjet-cv-fonts')
    expect(links).toHaveLength(1)
    const link = links[0]
    expect(link.href).toContain('display=swap')
    link.dispatchEvent(new Event('error'))
    expect(link.media).toBe('print')
    link.dispatchEvent(new Event('load'))
    expect(link.media).toBe('all')
  })
})
