import { app, clipboard, ipcMain } from 'electron'
import type { ModelMessage } from 'ai'
import { getHintStream, getMemoStream, getPrewarmStream } from './ai'
import { settings, getModeProfile, onSettingsChanged } from './settings'
import { saveConversation, saveConversationSync } from './save-conversation'
import { consumeStream, extractErrorMessage } from './stream'
import {
  isTranscriptionRunning,
  onConversationSentence,
  onTranscriptionEnd,
  onTranscriptionError,
  onTranscriptionStart
} from './transcription'
import { markMobileDirty, onClipboardIngest, registerMobileSource } from './mobile-sync'
import {
  countMeaningfulChars,
  countWords,
  DEFAULT_AUTO_COOLDOWN_MS,
  isBackchannelOrFiller,
  isUnwantedAutoClipboardText,
  looksLikeQuestion,
  NO_REPLY,
  shouldTriggerAutoQuestion,
  type ConversationSnapshot,
  type AudioSource,
  type HintCard,
  type Utterance
} from '../shared/conversation'

/**
 * 对话模式: what the other side of a call says, sentence by sentence, and the
 * hints written for it. Main owns both so that leaving the page (for the
 * settings, say) loses nothing; the renderer asks for a snapshot when it comes
 * back and follows the events after that.
 *
 * Hints are asked for in two ways:
 * - automatically, when a sentence ends (`conversationHintMode: 'auto'`). The
 *   request goes out at once rather than after a grace period; if the other
 *   side turns out to still be talking, the hint is withdrawn (`waiting`) and
 *   written again into the same card once they finish. A sentence that reads
 *   as a question starts its hint earlier still, once the recogniser has had
 *   nothing new for `EARLY_IDLE` (see `scheduleEarlyHint`).
 * - by the shortcut or the button, in either mode: it covers everything not yet
 *   hinted, including a sentence still being spoken, or rewrites the last hint
 *   when nothing new was said.
 */

/** How much earlier conversation goes along as context, whichever runs out first */
const CONTEXT_UTTERANCES = 20
const CONTEXT_CHARS = 2400

/**
 * The 外部知识库 searches with the sentences a hint is for; shorter than this
 * (「那它呢？」) and the sentence before goes along, so there is something to find
 */
const SHORT_QUERY_CHARS = 20

/**
 * Rolling memory window of the latest 3–5 Q&A hints so follow-up questions
 * keep deep context without repeating the same points
 */
const CONTEXT_HINTS = 5
const CONTEXT_HINT_CHARS = 280

/**
 * A rolling memo of the call keeps what the context window has let go of: what
 * was asked, what the other side told about themselves, what the hints have
 * claimed. The same model folds sentences into it a few at a time, off the
 * hints' path. The latest ones (`MEMO_KEEP` sentences / `MEMO_KEEP_CHARS`,
 * whichever runs out first) stay out: their hints may still be rewritten, and
 * the context window has them word for word.
 */
const MEMO_KEEP = 8
const MEMO_KEEP_CHARS = 600
/** Sentences gather until there are this many, or this many characters, before a fold */
const MEMO_BATCH = 4
const MEMO_BATCH_CHARS = 300
const MEMO_CHARS = 800
const MEMO_HINT_CHARS = 300
/** After a failed fold; the sentences wait meanwhile, still within the context window */
const MEMO_RETRY = 30_000
const MEMO_SYSTEM = [
  'You maintain a rolling conversation memo for a user currently on a call (usually an interview). Merge [New Conversation Segment] into [Current Memo] and output the complete updated memo.',
  '"Other Party" is what the other participant said; "Hint" is the suggested response given to the user, which the user roughly follows.',
  '"Me (Actual Answer)" is what the user actually said and must never be treated as the other party’s question; if it differs from the suggested hint, record the user’s actual words under [Statements Already Given].',
  'Always keep these exact four sections (write "None" if a section has no content):',
  '[Questions Asked by Other Party] One per line, newest last',
  '[Information Shared by Other Party] Company, role, team, project, requirements, etc.',
  '[Statements Already Given] Experience, numbers, and positions given so far; later hints must stay consistent',
  '[Other Party’s Focus] Inferred from their questions',
  `Merge and deduplicate within ${MEMO_CHARS - 100} characters; remove the oldest questions first if too long. Output only the memo itself with no explanation.`
].join('\n')

/**
 * While listening, the system prompt is sent again after this long without a
 * request, before the platform's cache of it runs cold (OpenAI keeps it 5-10
 * minutes)
 */
const PREWARM_IDLE = 4 * 60_000
const PREWARM_CHECK = 60_000
/** A prewarm that has not answered by then is given up */
const PREWARM_TIMEOUT = 30_000

/**
 * A question still being spoken whose text stopped changing for this long gets
 * its hint before the recogniser ends the sentence (`conversationSilenceMs`,
 * 0.8s by default): the other side has most likely finished asking.
 */
const EARLY_IDLE = 350
/** Revisions this small (a homophone fixed) leave a hint started early standing */
const EARLY_SLACK = 1
/** A question needs only this many characters to trigger, however high the minimum: 「为什么？」 */
const QUESTION_MIN_CHARS = 2

/** The phones get the latest hints and what they answer, not the whole call */
const MOBILE_HINTS = 20
const MOBILE_UTTERANCES = 60
const MOBILE_REASONING_LIMIT = 4000

/** How long changes gather before the record on disk is rewritten */
const SAVE_DELAY = 1500

