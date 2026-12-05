import react from '@vitejs/plugin-react'
import { defineConfig, type PluginOption, type UserConfig } from 'vite'
import path from 'node:path'
import {
  isPrivateSourceMapBuild,
  privateSentryArtifactPlugin,
  privateSentryOptions,
} from './private-sentry-maps.mjs'
import { routeAssetHints } from './route-asset-hints.ts'

export default defineConfig(async ({ command }): Promise<UserConfig> => {
  const privateMaps = isPrivateSourceMapBuild(
    command,
    process.env.CHAT_SENTRY_PRIVATE_SOURCE_MAPS,
  )
  const plugins: PluginOption[] = [react(), routeAssetHints()]
  if (privateMaps) {
    // Import and instantiate the standard plugin only for the approved private build.
    const { sentryVitePlugin } = await import('@sentry/vite-plugin')
    plugins.push(
      sentryVitePlugin(privateSentryOptions()),
      privateSentryArtifactPlugin(),
    )
  }
  return {
    plugins,
    server: {
      host: true,
      allowedHosts: true,
      proxy: {
        '^/(gptchat|jav|auditlog|arweave|crawler|heartbeat|es|gitlab|health|version)':
          {
            target: 'http://127.0.0.1:24456',
            changeOrigin: true,
          },
        '^/cv/(content|pdf)': {
          target: 'http://127.0.0.1:24456',
          changeOrigin: true,
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
        events: 'events',
      },
    },
    define: {
      global: 'window',
    },
    build: {
      sourcemap: privateMaps ? 'hidden' : false,
      rolldownOptions: {
        output: {
          manualChunks(id: string) {
            // Keep React stable across app releases. Default chunking keeps
            // optional renderer dependencies in their owning routes/features.
            if (
              /node_modules\/(react|react-dom|react-router|react-router-dom)\//.test(
                id,
              )
            ) {
              return 'vendor-react'
            }
          },
        },
      },
    },
  }
})
