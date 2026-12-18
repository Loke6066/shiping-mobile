import {
  ArrowDown,
  ArrowLeftRight,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  ChevronDown,
  ChevronUp,
  CircleStop,
  Crop,
  Eraser,
  ImagePlus,
  Layers,
  Lightbulb,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MousePointer2,
  SquareDashedMousePointer,
  SquarePlus,
  Sun,
  SunDim,
  Zap,
  type LucideIcon
} from 'lucide-react'
import type { AppMode } from './store/settings'
import {
  MINI_BAR_LAYOUT,
  TOOLBAR_LAYOUT,
  toolbarActions,
  type ToolbarActionName,
  type ToolbarButtons
} from '../../../shared/toolbar'

export type { ToolbarActionName, ToolbarButtons }

export type ToolbarAction = {
  /** Also the shortcut action name, so the same key binding can be shown in help */
  action: ToolbarActionName
  Icon: LucideIcon
  label: string
  /** Shown until the user says otherwise */
  defaultOn: boolean
}

/** A label per mode where the same action means something else in each */
const DISPLAY: Record<
  ToolbarActionName,
  { Icon: LucideIcon; label: string | Record<AppMode, string> }
> = {
  takeScreenshot: { Icon: Camera, label: 'Capture Screen (New Conversation)' },
  snipScreenshot: { Icon: SquareDashedMousePointer, label: 'Snip Region (One-time)' },
  appendScreenshot: { Icon: ImagePlus, label: 'Append Screenshot' },
  snipAppendScreenshot: { Icon: SquarePlus, label: 'Snip & Append Screenshot' },
  pickCaptureRegion: { Icon: Crop, label: 'Set Capture Region' },
  stopSolutionStream: {
    Icon: CircleStop,
    label: { screenshot: 'Stop Generation', conversation: 'Stop Hints' }
  },
  ignoreOrEnableMouse: { Icon: MousePointer2, label: 'Toggle Click-through' },
  pageUp: { Icon: ChevronUp, label: 'Page Up' },
  pageDown: { Icon: ChevronDown, label: 'Page Down' },
  moveMainWindowUp: { Icon: ArrowUp, label: 'Move Window Up' },
  moveMainWindowLeft: { Icon: ArrowLeft, label: 'Move Window Left' },
  moveMainWindowDown: { Icon: ArrowDown, label: 'Move Window Down' },
  moveMainWindowRight: { Icon: ArrowRight, label: 'Move Window Right' },
  increaseOpacity: { Icon: Sun, label: 'Increase Opacity' },
  decreaseOpacity: { Icon: SunDim, label: 'Decrease Opacity' },
  toggleTranscription: {
    Icon: Mic,
    label: { screenshot: 'Start / Stop Voice Transcription', conversation: 'Start / Stop Listening' }
  },
  clearTranscription: { Icon: Eraser, label: 'Clear Transcript (Not Sent to AI)' },
  cycleScene: { Icon: Layers, label: 'Next Prompt Scene' },
  generateHint: { Icon: Lightbulb, label: 'Generate Hint Now (or Rewrite Latest)' },
  toggleHintMode: { Icon: Zap, label: 'Toggle Auto / Manual Hints' },
  switchMode: {
    Icon: ArrowLeftRight,
    label: { screenshot: 'Switch to Live Mode', conversation: 'Switch to Screenshot Mode' }
  },
  toggleMiniBar: {
    Icon: Minimize2,
    label: {
      screenshot: 'Collapse to Mini Bar (View Answers on Phone)',
      conversation: 'Collapse to Mini Bar (View Hints on Phone)'
    }
  }
}

function buildActions(mode: AppMode): ToolbarAction[] {
  return TOOLBAR_LAYOUT[mode].map(({ action, defaultOn }) => {
    const { Icon, label } = DISPLAY[action]
    return { action, Icon, label: typeof label === 'string' ? label : label[mode], defaultOn }
  })
}

/**
 * Every button a mode's toolbar can show, in display order (the list itself
 * lives in `shared/toolbar.ts`, where main reads it too). Drives the toolbar,
 * its settings and its help page section, so they never drift apart.
 */
export const TOOLBAR_ACTIONS: Record<AppMode, ToolbarAction[]> = {
  screenshot: buildActions('screenshot'),
  conversation: buildActions('conversation')
}

/** The buttons a mode's toolbar shows with the user's choice applied, in order */
export function shownToolbarActions(
  mode: AppMode,
  buttons: Partial<ToolbarButtons> | undefined
): ToolbarAction[] {
  const shown = new Set(toolbarActions(mode, buttons))
  return TOOLBAR_ACTIONS[mode].filter(({ action }) => shown.has(action))
}

/** Where the 极简悬浮条 says more than the toolbar's button does */
const MINI_BAR_DISPLAY: Partial<Record<ToolbarActionName, { Icon?: LucideIcon; label: string }>> = {
  pageUp: { label: 'Page Up (Syncs Phone)' },
  pageDown: { label: 'Page Down (Syncs Phone)' },
  toggleTranscription: { label: 'Start / Stop Listening (Dot = Listening, Slash = Stopped)' },
  toggleMiniBar: { Icon: Maximize2, label: 'Expand Full Window' }
}

function buildMiniBarActions(mode: AppMode): ToolbarAction[] {
  return MINI_BAR_LAYOUT[mode].map((action) => {
    const { Icon, label } = DISPLAY[action]
    const own = MINI_BAR_DISPLAY[action]
    return {
      action,
      Icon: own?.Icon ?? Icon,
      label: own?.label ?? (typeof label === 'string' ? label : label[mode]),
      defaultOn: true
    }
  })
}

/**
 * The 极简悬浮条's buttons per mode, after its drag grip (the list itself is
 * `MINI_BAR_LAYOUT` in `shared/toolbar.ts`, where main checks its clicks).
 * Paging pages the phones too, for when an exam app swallows the shortcuts:
 * hover dwell then pages without a click.
 */
export const MINI_BAR_ACTIONS: Record<AppMode, ToolbarAction[]> = {
  screenshot: buildMiniBarActions('screenshot'),
  conversation: buildMiniBarActions('conversation')
}

/**
 * The microphone button of the toolbar and the 极简悬浮条. Kept quiet on
 * purpose, to be read by the user and not catch anyone else's eye: a slash
 * while not listening, a small dot while listening, a dim red dot when
 * recognition ended on an error. No colour fills, no animation (main.css)
 */
export function micButton(
  listening: boolean,
  failed: boolean
): { Icon: LucideIcon; className: string } {
  if (listening) return { Icon: Mic, className: 'mic-listening' }
  return { Icon: MicOff, className: failed ? 'mic-off mic-failed' : 'mic-off' }
}
