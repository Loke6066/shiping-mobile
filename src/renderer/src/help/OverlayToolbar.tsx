import { PanelTop } from 'lucide-react'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import { MINI_BAR_ACTIONS, TOOLBAR_ACTIONS, type ToolbarAction } from '@/lib/toolbar-actions'
import { MODE_NAMES } from '@/lib/use-mode-page'
import { HelpSection } from './components'

export function OverlayToolbarHelp() {
  return (
    <HelpSection
      Icon={PanelTop}
      title="Overlay Toolbar"
      description="Operate with mouse clicks instead of shortcuts"
    >
      <p className="text-gray-700">
        The toolbar floats above the main window, follows its position and visibility, matches its
        opacity, and shares Stealth Mode protection. Useful when shortcuts conflict with other
        software or you prefer mouse input.
      </p>
      {(['screenshot', 'conversation'] as const).map((mode) => (
        <ToolbarActions key={mode} title={MODE_NAMES[mode]} actions={TOOLBAR_ACTIONS[mode]} />
      ))}
      <ul className="space-y-1 text-sm text-gray-700 list-disc list-inside">
        <li>Clicking buttons does not steal window focus from your active application.</li>
        <li>Even with Click-through enabled on the main window, the toolbar remains clickable.</li>
        <li>Buttons adapt to the active mode; customize them in Settings → Appearance & Privacy.</li>
        <li>
          Optional Hover Trigger lets you activate buttons by dwelling with the cursor without
          clicking.
        </li>
      </ul>
      {(['screenshot', 'conversation'] as const).map((mode) => (
        <ToolbarActions
          key={mode}
          title={`Mini Bar · ${MODE_NAMES[mode]}`}
          actions={MINI_BAR_ACTIONS[mode]}
        />
      ))}
      <ul className="space-y-1 text-sm text-gray-700 list-disc list-inside">
        <li>
          Pairs with Mobile Sync: view answers on your phone while leaving only a compact bar on
          screen.
        </li>
        <li>
          Microphone icon shows a slash when idle, a small dot when listening, and a dim red dot if
          transcription stopped due to an error.
        </li>
        <li>Drag the left grip to reposition the mini bar.</li>
      </ul>
    </HelpSection>
  )
}

function ToolbarActions({ title, actions }: { title: string; actions: ToolbarAction[] }) {
  const { shortcuts } = useShortcutsStore()

  return (
    <div className="space-y-2">
      <h3 className="text-sm text-gray-500">{title}</h3>
      <div className="overlay-toolbar w-fit">
        {actions
          .filter(({ defaultOn }) => defaultOn)
          .map(({ action, Icon }) => (
            <div key={action} className="flex size-7 items-center justify-center">
              <Icon className="size-4" />
            </div>
          ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {actions.map(({ action, Icon, label, defaultOn }) => (
          <div
            key={action}
            className="flex items-center gap-2 rounded border border-gray-400 px-2 py-1"
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span className="text-sm">{label}</span>
            {!defaultOn && <span className="text-xs text-gray-500">Hidden by default</span>}
            {shortcuts[action] && (
              <ShortcutRenderer shortcut={shortcuts[action].key} className="ml-auto select-none" />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
