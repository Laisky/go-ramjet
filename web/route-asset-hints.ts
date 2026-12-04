import { gzipSync } from 'node:zlib'
import type { HtmlTagDescriptor, Plugin } from 'vite'

const routeSources = {
  chat: '/src/pages/gptchat/index.tsx',
  task: '/src/pages/task.tsx',
}

/**
 * routeAssetHints emits a small, inert manifest of built route JavaScript.
 * It never includes URLs to HTML, APIs, or optional runtime imports.
 */
export function routeAssetHints(): Plugin {
  return {
    name: 'ramjet-route-asset-hints',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        if (!bundle) return

        /** find locates the chunk whose source is the named SPA module. */
        const find = (source: string) =>
          Object.values(bundle).find(
            (item) =>
              item.type === 'chunk' &&
              item.facadeModuleId?.replaceAll('\\', '/').endsWith(source),
          )?.fileName

        /**
         * closure walks the chunk's static imports. Dynamic children belong
         * to features the visitor has not opened yet.
         */
        const closure = (
          file: string | undefined,
          files: Set<string>,
        ): void => {
          if (!file || files.has(file)) return
          const chunk = bundle[file]
          if (chunk?.type !== 'chunk') return
          files.add(file)
          chunk.imports.forEach((item) => closure(item, files))
        }

        const shell = new Set<string>()
        closure(find('/index.html'), shell)
        closure(find('/src/render-app.tsx'), shell)

        const hints: Record<string, string[]> = {}
        for (const [route, source] of Object.entries(routeSources)) {
          const files = new Set<string>()
          closure(find(source), files)
          const selected: string[] = []
          let transferred = 0
          let decoded = 0
          for (const file of files) {
            const asset = bundle[file]
            if (
              shell.has(file) ||
              asset?.type !== 'chunk' ||
              !/^assets\/[\w-]+\.js$/.test(file)
            ) {
              continue
            }
            transferred += gzipSync(asset.code).length
            decoded += Buffer.byteLength(asset.code)
            if (transferred > 140 * 1024 || decoded > 512 * 1024) break
            selected.push('/' + file)
            if (selected.length === 4) break
          }
          if (selected.length) hints[route] = selected
        }

        return [
          {
            tag: 'script',
            attrs: { type: 'application/json', id: 'ramjet-route-assets' },
            children: JSON.stringify(hints).replaceAll('<', '\\u003c'),
            injectTo: 'body',
          },
        ] satisfies HtmlTagDescriptor[]
      },
    },
  }
}
