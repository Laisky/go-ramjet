import { browserTelemetry } from './browser-sentry'

// Initialize before application imports; missing configuration leaves capture disabled.
if (
  typeof window !== 'undefined' &&
  window.location.origin === 'https://chat.laisky.com'
) {
  browserTelemetry.initialize(
    {
      enabled: import.meta.env.VITE_CHAT_SENTRY_ENABLED,
      dsn: import.meta.env.VITE_CHAT_SENTRY_DSN,
      environment: import.meta.env.VITE_CHAT_SENTRY_ENVIRONMENT,
      release: import.meta.env.VITE_CHAT_SENTRY_RELEASE,
    },
    window.location.hostname,
  )
}

// Landing capture reuses the same SDK and strict origin/config contract.
if (
  typeof window !== 'undefined' &&
  window.location.origin === 'https://laisky.com'
) {
  browserTelemetry.initialize(
    {
      enabled: import.meta.env.VITE_LANDING_SENTRY_ENABLED,
      dsn: import.meta.env.VITE_LANDING_SENTRY_DSN,
      environment: import.meta.env.VITE_LANDING_SENTRY_ENVIRONMENT,
      release: import.meta.env.VITE_LANDING_SENTRY_RELEASE,
    },
    window.location.hostname,
  )
}
