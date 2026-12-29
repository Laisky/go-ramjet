import {
  render,
  screen,
  fireEvent,
  act,
  within,
  waitFor,
} from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { LandingPage } from './index'
import { project, orbitPoint, orbitNormal } from './projection'
import { nodes, edges, isPrivateInterZone, positionAt } from './orbit-data'
import { worldStyle } from './world-texture'

vi.mock('./planet-scene', () => ({
  PlanetScene: () => <div data-testid="mock-planet-scene" />,
}))

describe('landing site', () => {
  it('represents public internet as a neutron star without changing its node identity', () => {
    expect(worldStyle('web')).toBe('Neutron Star')
    expect(nodes.find((n) => n.id === 'web')?.zone).toBe('public')
    expect(nodes.find((n) => n.id === 'web')?.description).toContain(
      'neutron star',
    )
  })

  it('filters by category and search, and exposes external service links', () => {
    render(<LandingPage />)
    expect(screen.getByText('Laisky’s Matrix Universe')).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /Hi, I’m Laisky.*Always building/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/I care about making useful software/),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Blog Writing/ })).toHaveAttribute(
      'href',
      'https://blog.laisky.com',
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Personal', exact: true }),
    )
    expect(screen.getByText('3 / 22 sites')).toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'wiki' },
    })
    expect(screen.getByText('1 / 22 sites')).toBeInTheDocument()
  })
  it('does not advertise the withdrawn Utilities service in any directory view', () => {
    const { container } = render(<LandingPage />)
    const getLinks = () =>
      Array.from(container.querySelectorAll('a.landing-card'), (link) =>
        link.getAttribute('href'),
      )
    expect(getLinks()).toEqual([
      'https://blog.laisky.com',
      'https://wiki.laisky.com',
      'https://cv.laisky.com',
      'https://oneapi.laisky.com',
      'https://mcp.laisky.com',
      'https://gq_v2.laisky.com',
      'https://chat.laisky.com',
      'https://draw.laisky.com',
      'https://sdxl-turbo.laisky.com',
      'https://pdf.laisky.com',
      'https://notes.laisky.com',
      'https://sso.laisky.com',
      'https://yt.laisky.com',
      'https://minio.laisky.com',
      'https://s3.laisky.com',
      'https://status.laisky.com',
      'https://ario.laisky.com/alias/doc',
      'https://argw.laisky.com',
      'https://liteseed.laisky.com',
      'https://dns.laisky.com/query',
      'https://ipy.laisky.com',
      'https://app.laisky.com',
    ])
    expect(screen.getByText('22 / 22 sites')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Other / historical', exact: true }),
    )
    expect(getLinks()).toEqual([
      'https://ipy.laisky.com',
      'https://app.laisky.com',
    ])
    expect(screen.getByText('2 / 22 sites')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'All sites' }))
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'utilities.laisky.com' },
    })
    expect(getLinks()).toEqual([])
    expect(screen.getByText('0 / 22 sites')).toBeInTheDocument()
    expect(screen.getByText(/No matching sites/)).toBeInTheDocument()
  })
  it('projects 3D coordinates with changing camera angles and accessible detailing', () => {
    expect(project([1, 2, 3], 0, 0, 1).x).not.toEqual(
      project([1, 2, 3], 0.4, 0, 1).x,
    )
    render(<LandingPage />)
    fireEvent.click(screen.getByRole('button', { name: '2D', exact: true }))
    fireEvent.click(
      within(
        screen.getByRole('group', { name: 'Select infrastructure node' }),
      ).getByRole('button', { name: 'Homelab' }),
    )
    fireEvent.click(
      within(
        screen.getByRole('group', { name: 'Select Homelab service' }),
      ).getByRole('button', { name: 'Observability' }),
    )
    expect(
      screen.getByRole('heading', { name: 'Observability' }),
    ).toBeInTheDocument()
  })
})

