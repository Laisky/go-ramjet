import { Button } from '@/components/ui/button'
import { useReloadBlocked, type ReloadSafety } from '../hooks/use-reload-safety'

interface UpgradeNotificationProps {
  from: string
  to: string
  onClose: () => void
  onIgnore: () => void
  reloadSafety: ReloadSafety
}

/**
 * UpgradeNotification displays a notification when a new version is available.
 */
export function UpgradeNotification({
  from,
  to,
  onClose,
  onIgnore,
  reloadSafety,
}: UpgradeNotificationProps) {
  const reloadBlocked = useReloadBlocked(reloadSafety)
  return (
    <div className="max-w-sm rounded-lg border theme-border theme-elevated p-4 shadow-lg">
      <p className="text-sm font-medium">New version available</p>
      <p className="theme-text-muted text-xs">
        {from} → {to}
      </p>
      {reloadBlocked && (
        <p className="theme-text-muted mt-2 text-xs">
          Finish active work and clear or copy any unsent draft before
          reloading.
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          disabled={reloadBlocked}
          onClick={reloadSafety.tryReload}
        >
          Reload now
        </Button>
        <Button variant="ghost" size="sm" onClick={onIgnore}>
          Ignore this version
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose} title="Close">
          Later
        </Button>
      </div>
    </div>
  )
}
