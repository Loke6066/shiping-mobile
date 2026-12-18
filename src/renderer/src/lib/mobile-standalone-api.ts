import { streamText, type ModelMessage } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { DEFAULT_API_BASE_URL, type ApiProfile, type AppMode } from '../../../shared/api-profile'
import {
  countMeaningfulChars,
  countWords,
  DEFAULT_AUTO_COOLDOWN_MS,
  isBackchannelOrFiller,
  isUnwantedAutoClipboardText,
  looksLikeQuestion,
  NO_REPLY,
  shouldTriggerAutoQuestion,
  type AudioSource,
  type ConversationSnapshot,
  type HintCard,
  type HintMode,
  type Utterance
} from '../../../shared/conversation'
import { readNativeClipboard, writeNativeClipboard } from './native-bridge'
import { buildInterviewContextPrompt } from '../../../shared/interview-profile'
import { estimateTokens, type KnowledgeDoc, type KnowledgeImportResult, type KnowledgePatch } from '../../../shared/knowledge'
import { buildRequestHeaders } from '../../../shared/request-headers'
import { DEFAULT_EXTERNAL_KNOWLEDGE, type ExternalKnowledgeSettings, type ExternalKnowledgeTestResult } from '../../../shared/external-knowledge'
import type { MobileSyncStatus } from '../../../shared/mobile'
import type { ProxyDetection, ProxySettings, ProxyTestResult } from '../../../shared/proxy'
import type { ToolbarActionName, ToolbarButtons } from '../../../shared/toolbar'
import type { AppSettings } from '../../../main/settings'
import type { AppState } from '../../../main/state'
import type { ListModelsOptions, ModelListResult } from '../../../main/model-list'
import type { TranscriptionOptions, TranscriptionPurpose } from '../../../main/transcription'
import type { MainAPI } from '../../../preload/index'

const APP_VERSION = '3.6.2-apk'
const KNOWLEDGE_STORAGE_KEY = 'shiping-mobile-knowledge-v1'
const GROQ_ASR_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
const GROQ_ASR_MODEL = 'whisper-large-v3-turbo'
const GROQ_SAMPLE_RATE = 16000
const GROQ_BYTES_PER_SECOND = GROQ_SAMPLE_RATE * 2
const GROQ_SPEECH_RMS = 85
const GROQ_MIN_BUFFER_RMS = 65
const GROQ_MIN_AUDIO_BYTES = Math.floor(GROQ_BYTES_PER_SECOND * 0.25)
const GROQ_MAX_SEGMENT_BYTES = GROQ_BYTES_PER_SECOND * 12
const GROQ_PREROLL_CHUNKS = 5
const DEFAULT_GROQ_PROMPT = 'Technical interview conversation in clear English.'

const GROQ_HALLUCINATION_EXACT = new Set([
  'thank you', 'thanks', 'thank you very much', 'thank you so much', 'thanks a lot',
  'thanks very much', 'thanks for watching', 'thank you for watching', 'thank you for listening',
  'thanks for listening', 'bye', 'bye bye', 'goodbye', 'you', 'music', 'applause', 'silence', 'the end'
])
const GROQ_HALLUCINATION_PATTERN =
  /^(?:\[.*\]|\(.*\)|\.+|…+)$|subtitles?\s+by|captions?\s+by|amara\.org|transcribed\s+by|请不吝点赞|订阅|转发|打赏|字幕|谢谢观看|感谢观看|谢谢大家|ありがとう|시청해주셔서/i
const NON_ENGLISH_SCRIPT = /[\u3000-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f]/u

export function isMobileStandaloneEnv(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as { electron?: unknown; Capacitor?: unknown }
  return !w.electron || Boolean(w.Capacitor)
}

type Listener = (...args: unknown[]) => void

