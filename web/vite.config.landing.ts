import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { isIP } from 'node:net'
import path from 'node:path'

const host = process.env.LANDING_PREVIEW_HOST ?? '127.0.0.1'
const octets = host.split('.').map(Number)
const isTailnet =
  isIP(host) === 4 && octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127
if (host !== '127.0.0.1' && !isTailnet) {
  throw new Error(
    'The landing preview must bind loopback or a private Tailnet address.',
  )
}
const port = Number(process.env.LANDING_PREVIEW_PORT ?? '18727')
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('Invalid landing preview port.')
}

// Deliberately separate from the full application's development proxy. The landing
// profile is local-only and does not need access to application APIs or credentials.
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'landing-favicon',
      transformIndexHtml(html) {
        return html.replace(
          /<link[^>]*rel="icon"[^>]*>/i,
          '<link rel="icon" type="image/png" href="/landing-icon.png" />',
        )
      },
    },
  ],
  envDir: false,
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      events: 'events',
    },
  },
  define: {
    global: 'window',
    'import.meta.env.VITE_SITE_ID': JSON.stringify('landing'),
    'import.meta.env.VITE_SITE_THEME': JSON.stringify('landing'),
    'import.meta.env.VITE_CHAT_SENTRY_ENABLED': JSON.stringify('false'),
    'import.meta.env.VITE_LANDING_SENTRY_ENABLED': JSON.stringify('false'),
  },
  server: {
    host,
    port,
    strictPort: true,
    allowedHosts: [],
    cors: false,
    proxy: {},
    fs: { strict: true, allow: [import.meta.dirname] },
  },
})
