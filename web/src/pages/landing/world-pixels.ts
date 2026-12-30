export type World =
  | 'Sun'
  | 'Mercury'
  | 'Venus'
  | 'Earth'
  | 'Mars'
  | 'Jupiter'
  | 'Saturn'
  | 'Uranus'
  | 'Neptune'
  | 'Pluto'
  | 'Moon'
  | 'Europa'
  | 'Io'
  | 'Titan'
  | 'Ganymede'
  | 'Enceladus'
export type VisualWorld = World | 'Neutron Star'
const styles: Record<string, VisualWorld> = {
  web: 'Neutron Star',
  owner: 'Sun',
  'github-profile': 'Mercury',
  'twitter-profile': 'Neptune',
  'telegram-channel': 'Uranus',
  'facebook-profile': 'Saturn',
  hosted: 'Jupiter',
  'storage-host': 'Saturn',
  home: 'Earth',
  dev: 'Neptune',
  edge: 'Mercury',
  apps: 'Venus',
  ai: 'Uranus',
  data: 'Mars',
  network: 'Io',
  storage: 'Titan',
  'storage-edge': 'Moon',
  'home-tools': 'Pluto',
  'home-data': 'Europa',
  obs: 'Ganymede',
  preview: 'Enceladus',
}
/** worldStyle is a visual analogy only; infrastructure roles remain unchanged. */
export const worldStyle = (id: string): VisualWorld => styles[id] ?? 'Moon'
const hash = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return n - Math.floor(n)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
function noise(x: number, y: number, period: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = x - i,
    v = y - j
  const wx = u * u * (3 - 2 * u),
    wy = v * v * (3 - 2 * v),
    wrap = (n: number) => ((n % period) + period) % period
  return lerp(
    lerp(hash(wrap(i), j), hash(wrap(i + 1), j), wx),
    lerp(hash(wrap(i), j + 1), hash(wrap(i + 1), j + 1), wx),
    wy,
  )
}
function field(u: number, v: number) {
  return (
    0.59 * noise(u * 8, v * 5, 8) +
    0.27 * noise(u * 24, v * 17, 24) +
    0.14 * noise(u * 64, v * 45, 64)
  )
}
const blend = (a: number[], b: number[], t: number) =>
  a.map((x, i) => lerp(x, b[i], Math.min(1, Math.max(0, t))))
const rock: Partial<Record<World, [number[], number[]]>> = {
  Mercury: [
    [65, 63, 62],
    [176, 167, 145],
  ],
  Mars: [
    [106, 48, 32],
    [213, 122, 76],
  ],
  Pluto: [
    [94, 71, 62],
    [230, 220, 200],
  ],
  Moon: [
    [69, 73, 77],
    [181, 183, 173],
  ],
  Europa: [
    [140, 114, 91],
    [230, 218, 180],
  ],
  Io: [
    [119, 77, 28],
    [239, 203, 77],
  ],
  Titan: [
    [105, 69, 40],
    [223, 172, 89],
  ],
  Ganymede: [
    [65, 63, 61],
    [170, 149, 130],
  ],
  Enceladus: [
    [143, 174, 182],
    [230, 239, 228],
  ],
}
export const atlasOrder: readonly World[] = [
  'Sun',
  'Jupiter',
  'Saturn',
  'Earth',
  'Neptune',
  'Mercury',
  'Venus',
  'Uranus',
  'Mars',
  'Io',
  'Titan',
  'Moon',
  'Pluto',
  'Europa',
  'Ganymede',
  'Enceladus',
]
// All worlds share these exact deterministic noise fields. Compute each pixel
// once and retain Float64 precision so visual output remains byte-identical.
let sharedFields: { base: Float64Array; fine: Float64Array } | undefined
function getSharedFields() {
  if (sharedFields) return sharedFields
  const base = new Float64Array(256 * 128)
  const fine = new Float64Array(256 * 128)
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 256; x++) {
      const index = y * 256 + x
      const u = x / 256,
        v = y / 128
      base[index] = field(u, v)
      fine[index] = noise(u * 128, v * 99, 128)
    }
  }
  sharedFields = { base, fine }
  return sharedFields
}
/** worldPixels creates the exact original opaque procedural texture bytes. */
export function worldPixels(style: World): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(256 * 128 * 4)
  const shared = getSharedFields()
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 256; x++) {
      const u = x / 256,
        v = y / 128,
        n = shared.base[y * 256 + x],
        fine = shared.fine[y * 256 + x]
      let c: number[]
      if (style === 'Sun') {
        c = blend([133, 38, 4], [255, 204, 59], n * 1.45)
        if (fine > 0.78) c = blend(c, [255, 234, 126], 0.4)
      } else if (style === 'Earth') {
        const land = n > 0.51,
          polar = Math.pow(Math.abs(v - 0.5) * 2, 7)
        c = land
          ? blend([60, 105, 76], [188, 158, 91], (n - 0.51) * 5)
          : blend([17, 55, 102], [61, 128, 166], n)
        const clouds = field((u + 0.33) % 1, (v + 0.27) % 1)
        c = blend(
          c,
          [228, 239, 228],
          Math.max(polar, Math.max(0, clouds - 0.63) * 2.7),
        )
      } else if (style === 'Jupiter' || style === 'Saturn') {
        const band =
          0.5 +
          0.5 *
            Math.sin(
              v * Math.PI * (style === 'Jupiter' ? 17 : 12) + (n - 0.5) * 3,
            )
        c =
          style === 'Jupiter'
            ? blend([126, 73, 48], [232, 208, 171], band)
            : blend([156, 129, 87], [233, 220, 171], band)
        if (
          style === 'Jupiter' &&
          ((u - 0.7) / 0.1) ** 2 + ((v - 0.66) / 0.058) ** 2 < 1
        )
          c = blend([153, 62, 37], [208, 129, 79], fine)
      } else if (
        style === 'Uranus' ||
        style === 'Neptune' ||
        style === 'Venus'
      ) {
        const band = 0.45 + 0.35 * Math.sin(v * 19 + (n - 0.5) * 2) + n * 0.25
        c =
          style === 'Venus'
            ? blend([157, 108, 56], [241, 221, 164], band)
            : style === 'Uranus'
              ? blend([67, 140, 151], [183, 225, 211], band)
              : blend([25, 59, 135], [77, 136, 199], band)
      } else {
        const [a, b] = rock[style] ?? rock.Moon!
        c = blend(a, b, n * 1.4)
        if (style === 'Mars' || style === 'Pluto')
          c = blend(
            c,
            [224, 216, 194],
            Math.max(0, Math.abs(v - 0.5) * 2 - 0.74) * 3.2,
          )
        if (style === 'Europa' || style === 'Enceladus') {
          const line = Math.abs(Math.sin(u * 48 + v * 36 + n * 7))
          if (line < 0.1) c = blend(c, [96, 74, 57], 0.48)
        }
        if (style === 'Mercury' || style === 'Moon' || style === 'Ganymede') {
          const q = noise(u * 42, v * 29, 42)
          if (q < 0.26) c = blend(c, [47, 49, 46], 0.3)
        }
      }
      const i = (y * 256 + x) * 4
      c.forEach((value, k) => (pixels[i + k] = value + (fine - 0.5) * 13))
      pixels[i + 3] = 255
    }
  return pixels
}