let utterances: Utterance[] = []
let hints: HintCard[] = []
let nextUtteranceId = 1
let nextHintId = 1
/** The last utterance some hint has covered; later ones are still unanswered */
let hintedUpTo = 0
/** When the first sentence was heard; the saved record is named after it */
let startedAt = 0
let saveTimer: NodeJS.Timeout | null = null
/** Why recognition last failed while listening; cleared when it starts again */
let listenError: string | undefined
/** The last save failed and the user was told; not again until one succeeds */
let saveFailed = false
/** Question Clipboard text mirrored between desktop renderer and mobile */
let draftQuestion = ''
/** Auto Scroll toggle state synced from desktop renderer */
let autoScrollEnabled = false
/** Active Live Mode scene name synced from desktop renderer */
let sceneName = ''

let memo = ''
/** The last utterance folded into `memo` */
let memoUpTo = 0
/** The fold being written; a clear drops it */
let memoController: AbortController | null = null
let memoRetryAt = 0

/** When 对话模式 last sent its system prompt, with a hint or a prewarm */
let lastRequestAt = 0
let keepWarmTimer: NodeJS.Timeout | null = null

interface HintStream {
  controller: AbortController
  startedAt: number
}

/** Streams in flight, by card id: a new question may arrive while an earlier hint is still being written */
const streams = new Map<number, HintStream>()

/**
 * Bumped every time a card is (re)started, so a stream that lost its card to a
 * newer request, or to a cleared conversation, never writes to it again. Never
 * reset: card ids start over after a clear.
 */
const generations = new Map<number, number>()

/**
 * Cards started before their last sentence was final, by card id: that
 * sentence, and its length then. Growing past it means the other side was not
 * done after all, and the card is written again.
 */
const earlyStarts = new Map<
  number,
  { utteranceId: number; chars: number; hadCompleteQuestion: boolean }
>()
let earlyTimer: NodeJS.Timeout | null = null
/** The open sentence the timer waits on, as it read when the timer was set */
let earlyCandidate: { id: number; text: string } | null = null

/** Smart debounce timer holding setup statements while waiting for a follow-up question */
let statementTimer: NodeJS.Timeout | null = null
/** Metadata per auto-triggered card for post-trigger buffer merging */
const autoHintMeta = new Map<number, { startedAt: number; hadQuestion: boolean }>()

/** Auto-mode post-trigger cooldown: ignores follow-up questions/words for 3-4s after an auto answer triggers */
let autoCooldownUntil = 0
let autoCooldownToId = 0
const ignoredAutoUtteranceIds = new Set<number>()

function autoCooldownMs(): number {
  const raw = (settings as { conversationAutoCooldownMs?: unknown }).conversationAutoCooldownMs
  if (raw === undefined || raw === null) return DEFAULT_AUTO_COOLDOWN_MS
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? Math.max(0, parsed) : DEFAULT_AUTO_COOLDOWN_MS
}

function armAutoCooldown(toId: number): void {
  if (settings.conversationHintMode !== 'auto') return
  const ms = autoCooldownMs()
  if (ms <= 0) return
  autoCooldownUntil = Date.now() + ms
  autoCooldownToId = Math.max(autoCooldownToId, toId)
}

function resetAutoCooldown(): void {
  autoCooldownUntil = 0
  autoCooldownToId = 0
  ignoredAutoUtteranceIds.clear()
}

function isDuringAutoCooldown(utteranceId: number): boolean {
  if (settings.conversationHintMode !== 'auto') return false
  if (ignoredAutoUtteranceIds.has(utteranceId)) return true
  return autoCooldownUntil > 0 && Date.now() < autoCooldownUntil && utteranceId > autoCooldownToId
}

/** Tell the page, and the phones; every change to the conversation goes through here */
function send(channel: string, ...args: unknown[]) {
  markMobileDirty()
  const mainWindow = global.mainWindow
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args)
  }
}

function publishUtterance(utterance: Utterance) {
  send('conversation-utterance', { ...utterance })
  scheduleSave()
}

function publishHint(card: HintCard) {
  send('conversation-hint', { ...card })
  scheduleSave()
}

/**
 * Rewrite the record on disk shortly. Changes come in bursts (a sentence is
 * revised word by word), and one write covers them all.
 */
function scheduleSave() {
  if (saveTimer || !settings.conversationAutoSave) return
  saveTimer = setTimeout(saveNow, SAVE_DELAY)
}

function saveNow() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  if (!settings.conversationAutoSave) return
  saveConversation({ startedAt, utterances, hints }).then(
    () => {
      saveFailed = false
    },
    (error) => {
      console.error('Failed to save the conversation:', error)
      if (!saveFailed)
        send(
          'conversation-notice',
          'Failed to save conversation log; check the save directory in Settings'
        )
      saveFailed = true
    }
  )
}

function minChars(): number {
  return settings.conversationMinChars || 1
}

/** Whether a sentence is worth a hint by itself; short questions count, backchannels do not */
function enoughToAnswer(text: string): boolean {
  const needed = looksLikeQuestion(text) ? Math.min(minChars(), QUESTION_MIN_CHARS) : minChars()
  return countMeaningfulChars(text) >= needed
}

/**
 * Filter out interviewer backchannels ("hmm", "okay", "alright"), short < 3 word
 * remarks without question intent, and short non-questions during active-reading freeze.
 */
