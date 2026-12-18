import { useEffect, useState } from 'react'
import { Camera, ImagePlus, Pointer, PointerOff, OctagonX, MessageCircle } from 'lucide-react'
import { useSolutionStore } from '@/lib/store/solution'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import { useAppStore } from '@/lib/store/app'
import { useSettingsStore } from '@/lib/store/settings'
import { isMobileStandalone } from '@/lib/utils/env'
import { formatDuration } from '@/lib/utils/duration'
import { useElapsed } from '@/lib/use-elapsed'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { Button } from '@/components/ui/button'
import { AutoScrollControl } from '@/components/AutoScrollControl'
import { Dialog, DialogTitle, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'

/** Whether the window is up for 框选识别's answer and holds the keyboard; main says when it ends */
function useSnipSession(): boolean {
  const [active, setActive] = useState(false)
  useEffect(() => {
    window.api.onSnipSession(setActive)
    return () => window.api.removeSnipSessionListener()
  }, [])
  return active
}

export function AppStatusBar() {
  const {
    isLoading: isReceivingSolution,
    setIsLoading,
    screenshotData,
    solutionChunks,
    setDurationMs
  } = useSolutionStore()
  const { ignoreMouse } = useAppStore()
  const { shortcuts } = useShortcutsStore()
  const hideShortcutHints = useSettingsStore((state) => state.hideShortcutHints)
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [questionInput, setQuestionInput] = useState('')
  const elapsed = useElapsed()
  const snipSession = useSnipSession()
  const hasActiveConversation = screenshotData && solutionChunks.length > 0
  // Esc 隐藏窗口 is a hint after 新开对话, and Esc works exactly while it is shown: not
  // while the answer streams, nor with the hints hidden, nor with the follow-up
  // dialog open (Esc closes that instead)
  const canDismiss =
    snipSession && !!hasActiveConversation && !isReceivingSolution && !hideShortcutHints
  // Come here by 框选识别, the next part is likelier framed too; unless that key was cleared
  const append =
    snipSession && shortcuts.snipAppendScreenshot?.key
      ? { key: shortcuts.snipAppendScreenshot.key, label: 'Snip & Append' }
      : { key: shortcuts.appendScreenshot.key, label: 'Append' }

  useEffect(() => {
    if (!canDismiss || isDialogOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
      e.preventDefault()
      void window.api.hideMainWindow()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canDismiss, isDialogOpen])

  useEffect(() => {
    // Main measures the request and reports once, so nothing ticks here
    window.api.onSolutionDuration((ms) => setDurationMs(ms))
    return () => {
      window.api.removeSolutionDurationListener()
    }
  }, [setDurationMs])

  const handleStop = () => {
    setIsLoading(false)
    void window.api.stopSolutionStream()
  }

  const handleFollowUpClick = () => {
    setIsDialogOpen(true)
  }

  const handleDialogClose = () => {
    setIsDialogOpen(false)
    setQuestionInput('')
  }

  const handleSubmitQuestion = async () => {
    if (!questionInput.trim()) return

    setIsLoading(true)
    setIsDialogOpen(false)
    const question = questionInput.trim()
    setQuestionInput('')

    try {
      const result = await window.api.sendFollowUpQuestion(question)
      // Rejected before streaming (e.g. no API key), so no event will end the spinner
      if (!result?.success) setIsLoading(false)
    } catch (error) {
      console.error('Error sending follow-up question:', error)
      setIsLoading(false)
    }
  }

  return (
    <div className="absolute bottom-0 flex items-center justify-between w-full text-app-status-fg bg-app-status px-4 pb-1">
      <div>
        {isReceivingSolution ? (
          <div className="flex items-center space-x-2">
            <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-r-2 border-[currentColor]"></div>
            <span className="text-sm">Generating...</span>
            {elapsed !== null && (
              <span className="text-sm tabular-nums opacity-70">{formatDuration(elapsed)}</span>
            )}
            <div className="fixed bottom-4 left-1/2 -translate-x-1/2 flex justify-center z-50 pointer-events-none">
              <Button
                variant="secondary"
                className="h-8 px-4 text-base shadow-lg pointer-events-auto"
                onClick={handleStop}
              >
                <OctagonX className="w-4 h-4" />
                Stop
                <ShortcutRenderer
                  shortcut={shortcuts.stopSolutionStream.key}
                  className="inline-block border bg-transparent py-0 px-1"
                />
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center space-x-2 pointer-events-none opacity-50 text-sm gap-1">
            {/* Next to Generating the number reads as elapsed time; on its own it needs a label */}
            {elapsed !== null && (
              <span className="tabular-nums">Time {formatDuration(elapsed)}</span>
            )}
            {hasActiveConversation && !hideShortcutHints && (
              <>
                <span>
                  <ShortcutRenderer
                    shortcut={append.key}
                    className="inline-block scale-75 text-xs border border-current bg-transparent py-0 px-1 ml-1"
                  />
                  {append.label}
                </span>
                <span>
                  <ShortcutRenderer
                    shortcut={shortcuts.takeScreenshot.key}
                    className="inline-block scale-75 text-xs border border-current bg-transparent py-0 px-1"
                  />
                  New
                </span>
                {canDismiss && (
                  <span>
                    <ShortcutRenderer
                      shortcut="Esc"
                      className="inline-block scale-75 text-xs border border-current bg-transparent py-0 px-1"
                    />
                    Hide
                  </span>
                )}
              </>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center space-x-2 select-none">
        {isMobileStandalone && !isReceivingSolution && (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void window.api.triggerAction('takeScreenshot')}
              className="h-7 px-2 text-xs"
            >
              <Camera className="w-3.5 h-3.5 mr-1" />
              New
            </Button>
            {hasActiveConversation && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void window.api.triggerAction('appendScreenshot')}
                className="h-7 px-2 text-xs"
              >
                <ImagePlus className="w-3.5 h-3.5 mr-1" />
                Append
              </Button>
            )}
          </>
        )}
        <AutoScrollControl />
        {/* Follow-up Question Button */}
        {hasActiveConversation && !isReceivingSolution && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleFollowUpClick}
            className="h-7 px-3 text-xs"
            disabled={isReceivingSolution}
          >
            <MessageCircle className="w-4 h-4 mr-1" />
            Follow-up
          </Button>
        )}
        {/* Mouse Status Indicator */}
        {!isMobileStandalone && (
          <div className="flex items-center">
            {ignoreMouse ? (
              <>
                <PointerOff className="w-4 h-4 mr-2" />
                <span className="text-xs">
                  Disable Click-through
                  <ShortcutRenderer
                    shortcut={shortcuts.ignoreOrEnableMouse.key}
                    className="inline-block scale-75 text-xs border border-current bg-transparent py-0 px-1"
                  />
                </span>
              </>
            ) : (
              <Pointer className="w-4 h-4" />
            )}
          </div>
        )}
      </div>

      {/* Follow-up Question Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogTitle className="sr-only">Follow-up Question</DialogTitle>
        <DialogContent>
          <div className="py-4">
            <Textarea
              placeholder="Ask a follow-up question (Enter to send, Shift+Enter for new line)"
              value={questionInput}
              className="min-h-24"
              onChange={(e) => setQuestionInput(e.target.value)}
              autoFocus
              onKeyDown={(e) => {
                // As in the snip question box; the Enter that commits an input method's text is its own
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                e.preventDefault()
                handleSubmitQuestion()
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={handleDialogClose}>
              Cancel
            </Button>
            <Button onClick={handleSubmitQuestion} disabled={!questionInput.trim()}>
              Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
