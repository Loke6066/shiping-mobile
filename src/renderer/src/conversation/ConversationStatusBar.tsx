import { useEffect } from 'react'
import { FileText, Lightbulb, Lock, Mic, MicOff, OctagonX, PointerOff, Radio, ShieldCheck, Unlock } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { useAppStore } from '@/lib/store/app'
import { useSettingsStore, type HintMode } from '@/lib/store/settings'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import { useTranscriptionStore } from '@/lib/store/transcription'
import { useConversationStore } from '@/lib/store/conversation'
import {
  getNativeStreamStatus,
  hasNativePlugin,
  startNativeStreamServer,
  stopNativeStreamServer,
  writeNativeClipboard
} from '@/lib/native-bridge'
import { isMobileStandalone } from '@/lib/utils/env'
import { toggleHintMode, toggleListening } from './listening'

const HINT_MODES: { value: HintMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'manual', label: 'Manual' }
]

/** Listening, automatic / manual hints, reading lock, Resume/JD toggle and audio isolation */
export function ConversationStatusBar({
  resumeOpen,
  onToggleResume
}: {
  resumeOpen: boolean
  onToggleResume: () => void
}) {
  const { ignoreMouse, nativeStreamStatus, setNativeStreamStatus } = useAppStore()
  const showMobileStream = isMobileStandalone && hasNativePlugin()

  useEffect(() => {
    if (!showMobileStream) return
    let mounted = true
    const sync = () => {
      void getNativeStreamStatus()
        .then((s) => {
          if (mounted && s) setNativeStreamStatus(s)
        })
        .catch(() => undefined)
    }
    sync()
    const timer = setInterval(sync, 5000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [showMobileStream, setNativeStreamStatus])

  const toggleMobileStream = async () => {
    if (nativeStreamStatus?.running) {
      await stopNativeStreamServer()
      setNativeStreamStatus({
        running: false,
        viewers: 0,
        port: 8585,
        tailscaleIp: '',
        ips: []
      })
      toast.info('Hints stream (:8585) stopped')
      return
    }
    try {
      const status = await startNativeStreamServer(8585)
      if (!status) return
      setNativeStreamStatus(status)
      const ip = status.tailscaleIp || status.ips[0] || ''
      if (ip) {
        await writeNativeClipboard(ip).catch(() => false)
        toast.success(`Hints Stream ON (:8585) — IP ${ip} copied for rec.pyw`)
      } else {
        toast.success('Hints Stream ON (:8585) — connect Tailscale to share IP')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to start stream server')
    }
  }
  const { shortcuts } = useShortcutsStore()
  const hintMode = useSettingsStore((state) => state.conversationHintMode)
  const audioMode = useSettingsStore((state) => state.conversationAudioMode)
  const hasResumeContext = useSettingsStore(
    (state) => !!(state.candidateResume.trim() || state.jobDescription.trim())
  )
  const hideShortcutHints = useSettingsStore((state) => state.hideShortcutHints)
  const isTranscribing = useTranscriptionStore((state) => state.isTranscribing)
  const hints = useConversationStore((state) => state.hints)
  const draftQuestion = useConversationStore((state) => state.draftQuestion)
  const markQuestionSubmitted = useConversationStore((state) => state.markQuestionSubmitted)
  const lockedCardId = useConversationStore((state) => state.lockedCardId)
  const setLockedCardId = useConversationStore((state) => state.setLockedCardId)
  const streaming = hints.some((h) => h.status === 'streaming' || h.status === 'waiting')

  const toggleLock = () => {
    if (lockedCardId !== null) {
      setLockedCardId(null)
      return
    }
    const target = hints.at(-1)
    if (target) setLockedCardId(target.id)
  }

  const key = (action: string) =>
    !isMobileStandalone &&
    !hideShortcutHints &&
    shortcuts[action]?.key && (
      <ShortcutRenderer
        shortcut={shortcuts[action].key}
        className="inline-block scale-75 border border-current bg-transparent px-1 py-0 text-xs"
      />
    )

  // One line whatever the width: wrapped, the labels ran past the bar's fixed
  // height and the bottom of the window (#140). A window too narrow for them
  // all clips the last ones instead, the click-through note giving way first
  return (
    <div className="flex h-9 shrink-0 items-center gap-3 overflow-x-auto overflow-y-hidden border-t border-app-border bg-app-status px-3 text-xs whitespace-nowrap text-app-status-fg select-none">
      <button className="flex items-center gap-1 cursor-pointer" onClick={toggleListening}>
        {isTranscribing ? <Mic className="size-3.5" /> : <MicOff className="size-3.5 opacity-55" />}
        {isTranscribing ? 'Stop Listening' : 'Start Listening'}
        {key('toggleTranscription')}
      </button>

      <div className="flex items-center gap-1">
        <div className="flex items-center rounded-md bg-app-chip p-0.5">
          {HINT_MODES.map(({ value, label }) => (
            <button
              key={value}
              className={cn(
                'rounded px-1.5 py-0.5',
                value === hintMode
                  ? 'bg-[var(--app-hover-bg)]'
                  : 'opacity-60 hover:opacity-100 cursor-pointer'
              )}
              onClick={() => value !== hintMode && toggleHintMode()}
            >
              {label}
            </button>
          ))}
        </div>
        {key('toggleHintMode')}
      </div>

      {streaming ? (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => void window.api.stopHints()}
        >
          <OctagonX className="size-3.5" />
          Stop
          {key('stopSolutionStream')}
        </button>
      ) : (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => {
            const staged = draftQuestion.trim()
            if (staged) {
              void window.api.askConversationQuestion(staged).then((ok) => {
                if (ok) markQuestionSubmitted()
              })
            } else {
              void window.api.requestHint()
            }
          }}
        >
          <Lightbulb className="size-3.5" />
          Get Hint
          {key('generateHint')}
        </button>
      )}

      {hints.length > 0 && (
        <button
          className={cn(
            'flex items-center gap-1 cursor-pointer rounded px-1.5 py-0.5',
            lockedCardId !== null
              ? 'bg-amber-500/20 text-amber-300'
              : 'opacity-80 hover:opacity-100'
          )}
          onClick={toggleLock}
        >
          {lockedCardId !== null ? <Lock className="size-3" /> : <Unlock className="size-3" />}
          {lockedCardId !== null ? 'Locked' : 'Lock'}
          {key('toggleReadingLock')}
        </button>
      )}

      <button
        className={cn(
          'flex items-center gap-1 cursor-pointer rounded px-1.5 py-0.5',
          resumeOpen
            ? 'bg-[var(--app-hover-bg)] opacity-100'
            : hasResumeContext
              ? 'text-emerald-400 opacity-95 hover:opacity-100'
              : 'opacity-75 hover:opacity-100'
        )}
        onClick={onToggleResume}
      >
        <FileText className="size-3" />
        Resume &amp; JD{hasResumeContext ? ' ✓' : ''}
      </button>

      {showMobileStream && (
        <button
          type="button"
          className={cn(
            'ml-auto flex items-center gap-1 cursor-pointer rounded px-1.5 py-0.5',
            nativeStreamStatus?.running
              ? 'bg-emerald-500/20 text-emerald-300'
              : 'opacity-80 hover:opacity-100'
          )}
          title="Stream Hints panel (port 8585) for rec.pyw over Tailscale"
          onClick={() => void toggleMobileStream()}
        >
          <Radio className={cn('size-3', nativeStreamStatus?.running && 'animate-pulse')} />
          {nativeStreamStatus?.running
            ? nativeStreamStatus.tailscaleIp || nativeStreamStatus.ips[0] || ':8585 ON'
            : 'Stream :8585'}
        </button>
      )}

      {!isMobileStandalone && audioMode === 'system' && (
        <span
          className="ml-auto flex items-center gap-1 text-[11px] opacity-65"
          title="Only System Audio goes to STT; your microphone is isolated"
        >
          <ShieldCheck className="size-3 shrink-0 text-emerald-400" />
          <span className="max-[620px]:hidden">Sys Isolated</span>
        </span>
      )}

      {!isMobileStandalone && ignoreMouse && (
        <span className={cn('flex min-w-0 items-center gap-1', audioMode !== 'system' && 'ml-auto')}>
          <PointerOff className="size-3.5 shrink-0" />
          <span className="truncate">Disable Click-through</span>
          {key('ignoreOrEnableMouse')}
        </span>
      )}
    </div>
  )
}
