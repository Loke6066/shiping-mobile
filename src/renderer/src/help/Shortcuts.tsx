import { Keyboard } from 'lucide-react'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { HelpSection } from './components'

export function Shortcuts() {
  return (
    <HelpSection
      Icon={Keyboard}
      title="Keyboard Shortcuts"
      description="Global shortcuts are the fastest way to control the app and can be customized in Settings."
    >
      <ShortcutItemGroup category="Window Management" />
      <ShortcutItemGroup category="Screenshot" />
      <ShortcutItemGroup category="Conversation" />
      <ShortcutItemGroup category="AI" />
      <ShortcutItemGroup category="Navigation" />
      <ShortcutItemGroup category="Window Movement" />
    </HelpSection>
  )
}

function ShortcutItemGroup({ category }: { category: string }) {
  const { shortcuts } = useShortcutsStore()
  return (
    <div className="space-y-2">
      <h3 className="text-sm text-gray-500">{getCategoryName(category)}</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {Object.values(shortcuts)
          .filter((shortcut) => shortcut.category === category)
          .map((shortcut, index) => (
            <ShortcutItem key={index} action={shortcut.action} shortcutKey={shortcut.key} />
          ))}
      </div>
    </div>
  )
}

function ShortcutItem({ action, shortcutKey }: { action: string; shortcutKey: string }) {
  return (
    <div className="flex items-center justify-between rounded border border-gray-400 px-2 py-1">
      <span className="text-sm">{getShortcutDescription(action)}</span>
      <ShortcutRenderer shortcut={shortcutKey} className="select-none" />
    </div>
  )
}

const getCategoryName = (category: string) => {
  const categoryMap: Record<string, string> = {
    'Window Management': 'Window Management',
    Screenshot: 'Screenshot Mode',
    Conversation: 'Live Mode',
    AI: 'Shared (Active Mode)',
    Navigation: 'Navigation',
    'Window Movement': 'Window Movement'
  }
  return categoryMap[category] || category
}

const getShortcutDescription = (action: string) => {
  const descriptionMap: Record<string, string> = {
    hideOrShowMainWindow: 'Hide / Show Window',
    switchMode: 'Switch Screenshot / Live Mode',
    toggleMiniBar: 'Collapse to Mini Bar / Expand Window',
    ignoreOrEnableMouse: 'Toggle Click-through',
    increaseOpacity: 'Increase Opacity',
    decreaseOpacity: 'Decrease Opacity',
    takeScreenshot: 'Capture Screen & Solve (New Conversation)',
    snipScreenshot: 'Snip Region & Solve (One-time)',
    appendScreenshot: 'Append Screenshot',
    snipAppendScreenshot: 'Snip Region & Append (One-time)',
    pickCaptureRegion: 'Set Capture Region',
    generateHint: 'Generate Hint Now (or Rewrite)',
    toggleHintMode: 'Toggle Auto / Manual Hints',
    stopSolutionStream: 'Stop Generation',
    previousApiProfile: 'Previous AI Profile',
    nextApiProfile: 'Next AI Profile',
    cycleScene: 'Next Prompt Scene',
    toggleTranscription: 'Start / Stop Voice Listening',
    clearTranscription: 'Clear Transcript / Conversation',
    pageUp: 'Page Up',
    pageDown: 'Page Down',
    moveMainWindowUp: 'Move Window Up',
    moveMainWindowDown: 'Move Window Down',
    moveMainWindowLeft: 'Move Window Left',
    moveMainWindowRight: 'Move Window Right'
  }
  return descriptionMap[action] || action
}