function shouldIgnoreAutoUtterance(text: string): boolean {
  if (isBackchannelOrFiller(text) || !enoughToAnswer(text)) return true
  if (settings.conversationAutoLockReading && hints.some(answered)) {
    const hasCjk = /[\u4e00-\u9fff]/.test(text)
    if (!hasCjk && !looksLikeQuestion(text) && countWords(text) < 5) return true
  }
  return false
}

/** The sentence the recogniser is still revising, if any */
function openUtterance(source: AudioSource = 'system'): Utterance | undefined {
  return utterances.findLast((u) => !u.final && (u.source ?? 'system') === source)
}

function waitingCard(): HintCard | undefined {
  return hints.find((card) => card.status === 'waiting')
}

/** Cut a card's stream short; whoever does so updates the card */
function stopStream(cardId: number) {
  streams.get(cardId)?.controller.abort()
  streams.delete(cardId)
}

function handleSentence(text: string, final: boolean, source?: AudioSource) {
  let utterance = openUtterance(source)
  if (!utterance) {
    // The recogniser reports silence as an empty sentence; nothing to show
    if (!text.trim()) return
    utterance = { id: nextUtteranceId++, text, final, ...(source ? { source } : {}) }
    utterances.push(utterance)
    startedAt ||= Date.now()
  } else {
    utterance.text = text
    utterance.final = final
  }

  if (final && !utterance.text.trim()) {
    utterances.splice(utterances.indexOf(utterance), 1)
    send('conversation-utterance-removed', utterance.id)
    scheduleSave()
    // What withdrew a hint came to nothing: write it for what it had
    const waiting = source !== 'microphone' ? waitingCard() : undefined
    if (waiting) void startHint(waiting, waiting.fromId, waiting.toId, 'auto')
    return
  }

  // In Auto mode only, ignore any follow-up speech arriving within the post-trigger cooldown
  // (e.g. "and how you face this issue") so it neither triggers a new hint nor pastes to clipboard.
  if (source !== 'microphone' && isDuringAutoCooldown(utterance.id)) {
    ignoredAutoUtteranceIds.add(utterance.id)
    utterance.autoIgnored = true
    hintedUpTo = Math.max(hintedUpTo, utterance.id)
  } else if (utterance.autoIgnored && settings.conversationHintMode !== 'auto') {
    delete utterance.autoIgnored
  }

  publishUtterance(utterance)

  // Own speech is history, never a question or an interruption of the other side.
  if (source === 'microphone') {
    if (final) void updateMemo()
    return
  }

  if (utterance.autoIgnored && settings.conversationHintMode === 'auto') {
    if (final) void updateMemo()
    return
  }

  if (final) {
    onSentenceFinished(utterance)
    void updateMemo()
  } else {
    onSentenceGrowing(utterance)
    scheduleEarlyHint(utterance)
  }
}

/** A hint started early whose sentence has since grown by more than a revision */
function outgrown(card: HintCard, utterance: Utterance): boolean {
  const start = earlyStarts.get(card.id)
  if (start?.utteranceId !== utterance.id) return false
  // If the early-started utterance already held a complete question ('?'), keep its answer
  // undisturbed in Auto mode instead of restarting on immediate follow-up chatter.
  if (start.hadCompleteQuestion && settings.conversationHintMode === 'auto') return false
  return countMeaningfulChars(utterance.text) > start.chars + EARLY_SLACK
}

/**
 * The other side kept talking while an automatic hint was being written: for
 * their previous sentence, or for this one, started early on a pause that
 * turned out to be one. It answers half a question, so it is withdrawn and
 * written again once they finish (see `onSentenceFinished`).
 */
function onSentenceGrowing(utterance: Utterance) {
  if (settings.conversationHintMode !== 'auto') return
  clearStatementWait()
  const longEnough = countMeaningfulChars(utterance.text) >= minChars()
  const isQuestion = shouldTriggerAutoQuestion(utterance.text)
  for (const card of hints) {
    if (card.source !== 'auto') continue
    const overtaken = card.status === 'streaming' && utterance.id > card.toId && longEnough && isQuestion
    const early =
      (card.status === 'streaming' || card.status === 'done') && outgrown(card, utterance)
    if (!overtaken && !early) continue
    stopStream(card.id)
    earlyStarts.delete(card.id)
    card.status = 'waiting'
    card.text = ''
    card.reasoning = ''
    card.latencyMs = undefined
    publishHint(card)
  }
}

function clearStatementWait() {
  if (statementTimer) clearTimeout(statementTimer)
  statementTimer = null
}

function cancelEarlyHint() {
  if (earlyTimer) clearTimeout(earlyTimer)
  earlyTimer = null
  earlyCandidate = null
}

function flushStatementWait() {
  statementTimer = null
  if (settings.conversationHintMode !== 'auto') return
  if (waitingCard()) return
  const latest = utterances.findLast((u) => u.source !== 'microphone' && u.final)
  if (!latest || latest.id <= hintedUpTo) return
  const fromId = hintedUpTo + 1
  const spanText = utterances
    .filter((u) => u.source !== 'microphone' && u.id >= fromId && u.id <= latest.id)
    .map((u) => u.text.trim())
    .filter(Boolean)
    .join(' ')
  if (!spanText || isBackchannelOrFiller(spanText)) {
    hintedUpTo = latest.id
    return
  }
  if (!shouldTriggerAutoQuestion(spanText)) return
  const card = createCard(fromId, latest.id)
  autoHintMeta.set(card.id, { startedAt: Date.now(), hadQuestion: true })
  void startHint(card, fromId, latest.id, 'auto')
}

