import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import {
  Brain,
  Eraser,
  Eye,
  LoaderCircle,
  Lock,
  PanelLeftOpen,
  SkipForward,
  Unlock,
  X
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { ScrollPanel } from '@/components/ScrollPanel'
import { AutoScrollControl } from '@/components/AutoScrollControl'
import MarkdownRenderer from '@/components/MarkdownRenderer'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { useAppStore } from '@/lib/store/app'
import { useSettingsStore } from '@/lib/store/settings'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import { useTranscriptionStore } from '@/lib/store/transcription'
import { useConversationStore } from '@/lib/store/conversation'
import { useAutoScroll } from '@/lib/use-auto-scroll'
import { updateNativeHintsView } from '@/lib/native-bridge'
import { NO_REPLY, splitTeleprompterLines, type HintCard } from '../../../shared/conversation'
import { startListening } from './listening'

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** What one page of scrolling keeps of the previous page, so the eye finds its place */
const PAGE_OVERLAP = 120

export function HintPanel() {
  const hints = useConversationStore((state) => state.hints)
  const errorMessage = useConversationStore((state) => state.errorMessage)
  const setErrorMessage = useConversationStore((state) => state.setErrorMessage)
  const lockedCardId = useConversationStore((state) => state.lockedCardId)
  const setLockedCardId = useConversationStore((state) => state.setLockedCardId)
  const teleprompterLinesRead = useConversationStore((state) => state.teleprompterLinesRead)
  const advanceTeleprompterLine = useConversationStore((state) => state.advanceTeleprompterLine)
  const transcriptHidden = useSettingsStore((state) => state.conversationTranscriptHidden)
  const teleprompterMode = useSettingsStore((state) => state.teleprompterMode)
  const autoScrollEnabled = useAppStore((state) => state.autoScrollEnabled)
  const nativeStreamStatus = useAppStore((state) => state.nativeStreamStatus)
  const theme = useSettingsStore((state) => state.theme)
  const autoScrollSpeed = useSettingsStore((state) => state.autoScrollSpeed)
  const updateSetting = useSettingsStore((state) => state.updateSetting)
  const panelRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<number, HTMLElement>())
  // Track the latest card & its generation state so any new or restarted answer
  // immediately skips the old answer and auto-scrolls cleanly from Line 1.
  const prevLatestRef = useRef<{ id: number; status: HintCard['status']; hasText: boolean } | null>(
    null
  )
  const [autoScrollResetKey, setAutoScrollResetKey] = useState(0)

  // Stream ONLY the Hints panel (Screenshot 2 crop) to the Android :8585 MJPEG server for rec.pyw
  useEffect(() => {
    if (!nativeStreamStatus?.running) return
    const pushFrame = () => {
      const panel = panelRef.current
      const maxScroll = panel ? Math.max(0, panel.scrollHeight - panel.clientHeight) : 0
      const scrollRatio = panel && maxScroll > 0 ? panel.scrollTop / maxScroll : 0
      const html =
        hints.length === 0
          ? `<div class="empty">Start Listening or paste a question to see Hints here</div>`
          : hints
              .map((card) => {
                const art = cardRefs.current.get(card.id)
                const qText = art?.querySelector('[data-hint-q]')?.textContent?.trim() || ''
                const bodyEl = art?.querySelector('[data-hint-body]')
                const bodyHtml = bodyEl
                  ? bodyEl.innerHTML
                  : card.text
                    ? `<p>${escapeHtmlText(card.text)}</p>`
                    : `<p>${card.status === 'streaming' ? 'Generating...' : ''}</p>`
                return `<div class="hint-card">${qText ? `<div class="hint-q">${escapeHtmlText(qText)}</div>` : ''}${bodyHtml}</div>`
              })
              .join('')
      void updateNativeHintsView({
        html,
        dark: theme !== 'light',
        scrollRatio
      }).catch(() => undefined)
    }

    const timer = setTimeout(pushFrame, 120)
    const panel = panelRef.current
    let scrollTimer: ReturnType<typeof setTimeout> | null = null
    const onScroll = () => {
      if (scrollTimer) clearTimeout(scrollTimer)
      scrollTimer = setTimeout(pushFrame, 120)
    }
    panel?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(timer)
      if (scrollTimer) clearTimeout(scrollTimer)
      panel?.removeEventListener('scroll', onScroll)
    }
  }, [nativeStreamStatus?.running, hints, theme, teleprompterLinesRead, teleprompterMode])

  const latestCard = hints.at(-1)
  const autoScrollPaused =
    lockedCardId === null &&
    Boolean(
      latestCard &&
        (latestCard.status === 'waiting' ||
          (latestCard.status === 'streaming' && !latestCard.text.trim()))
    )

  useAutoScroll(panelRef, autoScrollEnabled, autoScrollSpeed, {
    paused: autoScrollPaused,
    resetKey: autoScrollResetKey
  })

  const queuedCount =
    lockedCardId !== null
      ? hints.filter((card) => card.id > lockedCardId && card.text.trim() !== NO_REPLY).length
      : 0

  const scrollCardToTop = (cardId: number, behavior: ScrollBehavior) => {
    const panel = panelRef.current
    const cardEl = cardRefs.current.get(cardId)
    if (!panel || !cardEl) return
    if (behavior === 'instant') {
      const panelRect = panel.getBoundingClientRect()
      const cardRect = cardEl.getBoundingClientRect()
      panel.scrollTop = Math.max(0, panel.scrollTop + (cardRect.top - panelRect.top) - 8)
    } else {
      cardEl.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }

  const scrollToLatest = () => {
    const latest = hints.at(-1)
    if (!latest) return
    scrollCardToTop(latest.id, autoScrollEnabled ? 'instant' : 'smooth')
    setAutoScrollResetKey((k) => k + 1)
  }

  // A new hint starts at the top of the panel and stays at its first line
  // while streaming; when Auto Scroll is active, skip any previous answer,
  // jump straight to the new answer's top, and slowly scroll from Line 1.
  // When Screen Lock is active, stay frozen on the locked card cleanly.
  useLayoutEffect(() => {
    if (!latestCard) {
      prevLatestRef.current = null
      return
    }
    const prev = prevLatestRef.current
    const hasText = Boolean(latestCard.text.trim())
    const isInitialMount = prev === null
    const isNewCard = prev !== null && latestCard.id !== prev.id
    const restartedStreaming =
      prev !== null &&
      latestCard.id === prev.id &&
      latestCard.status === 'streaming' &&
      prev.status !== 'streaming'
    const firstChunkArrived =
      prev !== null &&
      latestCard.id === prev.id &&
      latestCard.status === 'streaming' &&
      !prev.hasText &&
      hasText

    if (lockedCardId === null && (isInitialMount || isNewCard || restartedStreaming || firstChunkArrived)) {
      const behavior: ScrollBehavior = isInitialMount || autoScrollEnabled ? 'instant' : 'smooth'
      scrollCardToTop(latestCard.id, behavior)
      setAutoScrollResetKey((k) => k + 1)
    }

    prevLatestRef.current = { id: latestCard.id, status: latestCard.status, hasText }
  }, [hints, latestCard, lockedCardId, autoScrollEnabled])

  useEffect(() => {
    const scroll = (direction: 1 | -1) => () => {
      const panel = panelRef.current
      if (!panel) return
      panel.scrollTo({
        top: panel.scrollTop + direction * pageStep(panel),
        behavior: 'smooth'
      })
    }
    window.api.onScrollPageUp(scroll(-1))
    window.api.onScrollPageDown(scroll(1))
    return () => {
      window.api.removeScrollPageUpListener()
      window.api.removeScrollPageDownListener()
    }
  }, [])

  const activeCard =
    (lockedCardId !== null ? hints.find((h) => h.id === lockedCardId) : undefined) ?? hints.at(-1)
  const activeLineCount = activeCard?.text ? splitTeleprompterLines(activeCard.text).length : 0

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-xs text-app-muted-fg select-none">
        {transcriptHidden && (
          <button
            className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--app-hover-bg)] cursor-pointer"
            onClick={() => updateSetting('conversationTranscriptHidden', false)}
          >
            <PanelLeftOpen className="size-3.5" />
            Show Transcript
          </button>
        )}
        <span className="font-medium">Hints</span>

        <button
          type="button"
          className={cn(
            'flex items-center gap-1 rounded px-1.5 py-0.5 cursor-pointer',
            teleprompterMode
              ? 'bg-[var(--app-hover-bg)] text-app-panel-fg'
              : 'hover:bg-[var(--app-hover-bg)]'
          )}
          title="Dim already-read top lines while keeping focus steady"
          onClick={() => updateSetting('teleprompterMode', !teleprompterMode)}
        >
          <Eye className="size-3.5" />
          Teleprompter
        </button>

        {teleprompterMode && activeCard && activeLineCount > 0 && (
          <button
            type="button"
            className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--app-hover-bg)] cursor-pointer"
            onClick={() => advanceTeleprompterLine(activeCard.id, activeLineCount)}
          >
            <SkipForward className="size-3.5" />
            Next Line ({Math.min(teleprompterLinesRead[activeCard.id] ?? 0, activeLineCount)}/
            {activeLineCount})
          </button>
        )}

        <AutoScrollControl />

        {hints.length > 0 && (
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              className={cn(
                'flex items-center gap-1 rounded px-1.5 py-0.5 cursor-pointer',
                lockedCardId !== null
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'hover:bg-[var(--app-hover-bg)]'
              )}
              onClick={() => {
                if (lockedCardId !== null) {
                  setLockedCardId(null)
                  setTimeout(scrollToLatest, 0)
                } else if (activeCard) {
                  setLockedCardId(activeCard.id)
                }
              }}
            >
              {lockedCardId !== null ? <Lock className="size-3" /> : <Unlock className="size-3" />}
              {lockedCardId !== null ? 'Locked' : 'Lock'}
            </button>
            <button
              className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-[var(--app-hover-bg)] cursor-pointer"
              onClick={() => void window.api.clearConversation()}
            >
              <Eraser className="size-3.5" />
              Clear
            </button>
          </div>
        )}
      </div>

      {lockedCardId !== null && (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs text-amber-200 select-none">
          <span className="truncate">
            Reading Lock active
            {queuedCount > 0 ? ` · ${queuedCount} new answer${queuedCount > 1 ? 's' : ''} queued` : ''}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {queuedCount > 0 && (
              <button
                type="button"
                className="font-medium underline cursor-pointer hover:text-white"
                onClick={() => {
                  setLockedCardId(null)
                  setTimeout(scrollToLatest, 0)
                }}
              >
                View Latest
              </button>
            )}
            <button
              type="button"
              className="opacity-80 hover:opacity-100 cursor-pointer"
              onClick={() => setLockedCardId(null)}
            >
              Unlock
            </button>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="mx-3 mb-2 flex items-start gap-2 rounded-lg border border-red-500/50 bg-red-500/20 p-2 text-sm text-red-300">
          <span className="min-w-0 flex-1 break-words">{errorMessage}</span>
          <button
            className="shrink-0 text-red-400/80 hover:text-red-300 cursor-pointer"
            aria-label="Close"
            onClick={() => setErrorMessage(null)}
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      <ScrollPanel
        viewportRef={panelRef}
        className="min-h-0 flex-1"
        contentClassName="space-y-3 px-3 pb-4"
      >
        {hints.length === 0 ? (
          <EmptyState />
        ) : (
          hints.map((card) => (
            // The newest card keeps a full panel of room under it, else a short
            // one could not scroll to the top: it would stop at the bottom edge
            // with only its first line showing, and grow out of sight from there.
            // 100cqh: the panel's visible height (ScrollPanel's viewport is a size container)
            <div key={card.id} className="last:min-h-[100cqh]">
              <HintCardView
                card={card}
                ref={(el) => {
                  if (el) cardRefs.current.set(card.id, el)
                  else cardRefs.current.delete(card.id)
                }}
              />
            </div>
          ))
        )}
      </ScrollPanel>
    </section>
  )
}

