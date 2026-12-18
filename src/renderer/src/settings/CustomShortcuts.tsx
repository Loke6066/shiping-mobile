import { useState, useEffect, useCallback, createContext, useContext } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { isModifierKey, getShortcutAccelerator } from '@/lib/utils/keyboard'
import { useShortcutsStore, type Shortcut as StoredShortcut } from '@/lib/store/shortcuts'
import { useSettingsStore } from '@/lib/store/settings'

const ShortcutsContext = createContext<{
  recordingAction: string | null
  setRecordingAction: (action: string | null) => void
  /** Actions whose key another app holds */
  failed: Set<string>
}>({
  recordingAction: null,
  setRecordingAction: () => {},
  failed: new Set()
})

/**
 * The actions whose key another app holds, as main finds when it tries them.
 * Asked again whenever a binding changes, a moment later: main applies it first
 */
function useFailedShortcuts(shortcuts: Record<string, StoredShortcut>): Set<string> {
  const [failed, setFailed] = useState<Set<string>>(new Set())
  useEffect(() => {
    const timer = setTimeout(() => {
      void window.api.getShortcuts().then((status) => {
        setFailed(
          new Set(
            Object.values(status)
              .filter((shortcut) => shortcut.status === 'failed')
              .map((shortcut) => shortcut.action)
          )
        )
      })
    }, 100)
    return () => clearTimeout(timer)
  }, [shortcuts])
  return failed
}

export function CustomShortcuts() {
  const { shortcuts, updateShortcut } = useShortcutsStore()
  const { dashscopeApiKey } = useSettingsStore()
  const [recordingAction, setRecordingAction] = useState<string | null>(null)
  const failed = useFailedShortcuts(shortcuts)

  const onShortcutChange = useCallback(
    (action: string, key: string) => {
      const newShortcut = { ...shortcuts[action], key }
      updateShortcut(action, newShortcut)
      window.api.updateShortcuts([newShortcut])
    },
    [shortcuts, updateShortcut]
  )

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!recordingAction) return

      e.preventDefault()

      if (isModifierKey(e.code)) return
      const accelerator = getShortcutAccelerator(e)
      // User press escape to cancel recording.
      if (e.code === 'Escape' && !accelerator) {
        setRecordingAction(null)
      }
      // A bare Backspace / Delete leaves the action without a key
      if ((e.code === 'Backspace' || e.code === 'Delete') && !accelerator) {
        onShortcutChange(recordingAction, '')
        setRecordingAction(null)
      }
      if (!accelerator) return
      onShortcutChange(recordingAction, accelerator)
      setRecordingAction(null)
    },
    [recordingAction, onShortcutChange]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [handleKeyDown])

  // Main lets go of every key while one is recorded: a held key never reaches this page
  const recording = recordingAction !== null
  useEffect(() => {
    if (!recording) return
    void window.api.setShortcutRecording(true)
    return () => {
      void window.api.setShortcutRecording(false)
    }
  }, [recording])

  return (
    <ShortcutsContext.Provider value={{ recordingAction, setRecordingAction, failed }}>
      <div className="space-y-4">
        {/* Window Management */}
        <div className="space-y-2">
          <h3 className="text-sm text-gray-500">Window Management</h3>
          <Shortcut label="Hide / Show Window" shortcut="hideOrShowMainWindow" />
          <Shortcut
            label="Switch Mode"
            description="Switch between Screenshot Mode and Live Mode"
            shortcut="switchMode"
          />
          <Shortcut
            label="Mini Bar"
            description="Collapse to compact floating bar (view answers on phone); press again to expand"
            shortcut="toggleMiniBar"
          />
          <Shortcut
            label="Webcam Top-Center Dock"
            description="Snap to narrow 560x280 overlay right under the webcam lens for eye contact"
            shortcut="toggleWebcamOverlay"
          />
          <Shortcut
            label="Click-through"
            description="Let mouse clicks pass through the window to apps behind it"
            shortcut="ignoreOrEnableMouse"
          />
          <Shortcut
            label="Increase Opacity"
            description="Increase window opacity by 5%"
            shortcut="increaseOpacity"
          />
          <Shortcut
            label="Decrease Opacity"
            description="Decrease window opacity by 5%"
            shortcut="decreaseOpacity"
          />
        </div>

        {/* Screenshot mode */}
        <div className="space-y-2">
          <h3 className="text-sm text-gray-500">Screenshot Mode</h3>
          <Shortcut
            label="Capture Screen"
            description="Capture screenshot and generate solution (starts a new conversation)"
            shortcut="takeScreenshot"
          />
          <Shortcut
            label="Snip Region"
            description="Drag to capture a one-time region and solve (does not change saved region)"
            shortcut="snipScreenshot"
          />
          <Shortcut
            label="Append Screenshot"
            description="Append another screenshot to the current conversation"
            shortcut="appendScreenshot"
          />
          <Shortcut
            label="Snip & Append"
            description="Drag a one-time region to append to the current conversation"
            shortcut="snipAppendScreenshot"
          />
          <Shortcut
            label="Set Capture Region"
            description="Drag to set the persistent capture region (Enter to confirm, Esc to cancel)"
            shortcut="pickCaptureRegion"
          />
        </div>

        {/* Conversation mode */}
        <div className="space-y-2">
          <h3 className="text-sm text-gray-500">Live Mode</h3>
          <Shortcut
            label="Get Hint"
            description="Generate a hint immediately, or rewrite the latest hint if nothing new was said"
            shortcut="generateHint"
          />
          <Shortcut
            label="Toggle Auto / Manual"
            description="Auto: hint after each sentence; Manual: hint only on shortcut"
            shortcut="toggleHintMode"
          />
          <Shortcut
            label="Lock / Freeze Answer View"
            description="Freeze the current answer on screen while newer hints queue quietly in the background"
            shortcut="toggleReadingLock"
          />
          <Shortcut
            label="Teleprompter Next Line"
            description="Dim the current top line and advance focus in Teleprompter mode"
            shortcut="advanceTeleprompter"
          />
        </div>

        {/* Both modes */}
        <div className="space-y-2">
          <h3 className="text-sm text-gray-500">Shared (Active Mode)</h3>
          <Shortcut
            label="Stop Generation"
            description="Stop the active AI stream"
            shortcut="stopSolutionStream"
          />
          <Shortcut
            label="Previous AI Profile"
            description="Switch current mode to the previous saved AI profile"
            shortcut="previousApiProfile"
          />
          <Shortcut
            label="Next AI Profile"
            description="Switch current mode to the next saved AI profile"
            shortcut="nextApiProfile"
          />
          <Shortcut
            label="Cycle Prompt Scene"
            description="Switch to the next prompt scene for the current mode (applies on next request)"
            shortcut="cycleScene"
          />
          <Shortcut
            label="Voice Listening"
            description="Screenshot: toggle transcription; Live: start/stop listening"
            shortcut="toggleTranscription"
            disabled={!dashscopeApiKey}
          />
          <Shortcut
            label="Clear Transcript"
            description="Screenshot: clear pending transcript; Live: clear conversation & hints"
            shortcut="clearTranscription"
            disabled={!dashscopeApiKey}
          />
        </div>

        {/* Navigation */}
        <div className="space-y-2">
          <h3 className="text-sm text-gray-500">Navigation</h3>
          <Shortcut label="Page Up" shortcut="pageUp" />
          <Shortcut label="Page Down" shortcut="pageDown" />
        </div>

        {/* Window Movement */}
        <div className="space-y-2">
          <h3 className="text-sm text-gray-500">Window Movement</h3>
          <Shortcut label="Move Window Up" shortcut="moveMainWindowUp" />
          <Shortcut label="Move Window Down" shortcut="moveMainWindowDown" />
          <Shortcut label="Move Window Left" shortcut="moveMainWindowLeft" />
          <Shortcut label="Move Window Right" shortcut="moveMainWindowRight" />
        </div>
      </div>
    </ShortcutsContext.Provider>
  )
}