/**
 * Check if a new question arrived quickly enough after a recent auto hint that
 * it represents Part 2 of the same multi-part question; if so, abort Part 1's
 * stream and return that card so both sentences merge into one fresh call.
 */
function mergeableRecentAutoCard(utterance: Utterance): HintCard | undefined {
  if (autoCooldownMs() > 0 && Date.now() < autoCooldownUntil) return undefined
  const windowMs = Number(settings.conversationMergeWindowMs) || 0
  if (windowMs <= 0) return undefined
  const last = hints.at(-1)
  if (!last || last.source !== 'auto') return undefined
  if (last.toId >= utterance.id) return undefined
  const meta = autoHintMeta.get(last.id)
  if (!meta || Date.now() - meta.startedAt > windowMs) return undefined
  if (!shouldTriggerAutoQuestion(utterance.text)) return undefined
  if (last.status === 'streaming') return last
  // Fast LLM already finished Part 1 (a setup statement) just before Part 2 question arrived
  if (!meta.hadQuestion) return last
  return undefined
}

/**
 * The recogniser ends a sentence only after `conversationSilenceMs` of
 * silence. A question rarely goes on after a pause, so once its text has not
 * changed for `EARLY_IDLE`, its hint starts then: the same request as at the
 * end of the sentence, only sooner. Should they go on after all, the hint is
 * withdrawn like any other (`onSentenceGrowing`).
 */
function scheduleEarlyHint(utterance: Utterance) {
  // The recogniser repeats a sentence unchanged; that is the silence being waited for
  if (earlyCandidate?.id === utterance.id && earlyCandidate.text === utterance.text) return
  cancelEarlyHint()
  if (settings.conversationHintMode !== 'auto') return
  if (settings.conversationSilenceMs <= EARLY_IDLE) return
  if (!shouldTriggerAutoQuestion(utterance.text) || !enoughToAnswer(utterance.text)) return
  const waiting = waitingCard()
  if (!waiting && utterance.id <= hintedUpTo) return
  earlyCandidate = { id: utterance.id, text: utterance.text }
  earlyTimer = setTimeout(() => {
    earlyTimer = null
    const open = openUtterance()
    if (open?.id !== utterance.id) return
    // Taken by a newer request (the shortcut) in the meantime
    const card = waitingCard()
    if (!card && open.id <= hintedUpTo) return
    const fromId = card ? card.fromId : hintedUpTo + 1
    void startHint(card ?? createCard(fromId, open.id), fromId, open.id, 'auto', undefined, true)
  }, EARLY_IDLE)
}

function onSentenceFinished(utterance: Utterance) {
  cancelEarlyHint()
  clearStatementWait()
  // A withdrawn hint was promised: finish it whatever the mode is by now
  const waiting = waitingCard()
  if (waiting) {
    const mergedText = utterances
      .filter((u) => u.source !== 'microphone' && u.id >= waiting.fromId && u.id <= utterance.id)
      .map((u) => u.text.trim())
      .join(' ')
    autoHintMeta.set(waiting.id, {
      startedAt: Date.now(),
      hadQuestion: looksLikeQuestion(mergedText)
    })
    void startHint(waiting, waiting.fromId, utterance.id, 'auto')
    return
  }
  // Started early on this sentence: it stands, unless the final text says more
  const early = hints.find((card) => earlyStarts.get(card.id)?.utteranceId === utterance.id)
  if (early) {
    const rewrite =
      (early.status === 'streaming' || early.status === 'done') && outgrown(early, utterance)
    earlyStarts.delete(early.id)
    if (rewrite) {
      autoHintMeta.set(early.id, {
        startedAt: Date.now(),
        hadQuestion: looksLikeQuestion(utterance.text)
      })
      void startHint(early, early.fromId, utterance.id, 'auto')
    }
    return
  }
  if (settings.conversationHintMode !== 'auto') return
  if (utterance.id <= hintedUpTo) return

  // Skip interviewer backchannels ("hmm", "okay", "right", "thanks", "thank you") and tiny remarks
  if (shouldIgnoreAutoUtterance(utterance.text)) {
    const hasPendingSetup = utterances.some(
      (u) =>
        u.source !== 'microphone' &&
        u.id > hintedUpTo &&
        u.id < utterance.id &&
        !shouldIgnoreAutoUtterance(u.text)
    )
    if (!hasPendingSetup) {
      hintedUpTo = utterance.id
    }
    return
  }

  const fromId = hintedUpTo + 1
  const pendingText = utterances
    .filter((u) => u.source !== 'microphone' && u.id >= fromId && u.id <= utterance.id)
    .map((u) => u.text.trim())
    .filter(Boolean)
    .join(' ')

  // In Auto mode, ONLY trigger when an interview question starter word/phrase is detected;
  // otherwise keep waiting calmly in Question Clipboard without triggering.
  if (!shouldTriggerAutoQuestion(utterance.text) && !shouldTriggerAutoQuestion(pendingText)) {
    return
  }

  // If Part 2 arrives right after an auto-triggered Part 1, abort & merge into one call
  const mergeCard = mergeableRecentAutoCard(utterance)
  if (mergeCard) {
    stopStream(mergeCard.id)
    const combinedText = utterances
      .filter((u) => u.source !== 'microphone' && u.id >= mergeCard.fromId && u.id <= utterance.id)
      .map((u) => u.text.trim())
      .join(' ')
    autoHintMeta.set(mergeCard.id, {
      startedAt: Date.now(),
      hadQuestion: shouldTriggerAutoQuestion(combinedText)
    })
    void startHint(mergeCard, mergeCard.fromId, utterance.id, 'auto')
    return
  }

  const card = createCard(fromId, utterance.id)
  autoHintMeta.set(card.id, {
    startedAt: Date.now(),
    hadQuestion: true
  })
  void startHint(card, fromId, utterance.id, 'auto')
}

