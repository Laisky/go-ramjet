const names = new Set([
  'nodraw', 'nomesh', 'nosmooth', 'nocopy', 'nopoints', 'nolines',
  'extradraws', 'halftris', 'nofill', 'nolabels',
])

/** Parse only bounded local diagnostic data before launching any browser. */
export function parseVariant(argument) {
  const split = argument.indexOf('=')
  const name = argument.slice(0, split)
  if (split <= 0 || !/^[A-Za-z0-9_-]{1,48}$/.test(name)) {
    throw new Error('invalid variant name')
  }
  const url = new URL(argument.slice(split + 1))
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password) {
    throw new Error('benchmark URL must be an isolated loopback HTTP(S) endpoint')
  }
  for (const item of url.hash ? url.hash.slice(1).split('+') : []) {
    if (!names.has(item) && !/^skip[1-9]\d{0,6}$/.test(item)) {
      throw new Error('unknown benchmark ablation')
    }
  }
  return { name, url: url.href }
}

/** Static browser diagnostic. The fragment is data, never JavaScript source.
 * Keep this function self-contained: DevTools installs its fixed source. */
export function installAblations() {
  const actions = location.hash ? location.hash.slice(1).split('+') : []
  if (actions.length) history.replaceState(history.state, '', location.pathname + location.search)
  const P = WebGL2RenderingContext.prototype
  const draws = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']
  const wrapDraws = (apply) => {
    for (const k of draws) {
      const f = P[k]
      P[k] = function (...args) { return apply.call(this, f, k, args) }
    }
  }
  for (const action of actions) {
    switch (action) {
      case 'nodraw':
        wrapDraws(() => {})
        break
      case 'nomesh':
        wrapDraws(function (f, k, a) {
          if (!(a[0] === 4 && k.includes('Elements'))) return f.apply(this, a)
        })
        break
      case 'nosmooth': {
        let after = false
        for (const k of ['copyTexSubImage2D', 'copyTexImage2D']) {
          const f = P[k]
          P[k] = function (...a) { after = true; return f.apply(this, a) }
        }
        const d = P.drawElements
        P.drawElements = function (...a) {
          if (after) after = false
          else return d.apply(this, a)
        }
        break
      }
      case 'nocopy':
        for (const k of ['copyTexSubImage2D', 'copyTexImage2D']) P[k] = () => {}
        break
      case 'nopoints':
        wrapDraws(function (f, _k, a) { if (a[0] !== 0) return f.apply(this, a) })
        break
      case 'nolines':
        wrapDraws(function (f, _k, a) { if (a[0] < 1 || a[0] > 3) return f.apply(this, a) })
        break
      case 'extradraws':
        wrapDraws(function (f, k, a) {
          f.apply(this, a)
          if (a[0] === 4 && k === 'drawElements') {
            f.call(this, 4, 3, a[2], a[3])
            f.call(this, 4, 3, a[2], a[3])
          }
        })
        break
      case 'halftris':
        wrapDraws(function (f, k, a) {
          if (a[0] === 4 && k === 'drawElements') a[1] = Math.floor(a[1] / 6) * 3
          return f.apply(this, a)
        })
        break
      case 'nofill':
        wrapDraws(function (f, k, a) {
          if (a[0] === 4 && k === 'drawElements') {
            this.enable(3089)
            this.scissor(0, 0, 1, 1)
            try { return f.apply(this, a) } finally { this.disable(3089) }
          }
          return f.apply(this, a)
        })
        break
      case 'nolabels':
        addEventListener('DOMContentLoaded', () => {
          const s = document.createElement('style')
          s.textContent = '.planet-label-layer{display:none!important}'
          document.head.append(s)
        })
        break
      default: {
        const match = /^skip([1-9]\d{0,6})$/.exec(action)
        if (!match) throw new Error('unknown benchmark ablation')
        const indices = Number(match[1])
        wrapDraws(function (f, _k, a) {
          if (a[1] !== indices) return f.apply(this, a)
        })
      }
    }
  }
}
