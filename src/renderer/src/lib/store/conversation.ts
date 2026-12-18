import { create } from 'zustand'
import {
  DEFAULT_AUTO_COOLDOWN_MS,
  isUnwantedAutoClipboardText,
  type ConversationSnapshot,
  type HintCard,
  type HintMode,
  type Utterance
} from '../../../../shared/conversation'

/**
 * 对话模式's page state: a copy of what main holds (see main conversation.ts),
 * refreshed from a snapshot on mount and kept current by its events.
 */
interface ConversationState {
  utterances: Utterance[]
  hints: HintCard[]
  hintMode: HintMode
  errorMessage: string | null
  /** The hint whose sentences are highlighted in the transcript */
  focusedHintId: number | null
  /** Active-reading screen lock: pinned hint card id so incoming answers queue instead of overwriting */
  lockedCardId: number | null
  /** Number of read lines dimmed per hint card in teleprompter mode */
  teleprompterLinesRead: Record<number, number>
  /** Editable question text staged from Groq speech or pasted from clipboard */
  draftQuestion: string
  /** Last speech string auto-synced into `draftQuestion` so manual edits aren't overwritten */
  lastSyncedSpeech: string
  /** Utterance ID threshold for the active listen turn */
  turnUtteranceStartId: number
  /** Post-trigger cooldown duration (ms) in Auto mode */
  autoCooldownMs: number
  /** Epoch ms until which Auto mode ignores follow-up speech & clipboard staging */
  autoCooldownUntil: number
  /** Last auto HintCard ID that armed `autoCooldownUntil` */
  autoCooldownCardId: number
}

interface ConversationStore extends ConversationState {
  applySnapshot: (snapshot: ConversationSnapshot) => void
  upsertUtterance: (utterance: Utterance) => void
  removeUtterance: (id: number) => void
  /** Main's copy of a card is complete: it replaces whatever chunks came before */
  upsertHint: (card: HintCard) => void
  appendHintText: (chunks: Map<number, string>) => void
  clear: () => void
  setHintMode: (mode: HintMode) => void
  setAutoCooldownMs: (ms: number) => void
  setErrorMessage: (message: string | null) => void
  setFocusedHintId: (id: number | null) => void
  setLockedCardId: (id: number | null) => void
  advanceTeleprompterLine: (cardId: number, maxLines: number) => void
  setTeleprompterLine: (cardId: number, count: number) => void
  setDraftQuestion: (text: string) => void
  beginListeningTurn: () => void
  syncHeardSpeechToDraft: () => void
  markQuestionSubmitted: () => void
}

function collectTurnSpeech(utterances: Utterance[], fromId: number, hintMode: HintMode): string {
  return utterances
    .filter((u) => {
      if (u.source === 'microphone' || u.id < fromId) return false
      // In Auto mode only, ignore cooldown-skipped follow-ups, "thanks",
      // hallucinations, or non-question remarks in Question Clipboard.
      // In Manual mode, every heard word is preserved without fail.
      if (hintMode === 'auto' && (u.autoIgnored || isUnwantedAutoClipboardText(u.text))) {
        return false
      }
      return true
    })
    .map((u) => u.text.trim())
    .filter(Boolean)
    .join(' ')
}