function createCard(fromId: number, toId: number): HintCard {
  const card: HintCard = {
    id: nextHintId++,
    fromId,
    toId,
    source: 'auto',
    status: 'streaming',
    text: '',
    reasoning: ''
  }
  hints.push(card)
  return card
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** A hint worth remembering: finished, and with something to say */
function answered(card: HintCard): boolean {
  return card.status === 'done' && !!card.text.trim() && !card.text.includes(NO_REPLY)
}

/** The latest hints written for earlier sentences, each cut to its start (the opening line comes first) */
function recentHints(fromId: number): string[] {
  return hints
    .filter((card) => card.toId < fromId && answered(card))
    .slice(-CONTEXT_HINTS)
    .map((card) => cut(card.text.trim(), CONTEXT_HINT_CHARS))
}

/** The last sentence the memo may take in: all but the latest few, and never part of a card */
function memoBoundary(): number {
  let upTo = 0
  let kept = 0
  let keptChars = 0
  for (let i = utterances.length - 1; i >= 0; i--) {
    if (kept >= MEMO_KEEP || keptChars >= MEMO_KEEP_CHARS) {
      upTo = utterances[i].id
      break
    }
    kept++
    keptChars += utterances[i].text.length
  }
  // A card goes in with all its sentences once it is settled, or not yet
  for (const card of [...hints].reverse()) {
    const unsettled = card.status === 'streaming' || card.status === 'waiting'
    if (card.fromId <= upTo && (card.toId > upTo || unsettled)) upTo = card.fromId - 1
  }
  // Independent speakers can leave an older sentence open while the other continues.
  const open = utterances.find((u) => !u.final)
  if (open) upTo = Math.min(upTo, open.id - 1)
  return upTo
}

/** Sentences after the memo up to `upTo`, each followed by the hint written for it */
function memoTranscript(upTo: number): string {
  const lines: string[] = []
  for (const utterance of utterances) {
    if (utterance.id <= memoUpTo || utterance.id > upTo || !utterance.text.trim()) continue
    lines.push(
      `${utterance.source === 'microphone' ? 'Me (Actual Answer)' : 'Other Party'}: ${utterance.text.trim()}`
    )
    for (const card of hints) {
      if (card.toId === utterance.id && answered(card)) {
        lines.push(`Hint: ${cut(card.text.trim(), MEMO_HINT_CHARS)}`)
      }
    }
  }
  return lines.join('\n')
}

/** Fold the sentences the context window is about to let go of into the memo */
async function updateMemo(): Promise<void> {
  if (memoController || Date.now() < memoRetryAt) return
  if (!getModeProfile('conversation').apiKey) return
  const upTo = memoBoundary()
  const fresh = utterances.filter((u) => u.id > memoUpTo && u.id <= upTo && u.text.trim())
  const freshChars = fresh.reduce((sum, u) => sum + u.text.length, 0)
  if (fresh.length < MEMO_BATCH && freshChars < MEMO_BATCH_CHARS) return

  const controller = new AbortController()
  memoController = controller
  const prompt = `[Current Memo]\n${memo || '(Empty)'}\n\n[New Conversation Segment]\n${memoTranscript(upTo)}`
  const outcome = await consumeStream(
    (signal) => getMemoStream(MEMO_SYSTEM, prompt, signal),
    controller,
    () => {}
  )
  // The conversation was cleared meanwhile
  if (memoController !== controller) return
  memoController = null
  const text = outcome.text.trim()
  if (outcome.status !== 'complete' || !text) {
    if (outcome.status === 'failed') {
      console.error('Error updating the conversation memo:', outcome.error)
    }
    memoRetryAt = Date.now() + MEMO_RETRY
    return
  }
  memo = cut(text, MEMO_CHARS)
  memoUpTo = upTo
  // More may have fallen behind while this one was written
  void updateMemo()
}

function resetMemo() {
  memoController?.abort()
  memoController = null
  memo = ''
  memoUpTo = 0
  memoRetryAt = 0
}

/**
 * Send the system prompt ahead of the next hint (see `getPrewarmStream`), cut
 * off at its first chunk. Failures stay silent: the hint itself will tell.
 */
function prewarm() {
  if (!getModeProfile('conversation').apiKey) return
  lastRequestAt = Date.now()
  const controller = new AbortController()
  setTimeout(() => controller.abort(), PREWARM_TIMEOUT)
  void consumeStream(getPrewarmStream, controller, () => controller.abort()).then((outcome) => {
    if (outcome.status === 'failed') console.error('Error prewarming:', outcome.error)
  })
}

function startKeepWarm() {
  stopKeepWarm()
  prewarm()
  keepWarmTimer = setInterval(() => {
    if (Date.now() - lastRequestAt >= PREWARM_IDLE) prewarm()
  }, PREWARM_CHECK)
}

function stopKeepWarm() {
  if (keepWarmTimer) clearInterval(keepWarmTimer)
  keepWarmTimer = null
}

/**
 * The request for one hint: earlier sentences and the latest hints as
 * context, then the ones the hint is for. `previous` asks for a different take
 * on an earlier hint. `early`: the last sentence is not final yet, but read as
 * a finished question (see `scheduleEarlyHint`), so it is not marked unfinished.
 */
function buildMessages(
  fromId: number,
  toId: number,
  previous?: string,
  early = false
): ModelMessage[] {
  const context: string[] = []
  let chars = 0
  const earlier = utterances.filter(
    (u) => u.text.trim() && (u.id < fromId || u.source === 'microphone')
  )
  const hasSelf = earlier.some((u) => u.source === 'microphone')
  // Most recent first, until the budget runs out
  for (let i = earlier.length - 1; i >= 0 && context.length < CONTEXT_UTTERANCES; i--) {
    const text = hasSelf
      ? `${earlier[i].source === 'microphone' ? 'Me (Actual Answer)' : 'Other Party'}: ${earlier[i].text}`
      : earlier[i].text
    chars += text.length
    if (chars > CONTEXT_CHARS && context.length > 0) break
    context.unshift(text)
  }

  const focus = utterances.filter(
    (u) => u.source !== 'microphone' && u.id >= fromId && u.id <= toId && u.text.trim()
  )
  const unfinished = !early && focus.length > 0 && !focus[focus.length - 1].final
  const given = recentHints(fromId)

  const parts: string[] = []
  if (memo && fromId > memoUpTo) {
    parts.push(`[Earlier Conversation Memo] (Summary of earlier dialogue; keep hints consistent with it)\n${memo}`)
  }
  if (context.length > 0)
    parts.push(
      `${hasSelf ? '[Earlier Conversation Transcript] ("Me (Actual Answer)" is what the user actually said)' : '[What the Other Party Said Earlier]'}\n${context.join('\n')}`
    )
  if (given.length > 0) {
    parts.push(
      `[Your Recent Hints (Excerpts)]\n${given.join('\n---\n')}\n\nIf the other party is following up, continue along this thread without repeating what you already gave.`
    )
  }
  parts.push(
    `[What the Other Party Just Said]${unfinished ? ' (Still speaking)' : ''}\n${focus.map((u) => u.text).join('\n')}`
  )
  if (previous?.trim()) {
    parts.push(
      `[Previous Hint Draft]\n${previous}\n\nProvide a new hint from a different angle without repeating the previous version.`
    )
  }
  return [{ role: 'user', content: parts.join('\n\n') }]
}

/** What the 外部知识库 is asked for a hint on `fromId`..`toId`, see `SHORT_QUERY_CHARS` */
function hintQuery(fromId: number, toId: number): string {
  const spoken = utterances.filter(
    (u) => u.source !== 'microphone' && u.id <= toId && u.text.trim()
  )
  const focus = spoken.filter((u) => u.id >= fromId).map((u) => u.text.trim())
  const before = spoken.filter((u) => u.id < fromId).at(-1)
  if (before && focus.join('').length < SHORT_QUERY_CHARS) focus.unshift(before.text.trim())
  return focus.join('\n')
}

/**
 * Write (or rewrite) `card` for utterances `fromId`..`toId`. `early`: before
 * the recogniser has ended the last of them (see `scheduleEarlyHint`)
 */
async function startHint(
  card: HintCard,
  fromId: number,
  toId: number,
  source: HintCard['source'],
  previous?: string,
  early = false
): Promise<void> {
  stopStream(card.id)
  earlyStarts.delete(card.id)
  const last = utterances.find((u) => u.id === toId)
  if (early && last) {
    earlyStarts.set(card.id, {
      utteranceId: toId,
      chars: countMeaningfulChars(last.text),
      hadCompleteQuestion: /[?？][\s\p{P}]*$/u.test(last.text.trim())
    })
  }
  Object.assign(card, {
    fromId,
    toId,
    source,
    status: 'streaming',
    text: '',
    reasoning: '',
    error: undefined,
    latencyMs: undefined
  } satisfies Partial<HintCard>)
  hintedUpTo = Math.max(hintedUpTo, toId)
  if (source === 'auto') armAutoCooldown(toId)
  publishHint(card)

  if (!getModeProfile('conversation').apiKey) {
    card.status = 'error'
    card.error = 'No API Key configured for Live Mode’s AI profile; set it in Settings -> AI Models'
    publishHint(card)
    return
  }

  const generation = (generations.get(card.id) ?? 0) + 1
  generations.set(card.id, generation)
  const stream: HintStream = { controller: new AbortController(), startedAt: Date.now() }
  streams.set(card.id, stream)
  lastRequestAt = stream.startedAt
  const messages = buildMessages(fromId, toId, previous, early)
  const query = hintQuery(fromId, toId)
  const outcome = await consumeStream(
    (signal) => getHintStream(messages, signal, query),
    stream.controller,
    (chunk) => {
      if (chunk.kind === 'reasoning') {
        // Kept on the card and shipped with its next publish; reasoning is not
        // streamed per-chunk the way the hint text is
        card.reasoning += chunk.delta
        return
      }
      card.latencyMs ??= Date.now() - stream.startedAt
      card.text += chunk.delta
      send('conversation-hint-chunk', card.id, chunk.delta)
    }
  )
  // A newer request took the card over, or the conversation was cleared
  if (generations.get(card.id) !== generation) return
  streams.delete(card.id)
  // Stopped by the user or withdrawn because the other side kept talking:
  // whoever aborted it has already updated the card
  if (outcome.status === 'aborted') return
  if (outcome.status === 'failed') {
    console.error('Error streaming hint:', outcome.error)
    card.status = 'error'
    card.error = extractErrorMessage(outcome.error)
    publishHint(card)
    return
  }
  card.status = 'done'
  publishHint(card)
}

/**
 * The shortcut / button: a hint now. Brings the card being written (or waiting)
 * up to date, else opens one for everything not yet hinted, else rewrites the
 * last hint. Returns false when there is nothing at all to hint yet, for a
 * phone's 出提示 that cannot see the notice on the desktop.
 */
export function requestHint(): boolean {
  clearStatementWait()
  const latest = utterances.findLast((u) => u.source !== 'microphone')
  const current = [...hints]
    .reverse()
    .find((card) => card.status === 'streaming' || card.status === 'waiting')

  if (current) {
    const toId = Math.max(current.toId, latest?.id ?? 0)
    // Already writing exactly this; starting over would only lose what is there
    if (current.status === 'streaming' && toId === current.toId) return true
    void startHint(current, current.fromId, toId, 'manual')
    return true
  }
  if (latest && latest.id > hintedUpTo) {
    void startHint(createCard(hintedUpTo + 1, latest.id), hintedUpTo + 1, latest.id, 'manual')
    return true
  }
  const last = hints.at(-1)
  if (last) {
    void startHint(last, last.fromId, last.toId, 'manual', last.text)
    return true
  }
  send('conversation-notice', 'No speech from the other party detected yet')
  return false
}

export function getDraftQuestion(): string {
  return draftQuestion
}

export function setDraftQuestion(text: string, notifyRenderer = true): void {
  const next = typeof text === 'string' ? text : ''
  if (next === draftQuestion) return
  draftQuestion = next
  markMobileDirty()
  if (notifyRenderer) {
    const mainWindow = global.mainWindow
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('conversation-draft-updated', draftQuestion)
    }
  }
}

