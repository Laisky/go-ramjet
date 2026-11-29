/**
 * Configuration sidebar for chat settings.
 */
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Settings, Trash2, User, X } from 'lucide-react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { isSecretEditorEvent } from '@/components/ui/secret-input-policy'
import { Switch } from '@/components/ui/switch'
import { API_KEY_INPUT_ID, ApiKeyField } from './api-key-field'
import { ConfirmAction } from './confirm-action'
import { DataSyncManager } from './data-sync-manager'
import { McpServerManager } from './mcp-server-manager'
import { ModelSelector } from './model-selector'
import { PromptShortcutManager } from './prompt-shortcut-manager'
import { SessionManager } from './session-manager'

import {
  inferenceMode,
  isFreeInference,
  isFreeTextModel,
  nativeInferenceConfig,
} from '../utils/inference-mode'
import { useUser } from '../hooks/use-user'
import type { PromptShortcut, SessionConfig } from '../types'
import type { ConfigUpdateHandler } from '../utils/credential-policy'

/**
 * ConfigSidebarProps configures ConfigSidebar. onConfigChange stores a
 * partial update of the active session config: it resolves once the update
 * is stored, reporting the credential fields it refused, and rejects when
 * storing failed, which the secret editors show to the user.
 */
export interface ConfigSidebarProps {
  isOpen: boolean
  onClose: () => void
  /** initialFocus 'api-key' opens the API key editor, focused, on open. */
  initialFocus?: 'api-key'
  config: SessionConfig
  onConfigChange: ConfigUpdateHandler
  onClearChats: () => void
  onReset: () => void
  promptShortcuts?: PromptShortcut[]
  onSavePrompt?: (name: string, prompt: string) => void
  onEditPrompt?: (oldName: string, newName: string, newPrompt: string) => void
  onDeletePrompt?: (name: string) => void
  onExportData: () => Promise<unknown>
  onImportData: (data: unknown, mode?: 'merge' | 'download') => Promise<void>

  // Session Management
  sessions?: { id: number; name: string; visible: boolean }[]
  activeSessionId?: number
  onSwitchSession?: (id: number) => void
  onCreateSession?: (name: string) => void
  onDeleteSession?: (id: number) => void
  onRenameSession?: (id: number, name: string) => void
  onUpdateSessionVisibility?: (id: number, visible: boolean) => void
  onDuplicateSession?: (id: number) => void
  onReorderSessions?: (ids: number[]) => void
  onPurgeAllSessions?: () => void
  onExportSession?: (id: number, name: string) => void
}

/**
 * ConfigSidebar provides settings controls for chat configuration.
 */
