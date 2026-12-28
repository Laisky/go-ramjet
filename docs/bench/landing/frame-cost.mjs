#!/usr/bin/env node
/**
 * Whole-pipeline frame cost of the landing 3D scene, without source changes.
 *
 * One DevTools BeginFrame runs exactly one animation callback, style, paint,
 * raster, composite and swap, so every variant renders the same frame sequence and
 * no frame is dropped or repeated. This includes the page work around the canvas,
 * which timers placed inside the scene cannot see.
 *
 *   SHELL_BIN=/path/to/chrome-headless-shell \
 *     node frame-cost.mjs result.json before=http://127.0.0.1:18801/ after=http://127.0.0.1:18803/
 *
 * Get the browser with: pnpx @puppeteer/browsers install chrome-headless-shell@stable
 *
 * Environment:
 *   ANGLE    swiftshader (default, CPU rasterizer) or a real backend: d3d11, metal, gl
 *   ROUNDS   accepted rounds to collect (8)  FRAMES   frames per window (10)
 *   MOBILE   1 for 390x844 at DPR 2          CORES    Linux CPU list to pin to, e.g. 8-15
 *   FOREIGN  highest share of the machine's CPU used by other processes (0.1)
 *   BUDGET   stop starting new rounds after this many seconds (85)
 *
 * All variants stay open; a page without a BeginFrame command does no work. One round
 * is one short window per variant, seconds apart. A window is repeated when other
 * processes used more CPU than FOREIGN or a frame was skipped, whatever its result. Only complete rounds count.
 *
 * Append #name to a URL for a diagnostic ablation, e.g. http://127.0.0.1:18803/#nodraw.
 * #skip504 drops the draws that have 504 indices, which isolates one kind of object.
 * Use only isolated loopback builds, never a production site.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const env = process.env
const number = (name, fallback) => Number(env[name] ?? fallback)
const [out, ...args] = process.argv.slice(2)
const variants = args.map((arg) => {
  const split = arg.indexOf('=')
  return { name: arg.slice(0, split), url: arg.slice(split + 1) }
})
if (!env.SHELL_BIN || !out || !variants.length) {
  console.error('Set SHELL_BIN and pass: result.json name=url [name=url ...]')
  process.exit(2)
}
const rounds = number('ROUNDS', 8)
const frames = number('FRAMES', 10)
const foreignLimit = number('FOREIGN', 0.1)
const deadline = Date.now() + 1000 * number('BUDGET', 85)
const mobile = env.MOBILE === '1'
const angle = env.ANGLE ?? 'swiftshader'
const linux = process.platform === 'linux'
const [width, height, dpr] = mobile ? [390, 844, 2] : [1440, 1000, 1]
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const quantile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b)
  return Number(sorted[Math.floor((sorted.length - 1) * p)].toFixed(2))
}

const style = (css) =>
  `addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.append(s)});`
const wrapDraws = (body) =>
  `{const P=WebGL2RenderingContext.prototype;for(const k of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){const f=P[k],indexed=k.includes('Elements');P[k]=function(...a){${body}}}};`
/** Diagnostic ablations. They change the picture and are never shipped. */
const ablations = {
  nodraw: wrapDraws(''),
  nomesh: wrapDraws('if(!(a[0]===4&&indexed))f.apply(this,a)'),
  // The smoothing pass is the only draw that follows a copy of the canvas.
  nosmooth: `{const P=WebGL2RenderingContext.prototype;let after=false;for(const k of ['copyTexSubImage2D','copyTexImage2D']){const f=P[k];P[k]=function(...a){after=true;f.apply(this,a)}}const d=P.drawElements;P.drawElements=function(...a){if(after)after=false;else d.apply(this,a)}};`,
  nocopy: `for(const k of ['copyTexSubImage2D','copyTexImage2D'])WebGL2RenderingContext.prototype[k]=()=>{};`,
  nopoints: wrapDraws('if(a[0]!==0)f.apply(this,a)'),
  nolines: wrapDraws('if(a[0]<1||a[0]>3)f.apply(this,a)'),
  // Two extra one-triangle draws per mesh isolate the fixed cost of a draw call.
  extradraws: wrapDraws('f.apply(this,a);if(a[0]===4&&k==="drawElements"){f.call(this,4,3,a[2],a[3]);f.call(this,4,3,a[2],a[3])}'),
  halftris: wrapDraws('if(a[0]===4&&k==="drawElements")a[1]=Math.floor(a[1]/6)*3;f.apply(this,a)'),
  // Meshes keep their vertices and triangle setup but fill no pixels.
  nofill: wrapDraws(
    'if(a[0]===4&&k==="drawElements"){this.enable(3089);this.scissor(0,0,1,1);f.apply(this,a);this.disable(3089)}else f.apply(this,a)'
  ),
  nolabels: style('.planet-label-layer{display:none!important}'),
}

/** The page clock advances 33.34 ms per animation frame, so application frame
 * limits never skip a frame; WebGL calls on the scene canvas are counted. */