export function ingestClipboardQuestion(
  rawText: string,
  autoTrigger = true
): { ok: boolean; submitted?: boolean; ignored?: boolean; message?: string } {
  const incoming = typeof rawText === 'string' ? rawText.trim() : ''
  if (!incoming) return { ok: false, message: 'Empty question text' }

  const isAuto = settings.conversationHintMode === 'auto'
  if (isAuto && autoTrigger) {
    if (!draftQuestion.trim() && isUnwantedAutoClipboardText(incoming)) {
      return { ok: true, ignored: true }
    }
    const combined = draftQuestion.trim() ? `${draftQuestion.trim()} ${incoming}` : incoming
    if (shouldTriggerAutoQuestion(combined)) {
      const ok = askConversationQuestion(combined, 'auto')
      return { ok, submitted: ok }
    }
    setDraftQuestion(combined, true)
    return { ok: true, submitted: false }
  }

  const combined = draftQuestion.trim() ? `${draftQuestion.trim()} ${incoming}` : incoming
  setDraftQuestion(combined, true)
  return { ok: true, submitted: false }
}

/**
 * Submit a staged or pasted question from the UI Question Clipboard box or mobile.
 * If the text matches unhinted speaker utterances verbatim, reuse that span;
 * otherwise record a clean final speaker utterance so context, memo, and card
 * headers reflect the exact question the user submitted.
 */
