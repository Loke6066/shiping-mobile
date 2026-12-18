import { Palette, Shield, TriangleAlert } from 'lucide-react'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore, OPACITY_MIN, OPACITY_MAX, OPACITY_STEP } from '@/lib/store/settings'
import { useAppStore } from '@/lib/store/app'
import type { Theme } from '@/lib/theme'
import { isMac } from '@/lib/utils/env'
import { Field, SettingsCard } from '../components'
import { ToolbarButtonsField } from '../ToolbarButtonsField'

const trayIconLabel = isMac ? 'Hide Menu Bar Icon' : 'Hide Tray Icon'
const trayIconPlace = isMac ? 'menu bar' : 'system tray'

/** What still quits the app once the title bar's ✕ is hidden, on this platform with these settings */
function quitWaysNote(hideTrayIcon: boolean, hideDockIcon: boolean): string {
  const ways = [
    !hideTrayIcon && `right-click the ${trayIconPlace} icon → Quit`,
    isMac && !hideDockIcon && 'right-click the Dock icon → Quit',
    `focus the window and press ${isMac ? 'Cmd+Q' : 'Alt+F4'}`
  ].filter(Boolean)
  const last = ways.pop()
  const list = ways.length > 0 ? `${ways.join(', ')}, or ${last}` : last
  return `Hides the ✕ button in the title bar to prevent accidental closes. You can still quit via: ${list}`
}

export function AppearanceSection() {
  const {
    theme,
    opacity,
    resizable,
    showOverlayToolbar,
    hideShortcutHints,
    hideHeaderHelp,
    hideHeaderQuit,
    toolbarHoverDelay,
    stealthEnabled,
    hideDockIcon,
    hideTrayIcon,
    updateSetting
  } = useSettingsStore()
  const { ignoreMouse } = useAppStore()

  return (
    <>
      <SettingsCard Icon={Palette} title="Appearance">
        <div className="space-y-4">
          <Field
            label="Theme"
            note="Choose Light for white backgrounds so the overlay blends in subtly"
          >
            <Select value={theme} onValueChange={(val) => updateSetting('theme', val as Theme)}>
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="dark">Dark (Default)</SelectItem>
                <SelectItem value="light">Light (Dark text on white)</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field label="Window Opacity" note="Drag to preview live, or adjust with shortcuts">
            <div className="w-60 shrink-0 flex items-center gap-2">
              <span className="text-xs whitespace-nowrap">Clear</span>
              <Slider
                min={OPACITY_MIN}
                max={OPACITY_MAX}
                step={OPACITY_STEP}
                value={[opacity]}
                onValueChange={(value) => {
                  updateSetting('opacity', value[0])
                  document.body.style.opacity = value[0].toString()
                }}
              />
              <span className="text-xs whitespace-nowrap">Solid</span>
            </div>
          </Field>

          <Field
            label="Resizable Main Window"
            note="Turn off to disable resize handles along the window edges"
          >
            <Switch
              className="scale-y-90"
              checked={resizable}
              onCheckedChange={(checked) => updateSetting('resizable', checked)}
            />
          </Field>

          <Field
            label="Hide Shortcut Hints"
            note="Hides shortcut reminders at the bottom of the main window"
          >
            <Switch
              className="scale-y-90"
              checked={hideShortcutHints}
              onCheckedChange={(checked) => updateSetting('hideShortcutHints', checked)}
            />
          </Field>

          <Field
            label="Hide Help Button"
            note="Hides the Help button in the title bar; still accessible from Settings"
          >
            <Switch
              className="scale-y-90"
              checked={hideHeaderHelp}
              onCheckedChange={(checked) => updateSetting('hideHeaderHelp', checked)}
            />
          </Field>

          <Field label="Hide Quit Button" note={quitWaysNote(hideTrayIcon, hideDockIcon)}>
            <Switch
              className="scale-y-90"
              checked={hideHeaderQuit}
              onCheckedChange={(checked) => updateSetting('hideHeaderQuit', checked)}
            />
          </Field>

          <Field
            label="Click-through"
            note="Lets mouse clicks pass through the window to applications underneath"
          >
            <Switch
              className="scale-y-90"
              checked={ignoreMouse}
              onCheckedChange={(checked) => {
                void window.api.setIgnoreMouse(checked)
              }}
            />
          </Field>

          <Field
            label="Overlay Toolbar"
            note="Floating action bar above the main window that never steals focus"
          >
            <Switch
              className="scale-y-90"
              checked={showOverlayToolbar}
              onCheckedChange={(checked) => updateSetting('showOverlayToolbar', checked)}
            />
          </Field>

          {showOverlayToolbar && (
            <Field
              className="pl-4 border-l-2 border-gray-400/70"
              label="Hover Trigger"
              note="Trigger toolbar buttons automatically after hovering for the chosen duration"
            >
              <Select
                value={String(toolbarHoverDelay)}
                onValueChange={(val) => updateSetting('toolbarHoverDelay', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">Off (Click only)</SelectItem>
                  <SelectItem value="500">Hover 0.5s</SelectItem>
                  <SelectItem value="1000">Hover 1s</SelectItem>
                  <SelectItem value="2000">Hover 2s</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          )}

          {showOverlayToolbar && (
            <div className="pl-4 border-l-2 border-gray-400/70">
              <ToolbarButtonsField />
            </div>
          )}
        </div>
      </SettingsCard>

      <SettingsCard Icon={Shield} title="Privacy">
        <div className="flex flex-col gap-5">
          <Field
            label="Stealth Mode"
            note="Enabled by default to keep app windows out of screenshots and screen sharing; takes effect immediately"
            noteLayout="stacked"
          >
            <Switch
              aria-label="Stealth Mode"
              checked={stealthEnabled}
              onCheckedChange={(checked) => updateSetting('stealthEnabled', checked)}
            />
          </Field>
          {stealthEnabled && (
            <p className="-mt-2 flex items-start gap-2 rounded-lg border border-amber-600/40 bg-amber-100/80 px-3 py-2 text-xs leading-relaxed text-amber-900">
              <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>
                Stealth Mode relies on OS and meeting software behavior and is not guaranteed in all
                environments.{' '}
                <strong className="font-semibold">
                  Always test it in your actual screen-sharing setup beforehand
                </strong>{' '}
                (see Help → FAQ).
              </span>
            </p>
          )}
          {isMac && (
            <Field
              label="Hide Dock Icon"
              note="Hides the app from the macOS Dock and Cmd+Tab switcher; summon via shortcut or menu bar icon"
              noteLayout="stacked"
            >
              <Switch
                aria-label="Hide Dock Icon"
                checked={hideDockIcon}
                onCheckedChange={(checked) => updateSetting('hideDockIcon', checked)}
              />
            </Field>
          )}
          <Field
            label={trayIconLabel}
            note={`Click the ${trayIconPlace} icon to snip a region; right-click to show/hide, open Settings, or quit`}
            noteLayout="stacked"
          >
            <Switch
              aria-label={trayIconLabel}
              checked={hideTrayIcon}
              onCheckedChange={(checked) => updateSetting('hideTrayIcon', checked)}
            />
          </Field>
          <p className="text-xs font-light leading-relaxed">
            Images and audio are sent directly to your configured AI or speech recognition provider
            only — never to any Shiping server.
          </p>
        </div>
      </SettingsCard>
    </>
  )
}