export function ConfigSidebar({
  isOpen,
  onClose,
  initialFocus,
  config,
  onConfigChange,
  onClearChats,
  onReset,
  promptShortcuts = [],
  onSavePrompt,
  onEditPrompt,
  onDeletePrompt,
  onExportData,
  onImportData,
  sessions = [],
  activeSessionId = 1,
  onSwitchSession,
  onCreateSession,
  onDeleteSession,
  onRenameSession,
  onUpdateSessionVisibility,
  onDuplicateSession,
  onReorderSessions,
  onPurgeAllSessions,
  onExportSession,
}: ConfigSidebarProps) {
  const { user } = useUser(
    inferenceMode(config) === 'invalid' ? '' : config.api_token,
  )
  const isFree = isFreeInference(config)

  /**
   * applyChange stores updates in the background, for controls that apply
   * as soon as they change. A failed write reverts the control (the config
   * hook rolls its state back) and is logged here.
   */
  const applyChange = (updates: Partial<SessionConfig>) => {
    const run = async () => {
      try {
        await onConfigChange(updates)
      } catch (err) {
        console.error(`[ConfigSidebar] saving settings failed: ${String(err)}`)
      }
    }
    void run()
  }

  return (
    <DialogPrimitive.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm" />
        <DialogPrimitive.Content
          className="fixed inset-y-0 right-0 z-50 ml-auto w-full max-w-md overflow-y-auto bg-card text-card-foreground p-4 shadow-lg outline-none"
          aria-label="Settings"
          onEscapeKeyDown={(e) => {
            if (isSecretEditorEvent(e)) e.preventDefault()
          }}
          onOpenAutoFocus={(e) => {
            if (initialFocus !== 'api-key') return
            const apiKeyInput = document.getElementById(API_KEY_INPUT_ID)
            if (apiKeyInput instanceof HTMLInputElement) {
              e.preventDefault()
              apiKeyInput.focus()
            }
          }}
        >
          {/* Header */}
          <div className="mb-4 flex items-center justify-between">
            <DialogPrimitive.Title className="flex items-center gap-2 text-lg font-semibold">
              <Settings className="h-5 w-5" />
              Configuration
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="sm" aria-label="Close settings">
                <X className="h-4 w-4" />
              </Button>
            </DialogPrimitive.Close>
          </div>

          <div className="p-4 space-y-6">
            {/* Session Manager */}
            {onSwitchSession &&
              onCreateSession &&
              onDeleteSession &&
              onRenameSession && (
                <section className="space-y-3 pb-4 border-b border-border">
                  <SessionManager
                    sessions={sessions}
                    activeSessionId={activeSessionId}
                    onSwitchSession={onSwitchSession}
                    onCreateSession={onCreateSession}
                    onDeleteSession={onDeleteSession}
                    onRenameSession={onRenameSession}
                    onUpdateSessionVisibility={onUpdateSessionVisibility}
                    onDuplicateSession={onDuplicateSession}
                    onReorderSessions={onReorderSessions}
                    onExportSession={onExportSession}
                  />
                </section>
              )}

            {/* User Profile */}
            {user && (
              <div className="flex items-center gap-3 rounded-lg border p-3 border-border">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
                  {user.image_url && !user.image_url.includes('openai.com') ? (
                    <img
                      src={user.image_url}
                      alt={user.user_name}
                      width={40}
                      height={40}
                      loading="lazy"
                      className="h-10 w-10 rounded-full"
                    />
                  ) : (
                    <User className="h-6 w-6 text-primary" />
                  )}
                </div>
                <div className="overflow-hidden">
                  <div className="truncate font-medium">{user.user_name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {user.is_free ? 'Free Tier' : 'Pro User'}
                    {user.no_limit_expensive_models && ' • Unlimited'}
                  </div>
                </div>
              </div>
            )}

            {/* API Token */}
            <ApiKeyField
              config={config}
              onConfigChange={onConfigChange}
              defaultEditing={initialFocus === 'api-key'}
            />

            {/* Model Selection */}
            <div className="space-y-2">
              <label className="mb-1 block text-sm font-medium">Models</label>
              <div className="flex flex-col gap-2">
                <ModelSelector
                  label="Chat"
                  categories={[
                    'OpenAI',
                    'Anthropic',
                    'Google',
                    'Deepseek',
                    'Others',
                  ]}
                  allowedModels={user?.allowed_models}
                  showModel={isFree ? isFreeTextModel : undefined}
                  selectedModel={
                    isFree
                      ? nativeInferenceConfig(config).selected_model
                      : config.selected_chat_model || config.selected_model
                  }
                  active={
                    !config.selected_model ||
                    config.selected_model === config.selected_chat_model
                  }
                  onModelChange={(model) =>
                    applyChange({
                      selected_model: model,
                      selected_chat_model: model,
                    })
                  }
                />
                {inferenceMode(config) === 'byok' && (
                  <ModelSelector
                    label="Draw"
                    categories={['Image']}
                    allowedModels={user?.allowed_models}
                    selectedModel={
                      config.selected_draw_model || config.selected_model
                    }
                    active={
                      config.selected_model === config.selected_draw_model
                    }
                    onModelChange={(model) =>
                      applyChange({
                        selected_model: model,
                        selected_draw_model: model,
                      })
                    }
                  />
                )}
              </div>
            </div>

            {/* N Images */}
            {inferenceMode(config) === 'byok' && (
              <div>
                <label
                  htmlFor="cfg-n-images"
                  className="mb-1 flex items-center justify-between text-sm font-medium"
                >
                  <span>N Images</span>
                  <span className="text-muted-foreground">
                    {config.chat_switch.draw_n_images}
                  </span>
                </label>
                <input
                  id="cfg-n-images"
                  type="range"
                  min={1}
                  max={4}
                  step={1}
                  value={config.chat_switch.draw_n_images}
                  aria-valuetext={`${config.chat_switch.draw_n_images} images`}
                  onChange={(e) =>
                    applyChange({
                      chat_switch: {
                        ...config.chat_switch,
                        draw_n_images: parseInt(e.target.value, 10),
                      },
                    })
                  }
                  className="w-full"
                />
              </div>
            )}

            {/* Context Count */}
            <div>
              <label
                htmlFor="cfg-contexts"
                className="mb-1 flex items-center justify-between text-sm font-medium"
              >
                <span>Contexts</span>
                <span className="text-muted-foreground">
                  {config.n_contexts >= 31 ? 'All' : config.n_contexts}
                </span>
              </label>
              <input
                id="cfg-contexts"
                type="range"
                min={1}
                max={31}
                step={1}
                value={config.n_contexts}
                aria-valuetext={
                  config.n_contexts >= 31
                    ? 'All contexts'
                    : `${config.n_contexts} contexts`
                }
                onChange={(e) =>
                  applyChange({ n_contexts: parseInt(e.target.value, 10) })
                }
                className="w-full"
              />
            </div>

            {/* Max Tokens */}
            <div>
              <label
                htmlFor="cfg-max-tokens"
                className="mb-1 flex items-center justify-between text-sm font-medium"
              >
                <span>Max Tokens</span>
                <span className="text-muted-foreground">
                  {config.max_tokens}
                </span>
              </label>
              <input
                id="cfg-max-tokens"
                type="range"
                min={1000}
                max={100000}
                step={1000}
                value={config.max_tokens}
                aria-valuetext={`${config.max_tokens} tokens`}
                onChange={(e) =>
                  applyChange({ max_tokens: parseInt(e.target.value, 10) })
                }
                className="w-full"
              />
            </div>

            {/* Temperature */}
            <div>
              <label
                htmlFor="cfg-temperature"
                className="mb-1 flex items-center justify-between text-sm font-medium"
              >
                <span>Temperature</span>
                <span className="text-muted-foreground">
                  {config.temperature.toFixed(1)}
                </span>
              </label>
              <input
                id="cfg-temperature"
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={config.temperature}
                aria-valuetext={`Temperature ${config.temperature.toFixed(1)}`}
                onChange={(e) =>
                  applyChange({ temperature: parseFloat(e.target.value) })
                }
                className="w-full"
              />
            </div>

            {/* Presence Penalty */}
            <div>
              <label
                htmlFor="cfg-presence-penalty"
                className="mb-1 flex items-center justify-between text-sm font-medium"
              >
                <span>Presence Penalty</span>
                <span className="text-muted-foreground">
                  {config.presence_penalty.toFixed(1)}
                </span>
              </label>
              <input
                id="cfg-presence-penalty"
                type="range"
                min={-2}
                max={2}
                step={0.1}
                value={config.presence_penalty}
                aria-valuetext={`Presence penalty ${config.presence_penalty.toFixed(1)}`}
                onChange={(e) =>
                  applyChange({
                    presence_penalty: parseFloat(e.target.value),
                  })
                }
                className="w-full"
              />
            </div>

            {/* Frequency Penalty */}
            <div>
              <label
                htmlFor="cfg-frequency-penalty"
                className="mb-1 flex items-center justify-between text-sm font-medium"
              >
                <span>Frequency Penalty</span>
                <span className="text-muted-foreground">
                  {config.frequency_penalty.toFixed(1)}
                </span>
              </label>
              <input
                id="cfg-frequency-penalty"
                type="range"
                min={-2}
                max={2}
                step={0.1}
                value={config.frequency_penalty}
                aria-valuetext={`Frequency penalty ${config.frequency_penalty.toFixed(1)}`}
                onChange={(e) =>
                  applyChange({
                    frequency_penalty: parseFloat(e.target.value),
                  })
                }
                className="w-full"
              />
            </div>

            <PromptShortcutManager
              config={config}
              onConfigChange={applyChange}
              promptShortcuts={promptShortcuts}
              onSavePrompt={onSavePrompt}
              onEditPrompt={onEditPrompt}
              onDeletePrompt={onDeletePrompt}
            />

            <div className="h-px bg-border" />

            {/* TODO: Private Dataset feature is temporarily disabled.
                Uncomment to re-enable when ready. */}
            {/* <DatasetManager config={config} /> */}

            <div className="h-px bg-border" />

            {/* MCP Servers */}
            {inferenceMode(config) === 'byok' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium">
                    Enable MCP Support
                  </label>
                  <Switch
                    checked={config.chat_switch.enable_mcp}
                    onCheckedChange={(checked) =>
                      applyChange({
                        chat_switch: {
                          ...config.chat_switch,
                          enable_mcp: checked,
                        },
                      })
                    }
                  />
                </div>

                {config.chat_switch.enable_mcp && (
                  <McpServerManager
                    servers={config.mcp_servers || []}
                    onChange={(servers) =>
                      applyChange({ mcp_servers: servers })
                    }
                  />
                )}
              </div>
            )}

            <div className="h-px bg-border" />

            <DataSyncManager
              config={config}
              onConfigChange={onConfigChange}
              onExportData={onExportData}
              onImportData={onImportData}
            />

            {/* Actions */}
            <div className="flex gap-2 border-t border-border pt-4">
              <ConfirmAction
                action="clear-chat-history"
                onConfirm={onClearChats}
                trigger={
                  <Button
                    variant="destructive"
                    size="sm"
                    className="flex items-center gap-1"
                  >
                    <Trash2 className="h-3 w-3" />
                    Clear Chats
                  </Button>
                }
              />

              <ConfirmDialog
                title="Reset Settings"
                description="Are you sure you want to reset all settings to defaults? This will not delete your chat history."
                onConfirm={onReset}
                trigger={
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex items-center gap-1"
                  >
                    Reset All
                  </Button>
                }
              />

              {onPurgeAllSessions && (
                <ConfirmAction
                  action="purge-all-sessions"
                  onConfirm={onPurgeAllSessions}
                  trigger={
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex items-center gap-1 text-destructive border-destructive/50 hover:bg-destructive/10"
                    >
                      Purge All
                    </Button>
                  }
                />
              )}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