export function askConversationQuestion(
  rawQuestion: string,
  source: HintCard['source'] = 'manual'
): boolean {
  cancelEarlyHint()
  clearStatementWait()
  const question = rawQuestion.trim()
  if (!question) {
    send('conversation-notice', 'Please enter or paste a question first')
    return false
  }
  setDraftQuestion('', true)

  const unhinted = utterances.filter((u) => u.source !== 'microphone' && u.id > hintedUpTo)
  const latestUnhinted = unhinted.at(-1)
  const normalized = (text: string) => text.replace(/\s+/g, ' ').trim()

  if (
    latestUnhinted &&
    normalized(unhinted.map((u) => u.text).join(' ')) === normalized(question)
  ) {
    const fromId = hintedUpTo + 1
    const card = createCard(fromId, latestUnhinted.id)
    void startHint(card, fromId, latestUnhinted.id, source)
    return true
  }

  // Mark any raw unhinted ASR fragments from this turn as covered so a later
  // generic requestHint() doesn't re-answer the unedited raw fragments.
  if (latestUnhinted) {
    for (const u of unhinted) {
      if (!u.final) {
        u.final = true
        publishUtterance(u)
      }
    }
    hintedUpTo = Math.max(hintedUpTo, latestUnhinted.id)
  }

  const utterance: Utterance = {
    id: nextUtteranceId++,
    text: question,
    final: true,
    source: 'system'
  }
  utterances.push(utterance)
  startedAt ||= Date.now()
  publishUtterance(utterance)

  const card = createCard(utterance.id, utterance.id)
  void startHint(card, utterance.id, utterance.id, source)
  return true
}

/**
 * Stop every hint being written, and give up on the withdrawn ones. Returns
 * whether there was any, for a phone's 停止 that cannot see the desktop
 */
export function stopHints(): boolean {
  cancelEarlyHint()
  clearStatementWait()
  let stopped = false
  for (const card of hints) {
    if (card.status === 'streaming') {
      stopStream(card.id)
      card.status = 'stopped'
      publishHint(card)
      stopped = true
    } else if (card.status === 'waiting') {
      card.status = 'stopped'
      publishHint(card)
      stopped = true
    }
  }
  return stopped
}

export function clearConversation(): void {
  for (const id of [...streams.keys()]) stopStream(id)
  cancelEarlyHint()
  clearStatementWait()
  earlyStarts.clear()
  autoHintMeta.clear()
  resetAutoCooldown()
  resetMemo()
  // The last changes still go into this conversation's file; the next one gets its own
  if (saveTimer) saveNow()
  utterances = []
  hints = []
  nextUtteranceId = 1
  nextHintId = 1
  hintedUpTo = 0
  startedAt = 0
  draftQuestion = ''
  send('conversation-cleared')
}

