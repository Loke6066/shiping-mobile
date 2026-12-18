import { useEffect, useRef, useState } from 'react'
import { ClipboardPaste, Copy, CornerDownLeft, Mic, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useAppStore } from '@/lib/store/app'
import { useConversationStore } from '@/lib/store/conversation'
import { useSettingsStore } from '@/lib/store/settings'
import { useTranscriptionStore } from '@/lib/store/transcription'
import { cn } from '@/lib/utils'
import { isUnwantedAutoClipboardText, shouldTriggerAutoQuestion } from '../../../shared/conversation'

/**
 * Question Clipboard Bar: stages recognized Groq speech (especially after Listen
 * is turned off) or pasted clipboard questions right in the UI, with an adjacent
 * Enter button to generate the answer on demand.
 */
export function QuestionClipboardBar() {
  const draftQuestion = useConversationStore((state) => state.draftQuestion)
  const setDraftQuestion = useConversationStore((state) => state.setDraftQuestion)
  const markQuestionSubmitted = useConversationStore((state) => state.markQuestionSubmitted)
  const isTranscribing = useTranscriptionStore((state) => state.isTranscribing)
  const hintMode = useSettingsStore((state) => state.conversationHintMode)
  const ignoreMouse = useAppStore((state) => state.ignoreMouse)
  const [submitting, setSubmitting] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const wasTranscribing = useRef(isTranscribing)
  const lastSyncedToMain = useRef<string>('')

  // Mirror Question Clipboard text to Main so the mobile app always displays it live
  useEffect(() => {
    if (draftQuestion !== lastSyncedToMain.current) {
      lastSyncedToMain.current = draftQuestion
      void window.api.syncDraftQuestion?.(draftQuestion)
    }
  }, [draftQuestion])

  // When Listen stops and a heard question is staged, focus the box so pressing Enter works right away
  useEffect(() => {
    if (wasTranscribing.current && !isTranscribing && draftQuestion.trim() && !ignoreMouse) {
      textareaRef.current?.focus()
    }
    wasTranscribing.current = isTranscribing
  }, [isTranscribing, draftQuestion, ignoreMouse])

  const submitQuestion = async (raw: string) => {
    const question = raw.trim()
    if (!question || submitting) return
    setSubmitting(true)
    try {
      const ok = await window.api.askConversationQuestion(question)
      if (ok) markQuestionSubmitted()
    } finally {
      setSubmitting(false)
    }
  }

  const handlePaste = async () => {
    try {
      const clip = (await window.api.readClipboardText()).trim()
      if (!clip) return
      if (hintMode === 'auto') {
        if (!draftQuestion.trim() && isUnwantedAutoClipboardText(clip)) return
        const combined = draftQuestion.trim() ? `${draftQuestion.trim()} ${clip}` : clip
        if (shouldTriggerAutoQuestion(combined)) {
          await submitQuestion(combined)
          return
        }
        setDraftQuestion(combined)
        textareaRef.current?.focus()
        return
      }
      setDraftQuestion(clip)
      textareaRef.current?.focus()
    } catch (error) {
      console.error('Failed to read clipboard:', error)
    }
  }

  const handleSubmit = async () => {
    await submitQuestion(draftQuestion)
  }

  return (
    <div
      className={cn(
        'shrink-0 border-t border-app-border bg-app-panel/75 px-3 py-2',
        ignoreMouse && 'pointer-events-none'
      )}
    >
      <div className="mb-1 flex items-center justify-between gap-2 text-[11px] text-app-muted-fg select-none">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-app-panel-fg/85">Question Clipboard</span>
          {isTranscribing ? (
            <span className="flex items-center gap-1 text-emerald-400">
              <Mic className="size-3 animate-pulse" />
              {hintMode === 'auto' && draftQuestion.trim()
                ? 'Auto — waiting for question starter...'
                : hintMode === 'auto'
                  ? 'Listening (Auto) — triggers on question...'
                  : 'Listening (Groq)...'}
            </span>
          ) : draftQuestion.trim() ? (
            <span className="text-sky-400">
              {hintMode === 'auto'
                ? 'Waiting for question starter (or press Enter)'
                : 'Ready — press Enter to answer'}
            </span>
          ) : (
            <span>
              {hintMode === 'auto'
                ? 'Auto mode — triggers when question starter is heard/pasted'
                : 'Listen or paste question below'}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--app-hover-bg)] hover:text-app-panel-fg cursor-pointer"
            onClick={() => void handlePaste()}
          >
            <ClipboardPaste className="size-3" />
            Paste
          </button>
          {draftQuestion && (
            <>
              <button
                type="button"
                aria-label="Copy question"
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--app-hover-bg)] hover:text-app-panel-fg cursor-pointer"
                onClick={() => {
                  void window.api
                    .writeClipboardText(draftQuestion)
                    .then(() => toast.success('Copied to clipboard'))
                    .catch(() => toast.error('Clipboard copy failed'))
                }}
              >
                <Copy className="size-3" />
                Copy
              </button>
              <button
                type="button"
                aria-label="Clear question"
                className="flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-[var(--app-hover-bg)] hover:text-app-panel-fg cursor-pointer"
                onClick={() => {
                  setDraftQuestion('')
                  textareaRef.current?.focus()
                }}
              >
                <X className="size-3" />
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      <div className="flex items-end gap-2">
        <Textarea
          ref={textareaRef}
          value={draftQuestion}
          onChange={(e) => {
            const next = e.target.value
            const addedLen = next.length - draftQuestion.length
            // Support bulk automated typing (e.g. unicode paster) in Auto mode without
            // interfering with manual character-by-character typing
            if (hintMode === 'auto' && addedLen >= 12) {
              const trimmed = next.trim()
              if (!draftQuestion.trim() && isUnwantedAutoClipboardText(trimmed)) {
                setDraftQuestion('')
                return
              }
              if (shouldTriggerAutoQuestion(trimmed)) {
                void submitQuestion(trimmed)
                return
              }
            }
            setDraftQuestion(next)
          }}
          onPaste={(e) => {
            if (hintMode !== 'auto') return
            const pasted = e.clipboardData?.getData('text')
            if (!pasted?.trim()) return
            if (!draftQuestion.trim() && isUnwantedAutoClipboardText(pasted)) {
              e.preventDefault()
              return
            }
            const start = e.currentTarget.selectionStart ?? draftQuestion.length
            const end = e.currentTarget.selectionEnd ?? draftQuestion.length
            const combined = `${draftQuestion.slice(0, start)}${pasted}${draftQuestion.slice(end)}`.trim()
            if (!shouldTriggerAutoQuestion(combined)) return
            e.preventDefault()
            void submitQuestion(combined)
          }}
          placeholder={
            isTranscribing
              ? 'Groq is listening... heard question will appear here when ready'
              : 'Heard question appears here (edit, paste with Ctrl+V, or press Enter)'
          }
          className="min-h-10 max-h-24 flex-1 resize-none border-app-border bg-app-bg/40 px-2.5 py-1.5 text-sm leading-snug text-app-panel-fg placeholder:text-app-muted-fg/70"
          rows={2}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            void handleSubmit()
          }}
        />
        <Button
          type="button"
          size="sm"
          disabled={!draftQuestion.trim() || submitting}
          onClick={() => void handleSubmit()}
          className="h-10 shrink-0 cursor-pointer gap-1.5 px-3 font-medium"
        >
          <CornerDownLeft className="size-3.5" />
          Enter
        </Button>
      </div>
    </div>
  )
}
