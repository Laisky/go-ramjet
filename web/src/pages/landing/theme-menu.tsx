import * as Menu from '@radix-ui/react-dropdown-menu'
import { Check, Monitor, Moon, Sun } from 'lucide-react'
import type { ThemeMode } from './theme'

const options = [
  { value: 'system', label: 'System', Icon: Monitor },
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
] as const

/** LandingThemeMenu shows only the current icon and exposes the three modes in an accessible radio menu. */
export function LandingThemeMenu({
  mode,
  onChange,
}: {
  mode: ThemeMode
  onChange: (mode: ThemeMode) => void
}) {
  const current = options.find((option) => option.value === mode) ?? options[0]
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>
        <button
          className="landing-theme"
          aria-label={'Theme: ' + current.label}
          title={'Theme: ' + current.label}
        >
          <current.Icon size={19} aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Menu.Content
        className="landing-theme-menu"
        align="end"
        sideOffset={8}
        aria-label="Theme"
      >
        <Menu.RadioGroup
          value={mode}
          onValueChange={(value) => onChange(value as ThemeMode)}
        >
          {options.map(({ value, label, Icon }) => (
            <Menu.RadioItem
              className="landing-theme-item"
              key={value}
              value={value}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{label}</span>
              <Menu.ItemIndicator>
                <Check size={15} aria-hidden="true" />
              </Menu.ItemIndicator>
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </Menu.Content>
    </Menu.Root>
  )
}