function Shortcut({
  label,
  description,
  shortcut: shortcutAction,
  disabled
}: {
  label: string
  description?: string
  shortcut: string
  disabled?: boolean
}) {
  const { shortcuts } = useShortcutsStore()
  const { recordingAction, setRecordingAction, failed } = useContext(ShortcutsContext)
  const shortcut = shortcuts[shortcutAction]
  const isRecording = recordingAction === shortcutAction

  return shortcut ? (
    <div
      className={`flex items-center justify-between${disabled ? ' opacity-40 pointer-events-none' : ''}`}
    >
      <div className="flex gap-2 items-center">
        <label className="text-sm font-medium">{label}</label>
        {description && <p className="text-xs font-light">{description}</p>}
      </div>
      <span
        className="flex shrink-0 items-center gap-2 cursor-pointer"
        onClick={() => setRecordingAction(isRecording ? null : shortcutAction)}
      >
        {!isRecording && failed.has(shortcutAction) && (
          <span className="text-xs text-red-500">In use by another app</span>
        )}
        {isRecording ? (
          <span className="font-mono text-sm align-middle rounded-md pl-2 pr-1 py-1 transition-colors bg-gray-200 animate-pulse">
            Press keys, Backspace to clear, Esc to cancel
          </span>
        ) : (
          <ShortcutRenderer shortcut={shortcut.key} />
        )}
      </span>
    </div>
  ) : null
}

export function ResetDefaultShortcuts() {
  const { shortcuts, resetShortcuts } = useShortcutsStore()
  return (
    <Button
      variant="outline"
      size="sm"
      className="ml-auto"
      onClick={async () => {
        await window.api.updateShortcuts(
          Object.values(shortcuts)
            .filter(({ key, defaultKey }) => key !== defaultKey)
            .map((shortcut) => ({
              ...shortcut,
              key: shortcut.defaultKey
            }))
        )
        resetShortcuts()
        toast.success('Reset shortcuts to defaults')
      }}
    >
      Reset Defaults
    </Button>
  )
}