describe('landing theme selection', () => {
  it('defaults to System, follows live OS preference, persists overrides and resets', async () => {
    const oldMatchMedia = window.matchMedia.bind(window)
    const query = new EventTarget() as MediaQueryList
    let osLight = true
    Object.defineProperty(query, 'matches', { get: () => osLight })
    const mock = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation((media) =>
        media === '(prefers-color-scheme: light)'
          ? query
          : oldMatchMedia(media),
      )
    const systemChange = (light: boolean) => {
      act(() => {
        osLight = light
        query.dispatchEvent(new Event('change'))
      })
    }
    const key = 'laisky-landing-theme'
    const select = async (mode: 'System' | 'Light' | 'Dark') => {
      fireEvent.keyDown(screen.getByRole('button', { name: /^Theme:/ }), {
        key: 'Enter',
      })
      fireEvent.click(await screen.findByRole('menuitemradio', { name: mode }))
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Theme: ' + mode }),
        ).toBeInTheDocument(),
      )
      await waitFor(() =>
        expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
      )
    }
    localStorage.removeItem(key)
    try {
      const view = render(<LandingPage />)
      const page = () => view.container.querySelector('.laisky-landing')
      expect(
        screen.getByRole('button', { name: 'Theme: System' }),
      ).toBeInTheDocument()
      expect(page()).toHaveClass('landing-light')
      systemChange(false)
      expect(page()).not.toHaveClass('landing-light')
      await select('Light')
      expect(localStorage.getItem(key)).toBe('light')
      expect(
        screen.getByRole('button', { name: 'Theme: Light' }),
      ).toBeInTheDocument()
      expect(page()).toHaveClass('landing-light')
      systemChange(true)
      systemChange(false)
      expect(page()).toHaveClass('landing-light')
      view.unmount()
      const reloaded = render(<LandingPage />)
      expect(
        screen.getByRole('button', { name: 'Theme: Light' }),
      ).toBeInTheDocument()
      expect(reloaded.container.querySelector('.laisky-landing')).toHaveClass(
        'landing-light',
      )
      await select('Dark')
      expect(localStorage.getItem(key)).toBe('dark')
      systemChange(true)
      expect(
        reloaded.container.querySelector('.laisky-landing'),
      ).not.toHaveClass('landing-light')
      await select('System')
      expect(localStorage.getItem(key)).toBeNull()
      expect(
        screen.getByRole('button', { name: 'Theme: System' }),
      ).toBeInTheDocument()
      expect(reloaded.container.querySelector('.laisky-landing')).toHaveClass(
        'landing-light',
      )
      systemChange(false)
      expect(
        reloaded.container.querySelector('.laisky-landing'),
      ).not.toHaveClass('landing-light')
      reloaded.unmount()
    } finally {
      localStorage.removeItem(key)
      mock.mockRestore()
    }
  })
})

