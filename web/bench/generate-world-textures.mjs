import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { atlasOrder, worldPixels } from '../src/pages/landing/world-pixels.ts'

const rgba = Buffer.concat(
  atlasOrder.map((style) => Buffer.from(worldPixels(style))),
)
const destination = fileURLToPath(
  new URL('../src/pages/landing/world-texture-atlas.webp', import.meta.url),
)
const run = spawnSync(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    '256x' + 128 * atlasOrder.length,
    '-i',
    'pipe:0',
    '-frames:v',
    '1',
    '-c:v',
    'libwebp',
    '-lossless',
    '1',
    '-compression_level',
    '6',
    '-y',
    destination,
  ],
  { input: rgba, stdio: ['pipe', 'inherit', 'inherit'] },
)
if (run.status !== 0)
  throw new Error('Lossless atlas generation requires ffmpeg/libwebp')
const decoded = spawnSync(
  'ffmpeg',
  [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    destination,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    'pipe:1',
  ],
  { maxBuffer: rgba.length * 2 },
)
if (decoded.status !== 0 || !decoded.stdout.equals(rgba))
  throw new Error('Decoded atlas does not match deterministic source pixels')
console.log('Exact lossless atlas verified:', destination)
