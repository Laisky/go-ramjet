import { orbitPoint } from './projection'

export const zones = [
  {
    id: 'exploration',
    label: 'Exploration',
    description: 'A small homage to scientific curiosity',
    color: '#c5b78e',
  },
  {
    id: 'identity',
    label: 'Creator',
    description: 'The personal center of the Matrix Universe',
    color: '#d6a35f',
  },
  {
    id: 'public',
    label: 'Public internet',
    description: 'Separate external star system and untrusted clients',
    color: '#96baf0',
  },
  {
    id: 'hosted',
    label: 'Hosted VPS',
    description: 'Public edge and hosted workloads',
    color: '#77bcaf',
  },
  {
    id: 'homelab',
    label: 'Homelab',
    description: 'Private services and telemetry',
    color: '#9db6d7',
  },
  {
    id: 'delivery',
    label: 'Delivery and secrets',
    description: 'Cross-environment tooling',
    color: '#d4ae74',
  },
] as const

export type ZoneId = (typeof zones)[number]['id']
export type NodeType =
  | 'Host'
  | 'Entry'
  | 'Ingress'
  | 'Compute'
  | 'Storage'
  | 'Delivery'
  | 'Telemetry'
  | 'Network'
  | 'Exploration'
  | 'Creator'
  | 'Profile'
export type Orbit = {
  radius: number
  phase: number
  inclination: number
  ascending: number
  speed: number
}
export type OrbitNode = {
  id: string
  label: string
  type: NodeType
  zone: ZoneId
  kind: 'planet' | 'moon' | 'external' | 'exoplanet'
  parent?: string
  description: string
  orbit: Orbit
  size: number
  source?: string
  href?: string
  color?: string
}

/** orbit defines an independently inclined conceptual circular path. */
function orbit(
  radius: number,
  phase: number,
  inclination: number,
  ascending: number,
  speed: number,
): Orbit {
  return { radius, phase, inclination, ascending, speed }
}

// The public star and its belt are deliberately outside the hosted trust radius.
export const publicBeltRadius = 3.4