/** How far the panel scrolls for one page, by the shortcut */
function pageStep(panel: HTMLElement): number {
  return Math.max(panel.clientHeight - PAGE_OVERLAP, panel.clientHeight / 2)
}

function HintCardView({ card, ref }: { card: HintCard; ref: (el: HTMLElement | null) => void }) {
  const setFocusedHintId = useConversationStore((state) => state.setFocusedHintId)
  const lockedCardId = useConversationStore((state) => state.lockedCardId)
  const setLockedCardId = useConversationStore((state) => state.setLockedCardId)
  const teleprompterMode = useSettingsStore((state) => state.teleprompterMode)
  const readCount = useConversationStore((state) => state.teleprompterLinesRead[card.id] ?? 0)
  const setTeleprompterLine = useConversationStore((state) => state.setTeleprompterLine)
  // What it answers, for when the transcript column is hidden or scrolled away
  const question = useConversationStore((state) =>
    state.utterances
      .filter((u) => u.source !== 'microphone' && u.id >= card.fromId && u.id <= card.toId)
      .map((u) => u.text)
      .join(' ')
  )
  const noReply = card.status === 'done' && card.text.trim() === NO_REPLY
  const isLocked = lockedCardId === card.id
  const lines = teleprompterMode && card.text ? splitTeleprompterLines(card.text) : []

  return (
    <article
      ref={ref}
      className={cn(
        'scroll-mt-2 rounded-lg border px-3 py-2',
        isLocked ? 'border-amber-500/60' : 'border-app-border',
        noReply && 'opacity-50'
      )}
      onMouseEnter={() => setFocusedHintId(card.id)}
      onMouseLeave={() => setFocusedHintId(null)}
    >
      <div className="mb-1 flex items-center gap-2 text-[11px] text-app-muted-fg select-none">
        {question && (
          <span data-hint-q="" className="min-w-0 truncate">
            “{question}”
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            className="opacity-70 hover:opacity-100 cursor-pointer"
            title={isLocked ? 'Unlock this answer' : 'Pin & lock this answer'}
            onClick={() => setLockedCardId(isLocked ? null : card.id)}
          >
            {isLocked ? <Lock className="size-3 text-amber-300" /> : <Unlock className="size-3" />}
          </button>
          {card.source === 'auto' ? 'Auto' : 'Manual'}
          {card.latencyMs !== undefined && ` · ${(card.latencyMs / 1000).toFixed(1)}s`}
          {card.status === 'stopped' && ' · Stopped'}
        </span>
      </div>
      {card.status === 'waiting' ? (
        <p className="animate-pulse text-sm text-app-muted-fg">Speaker is still talking; regenerating after they finish...</p>
      ) : card.status === 'streaming' && !card.text ? (
        <p className="flex items-center gap-1.5 text-sm text-app-muted-fg">
          <LoaderCircle className="size-3.5 animate-spin" />
          Generating...
        </p>
      ) : null}
      {card.reasoning && card.status !== 'waiting' && (
        <details className="mb-1 text-xs text-app-muted-fg">
          <summary className="flex cursor-pointer items-center gap-1 select-none">
            <Brain className="size-3" />
            Thinking
          </summary>
          <div className="mt-1 max-h-32 overflow-y-auto break-words opacity-80">
            <MarkdownRenderer compact>{card.reasoning}</MarkdownRenderer>
          </div>
        </details>
      )}
      {card.text &&
        card.status !== 'waiting' && (
          <div data-hint-body="">
            {teleprompterMode && lines.length > 0 ? (
              <div className="space-y-1">
                {lines.map((line, index) => {
                  const dimmed = index < readCount
                  const active = index === readCount
                  return (
                    <div
                      key={index}
                      onClick={() =>
                        setTeleprompterLine(card.id, index === readCount ? index + 1 : index)
                      }
                      className={cn(
                        'cursor-pointer rounded px-1.5 py-0.5 transition-opacity',
                        dimmed && 'opacity-30',
                        active && 'border-l-2 border-emerald-400 bg-white/5'
                      )}
                    >
                      <MarkdownRenderer>{line}</MarkdownRenderer>
                    </div>
                  )
                })}
              </div>
            ) : (
              <MarkdownRenderer>{card.text}</MarkdownRenderer>
            )}
          </div>
        )}
      {card.status === 'error' && (
        <p className="text-sm break-words text-red-400">Generation failed: {card.error}</p>
      )}
    </article>
  )
}

function EmptyState() {
  const navigate = useNavigate()
  const { shortcuts } = useShortcutsStore()
  const hasVoiceKey = useSettingsStore((state) =>
    Boolean(
      state.dashscopeApiKey.trim() ||
        state.apiProfiles.some((p) => p.apiKey?.trim().startsWith('gsk_')) ||
        state.apiKey?.trim().startsWith('gsk_')
    )
  )
  const hintMode = useSettingsStore((state) => state.conversationHintMode)
  const isTranscribing = useTranscriptionStore((state) => state.isTranscribing)
  const hasUtterances = useConversationStore((state) => state.utterances.length > 0)
  const key = (action: string) => (
    <ShortcutRenderer
      shortcut={shortcuts[action].key}
      className="mx-1 inline-block border border-current bg-transparent px-1 py-0 text-xs"
    />
  )

  let content: ReactNode
  if (!hasVoiceKey) {
    content = (
      <>
        <p>Live Mode uses speech recognition to listen to the speaker. Please add a Voice API Key first.</p>
        <Button size="sm" variant="secondary" onClick={() => navigate('/settings?tab=voice')}>
          Go to Settings
        </Button>
      </>
    )
  } else if (!isTranscribing && !hasUtterances) {
    content = (
      <>
        <p>Press {key('toggleTranscription')} to start listening to the speaker</p>
        <Button size="sm" variant="secondary" onClick={() => void startListening()}>
          Start Listening
        </Button>
      </>
    )
  } else if (hintMode === 'auto') {
    content = (
      <p>
        Hints trigger automatically when an interview question starter is heard (otherwise waiting in
        Question Clipboard), or press {key('generateHint')} anytime
      </p>
    )
  } else {
    content = (
      <p>
        Listen via Groq (then turn Listen off) or paste into Question Clipboard below, and press{' '}
        <strong>Enter</strong> for a full answer
      </p>
    )
  }

  return (
    // Centred in the panel: its visible height (cqh) less the content's pb-4
    <div className="flex h-[calc(100cqh-1rem)] flex-col items-center justify-center gap-3 px-6 text-center text-sm text-app-muted-fg select-none">
      {content}
    </div>
  )
}