const inject = `{
  let clock=0,seen=-1;const raf=requestAnimationFrame.bind(window);
  window.requestAnimationFrame=cb=>raf(t=>{if(t!==seen){seen=t;clock+=33.34}cb(clock)});
  const count=window.__count={draws:0,calls:0,scenes:0};
  const P=WebGL2RenderingContext.prototype;
  for(const k of Object.getOwnPropertyNames(P)){
    const d=Object.getOwnPropertyDescriptor(P,k);if(typeof d.value!=='function')continue;
    const f=d.value,draw=/^draw(Arrays|Elements)/.test(k),clear=k==='clear';
    P[k]=function(...a){if(this.canvas.closest?.('.landing-planet-scene')){count.calls++;if(draw)count.draws++;if(clear)count.scenes++}return f.apply(this,a)}
  }
};`

/** coreTimes returns [idle, total] jiffies per CPU, or null when unavailable. */
function coreTimes() {
  if (!linux) return null
  return readFileSync('/proc/stat', 'utf8')
    .split('\n')
    .filter((line) => /^cpu\d/.test(line))
    .map((line) => {
      const times = line.split(/\s+/).slice(1).map(Number)
      return [times[3] + times[4], times.reduce((a, b) => a + b, 0)]
    })
}

/** foreignShare returns the CPU share of the whole machine that other processes used.
 * Cores outside the pinned set count too, because they can share a physical core. */
function foreignShare(before, after, ownMs) {
  if (!before || !after) return 0
  let busy = 0
  let total = 0
  after.forEach(([idle, all], core) => {
    total += all - before[core][1]
    busy += all - before[core][1] - (idle - before[core][0])
  })
  // A jiffy is 10 ms.
  return Number(Math.max(0, (busy * 10 - ownMs) / (total * 10)).toFixed(3))
}

/** connect opens a DevTools socket and returns a call function. */
async function connect(child) {
  const endpoint = await new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => reject(new Error('no DevTools endpoint: ' + text.slice(-200))), 20000)
    child.on('error', reject)
    child.stderr.on('data', (chunk) => {
      text += chunk
      const match = /ws:\/\/\S+/.exec(text)
      if (!match) return
      clearTimeout(timer)
      resolve(match[0])
    })
  })
  const socket = new WebSocket(endpoint)
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))
  let id = 0
  const pending = new Map()
  const errors = []
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
    if (!message.id) return
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  })
  const call = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  return { call, errors }
}

/** open starts a browser for one variant and returns its measure and close functions. */
async function open({ name, url: target }) {
  const [url, ablation] = target.split('#')
  const profile = mkdtempSync(path.join(tmpdir(), 'frame-cost-'))
  const flags = [
    '--no-sandbox',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    '--use-angle=' + angle,
    ...(angle === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : []),
    '--ignore-gpu-blocklist',
    '--enable-begin-frame-control',
    '--run-all-compositor-stages-before-draw',
    '--disable-new-content-rendering-timeout',
    '--disable-threaded-animation',
    '--disable-threaded-scrolling',
    '--disable-checker-imaging',
    `--window-size=${width},${height}`,
    'about:blank',
  ]
  const pinned = linux && env.CORES
  const child = spawn(pinned ? 'taskset' : env.SHELL_BIN, pinned ? ['-c', env.CORES, env.SHELL_BIN, ...flags] : flags, {
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  /** close stops the browser and removes its profile. */
  const close = async () => {
    child.kill('SIGKILL')
    for (let i = 0; i < 20; i++) {
      await sleep(150)
      try {
        rmSync(profile, { recursive: true, force: true })
        break
      } catch {
        // Child processes may still be closing their files.
      }
    }
  }
  try {
    const { call, errors } = await connect(child)
    const { targetId } = await call('Target.createTarget', {
      url: 'about:blank',
      width,
      height,
      enableBeginFrameControl: true,
    })
    const { sessionId } = await call('Target.attachToTarget', {
      targetId,
      flatten: true,
    })
    const page = (method, params) => call(method, params, sessionId)
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await page('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
      if (exceptionDetails) throw new Error(exceptionDetails.text)
      return result.value
    }
    const frame = () => page('HeadlessExperimental.beginFrame', {})
    const until = async (expression, what) => {
      for (let i = 0; i < 600; i++) {
        await frame().catch(() => {})
        if (await evaluate(expression).catch(() => false)) return
        await sleep(15)
      }
      throw new Error('never reached: ' + what)
    }
    const canvas = `document.querySelector('.landing-planet-scene canvas')`
    await page('Runtime.enable')
    await page('Page.enable')
    await page('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile,
    })
    await page('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: 'dark' },
        { name: 'prefers-reduced-motion', value: 'no-preference' },
      ],
    })
    const extra = (ablation ? ablation.split('+') : []).map((key) => {
      const [, indices] = /^skip(\d+)$/.exec(key) ?? []
      if (indices) return wrapDraws(`if(a[1]!==${indices})f.apply(this,a)`)
      if (!ablations[key]) throw new Error('unknown ablation ' + key)
      return ablations[key]
    })
    await page('Page.addScriptToEvaluateOnNewDocument', {
      source: inject + extra.join(''),
    })
    page('Page.navigate', { url }).catch(() => {})
    await until(`!!document.querySelector('#infrastructure')`, 'page')
    await evaluate(`document.querySelector('#infrastructure').scrollIntoView()`)
    if (mobile)
      await until(
        `(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='3D');b?.click();return !!b})()`,
        '3D button'
      )
    await until('!!' + canvas, 'scene')
    await evaluate(canvas + `.scrollIntoView({block:'center'})`)
    for (let i = 0; i < 5; i++) await frame()

    const cpuTimes = async () => {
      const { processInfo } = await call('SystemInfo.getProcessInfo')
      const times = { GPU: 0, renderer: 0, all: 0 }
      for (const { type, cpuTime } of processInfo) {
        times[type] = (times[type] ?? 0) + cpuTime * 1000
        times.all += cpuTime * 1000
      }
      return times
    }
    const counts = `({...__count})`
    const info = await evaluate(
      `(()=>{const c=${canvas},g=c.getContext('webgl2'),e=g.getExtension('WEBGL_debug_renderer_info');return{size:[c.width,c.height],tier:c.parentElement.dataset.tier,renderer:String(g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER))}})()`
    )
    /** measure renders one window of frames and returns its costs per drawn frame. */
    const measure = async () => {
      const machineBefore = coreTimes()
      const cpuBefore = await cpuTimes()
      const countBefore = await evaluate(counts)
      const start = performance.now()
      for (let i = 0; i < frames; i++) await frame()
      // Reading one pixel waits for queued GPU work, so it cannot leak out of the window.
      await evaluate(`(()=>{const g=${canvas}.getContext('webgl2');g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,new Uint8Array(4))})()`)
      const wall = performance.now() - start
      const cpuAfter = await cpuTimes()
      const machineAfter = coreTimes()
      const countAfter = await evaluate(counts)
      const drawn = countAfter.scenes - countBefore.scenes
      const per = (value) => Number((value / drawn).toFixed(2))
      return {
        name,
        mobile,
        ...info,
        frames: drawn,
        complete: drawn >= frames,
        msPerFrame: per(wall),
        gpuProcessCpuMs: per(cpuAfter.GPU - cpuBefore.GPU),
        rendererCpuMs: per(cpuAfter.renderer - cpuBefore.renderer),
        draws: per(countAfter.draws - countBefore.draws),
        glCalls: per(countAfter.calls - countBefore.calls),
        foreign: foreignShare(machineBefore, machineAfter, cpuAfter.all - cpuBefore.all),
        errors,
      }
    }
    return { name, measure, close }
  } catch (error) {
    await close()
    throw error
  }
}