// Planets correspond to verified deployment roles in the canonical VPS Compose inventory.
// Moons represent service placement, not invented physical hosts or network dependencies.
export const nodes: OrbitNode[] = [
  {
    id: 'voyager-1',
    label: 'Voyager 1',
    kind: 'external',
    zone: 'exploration',
    type: 'Exploration',
    size: 0.13,
    orbit: orbit(7.35, 2.24, -0.28, 0.16, 0),
    description:
      'Launched September 5, 1977; flew past Jupiter and Saturn and entered interstellar space in 2012. NASA snapshot, accessed December 27, 2026: approximately 172.8 AU from the Sun. This Easter egg uses a common compressed distance scale for both Voyager probes; the rest of the infrastructure is conceptual.',
    source: 'https://science.nasa.gov/specials/apps/voyager-vital-signs/table/',
  },
  {
    id: 'voyager-2',
    label: 'Voyager 2',
    kind: 'external',
    zone: 'exploration',
    type: 'Exploration',
    size: 0.13,
    orbit: orbit((7.35 * 144.8) / 172.8, -0.65, 0.34, -0.16, 0),
    description:
      'Launched August 20, 1977; explored Jupiter, Saturn, Uranus and Neptune and crossed into interstellar space in 2018. NASA snapshot, accessed December 27, 2026: approximately 144.8 AU from the Sun. Only relative heliocentric distances of these two probes are proportionate; their orientations and the remainder of the map are illustrative.',
    source: 'https://science.nasa.gov/specials/apps/voyager-vital-signs/table/',
  },

  {
    id: 'owner',
    label: 'Laisky',
    type: 'Creator',
    zone: 'identity',
    kind: 'external',
    size: 0.4,
    orbit: orbit(0, 0, 0, 0, 0),
    description:
      'The creator at the center of this personal universe. The Sun symbolizes Laisky, not a public client, network endpoint, machine, or live service.',
  },
  {
    id: 'web',
    label: 'Public internet',
    type: 'Entry',
    zone: 'public',
    kind: 'external',
    size: 0.28,
    orbit: orbit(9.4, 3.09, 0.08, 0, 0),
    description:
      'A separate neutron star system represents the public internet. Its exoplanets are third-party profile links, not private hosts or services. Untrusted browsers and API clients enter the hosted system through the public HTTPS edge only.',
  },
  // Exact public links from https://github.com/Laisky and its profile README.
  // The X URL is also published in the user's public Telegram profile.
  {
    id: 'github-profile',
    label: 'GitHub',
    type: 'Profile',
    zone: 'public',
    kind: 'exoplanet',
    parent: 'web',
    size: 0.42,
    orbit: orbit(1.25, 0.48, 0.29, -0.2, 0.115),
    color: '#c8c8ce',
    href: 'https://github.com/Laisky',
    description:
      'Public open-source repositories, contributions and engineering projects.',
  },
  {
    id: 'twitter-profile',
    label: 'Twitter / X',
    type: 'Profile',
    zone: 'public',
    kind: 'exoplanet',
    parent: 'web',
    size: 0.33,
    orbit: orbit(1.85, 1.91, -0.92, 0.4, 0.086),
    color: '#8faee5',
    href: 'https://x.com/LaiskyCai',
    description: 'The public Twitter/X profile linked by Laisky.',
  },
  {
    id: 'telegram-channel',
    label: 'Telegram',
    type: 'Profile',
    zone: 'public',
    kind: 'exoplanet',
    parent: 'web',
    size: 0.39,
    orbit: orbit(2.38, -1.12, 0.74, -0.54, 0.065),
    color: '#9be1e7',
    href: 'https://t.me/laiskynotes',
    description:
      'Laisky’s Notes, the public channel for interesting information and ideas.',
  },
  {
    id: 'facebook-profile',
    label: 'Facebook',
    type: 'Profile',
    zone: 'public',
    kind: 'exoplanet',
    parent: 'web',
    size: 0.41,
    orbit: orbit(2.95, 3.06, 1.13, 0.15, 0.048),
    color: '#d9ac76',
    href: 'https://www.facebook.com/LaiskyCai',
    description: 'Facebook profile link from Laisky’s public GitHub profile.',
  },
  {
    id: 'hosted',
    label: 'Hosted VPS',
    type: 'Host',
    zone: 'hosted',
    kind: 'planet',
    size: 0.67,
    orbit: orbit(3.3, 2.45, 0.5, 0.04, 0.045),
    description:
      'Public-facing VPS (B1 role): ingress, hosted applications, AI APIs, data services and DNS/network services. Service moons show placement; they do not imply dependencies.',
  },
  {
    id: 'storage-host',
    label: 'Storage VPS',
    type: 'Host',
    zone: 'hosted',
    kind: 'planet',
    size: 0.53,
    orbit: orbit(3.55, 0.32, -0.74, 0.12, 0.036),
    description:
      'Dedicated hosted storage role (FS): object storage and HTTP ingress.',
  },
  {
    id: 'home',
    label: 'Homelab',
    type: 'Host',
    zone: 'homelab',
    kind: 'planet',
    size: 0.59,
    orbit: orbit(1.06, 0.28, 0.68, -0.15, 0.05),
    description:
      'Private homelab: tools and background jobs, local object storage, and centralized observability. No direct public ingress is represented.',
  },
  {
    id: 'dev',
    label: 'Development',
    type: 'Host',
    zone: 'delivery',
    kind: 'planet',
    size: 0.39,
    orbit: orbit(5.65, -2.54, 0.55, -0.04, 0.022),
    description:
      'Independent development and preview environment, outside the production trust zones.',
  },
  {
    id: 'secrets',
    label: '1Password',
    type: 'Delivery',
    zone: 'delivery',
    kind: 'external',
    size: 0.27,
    orbit: orbit(5.72, -0.45, -0.58, -0.03, 0),
    description:
      'Cross-environment runtime secret provider. Conceptual external service, not a physical host location.',
  },
  {
    id: 'edge',
    label: 'Public edge',
    type: 'Ingress',
    zone: 'hosted',
    kind: 'moon',
    parent: 'hosted',
    size: 0.23,
    orbit: orbit(0.72, 2.75, 0.15, 0.08, 0.19),
    description:
      'Nginx public ingress and SWAG public TLS. Public HTTPS terminates at this trust boundary; homelab-bound requests follow private encrypted routes.',
  },
  {
    id: 'apps',
    label: 'Web applications',
    type: 'Compute',
    zone: 'hosted',
    kind: 'moon',
    parent: 'hosted',
    size: 0.23,
    orbit: orbit(0.88, 0.92, 0.83, 0.21, 0.16),
    description: 'Blog, GraphQL, Wiki and Go web services.',
  },
  {
    id: 'ai',
    label: 'AI & API',
    type: 'Compute',
    zone: 'hosted',
    kind: 'moon',
    parent: 'hosted',
    size: 0.22,
    orbit: orbit(1.02, -0.19, -0.64, 0.6, 0.13),
    description: 'One API and hosted developer/AI application endpoints.',
  },
  {
    id: 'data',
    label: 'Data services',
    type: 'Storage',
    zone: 'hosted',
    kind: 'moon',
    parent: 'hosted',
    size: 0.22,
    orbit: orbit(0.94, -1.48, 1.1, -0.27, 0.17),
    description:
      'PostgreSQL, MongoDB and Redis provide hosted persistence and caching.',
  },
  {
    id: 'network',
    label: 'DNS & network',
    type: 'Network',
    zone: 'hosted',
    kind: 'moon',
    parent: 'hosted',
    size: 0.19,
    orbit: orbit(1.05, 2.1, -0.98, -0.52, 0.12),
    description: 'Hosted DNS/DoH and network support services.',
  },
  {
    id: 'storage',
    label: 'Object storage',
    type: 'Storage',
    zone: 'hosted',
    kind: 'moon',
    parent: 'storage-host',
    size: 0.22,
    orbit: orbit(0.68, 0.76, 0.6, 0.35, 0.18),
    description: 'MinIO object storage workloads.',
  },
  {
    id: 'storage-edge',
    label: 'Storage ingress',
    type: 'Ingress',
    zone: 'hosted',
    kind: 'moon',
    parent: 'storage-host',
    size: 0.18,
    orbit: orbit(0.78, -1.2, -0.7, -0.45, 0.15),
    description: 'Storage-facing HTTP ingress.',
  },
  {
    id: 'home-tools',
    label: 'Home tools',
    type: 'Compute',
    zone: 'homelab',
    kind: 'moon',
    parent: 'home',
    size: 0.2,
    orbit: orbit(0.65, 2.55, 0.72, 0.12, 0.24),
    description:
      'Containerized Go/Python background jobs, PDF and media services.',
  },
  {
    id: 'home-data',
    label: 'Local storage',
    type: 'Storage',
    zone: 'homelab',
    kind: 'moon',
    parent: 'home',
    size: 0.17,
    orbit: orbit(0.85, -1.1, -0.82, 0.48, 0.19),
    description: 'Homelab object storage.',
  },
  {
    id: 'obs',
    label: 'Observability',
    type: 'Telemetry',
    zone: 'homelab',
    kind: 'moon',
    parent: 'home',
    size: 0.23,
    orbit: orbit(0.89, 0.1, 1.22, -0.32, 0.16),
    description:
      'OpenTelemetry, VictoriaMetrics, VictoriaLogs, VictoriaTraces and Grafana. Rollout and coverage vary by service.',
  },
  {
    id: 'preview',
    label: 'Build & preview',
    type: 'Delivery',
    zone: 'delivery',
    kind: 'moon',
    parent: 'dev',
    size: 0.16,
    orbit: orbit(0.5, 1.2, 0.92, 0.4, 0.23),
    description:
      'Local development, builds and current private preview. No production credentials are required.',
  },
]