export function setConversationAutoScroll(enabled: boolean): void {
  if (autoScrollEnabled === enabled) return
  autoScrollEnabled = enabled
  markMobileDirty()
}

function getSnapshot(): ConversationSnapshot {
  return {
    utterances: utterances.map((u) => ({ ...u })),
    hints: hints.map((card) => ({ ...card })),
    listening: isTranscriptionRunning('conversation')
  }
}

registerMobileSource('conversation', () => {
  const recent = hints.slice(-MOBILE_HINTS)
  const from = recent[0]?.fromId ?? 0
  return {
    utterances: utterances
      .filter((u) => u.id >= from || (hintedUpTo > 0 ? u.id > hintedUpTo : true))
      .slice(-MOBILE_UTTERANCES)
      .map((u) => ({ ...u })),
    hints: recent.map(({ id, fromId, toId, status, text, error, source, latencyMs, reasoning }) => ({
      id,
      fromId,
      toId,
      status,
      text,
      error,
      source,
      latencyMs,
      ...(reasoning ? { reasoning: reasoning.slice(-MOBILE_REASONING_LIMIT) } : {})
    })),
    listening: isTranscriptionRunning('conversation'),
    listenError,
    hintMode: settings.conversationHintMode,
    draftQuestion,
    transcriptHidden: Boolean(settings.conversationTranscriptHidden),
    teleprompterMode: Boolean(settings.teleprompterMode),
    autoScrollEnabled,
    autoScrollSpeed: settings.autoScrollSpeed ?? 0.2,
    ...(sceneName ? { sceneName } : {}),
    ...(settings.theme ? { theme: settings.theme } : {})
  }
})

onClipboardIngest?.((text, autoTrigger) => ingestClipboardQuestion(text, autoTrigger))

onConversationSentence(handleSentence)

onTranscriptionStart((purpose) => {
  if (purpose !== 'conversation') return
  listenError = undefined
  markMobileDirty()
  startKeepWarm()
})

onTranscriptionError((message) => {
  if (!isTranscriptionRunning('conversation')) return
  listenError = message
  markMobileDirty()
})

// Stopping mid-sentence keeps what was heard: the recogniser will not finish it now
onTranscriptionEnd(() => {
  cancelEarlyHint()
  stopKeepWarm()
  markMobileDirty()
  // ASR may have drained the other side already while own speech remains open.
  const open = openUtterance()
  for (const utterance of utterances.filter((u) => !u.final)) {
    utterance.final = true
    publishUtterance(utterance)
  }
  const waiting = waitingCard()
  if (waiting) {
    clearStatementWait()
    void startHint(waiting, waiting.fromId, Math.max(waiting.toId, open?.id ?? 0), 'auto')
    return
  }
  if (statementTimer) {
    clearStatementWait()
    flushStatementWait()
  }
})

// Turned on (or pointed at another folder) mid-conversation: save what is there already
onSettingsChanged((previous) => {
  if (settings.conversationHintMode === 'manual' && previous.conversationHintMode !== 'manual') {
    resetAutoCooldown()
  }
  if (!settings.conversationAutoSave) return
  if (
    previous.conversationAutoSave &&
    previous.conversationSaveDir === settings.conversationSaveDir
  ) {
    return
  }
  scheduleSave()
})

// A change still waiting for its save would go down with the process
app.on('will-quit', () => {
  if (!saveTimer) return
  clearTimeout(saveTimer)
  saveTimer = null
  if (settings.conversationAutoSave) saveConversationSync({ startedAt, utterances, hints })
})

ipcMain.handle('conversation:get-snapshot', () => getSnapshot())
ipcMain.handle('conversation:request-hint', () => requestHint())
ipcMain.handle('conversation:ask-question', (_event, question: unknown) =>
  askConversationQuestion(typeof question === 'string' ? question : '')
)
ipcMain.handle('conversation:set-draft', (_event, text: unknown) => {
  setDraftQuestion(typeof text === 'string' ? text : '', false)
})
ipcMain.handle('conversation:sync-ui-state', (_event, patch: unknown) => {
  if (!patch || typeof patch !== 'object') return
  const p = patch as { autoScrollEnabled?: unknown; sceneName?: unknown }
  let dirty = false
  if (typeof p.autoScrollEnabled === 'boolean' && p.autoScrollEnabled !== autoScrollEnabled) {
    autoScrollEnabled = p.autoScrollEnabled
    dirty = true
  }
  if (typeof p.sceneName === 'string' && p.sceneName !== sceneName) {
    sceneName = p.sceneName
    dirty = true
  }
  if (dirty) markMobileDirty()
})
ipcMain.handle('conversation:stop-hints', () => stopHints())
ipcMain.handle('conversation:clear', () => clearConversation())
ipcMain.handle('clipboard:read-text', () => clipboard.readText())
ipcMain.handle('clipboard:write-text', (_event, text: unknown) => {
  clipboard.writeText(typeof text === 'string' ? text : '')
})
// A start that failed in the page: the audio capture never reaches recognition,
// so only the page knows why, and a phone that asked for it would hear nothing
ipcMain.handle('conversation:listen-failed', (_event, message: unknown) => {
  listenError = String(message || 'Failed to start listening')
  markMobileDirty()
})