const results = []
let round = 0
let rejected = 0
let skipped = 0
const pages = []
try {
  for (const variant of variants) {
    pages.push(await open(variant))
    console.log(`${variant.name} open at ${performance.now().toFixed()} ms`)
  }
  // An unmeasured window finishes shader compilation and first uploads.
  for (const page of pages) await page.measure()
  collect: while (round < rounds) {
    const samples = []
    for (const page of round % 2 ? [...pages].reverse() : pages) {
      for (;;) {
        if (Date.now() > deadline) break collect
        const { complete, ...sample } = await page.measure()
        if (complete && sample.foreign <= foreignLimit) {
          samples.push(sample)
          skipped = 0
          break
        }
        if (complete) rejected++
        // One skipped frame can happen; a page that keeps skipping is not comparable.
        else if (++skipped > 10) throw new Error(page.name + ' skips frames')
        await sleep(300)
      }
    }
    round++
    results.push(...samples.map((sample) => ({ round, ...sample })))
    writeFileSync(out, JSON.stringify(results, null, 2) + '\n')
    console.log(`round ${round} at ${performance.now().toFixed()} ms`)
  }
} finally {
  await Promise.all(pages.map((page) => page.close()))
}
console.log(`${round} complete rounds, ${rejected} windows repeated`)
const baseline = results.filter((result) => result.name === variants[0].name)
for (const { name } of variants) {
  const own = results.filter((result) => result.name === name)
  if (!own.length) continue
  const cpu = own.map((r) => r.gpuProcessCpuMs + r.rendererCpuMs)
  const wall = own.map((r) => r.msPerFrame)
  /** paired returns the median of the per-round ratios to the first variant. */
  const paired = (key) =>
    quantile(
      own.map((result, i) => baseline[i][key] / result[key]),
      0.5
    )
  console.log(
    name.padEnd(12),
    `median ${quantile(wall, 0.5)} ms/frame`,
    `(${(1000 / quantile(wall, 0.5)).toFixed(1)} fps),`,
    `CPU ${quantile(cpu, 0.5)} ms/frame,`,
    `best ${Math.min(...wall)} / ${quantile(cpu, 0)},`,
    `${own[0].draws} draws, ${own[0].glCalls} GL calls, tier ${own[0].tier ?? '-'},`,
    `paired speedup ${paired('msPerFrame')}x time, ${paired('gpuProcessCpuMs')}x GPU-process CPU`
  )
}