export const edges: readonly (readonly [string, string, string])[] = [
  ['web', 'edge', 'Public HTTPS'],
  ['edge', 'apps', 'Hosted routes'],
  ['edge', 'ai', 'Hosted routes'],
  ['edge', 'storage-edge', 'Object routes'],
  ['storage-edge', 'storage', 'Local storage'],
  ['edge', 'home-tools', 'Private routes'],
  ['apps', 'data', 'Persistence'],
  ['preview', 'apps', 'Delivery'],
  ['secrets', 'hosted', 'Runtime secrets'],
  ['secrets', 'home', 'Runtime secrets'],
  ['apps', 'obs', 'Private telemetry'],
  ['home-tools', 'obs', 'Local telemetry'],
  ['storage-host', 'obs', 'Private telemetry'],
]

export const colors: Record<NodeType, string> = {
  Host: '#77bcaf',
  Entry: '#aebebd',
  Ingress: '#79d5c3',
  Compute: '#92b6d8',
  Storage: '#e0b878',
  Delivery: '#c6ac89',
  Telemetry: '#d89b9d',
  Network: '#9cc8b1',
  Exploration: '#c5b78e',
  Creator: '#e4b365',
  Profile: '#96baf0',
}

/** nodeColor selects semantic body color independent of scene theme. */
export function nodeColor(node: OrbitNode): string {
  if (node.color) return node.color
  return node.id === 'owner'
    ? '#e4b365'
    : node.kind === 'planet'
      ? (zones.find((z) => z.id === node.zone)?.color ?? colors.Host)
      : colors[node.type]
}

/** positionAt returns a global XYZ coordinate; service moons orbit their actual parent. */
export function positionAt(
  id: string,
  seconds: number,
): [number, number, number] {
  const n = nodes.find((node) => node.id === id)
  if (!n) throw new Error('Unknown topology node')
  const o = n.orbit
  const p = orbitPoint(
    o.radius,
    o.phase + seconds * o.speed,
    o.inclination,
    o.ascending,
  )
  if (!n.parent) return p
  const center = positionAt(n.parent, seconds)
  return [p[0] + center[0], p[1] + center[1], p[2] + center[2]]
}

/** isPrivateInterZone identifies network links crossing the hosted/homelab trust boundary. */
export function isPrivateInterZone(a: string, b: string): boolean {
  const from = nodes.find((n) => n.id === a)?.zone,
    to = nodes.find((n) => n.id === b)?.zone
  return (
    (from === 'hosted' && to === 'homelab') ||
    (from === 'homelab' && to === 'hosted')
  )
}