export const useConversationStore = create<ConversationStore>()((set) => ({
  utterances: [],
  hints: [],
  hintMode: 'manual',
  errorMessage: null,
  focusedHintId: null,
  lockedCardId: null,
  teleprompterLinesRead: {},
  draftQuestion: '',
  lastSyncedSpeech: '',
  turnUtteranceStartId: 1,
  autoCooldownMs: DEFAULT_AUTO_COOLDOWN_MS,
  autoCooldownUntil: 0,
  autoCooldownCardId: 0,
  applySnapshot: ({ utterances, hints }) =>
    set((state) => {
      const nextTurnStart =
        state.utterances.length === 0 && utterances.length > 0
          ? Math.max(
              1,
              ...hints.map((h) => h.toId + 1)
            )
          : state.turnUtteranceStartId
      const heard = collectTurnSpeech(utterances, nextTurnStart, state.hintMode)
      const shouldSync =
        heard.length > 0 &&
        (state.draftQuestion === state.lastSyncedSpeech || !state.draftQuestion.trim())
      return {
        utterances,
        hints,
        turnUtteranceStartId: nextTurnStart,
        ...(shouldSync ? { draftQuestion: heard, lastSyncedSpeech: heard } : {})
      }
    }),
  upsertUtterance: (utterance) =>
    set((state) => {
      const inAutoCooldown =
        state.hintMode === 'auto' &&
        utterance.source !== 'microphone' &&
        (Boolean(utterance.autoIgnored) ||
          (state.autoCooldownMs > 0 &&
            state.autoCooldownUntil > 0 &&
            Date.now() < state.autoCooldownUntil &&
            utterance.id >= state.turnUtteranceStartId))

      const normalizedUtterance = inAutoCooldown ? { ...utterance, autoIgnored: true } : utterance
      const index = state.utterances.findIndex((u) => u.id === utterance.id)
      const utterances =
        index === -1
          ? [...state.utterances, normalizedUtterance]
          : state.utterances.map((u, i) => (i === index ? normalizedUtterance : u))

      const nextTurnStart = inAutoCooldown
        ? Math.max(state.turnUtteranceStartId, utterance.id + 1)
        : state.turnUtteranceStartId

      const heard = collectTurnSpeech(utterances, nextTurnStart, state.hintMode)
      const canAutoFill =
        utterance.source !== 'microphone' &&
        !inAutoCooldown &&
        (state.draftQuestion === state.lastSyncedSpeech || !state.draftQuestion.trim())

      return {
        utterances,
        turnUtteranceStartId: nextTurnStart,
        ...(canAutoFill ? { draftQuestion: heard, lastSyncedSpeech: heard } : {})
      }
    }),
  removeUtterance: (id) =>
    set((state) => ({ utterances: state.utterances.filter((u) => u.id !== id) })),
  upsertHint: (card) =>
    set((state) => {
      const index = state.hints.findIndex((h) => h.id === card.id)
      const hints =
        index === -1
          ? [...state.hints, card]
          : state.hints.map((h, i) => (i === index ? card : h))

      // When an Auto hint starts or finishes, clear the covered speech turn from
      // Question Clipboard (unless the user manually edited it) and arm the 3-4s
      // post-trigger cooldown so immediate follow-up chatter isn't pasted.
      if (card.source === 'auto' && card.status !== 'waiting' && card.status !== 'stopped') {
        const nextTurnStart = Math.max(state.turnUtteranceStartId, card.toId + 1)
        const remaining = collectTurnSpeech(state.utterances, nextTurnStart, state.hintMode)
        const canAutoSync =
          state.draftQuestion === state.lastSyncedSpeech || !state.draftQuestion.trim()
        const armCooldown =
          state.hintMode === 'auto' &&
          state.autoCooldownMs > 0 &&
          card.id > state.autoCooldownCardId
        return {
          hints,
          turnUtteranceStartId: nextTurnStart,
          ...(armCooldown
            ? {
                autoCooldownUntil: Date.now() + state.autoCooldownMs,
                autoCooldownCardId: card.id
              }
            : {}),
          ...(canAutoSync ? { draftQuestion: remaining, lastSyncedSpeech: remaining } : {})
        }
      }

      return { hints }
    }),
  appendHintText: (chunks) =>
    set((state) => ({
      hints: state.hints.map((h) =>
        chunks.has(h.id) ? { ...h, text: h.text + chunks.get(h.id) } : h
      )
    })),
  clear: () =>
    set((state) => ({
      utterances: [],
      hints: [],
      hintMode: state.hintMode,
      errorMessage: null,
      focusedHintId: null,
      lockedCardId: null,
      teleprompterLinesRead: {},
      draftQuestion: '',
      lastSyncedSpeech: '',
      turnUtteranceStartId: 1,
      autoCooldownUntil: 0,
      autoCooldownCardId: 0
    })),
  setHintMode: (hintMode) =>
    set((state) => {
      if (state.hintMode === hintMode) return {}
      const maxHintedToId = state.hints.reduce((max, h) => Math.max(max, h.toId), 0)
      const nextTurnStart =
        hintMode === 'auto'
          ? Math.max(state.turnUtteranceStartId, maxHintedToId + 1)
          : state.turnUtteranceStartId
      const heard = collectTurnSpeech(state.utterances, nextTurnStart, hintMode)
      const canAutoSync =
        state.draftQuestion === state.lastSyncedSpeech || !state.draftQuestion.trim()
      return {
        hintMode,
        turnUtteranceStartId: nextTurnStart,
        ...(hintMode === 'manual' ? { autoCooldownUntil: 0 } : {}),
        ...(canAutoSync ? { draftQuestion: heard, lastSyncedSpeech: heard } : {})
      }
    }),
  setAutoCooldownMs: (ms) =>
    set({ autoCooldownMs: Number.isFinite(ms) ? Math.max(0, ms) : DEFAULT_AUTO_COOLDOWN_MS }),
  setErrorMessage: (errorMessage) => set({ errorMessage }),
  setFocusedHintId: (focusedHintId) => set({ focusedHintId }),
  setLockedCardId: (lockedCardId) => set({ lockedCardId }),
  advanceTeleprompterLine: (cardId, maxLines) =>
    set((state) => {
      const current = state.teleprompterLinesRead[cardId] ?? 0
      const next = current >= maxLines ? 0 : current + 1
      return { teleprompterLinesRead: { ...state.teleprompterLinesRead, [cardId]: next } }
    }),
  setTeleprompterLine: (cardId, count) =>
    set((state) => ({
      teleprompterLinesRead: { ...state.teleprompterLinesRead, [cardId]: Math.max(0, count) }
    })),
  setDraftQuestion: (draftQuestion) => set({ draftQuestion }),
  beginListeningTurn: () =>
    set((state) => {
      const maxId = state.utterances.reduce((max, u) => Math.max(max, u.id), 0)
      const clearUnedited = state.draftQuestion === state.lastSyncedSpeech
      return {
        turnUtteranceStartId: maxId + 1,
        lastSyncedSpeech: '',
        autoCooldownUntil: 0,
        ...(clearUnedited ? { draftQuestion: '' } : {})
      }
    }),
  syncHeardSpeechToDraft: () =>
    set((state) => {
      const heard = collectTurnSpeech(state.utterances, state.turnUtteranceStartId, state.hintMode)
      if (!heard) {
        if (state.hintMode === 'auto' && state.draftQuestion === state.lastSyncedSpeech) {
          return { draftQuestion: '', lastSyncedSpeech: '' }
        }
        return {}
      }
      if (state.draftQuestion !== state.lastSyncedSpeech && state.draftQuestion.trim()) {
        return {}
      }
      return { draftQuestion: heard, lastSyncedSpeech: heard }
    }),
  markQuestionSubmitted: () =>
    set((state) => {
      const maxId = state.utterances.reduce((max, u) => Math.max(max, u.id), 0)
      return {
        draftQuestion: '',
        lastSyncedSpeech: '',
        turnUtteranceStartId: maxId + 1,
        autoCooldownUntil: 0
      }
    })
}))