describe('infrastructure trust zones', () => {
  it('keeps public ingress only at the hosted edge and constrains hosts and moons to trust shells', () => {
    expect(positionAt('owner', 30)).toEqual([0, 0, 0])
    expect(
      Math.hypot(...positionAt('voyager-1', 0)) /
        Math.hypot(...positionAt('voyager-2', 0)),
    ).toBeCloseTo(172.8 / 144.8, 8)
    expect(Math.hypot(...positionAt('voyager-2', 0))).toBeGreaterThan(4.8)
    expect(nodes.find((n) => n.id === 'owner')?.label).toBe('Laisky')
    expect(nodes.find((n) => n.id === 'edge')?.parent).toBe('hosted')
    expect(nodes.find((n) => n.id === 'obs')?.parent).toBe('home')
    expect(nodes.filter((n) => n.kind === 'planet')).toHaveLength(4)
    expect(nodes.filter((n) => n.kind === 'moon')).toHaveLength(11)
    expect(edges.filter(([a, b]) => a === 'web' || b === 'web')).toEqual([
      ['web', 'edge', 'Public HTTPS'],
    ])
    expect(edges.filter(([a, b]) => isPrivateInterZone(a, b))).toHaveLength(3)
    for (const seconds of [0, 5, 25, 80, 170]) {
      for (const n of nodes) {
        const radius = Math.hypot(...positionAt(n.id, seconds))
        if (n.zone === 'homelab') expect(radius).toBeLessThan(2)
        if (n.zone === 'hosted') {
          expect(radius).toBeGreaterThan(2)
          expect(radius).toBeLessThan(4.8)
        }
        if (n.zone === 'public' || n.zone === 'delivery')
          expect(radius).toBeGreaterThan(4.8)
      }
    }
  })
  it('models moving hosts and nested independently inclined service planes in XYZ space', () => {
    const profiles = nodes.filter((n) => n.kind !== 'external')
    const normals = profiles.map((n) =>
      orbitNormal(n.orbit.inclination, n.orbit.ascending),
    )
    expect(
      new Set(normals.map((v) => v.map((x) => x.toFixed(4)).join(','))).size,
    ).toBe(profiles.length)
    for (const n of profiles) {
      const { radius, phase, inclination, ascending } = n.orbit
      const a = positionAt(n.id, 0),
        b = positionAt(n.id, 3)
      expect(a).not.toEqual(b)
      const parent = n.parent ? positionAt(n.parent, 0) : [0, 0, 0]
      const relative = a.map((v, i) => v - parent[i])
      for (const [i, value] of orbitPoint(
        radius,
        phase,
        inclination,
        ascending,
      ).entries())
        expect(relative[i]).toBeCloseTo(value, 10)
      expect(Math.hypot(...relative)).toBeCloseTo(radius)
      const normal = orbitNormal(inclination, ascending)
      expect(
        relative.reduce((dot, v, i) => dot + v * normal[i], 0),
      ).toBeCloseTo(0)
    }
  })
  it('renders distinct host planets and grouped services in the accessible 2D fallback', () => {
    render(<LandingPage />)
    fireEvent.click(screen.getByRole('button', { name: '2D', exact: true }))
    const hosted = screen.getByRole('region', { name: 'Hosted VPS' })
    const homelab = screen.getByRole('region', { name: 'Homelab' })
    expect(
      within(hosted).getByRole('button', { name: /Hosted VPS/ }),
    ).toBeInTheDocument()
    expect(
      within(hosted).getByRole('button', { name: /Storage VPS/ }),
    ).toBeInTheDocument()
    expect(
      within(hosted).getByRole('button', { name: /Public edge/ }),
    ).toBeInTheDocument()
    expect(
      within(homelab).getByRole('button', { name: /Home tools/ }),
    ).toBeInTheDocument()
    expect(
      within(homelab).getByRole('button', { name: /Observability/ }),
    ).toBeInTheDocument()
    expect(
      within(homelab).queryByRole('button', { name: /Public edge/ }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        'Public HTTPS ends at ingress · private Tailscale link to Homelab',
      ),
    ).toBeInTheDocument()
    fireEvent.click(
      within(homelab).getByRole('button', { name: /Observability/ }),
    )
    expect(
      screen.getByRole('heading', { name: 'Observability' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Parent host')).toBeInTheDocument()
  })
})

describe('separate public network star system', () => {
  const publicProfiles = [
    ['github-profile', 'GitHub', 'https://github.com/Laisky'],
    ['twitter-profile', 'Twitter / X', 'https://x.com/LaiskyCai'],
    ['telegram-channel', 'Telegram', 'https://t.me/laiskynotes'],
    ['facebook-profile', 'Facebook', 'https://www.facebook.com/LaiskyCai'],
  ] as const

  it('orbits verified third-party links around the independent neutron star, outside private trust zones', () => {
    const planets = nodes.filter((node) => node.kind === 'exoplanet')
    expect(planets.map((node) => node.id)).toEqual(
      publicProfiles.map(([id]) => id),
    )
    expect(new Set(planets.map((node) => worldStyle(node.id))).size).toBe(4)
    expect(Math.hypot(...positionAt('web', 0))).toBeGreaterThan(8)
    for (const [id, label, href] of publicProfiles) {
      const planet = nodes.find((node) => node.id === id)!
      expect(planet).toMatchObject({
        label,
        href,
        parent: 'web',
        zone: 'public',
        type: 'Profile',
      })
      for (const time of [0, 7, 42, 100, 220]) {
        const center = positionAt('web', time)
        const point = positionAt(id, time)
        const relative = point.map((value, i) => value - center[i])
        expect(Math.hypot(...relative)).toBeCloseTo(planet.orbit.radius, 8)
        expect(Math.hypot(...point) - planet.size).toBeGreaterThan(4.8)
        expect(
          relative.reduce(
            (dot, value, i) =>
              dot +
              value *
                orbitNormal(planet.orbit.inclination, planet.orbit.ascending)[
                  i
                ],
            0,
          ),
        ).toBeCloseTo(0)
      }
      expect(edges.some(([a, b]) => a === id || b === id)).toBe(false)
    }
    expect(
      new Set(
        planets.map((node) =>
          orbitNormal(node.orbit.inclination, node.orbit.ascending).join(','),
        ),
      ).size,
    ).toBe(planets.length)
    expect(edges.filter(([a, b]) => a === 'web' || b === 'web')).toEqual([
      ['web', 'edge', 'Public HTTPS'],
    ])
  })

  it('exposes external exoplanet profiles without changing first-party links or navigating on selection', () => {
    render(<LandingPage />)
    fireEvent.click(screen.getByRole('button', { name: '2D', exact: true }))
    const root = screen.getByRole('group', {
      name: 'Select infrastructure node',
    })
    const publicSystem = within(root).getByRole('button', {
      name: 'Public internet',
      exact: true,
    })
    fireEvent.click(publicSystem)
    expect(
      screen.getByText('External exoplanets', { exact: true }),
    ).toBeInTheDocument()
    const group = screen.getByRole('group', {
      name: 'Select Public internet exoplanet',
    })
    for (const [, label, href] of publicProfiles) {
      const body = within(group).getByRole('button', { name: label })
      fireEvent.click(body)
      const detail = screen.getByRole('complementary', {
        name: 'Infrastructure details',
      })
      expect(
        within(detail).getByRole('heading', { name: label }),
      ).toBeInTheDocument()
      const link = within(detail).getByRole('link', {
        name: 'Open ' + label + ' ↗',
      })
      expect(link).toHaveAttribute('href', href)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
      expect(within(detail).getByText('Parent star system')).toBeInTheDocument()
      expect(screen.getByText('22 / 22 sites')).toBeInTheDocument()
    }
    fireEvent.keyDown(publicSystem, { key: 'Escape' })
    expect(
      screen.getByRole('heading', { name: 'No selection' }),
    ).toBeInTheDocument()
    const zone = screen.getByRole('button', {
      name: 'Inspect Public internet trust zone',
    })
    fireEvent.click(zone)
    expect(
      screen.getByRole('heading', { name: 'Public internet trust zone' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/not private hosts/)).toBeInTheDocument()
  })
})

describe('personal matrix explorer', () => {
  it('previews a real category on keyboard focus and navigates the directory on activation', () => {
    render(<LandingPage />)
    const control = screen.getByRole('button', {
      name: 'Inspect AI & developer',
    })
    fireEvent.focus(control)
    expect(control).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Selected link / 6 sites')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Explore AI & developer' }),
    )
    expect(screen.getByText('6 / 22 sites')).toBeInTheDocument()
  })
})

describe('conceptual spacecraft routes and asteroid belts', () => {
  it('keeps non-linear routes and independently drifting instanced debris geometry', async () => {
    const THREE = await import('three')
    const { curvedRoute, makeAsteroidBelt } = await import('./scene-art')
    const start = new THREE.Vector3(-3, 1, 0),
      end = new THREE.Vector3(3, 0, 2)
    const path = curvedRoute(start, end)
    expect(path.getPoint(0).distanceTo(start)).toBeLessThan(0.0001)
    expect(path.getPoint(1).distanceTo(end)).toBeLessThan(0.0001)
    expect(
      path.getPoint(0.5).distanceTo(start.clone().lerp(end, 0.5)),
    ).toBeGreaterThan(0.2)
    const belt = makeAsteroidBelt(4.8, 20, 0x71998a, 1)
    const first = belt.mesh.instanceMatrix.array.slice()
    belt.update(10)
    expect(belt.mesh.instanceMatrix.array).toEqual(first)
    expect(belt.sprites.material.uniforms.beltTime.value).toBe(10)
    belt.update(20)
    expect(belt.sprites.material.uniforms.beltTime.value).toBe(20)
    belt.mesh.geometry.dispose()
    if (!Array.isArray(belt.mesh.material)) belt.mesh.material.dispose()
  })
})

describe('trust belt exploration', () => {
  it('inspects either named zone and clears selection with Escape', () => {
    render(<LandingPage />)
    fireEvent.click(screen.getByRole('button', { name: '2D', exact: true }))
    for (const name of ['Hosted VPS', 'Homelab']) {
      const button = screen.getByRole('button', {
        name: 'Inspect ' + name + ' trust zone',
      })
      fireEvent.click(button)
      expect(
        screen.getByRole('heading', { name: name + ' trust zone' }),
      ).toBeInTheDocument()
      expect(button).toHaveAttribute('aria-pressed', 'true')
      fireEvent.keyDown(button, { key: 'Escape' })
      expect(
        screen.getByRole('heading', { name: 'No selection' }),
      ).toBeInTheDocument()
      expect(button).toHaveAttribute('aria-pressed', 'false')
    }
  })
  it('uses distinct visual analogies for all nine traditional worlds and six moons', () => {
    const profile = nodes
      .filter((n) => n.kind === 'planet' || n.kind === 'moon')
      .map((n) => worldStyle(n.id))
    expect(new Set(profile).size).toBe(15)
    for (const world of [
      'Mercury',
      'Venus',
      'Earth',
      'Mars',
      'Jupiter',
      'Saturn',
      'Uranus',
      'Neptune',
      'Pluto',
    ])
      expect(profile).toContain(world)
  })
})

it('exposes the central creator and Voyager mission details through accessible controls', () => {
  render(<LandingPage />)
  fireEvent.click(screen.getByRole('button', { name: '2D', exact: true }))
  const group = screen.getByRole('group', {
    name: 'Select infrastructure node',
  })
  const owner = within(group).getByRole('button', {
    name: 'Laisky',
    exact: true,
  })
  fireEvent.click(owner)
  expect(
    screen.getByRole('heading', { name: 'Laisky', exact: true }),
  ).toBeInTheDocument()
  expect(screen.getByText(/Sun symbolizes Laisky/)).toBeInTheDocument()
  for (const n of ['Voyager 1', 'Voyager 2']) {
    const btn = within(group).getByRole('button', { name: n, exact: true })
    fireEvent.click(btn)
    expect(
      screen.getByRole('heading', { name: n, exact: true }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /NASA mission distance table/ }),
    ).toHaveAttribute(
      'href',
      'https://science.nasa.gov/specials/apps/voyager-vital-signs/table/',
    )
    fireEvent.keyDown(btn, { key: 'Escape' })
    expect(
      screen.getByRole('heading', { name: 'No selection' }),
    ).toBeInTheDocument()
  }
})