export function createStandaloneMobileApi(): MainAPI {
  const listeners = new Map<string, Set<Listener>>()
  const emit = (channel: string, ...args: unknown[]) => {
    const set = listeners.get(channel)
    if (!set) return
    for (const fn of [...set]) {
      try {
        fn(...args)
      } catch (err) {
        console.error(`Standalone listener error (${channel}):`, err)
      }
    }
  }
  const on = (channel: string, fn: Listener) => {
    let set = listeners.get(channel)
    if (!set) {
      set = new Set()
      listeners.set(channel, set)
    }
    set.add(fn)
  }
  const off = (channel: string) => {
    listeners.delete(channel)
  }

  // ---- Runtime Settings & App State ----
  const runtimeSettings: Partial<AppSettings> & {
    apiProfiles: ApiProfile[]
    screenshotProfileId: string
    conversationProfileId: string
    customPrompt: string
    conversationPrompt: string
    conversationHintMode: HintMode
    conversationMinChars: number
    conversationSilenceMs: number
    conversationSmartDebounceMs: number
    conversationMergeWindowMs: number
    conversationAutoCooldownMs: number
    conversationAutoLockReading: boolean
    candidateResume: string
    jobDescription: string
    domainKeywords: string
    externalKnowledge: ExternalKnowledgeSettings
    dashscopeApiKey: string
  } = {
    apiProfiles: [],
    screenshotProfileId: '',
    conversationProfileId: '',
    apiBaseURL: '',
    apiKey: '',
    apiHeaders: '',
    model: '',
    disableThinking: false,
    reasoningEffort: '',
    customPrompt: '',
    conversationPrompt: '',
    conversationHintMode: 'manual',
    conversationMinChars: 4,
    conversationSilenceMs: 800,
    conversationSmartDebounceMs: 1900,
    conversationMergeWindowMs: 3500,
    conversationAutoCooldownMs: DEFAULT_AUTO_COOLDOWN_MS,
    conversationAutoLockReading: false,
    candidateResume: '',
    jobDescription: '',
    domainKeywords: '',
    externalKnowledge: { ...DEFAULT_EXTERNAL_KNOWLEDGE, modes: [] },
    dashscopeApiKey: ''
  }

  try {
    const rawSettings = localStorage.getItem('interview-coder-settings')
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings) as { state?: Partial<AppSettings> }
      if (parsed?.state && typeof parsed.state === 'object') {
        Object.assign(runtimeSettings, parsed.state)
      }
    }
  } catch {
    // ignore corrupt persisted settings
  }

  function resolveGroqApiKey(explicitKey: string): string {
    const direct = explicitKey.trim()
    if (direct.startsWith('gsk_')) return direct
    const ds = runtimeSettings.dashscopeApiKey.trim()
    if (ds.startsWith('gsk_')) return ds
    const fromProfile = runtimeSettings.apiProfiles.find((p) => p.apiKey?.trim().startsWith('gsk_'))?.apiKey?.trim()
    if (fromProfile) return fromProfile
    const flat = runtimeSettings.apiKey?.trim() || ''
    if (flat.startsWith('gsk_')) return flat
    return ''
  }

  async function writeClipboardBestEffort(text: string): Promise<void> {
    const clean = text.trim()
    if (!clean) return
    try {
      if (await writeNativeClipboard(clean)) return
      await navigator.clipboard?.writeText?.(clean)
    } catch {
      // Clipboard write may fail when app is backgrounded
    }
  }

  const appState: AppState = {
    ignoreMouse: false,
    inCoderPage: true,
    inConversationPage: false,
    inSettingsPage: false,
    listening: null,
    listenFailed: false
  }

  // ---- Knowledge Base in localStorage ----
  interface StoredKnowledge {
    docs: KnowledgeDoc[]
    texts: Record<string, string>
  }

  function loadKnowledge(): StoredKnowledge {
    try {
      const raw = localStorage.getItem(KNOWLEDGE_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as StoredKnowledge
        if (Array.isArray(parsed?.docs) && parsed?.texts) return parsed
      }
    } catch {
      // ignore
    }
    return { docs: [], texts: {} }
  }

  function saveKnowledge(data: StoredKnowledge): void {
    try {
      localStorage.setItem(KNOWLEDGE_STORAGE_KEY, JSON.stringify(data))
    } catch (err) {
      console.error('Failed to save mobile knowledge base:', err)
    }
  }

  function getKnowledgePrompt(mode: AppMode): string {
    const { docs, texts } = loadKnowledge()
    const used = docs.filter((d) => d.modes.includes(mode))
    if (used.length === 0) return ''
    return used
      .map((d) => {
        const content = texts[d.id] || ''
        return content ? `### ${d.name}\n${content}` : ''
      })
      .filter(Boolean)
      .join('\n\n')
  }

  // ---- AI Profile & Prompt Builder ----
  function getModeProfile(mode: AppMode): ApiProfile {
    const id = mode === 'screenshot' ? runtimeSettings.screenshotProfileId : runtimeSettings.conversationProfileId
    const found = runtimeSettings.apiProfiles.find((p) => p.id === id)
    if (found) return found
    return {
      id: '',
      name: '',
      apiBaseURL: runtimeSettings.apiBaseURL || '',
      apiKey: runtimeSettings.apiKey || '',
      apiHeaders: runtimeSettings.apiHeaders || '',
      model: runtimeSettings.model || '',
      disableThinking: Boolean(runtimeSettings.disableThinking),
      reasoningEffort: runtimeSettings.reasoningEffort || ''
    }
  }

  function getSystemPrompt(mode: AppMode, extra?: string): string | undefined {
    const prompt = mode === 'screenshot' ? runtimeSettings.customPrompt : runtimeSettings.conversationPrompt
    const candidateContext = buildInterviewContextPrompt({
      candidateResume: runtimeSettings.candidateResume,
      jobDescription: runtimeSettings.jobDescription,
      domainKeywords: runtimeSettings.domainKeywords
    })
    return [candidateContext, getKnowledgePrompt(mode), prompt, extra].filter(Boolean).join('\n\n') || undefined
  }

  function getModelId(profile: ApiProfile): string {
    const fallback = profile.apiBaseURL.includes('siliconflow')
      ? 'Qwen/Qwen3-VL-32B-Instruct'
      : profile.apiBaseURL.includes('groq.com')
        ? 'llama-3.3-70b-versatile'
        : 'gpt-4o'
    return profile.model || fallback
  }

  async function* streamModel(
    mode: AppMode,
    messages: ModelMessage[],
    abortSignal: AbortSignal,
    extraSystem?: string
  ): AsyncIterable<{ kind: 'reasoning' | 'text'; delta: string }> {
    const profile = getModeProfile(mode)
    if (!profile.apiKey?.trim()) {
      throw new Error(
        `No API Key configured for ${mode === 'screenshot' ? 'Screenshot Mode' : 'Live Mode'}; open Settings → AI Models`
      )
    }
    const provider = createOpenAICompatible({
      name: 'shiping-mobile',
      baseURL: (profile.apiBaseURL || '').trim() || DEFAULT_API_BASE_URL,
      apiKey: profile.apiKey.trim(),
      headers: buildRequestHeaders(profile.apiKey, profile.apiHeaders)
    })
    const { fullStream } = streamText({
      model: provider.chatModel(getModelId(profile)),
      system: getSystemPrompt(mode, extraSystem),
      messages,
      abortSignal,
      onError: (err) => {
        throw err.error ?? err
      }
    })
    for await (const part of fullStream) {
      if (part.type === 'reasoning-delta') yield { kind: 'reasoning', delta: part.text }
      else if (part.type === 'text-delta') yield { kind: 'text', delta: part.text }
    }
  }

  // ---- Conversation / Live Mode Engine ----
  const QUESTION_MIN_CHARS = 3
  let utterances: Utterance[] = []
  let hints: HintCard[] = []
  let nextUtteranceId = 1
  let nextHintId = 1
  let hintedUpTo = 0
  let autoCooldownUntil = 0
  let autoCooldownToId = 0
  const ignoredAutoUtteranceIds = new Set<number>()
  let statementTimer: ReturnType<typeof setTimeout> | null = null
  const autoHintMeta = new Map<number, { startedAt: number; hadQuestion: boolean }>()
  const hintStreams = new Map<number, AbortController>()
  const hintGenerations = new Map<number, number>()

  function autoCooldownMs(): number {
    const raw = (runtimeSettings as { conversationAutoCooldownMs?: unknown }).conversationAutoCooldownMs
    if (raw === undefined || raw === null) return DEFAULT_AUTO_COOLDOWN_MS
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? Math.max(0, parsed) : DEFAULT_AUTO_COOLDOWN_MS
  }

  function isDuringAutoCooldown(utteranceId: number): boolean {
    if (runtimeSettings.conversationHintMode !== 'auto') return false
    if (ignoredAutoUtteranceIds.has(utteranceId)) return true
    return autoCooldownUntil > 0 && Date.now() < autoCooldownUntil && utteranceId > autoCooldownToId
  }

  function answeredCard(card: HintCard): boolean {
    return card.status !== 'stopped' && !card.text.includes(NO_REPLY)
  }

  function convMinChars(): number {
    return runtimeSettings.conversationMinChars || 1
  }

  function enoughToAnswer(text: string): boolean {
    const needed = looksLikeQuestion(text) ? Math.min(convMinChars(), QUESTION_MIN_CHARS) : convMinChars()
    return countMeaningfulChars(text) >= needed
  }

  function shouldIgnoreAutoUtterance(text: string): boolean {
    if (isBackchannelOrFiller(text) || !enoughToAnswer(text)) return true
    if (runtimeSettings.conversationAutoLockReading && hints.some(answeredCard)) {
      const hasCjk = /[\u4e00-\u9fff]/.test(text)
      if (!hasCjk && !looksLikeQuestion(text) && countWords(text) < 5) return true
    }
    return false
  }

  function clearStatementWait() {
    if (statementTimer) clearTimeout(statementTimer)
    statementTimer = null
  }

  function resetConvTimers() {
    clearStatementWait()
    autoCooldownUntil = 0
    autoCooldownToId = 0
    ignoredAutoUtteranceIds.clear()
    autoHintMeta.clear()
  }

  function mergeableRecentAutoCard(utterance: Utterance): HintCard | undefined {
    if (autoCooldownMs() > 0 && Date.now() < autoCooldownUntil) return undefined
    const windowMs = Number(runtimeSettings.conversationMergeWindowMs) || 0
    if (windowMs <= 0) return undefined
    const last = hints.at(-1)
    if (!last || last.source !== 'auto') return undefined
    if (last.toId >= utterance.id) return undefined
    const meta = autoHintMeta.get(last.id)
    if (!meta || Date.now() - meta.startedAt > windowMs) return undefined
    if (!shouldTriggerAutoQuestion(utterance.text)) return undefined
    if (last.status === 'streaming') return last
    if (!meta.hadQuestion) return last
    return undefined
  }

  function buildHintMessages(fromId: number, toId: number, previous?: string): ModelMessage[] {
    const earlier = utterances
      .filter((u) => u.text.trim() && (u.id < fromId || u.source === 'microphone'))
      .slice(-16)
    const focus = utterances.filter(
      (u) => u.source !== 'microphone' && u.id >= fromId && u.id <= toId && u.text.trim()
    )
    const recent = hints
      .filter((c) => c.toId < fromId && c.status === 'done' && c.text.trim() && !c.text.includes(NO_REPLY))
      .slice(-4)
      .map((c) => c.text.trim().slice(0, 280))
    const parts: string[] = []
    if (earlier.length > 0) {
      parts.push(`[What the Other Party Said Earlier]\n${earlier.map((u) => u.text).join('\n')}`)
    }
    if (recent.length > 0) {
      parts.push(`[Your Recent Hints (Excerpts)]\n${recent.join('\n---\n')}`)
    }
    parts.push(`[What the Other Party Just Said]\n${focus.map((u) => u.text).join('\n')}`)
    if (previous?.trim()) {
      parts.push(`[Previous Hint Draft]\n${previous}\n\nProvide a fresh hint without repeating.`)
    }
    return [{ role: 'user', content: parts.join('\n\n') }]
  }

  async function runHintCard(
    card: HintCard,
    fromId: number,
    toId: number,
    source: HintCard['source'],
    previous?: string
  ): Promise<void> {
    hintStreams.get(card.id)?.abort()
    const controller = new AbortController()
    hintStreams.set(card.id, controller)
    const gen = (hintGenerations.get(card.id) ?? 0) + 1
    hintGenerations.set(card.id, gen)
    const startedAt = Date.now()
    Object.assign(card, {
      fromId,
      toId,
      source,
      status: 'streaming' as const,
      text: '',
      reasoning: '',
      error: undefined,
      latencyMs: undefined
    })
    hintedUpTo = Math.max(hintedUpTo, toId)
    if (source === 'auto' && autoCooldownMs() > 0) {
      autoCooldownUntil = Date.now() + autoCooldownMs()
      autoCooldownToId = Math.max(autoCooldownToId, toId)
    }
    emit('conversation-hint', { ...card })

    try {
      const messages = buildHintMessages(fromId, toId, previous)
      for await (const chunk of streamModel('conversation', messages, controller.signal)) {
        if (hintGenerations.get(card.id) !== gen) return
        if (chunk.kind === 'reasoning') {
          card.reasoning += chunk.delta
        } else {
          card.latencyMs ??= Date.now() - startedAt
          card.text += chunk.delta
          emit('conversation-hint-chunk', card.id, chunk.delta)
        }
      }
      if (hintGenerations.get(card.id) !== gen) return
      hintStreams.delete(card.id)
      card.status = 'done'
      emit('conversation-hint', { ...card })
    } catch (err) {
      if (hintGenerations.get(card.id) !== gen) return
      hintStreams.delete(card.id)
      if ((err as { name?: string })?.name === 'AbortError' || controller.signal.aborted) return
      card.status = 'error'
      card.error = err instanceof Error ? err.message : String(err)
      emit('conversation-hint', { ...card })
    }
  }

  function createHintCard(fromId: number, toId: number): HintCard {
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

  function askConversationQuestion(rawQuestion: string, source: HintCard['source'] = 'manual'): boolean {
    const q = rawQuestion.trim()
    if (!q) {
      emit('conversation-notice', 'Please enter or paste a question first')
      return false
    }
    clearStatementWait()
    emit('conversation-draft-updated', '')

    const unhinted = utterances.filter((u) => u.source !== 'microphone' && u.id > hintedUpTo)
    const latest = unhinted.at(-1)
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
    if (latest && norm(unhinted.map((u) => u.text).join(' ')) === norm(q)) {
      const fromId = hintedUpTo + 1
      const card = createHintCard(fromId, latest.id)
      void runHintCard(card, fromId, latest.id, source)
      return true
    }
    if (latest) {
      for (const u of unhinted) {
        if (!u.final) {
          u.final = true
          emit('conversation-utterance', { ...u })
        }
      }
      hintedUpTo = Math.max(hintedUpTo, latest.id)
    }
    const u: Utterance = { id: nextUtteranceId++, text: q, final: true, source: 'system' }
    utterances.push(u)
    emit('conversation-utterance', { ...u })
    const card = createHintCard(u.id, u.id)
    void runHintCard(card, u.id, u.id, source)
    return true
  }

  function collectManualPendingSpeech(upToId: number): string {
    return utterances
      .filter((x) => x.source !== 'microphone' && x.id > hintedUpTo && x.id <= upToId)
      .map((x) => x.text.trim())
      .filter(Boolean)
      .join(' ')
  }

  function handleConversationSentence(text: string, final: boolean, source: AudioSource = 'system') {
    const trimmed = text.trim()
    if (!trimmed) return

    const tentativeId = nextUtteranceId
    const inCooldown = source !== 'microphone' && isDuringAutoCooldown(tentativeId)

    const u: Utterance = {
      id: nextUtteranceId++,
      text: trimmed,
      final,
      source,
      ...(inCooldown ? { autoIgnored: true } : {})
    }
    if (inCooldown) {
      ignoredAutoUtteranceIds.add(u.id)
      hintedUpTo = Math.max(hintedUpTo, u.id)
    }
    utterances.push(u)
    emit('conversation-utterance', { ...u })

    if (!final || source === 'microphone') return

    // In Manual mode: stage all recognized speech into Question Clipboard and mirror to OS clipboard
    if (runtimeSettings.conversationHintMode !== 'auto') {
      const manualSpeech = collectManualPendingSpeech(u.id)
      if (manualSpeech) void writeClipboardBestEffort(manualSpeech)
      return
    }

    if (inCooldown || u.id <= hintedUpTo) return

    clearStatementWait()

    if (shouldIgnoreAutoUtterance(trimmed)) {
      const hasPendingSetup = utterances.some(
        (x) =>
          x.source !== 'microphone' &&
          x.id > hintedUpTo &&
          x.id < u.id &&
          !shouldIgnoreAutoUtterance(x.text)
      )
      if (!hasPendingSetup) hintedUpTo = u.id
      return
    }

    const fromId = hintedUpTo + 1
    const pendingText = utterances
      .filter((x) => x.source !== 'microphone' && x.id >= fromId && x.id <= u.id)
      .map((x) => x.text.trim())
      .filter(Boolean)
      .join(' ')

    // In Auto mode: ONLY trigger when an interview question starter/phrase is detected;
    // otherwise keep waiting calmly in Question Clipboard and hold for multi-sentence merge.
    if (!shouldTriggerAutoQuestion(trimmed) && !shouldTriggerAutoQuestion(pendingText)) {
      if (!isUnwantedAutoClipboardText(pendingText)) {
        void writeClipboardBestEffort(pendingText)
      }
      return
    }

    const mergeCard = mergeableRecentAutoCard(u)
    if (mergeCard) {
      hintStreams.get(mergeCard.id)?.abort()
      hintStreams.delete(mergeCard.id)
      const combinedText = utterances
        .filter((x) => x.source !== 'microphone' && x.id >= mergeCard.fromId && x.id <= u.id)
        .map((x) => x.text.trim())
        .join(' ')
      autoHintMeta.set(mergeCard.id, {
        startedAt: Date.now(),
        hadQuestion: shouldTriggerAutoQuestion(combinedText)
      })
      void runHintCard(mergeCard, mergeCard.fromId, u.id, 'auto')
      return
    }

    const card = createHintCard(fromId, u.id)
    autoHintMeta.set(card.id, { startedAt: Date.now(), hadQuestion: true })
    void runHintCard(card, fromId, u.id, 'auto')
  }

  // ---- Screen Q&A (Camera / Gallery Picker + Direct Streaming) ----
  let screenshotMessages: ModelMessage[] = []
  let screenshotCount = 0
  let recentScreenshots: string[] = []
  let screenshotController: AbortController | null = null

  function pickMobileImageBase64(): Promise<string | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = 'image/*'
      input.style.display = 'none'
      let settled = false
      const done = (val: string | null) => {
        if (settled) return
        settled = true
        input.remove()
        resolve(val)
      }
      input.onchange = async () => {
        const file = input.files?.[0]
        if (!file) return done(null)
        try {
          const dataUrl = await new Promise<string>((res, rej) => {
            const reader = new FileReader()
            reader.onload = () => res(String(reader.result || ''))
            reader.onerror = () => rej(reader.error)
            reader.readAsDataURL(file)
          })
          // Strip `data:image/...;base64,` prefix to match Electron's base64 format
          const comma = dataUrl.indexOf(',')
          done(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl)
        } catch {
          done(null)
        }
      }
      window.addEventListener('focus', () => setTimeout(() => !input.files?.length && done(null), 400), { once: true })
      document.body.appendChild(input)
      input.click()
    })
  }

  async function runScreenshotStream(messages: ModelMessage[], append = false): Promise<void> {
    screenshotController?.abort()
    const controller = new AbortController()
    screenshotController = controller
    const startMs = Date.now()
    emit('ai-loading-start')
    if (append) {
      emit('solution-chunk', '\n\n---\n\n')
      emit('reasoning-round-start')
    }
    let answer = ''
    try {
      for await (const chunk of streamModel(
        'screenshot',
        messages,
        controller.signal,
        append ? 'Analyze all screenshots together without omitting any part.' : undefined
      )) {
        if (screenshotController !== controller) return
        if (chunk.kind === 'reasoning') emit('reasoning-chunk', chunk.delta)
        else {
          answer += chunk.delta
          emit('solution-chunk', chunk.delta)
        }
      }
      if (screenshotController !== controller) return
      if (answer) screenshotMessages.push({ role: 'assistant', content: answer })
      emit('solution-complete')
    } catch (err) {
      if (screenshotController !== controller) return
      if ((err as { name?: string })?.name === 'AbortError' || controller.signal.aborted) {
        emit('solution-stopped')
      } else {
        emit('solution-error', err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (screenshotController === controller) screenshotController = null
      emit('solution-duration', Date.now() - startMs)
      emit('ai-loading-end')
    }
  }

  async function captureAndSolve(append: boolean): Promise<void> {
    const imgBase64 = await pickMobileImageBase64()
    if (!imgBase64) return
    if (!append || screenshotMessages.length === 0) {
      screenshotMessages = [
        {
          role: 'user',
          content: [
            { type: 'text', text: asrAccumulatedText ? `Here is the voice transcript:\n${asrAccumulatedText}\n\nAttached is the screenshot:` : 'Here is the screenshot' },
            { type: 'image', image: imgBase64 }
          ]
        }
      ]
      asrAccumulatedText = ''
      emit('transcription-cleared')
      recentScreenshots = [imgBase64]
      screenshotCount = 1
      emit('solution-clear')
      emit('screenshot-taken', imgBase64)
      emit('screenshots-updated', recentScreenshots, screenshotCount)
      await runScreenshotStream(screenshotMessages, false)
    } else {
      screenshotMessages.push({
        role: 'user',
        content: [
          { type: 'text', text: 'Here is the next screenshot.' },
          { type: 'image', image: imgBase64 }
        ]
      })
      recentScreenshots = [...recentScreenshots, imgBase64].slice(-5)
      screenshotCount += 1
      emit('screenshot-taken', imgBase64)
      emit('screenshots-updated', recentScreenshots, screenshotCount)
      await runScreenshotStream(screenshotMessages, true)
    }
  }

  // ---- Direct Groq Whisper Voice Recognition ----
  interface MobileGroqSession {
    apiKey: string
    source: AudioSource
    silenceMs: number
    prompt: string
    preRoll: Uint8Array[]
    chunks: Uint8Array[]
    totalBytes: number
    voicedBytes: number
    hasSpeech: boolean
    lastSpeechAt: number
    timer: ReturnType<typeof setInterval>
    pending: Promise<void>
    closed: boolean
  }

  const groqSessions = new Map<AudioSource, MobileGroqSession>()
  let asrPurpose: TranscriptionPurpose = 'conversation'
  let asrAccumulatedText = ''

  function pcm16Rms(bytes: Uint8Array): number {
    const count = Math.floor(bytes.byteLength / 2)
    if (count === 0) return 0
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let sumSq = 0
    for (let i = 0; i < count; i++) {
      const s = view.getInt16(i * 2, true)
      sumSq += s * s
    }
    return Math.sqrt(sumSq / count)
  }

  function concatUint8(list: Uint8Array[]): Uint8Array {
    let len = 0
    for (const c of list) len += c.byteLength
    const out = new Uint8Array(len)
    let off = 0
    for (const c of list) {
      out.set(c, off)
      off += c.byteLength
    }
    return out
  }

  function encodeWavBytes(pcm: Uint8Array, sampleRate = GROQ_SAMPLE_RATE): ArrayBuffer {
    const out = new ArrayBuffer(44 + pcm.byteLength)
    const view = new DataView(out)
    const writeStr = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
    }
    writeStr(0, 'RIFF')
    view.setUint32(4, 36 + pcm.byteLength, true)
    writeStr(8, 'WAVE')
    writeStr(12, 'fmt ')
    view.setUint32(16, 16, true)
    view.setUint16(20, 1, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, sampleRate, true)
    view.setUint32(28, sampleRate * 2, true)
    view.setUint16(32, 2, true)
    view.setUint16(34, 16, true)
    writeStr(36, 'data')
    view.setUint32(40, pcm.byteLength, true)
    new Uint8Array(out, 44).set(pcm)
    return out
  }

  function isHallucination(text: string): boolean {
    const cleaned = text.trim()
    if (!cleaned || NON_ENGLISH_SCRIPT.test(cleaned) || GROQ_HALLUCINATION_PATTERN.test(cleaned)) return true
    const norm = cleaned.toLowerCase().replace(/['’]/g, '').replace(/[\p{P}\p{S}]+/gu, ' ').replace(/\s+/g, ' ').trim()
    return !norm || GROQ_HALLUCINATION_EXACT.has(norm)
  }

  function extractGroqText(body: { text?: unknown; segments?: unknown }): string {
    if (Array.isArray(body?.segments) && body.segments.length > 0) {
      const kept: string[] = []
      for (const seg of body.segments as { text?: unknown; no_speech_prob?: unknown; avg_logprob?: unknown; compression_ratio?: unknown }[]) {
        const t = typeof seg?.text === 'string' ? seg.text.trim() : ''
        if (!t) continue
        if (
          (typeof seg.no_speech_prob === 'number' && seg.no_speech_prob > 0.78) ||
          (typeof seg.avg_logprob === 'number' && seg.avg_logprob < -1.25) ||
          (typeof seg.compression_ratio === 'number' && seg.compression_ratio > 2.6)
        ) continue
        kept.push(t)
      }
      return kept.join(' ').trim()
    }
    return typeof body?.text === 'string' ? body.text.trim() : ''
  }

  async function transcribeGroqPcm(session: MobileGroqSession, pcm: Uint8Array, finalFlush = false): Promise<void> {
    if ((session.closed && !finalFlush) || pcm.byteLength < GROQ_MIN_AUDIO_BYTES) return
    if (pcm16Rms(pcm) < GROQ_MIN_BUFFER_RMS) return
    const wavBuf = encodeWavBytes(pcm)
    const form = new FormData()
    form.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'audio.wav')
    form.append('model', GROQ_ASR_MODEL)
    form.append('language', 'en')
    form.append('temperature', '0')
    form.append('response_format', 'verbose_json')
    form.append('prompt', session.prompt || DEFAULT_GROQ_PROMPT)

    try {
      const res = await fetch(GROQ_ASR_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.apiKey.trim()}` },
        body: form,
        signal: AbortSignal.timeout(15_000)
      })
      if (session.closed && !finalFlush) return
      if (!res.ok) {
        if (!session.closed) {
          const msg =
            res.status === 401 || res.status === 403
              ? `Invalid Groq API Key (HTTP ${res.status}); check Settings → Voice`
              : `Groq transcription failed (HTTP ${res.status})`
          stopAllGroq()
          emit('transcription-error', msg)
          emit('transcription-stopped')
        }
        return
      }
      const body = (await res.json()) as { text?: unknown; segments?: unknown }
      const text = extractGroqText(body)
      if (!text || isHallucination(text)) return
      if (asrPurpose === 'conversation') {
        handleConversationSentence(text, true, session.source)
      } else {
        asrAccumulatedText += (asrAccumulatedText ? ' ' : '') + text
        emit('transcription-text', { text: asrAccumulatedText, isPartial: false })
        void writeClipboardBestEffort(asrAccumulatedText)
      }
    } catch {
      if (!session.closed) {
        stopAllGroq()
        emit('transcription-error', 'Failed to reach Groq transcription API; check mobile network')
        emit('transcription-stopped')
      }
    }
  }

  function flushGroq(session: MobileGroqSession, finalFlush = false): void {
    const minVoiced = finalFlush ? Math.floor(GROQ_MIN_AUDIO_BYTES * 0.5) : GROQ_MIN_AUDIO_BYTES
    if (!session.hasSpeech || session.chunks.length === 0 || session.voicedBytes < minVoiced) {
      session.chunks = []
      session.totalBytes = 0
      session.voicedBytes = 0
      session.hasSpeech = false
      return
    }
    const pcm = concatUint8(session.chunks)
    session.chunks = []
    session.totalBytes = 0
    session.voicedBytes = 0
    session.hasSpeech = false
    session.pending = session.pending.then(() => transcribeGroqPcm(session, pcm, finalFlush))
  }

  function stopAllGroq(): void {
    for (const s of groqSessions.values()) {
      s.closed = true
      clearInterval(s.timer)
      flushGroq(s, true)
    }
    groqSessions.clear()
    appState.listening = null
    emit('sync-app-state', { ...appState })
  }

  const standaloneApi: MainAPI = {
    getAppVersion: async () => APP_VERSION,
    getUpdateStatus: async () => null,
    downloadUpdate: async () => false,
    installUpdate: async () => false,
    onUpdateStatus: (cb) => on('update-status', cb as Listener),
    removeUpdateStatusListener: () => off('update-status'),

    getAppSettings: async () => ({ ...runtimeSettings }),
    getEnvProviderKeys: async () => ({ groq: '', openai: '' }),
    updateAppSettings: async (patch) => {
      Object.assign(runtimeSettings, patch)
    },

    listModels: async (baseURL, apiKey, options?: ListModelsOptions): Promise<ModelListResult> => {
      const base = (baseURL.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, '')
      const url = `${base}/models${options?.query ? `?${options.query}` : ''}`
      try {
        const res = await fetch(url, {
          headers: buildRequestHeaders(apiKey, options?.headers),
          signal: AbortSignal.timeout(10_000)
        })
        if (res.status === 401 || res.status === 403) return { error: 'Invalid API Key or insufficient permissions' }
        if (!res.ok) return { error: `API returned HTTP ${res.status}` }
        const body = (await res.json()) as { data?: unknown[] }
        const models = (Array.isArray(body?.data) ? body.data : []).flatMap((m) => {
          const item = m as { id?: unknown; architecture?: { input_modalities?: unknown } }
          if (typeof item?.id !== 'string') return []
          const mod = item.architecture?.input_modalities
          return [{ id: item.id, vision: Array.isArray(mod) ? mod.includes('image') : undefined }]
        })
        return models.length ? { models } : { error: 'No models returned by the endpoint' }
      } catch {
        return { error: 'Unable to connect to this URL' }
      }
    },

    detectSystemProxy: async (): Promise<ProxyDetection> => ({ route: 'direct' }),
    testProxyConnection: async (_p: ProxySettings, _prof): Promise<ProxyTestResult> => ({
      reachable: true,
      ok: true,
      route: 'direct',
      elapsedMs: 1,
      message: 'Direct mobile network active'
    }),
    testExternalKnowledge: async (draft, query): Promise<ExternalKnowledgeTestResult> => {
      const start = Date.now()
      if (!draft.url.trim()) {
        return { ok: false, elapsedMs: 0, records: [], message: 'Enter retrieval URL' }
      }
      try {
        const base = draft.url.trim().replace(/\/+$/, '')
        const endpoint = base.endsWith('/retrieval') ? base : `${base}/retrieval`
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(draft.apiKey ? { Authorization: `Bearer ${draft.apiKey}` } : {})
          },
          body: JSON.stringify({
            knowledge_id: draft.knowledgeId,
            query,
            retrieval_setting: { top_k: draft.topK, score_threshold: draft.scoreThreshold }
          }),
          signal: AbortSignal.timeout(draft.timeoutMs || 5000)
        })
        const elapsedMs = Date.now() - start
        if (!res.ok) return { ok: false, elapsedMs, records: [], message: `HTTP ${res.status}` }
        const body = (await res.json()) as { records?: { content: string; score?: number; title?: string }[] }
        return { ok: true, elapsedMs, records: Array.isArray(body?.records) ? body.records : [] }
      } catch (err) {
        return {
          ok: false,
          elapsedMs: Date.now() - start,
          records: [],
          message: err instanceof Error ? err.message : 'Request failed'
        }
      }
    },
    onExternalKnowledgeError: (cb) => on('external-knowledge-error', cb as Listener),
    removeExternalKnowledgeErrorListener: () => off('external-knowledge-error'),

    startWindowResize: () => undefined,
    stopWindowResize: () => undefined,
    updateAppState: async (patch) => {
      Object.assign(appState, patch)
      emit('sync-app-state', { ...appState })
    },
    getAppState: async () => ({ ...appState }),
    onSyncAppState: (cb) => on('sync-app-state', cb as Listener),
    removeSyncAppStateListener: () => off('sync-app-state'),

    initShortcuts: async () => undefined,
    getShortcuts: async () => ({}),
    updateShortcuts: async () => undefined,
    setShortcutRecording: async () => undefined,

    triggerAction: async (action: ToolbarActionName) => {
      if (action === 'takeScreenshot') void captureAndSolve(false)
      else if (action === 'appendScreenshot') void captureAndSolve(true)
      else if (action === 'stopSolutionStream') {
        if (appState.inConversationPage) void standaloneApi.stopHints()
        else void standaloneApi.stopSolutionStream()
      } else if (action === 'toggleTranscription') emit('toggle-transcription')
      else if (action === 'generateHint') void standaloneApi.requestHint()
      else if (action === 'toggleHintMode') emit('toggle-hint-mode')
      else if (action === 'clearTranscription') {
        if (appState.inConversationPage) void standaloneApi.clearConversation()
        else {
          asrAccumulatedText = ''
          emit('transcription-cleared')
        }
      }
      return true
    },
    setToolbarVisible: async () => undefined,
    setIgnoreMouse: async () => false,
    toggleWebcamOverlay: async () => false,
    onWebcamOverlayChanged: (cb) => on('webcam-overlay-changed', cb as Listener),
    removeWebcamOverlayChangedListener: () => off('webcam-overlay-changed'),
    onSyncToolbarSettings: (cb: (s: { hoverDelay: number; theme: 'dark' | 'light'; buttons: ToolbarButtons }) => void) =>
      on('sync-toolbar-settings', cb as Listener),
    removeSyncToolbarSettingsListener: () => off('sync-toolbar-settings'),
    onAdjustOpacity: (cb) => on('adjust-opacity', cb as Listener),
    removeAdjustOpacityListener: () => off('adjust-opacity'),
    onSwitchApiProfile: (cb) => on('switch-api-profile', cb as Listener),
    removeSwitchApiProfileListener: () => off('switch-api-profile'),
    onCycleScene: (cb) => on('cycle-scene', cb as Listener),
    removeCycleSceneListener: () => off('cycle-scene'),
    onSwitchMode: (cb) => on('switch-mode', cb as Listener),
    removeSwitchModeListener: () => off('switch-mode'),
    onOpenSettings: (cb) => on('open-settings', cb as Listener),
    removeOpenSettingsListener: () => off('open-settings'),
    onSnipSession: (cb) => on('snip-session', cb as Listener),
    removeSnipSessionListener: () => off('snip-session'),
    hideMainWindow: async () => undefined,
    onSnipQuestion: (cb) => on('snip-question', cb as Listener),
    removeSnipQuestionListener: () => off('snip-question'),
    sendSnipQuestion: async () => undefined,
    cancelSnipQuestion: async () => undefined,
    onMiniBarEntered: (cb) => on('mini-bar-entered', cb as Listener),
    removeMiniBarEnteredListener: () => off('mini-bar-entered'),
    getMiniBarState: async () => ({ mode: 'screenshot', listening: false, listenFailed: false }),
    onMiniBarState: (cb) => on('mini-bar-state', cb as Listener),
    removeMiniBarStateListener: () => off('mini-bar-state'),
    onVisionUnsupported: (cb) => on('vision-unsupported', cb as Listener),
    removeVisionUnsupportedListener: () => off('vision-unsupported'),
    onThinkingUnsupported: (cb) => on('thinking-unsupported', cb as Listener),
    removeThinkingUnsupportedListener: () => off('thinking-unsupported'),
    onReasoningEffortUnsupported: (cb) => on('reasoning-effort-unsupported', cb as Listener),
    removeReasoningEffortUnsupportedListener: () => off('reasoning-effort-unsupported'),
    onSolutionDuration: (cb) => on('solution-duration', cb as Listener),
    removeSolutionDurationListener: () => off('solution-duration'),
    onScreenshotTaken: (cb) => on('screenshot-taken', cb as Listener),
    removeScreenshotListener: () => off('screenshot-taken'),
    onSolutionChunk: (cb) => on('solution-chunk', cb as Listener),
    removeSolutionChunkListener: () => off('solution-chunk'),
    onReasoningChunk: (cb) => on('reasoning-chunk', cb as Listener),
    removeReasoningChunkListener: () => off('reasoning-chunk'),
    onReasoningRoundStart: (cb) => on('reasoning-round-start', cb as Listener),
    removeReasoningRoundStartListener: () => off('reasoning-round-start'),
    stopSolutionStream: async () => {
      screenshotController?.abort()
    },
    sendFollowUpQuestion: async (question: string) => {
      if (!screenshotMessages.length) return { success: false, error: 'No active conversation' }
      screenshotMessages.push({ role: 'user', content: [{ type: 'text', text: question }] })
      void runScreenshotStream(screenshotMessages, true)
      return { success: true }
    },
    onSolutionComplete: (cb) => on('solution-complete', cb as Listener),
    removeSolutionCompleteListener: () => off('solution-complete'),
    onSolutionStopped: (cb) => on('solution-stopped', cb as Listener),
    removeSolutionStoppedListener: () => off('solution-stopped'),
    onSolutionError: (cb) => on('solution-error', cb as Listener),
    removeSolutionErrorListener: () => off('solution-error'),
    onScrollPageUp: (cb) => on('scroll-page-up', cb as Listener),
    removeScrollPageUpListener: () => off('scroll-page-up'),
    onScreenshotsUpdated: (cb) => on('screenshots-updated', cb as Listener),
    removeScreenshotsUpdatedListener: () => off('screenshots-updated'),
    onScrollPageDown: (cb) => on('scroll-page-down', cb as Listener),
    removeScrollPageDownListener: () => off('scroll-page-down'),
    onAiLoadingStart: (cb) => on('ai-loading-start', cb as Listener),
    onAiLoadingEnd: (cb) => on('ai-loading-end', cb as Listener),
    removeAiLoadingStartListener: () => off('ai-loading-start'),
    removeAiLoadingEndListener: () => off('ai-loading-end'),
    onSolutionClear: (cb) => on('solution-clear', cb as Listener),
    removeSolutionClearListener: () => off('solution-clear'),
    getDisplays: async () => [],
    pickCaptureRegion: async () => null,
    getRegionPickerData: async () => null,
    regionPickerReady: () => undefined,
    finishRegionPicker: () => undefined,
    onCaptureRegionPicked: (cb) => on('capture-region-picked', cb as Listener),
    removeCaptureRegionPickedListener: () => off('capture-region-picked'),
    selectScreenshotDir: async () => null,
    selectCodeDir: async () => null,
    selectConversationDir: async () => null,

    getMobileStatus: async (): Promise<MobileSyncStatus> => ({
      lan: { state: 'off', urls: [], viewers: 0 },
      relay: { state: 'off', url: '', viewers: 0 }
    }),

    getConversationSnapshot: async (): Promise<ConversationSnapshot> => ({
      utterances: utterances.map((u) => ({ ...u })),
      hints: hints.map((h) => ({ ...h })),
      listening: groqSessions.size > 0 && asrPurpose === 'conversation'
    }),
    requestHint: async () => {
      const latest = utterances.findLast((u) => u.source !== 'microphone')
      if (latest && latest.id > hintedUpTo) {
        const card = createHintCard(hintedUpTo + 1, latest.id)
        void runHintCard(card, hintedUpTo + 1, latest.id, 'manual')
        return true
      }
      const last = hints.at(-1)
      if (last) {
        void runHintCard(last, last.fromId, last.toId, 'manual', last.text)
        return true
      }
      emit('conversation-notice', 'No speech from the other party detected yet')
      return false
    },
    askConversationQuestion: async (question: string) => askConversationQuestion(question, 'manual'),
    syncDraftQuestion: async () => undefined,
    syncConversationUiState: async () => undefined,
    stopHints: async () => {
      let stopped = false
      for (const c of hints) {
        if (c.status === 'streaming' || c.status === 'waiting') {
          hintStreams.get(c.id)?.abort()
          hintStreams.delete(c.id)
          c.status = 'stopped'
          emit('conversation-hint', { ...c })
          stopped = true
        }
      }
      return stopped
    },
    clearConversation: async () => {
      for (const ctrl of hintStreams.values()) ctrl.abort()
      hintStreams.clear()
      resetConvTimers()
      utterances = []
      hints = []
      nextUtteranceId = 1
      nextHintId = 1
      hintedUpTo = 0
      emit('conversation-cleared')
    },
    readClipboardText: async () => {
      const nativeText = await readNativeClipboard()
      if (nativeText !== null) return nativeText
      if (navigator.clipboard?.readText) return navigator.clipboard.readText()
      throw new Error('Clipboard read unavailable')
    },
    writeClipboardText: async (text: string) => {
      if (await writeNativeClipboard(text)) return
      await navigator.clipboard?.writeText?.(text)
    },
    reportListenFailure: async () => undefined,
    onConversationUtterance: (cb) => on('conversation-utterance', cb as Listener),
    onConversationUtteranceRemoved: (cb) => on('conversation-utterance-removed', cb as Listener),
    onConversationHint: (cb) => on('conversation-hint', cb as Listener),
    onConversationHintChunk: (cb) => on('conversation-hint-chunk', cb as Listener),
    onConversationCleared: (cb) => on('conversation-cleared', cb as Listener),
    onConversationNotice: (cb) => on('conversation-notice', cb as Listener),
    onConversationDraftUpdated: (cb) => on('conversation-draft-updated', cb as Listener),
    onToggleHintMode: (cb) => on('toggle-hint-mode', cb as Listener),
    onSetHintMode: (cb) => on('set-hint-mode', cb as Listener),
    onToggleTranscript: (cb) => on('toggle-transcript', cb as Listener),
    onToggleTeleprompter: (cb) => on('toggle-teleprompter', cb as Listener),
    onSetAutoScroll: (cb) => on('set-auto-scroll', cb as Listener),
    onToggleReadingLock: (cb) => on('toggle-reading-lock', cb as Listener),
    onAdvanceTeleprompter: (cb) => on('advance-teleprompter', cb as Listener),
    removeConversationListeners: () => {
      for (const ch of [
        'conversation-utterance', 'conversation-utterance-removed', 'conversation-hint',
        'conversation-hint-chunk', 'conversation-cleared', 'conversation-notice',
        'conversation-draft-updated', 'toggle-hint-mode', 'set-hint-mode',
        'toggle-transcript', 'toggle-teleprompter', 'set-auto-scroll',
        'toggle-reading-lock', 'advance-teleprompter'
      ]) off(ch)
    },

    listKnowledge: async () => loadKnowledge().docs,
    getKnowledgeText: async (id: string) => loadKnowledge().texts[id] || '',
    pickKnowledgeFiles: async (): Promise<KnowledgeImportResult | null> => {
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.multiple = true
        input.accept = '.txt,.md,.markdown,.json,.csv,.log'
        input.onchange = async () => {
          const files = [...(input.files || [])]
          if (!files.length) return resolve(null)
          const data = loadKnowledge()
          const added: KnowledgeDoc[] = []
          const failed: { name: string; error: string }[] = []
          for (const file of files) {
            try {
              const text = (await file.text()).trim()
              if (!text) {
                failed.push({ name: file.name, error: 'Empty file' })
                continue
              }
              const doc: KnowledgeDoc = {
                id: crypto.randomUUID(),
                name: file.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Material',
                source: file.name,
                chars: text.length,
                tokens: estimateTokens(text),
                modes: ['screenshot', 'conversation'],
                updatedAt: Date.now()
              }
              data.docs.push(doc)
              data.texts[doc.id] = text
              added.push(doc)
            } catch {
              failed.push({ name: file.name, error: 'Could not read text file' })
            }
          }
          saveKnowledge(data)
          resolve({ added, failed })
        }
        input.click()
      })
    },
    pickTextFile: async () => {
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.txt,.md,.markdown,.json,.csv'
        input.onchange = async () => {
          const file = input.files?.[0]
          if (!file) return resolve(null)
          try {
            const text = await file.text()
            resolve({ name: file.name, text })
          } catch {
            resolve({ error: 'Could not read file' })
          }
        }
        input.click()
      })
    },
    importKnowledgeFiles: async () => ({ added: [], failed: [] }),
    createKnowledge: async (name: string, text: string) => {
      const data = loadKnowledge()
      const doc: KnowledgeDoc = {
        id: crypto.randomUUID(),
        name: name.trim().slice(0, 40) || `Material ${data.docs.length + 1}`,
        chars: text.length,
        tokens: estimateTokens(text),
        modes: ['screenshot', 'conversation'],
        updatedAt: Date.now()
      }
      data.docs.push(doc)
      data.texts[doc.id] = text
      saveKnowledge(data)
      return doc
    },
    updateKnowledge: async (id: string, patch: KnowledgePatch) => {
      const data = loadKnowledge()
      const doc = data.docs.find((d) => d.id === id)
      if (!doc) return null
      if (typeof patch.name === 'string') doc.name = patch.name.trim().slice(0, 40) || doc.name
      if (Array.isArray(patch.modes)) doc.modes = patch.modes
      if (typeof patch.text === 'string') {
        data.texts[id] = patch.text
        doc.chars = patch.text.length
        doc.tokens = estimateTokens(patch.text)
      }
      doc.updatedAt = Date.now()
      saveKnowledge(data)
      return doc
    },
    reimportKnowledge: async () => ({ error: 'Re-import not available on mobile; edit or upload again' }),
    removeKnowledge: async (id: string) => {
      const data = loadKnowledge()
      data.docs = data.docs.filter((d) => d.id !== id)
      delete data.texts[id]
      saveKnowledge(data)
    },
    getPathForFile: (file: File) => file.name,

    startTranscription: async (apiKey: string, options?: TranscriptionOptions) => {
      stopAllGroq()
      const resolvedKey = resolveGroqApiKey(apiKey)
      if (!resolvedKey) {
        throw new Error('Mobile APK supports Groq Whisper keys (gsk_...). Enter your Groq API Key in Settings → Voice or AI Models.')
      }
      asrPurpose = options?.purpose ?? 'screenshot'
      if (asrPurpose === 'screenshot') asrAccumulatedText = ''
      const silenceMs = options?.maxSentenceSilence ?? 800
      const sources: AudioSource[] = options?.sources?.length ? options.sources : ['system']
      for (const source of sources) {
        const session: MobileGroqSession = {
          apiKey: resolvedKey,
          source,
          silenceMs,
          prompt: options?.prompt?.trim() || DEFAULT_GROQ_PROMPT,
          preRoll: [],
          chunks: [],
          totalBytes: 0,
          voicedBytes: 0,
          hasSpeech: false,
          lastSpeechAt: 0,
          pending: Promise.resolve(),
          closed: false,
          timer: setInterval(() => {
            if (session.hasSpeech && Date.now() - session.lastSpeechAt >= session.silenceMs) {
              flushGroq(session)
            }
          }, 120)
        }
        groqSessions.set(source, session)
      }
      appState.listening = asrPurpose
      emit('sync-app-state', { ...appState })
    },
    stopTranscription: async () => {
      stopAllGroq()
      emit('transcription-stopped')
    },
    sendTranscriptionAudioChunk: (chunk: ArrayBuffer, source: AudioSource = 'system') => {
      const session = groqSessions.get(source)
      if (!session || session.closed) return
      const bytes = new Uint8Array(chunk)
      const voiced = pcm16Rms(bytes) >= GROQ_SPEECH_RMS
      if (voiced) {
        if (!session.hasSpeech) {
          session.hasSpeech = true
          for (const pre of session.preRoll) {
            session.chunks.push(pre)
            session.totalBytes += pre.byteLength
          }
          session.preRoll = []
        }
        session.lastSpeechAt = Date.now()
        session.voicedBytes += bytes.byteLength
        session.chunks.push(bytes)
        session.totalBytes += bytes.byteLength
      } else if (session.hasSpeech) {
        session.chunks.push(bytes)
        session.totalBytes += bytes.byteLength
      } else {
        session.preRoll.push(bytes)
        if (session.preRoll.length > GROQ_PREROLL_CHUNKS) session.preRoll.shift()
      }
      if (session.hasSpeech && session.totalBytes >= GROQ_MAX_SEGMENT_BYTES) {
        flushGroq(session)
      }
    },
    getTranscriptionText: async () => asrAccumulatedText,
    onToggleTranscription: (cb) => on('toggle-transcription', cb as Listener),
    removeToggleTranscriptionListener: () => off('toggle-transcription'),
    onTranscriptionText: (cb) => on('transcription-text', cb as Listener),
    removeTranscriptionTextListener: () => off('transcription-text'),
    onTranscriptionError: (cb) => on('transcription-error', cb as Listener),
    removeTranscriptionErrorListener: () => off('transcription-error'),
    onTranscriptionStopped: (cb) => on('transcription-stopped', cb as Listener),
    removeTranscriptionStoppedListener: () => off('transcription-stopped'),
    onTranscriptionCleared: (cb) => on('transcription-cleared', cb as Listener),
    removeTranscriptionClearedListener: () => off('transcription-cleared')
  }

  return standaloneApi
}
