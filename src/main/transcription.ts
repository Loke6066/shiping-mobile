import { ipcMain } from 'electron'
import WebSocket from 'ws'
import { randomUUID } from 'node:crypto'
import type { AudioSource } from '../shared/conversation'

const WS_URL = 'wss://dashscope.aliyuncs.com/api-ws/v1/inference/'
const GROQ_ASR_URL = 'https://api.groq.com/openai/v1/audio/transcriptions'
const GROQ_ASR_MODEL = 'whisper-large-v3-turbo'
const GROQ_SAMPLE_RATE = 16000
const GROQ_BYTES_PER_SECOND = GROQ_SAMPLE_RATE * 2
const GROQ_SPEECH_RMS = 250
const GROQ_MIN_BUFFER_RMS = 180
const GROQ_MIN_AUDIO_BYTES = Math.floor(GROQ_BYTES_PER_SECOND * 0.25)
const GROQ_MAX_SEGMENT_BYTES = GROQ_BYTES_PER_SECOND * 12
const GROQ_PREROLL_CHUNKS = 5
const DEFAULT_GROQ_PROMPT = 'Technical interview conversation in clear English.'

export type TranscriptionPurpose = 'screenshot' | 'conversation'
export interface TranscriptionOptions {
  /** Screenshot text or conversation sentences, without changing the other's text. */
  purpose?: TranscriptionPurpose
  /** Silence (ms) that ends a sentence; the recogniser's default (1300ms) when absent */
  maxSentenceSilence?: number
  sources?: AudioSource[]
  /** Optional custom vocabulary / domain keywords passed to Groq Whisper `prompt` */
  prompt?: string
}
interface Session {
  socket: WebSocket
  taskId: string
  source: AudioSource
  started: boolean
  buffered: Buffer[]
  resolveStart: () => void
  rejectStart: (error: Error) => void
  resolveStop?: () => void
}
interface GroqSession {
  apiKey: string
  source: AudioSource
  silenceMs: number
  prompt: string
  preRoll: Buffer[]
  chunks: Buffer[]
  totalBytes: number
  voicedBytes: number
  hasSpeech: boolean
  lastSpeechAt: number
  timer: ReturnType<typeof setInterval>
  pending: Promise<void>
  closed: boolean
}
const sessions = new Map<AudioSource, Session>()
const groqSessions = new Map<AudioSource, GroqSession>()
let purpose: TranscriptionPurpose = 'screenshot'
let stopping = false
let lifecycle = 0
let stopPromise: Promise<void> | undefined
let accumulatedText = ''
let currentPartial = ''
const sentenceListeners = new Set<(text: string, final: boolean, source: AudioSource) => void>()
const startListeners = new Set<(purpose: TranscriptionPurpose) => void>()
const errorListeners = new Set<(message: string) => void>()
const endListeners = new Set<() => void>()
/** Recognition started, for screenshot text or conversation sentences. */
export function onTranscriptionStart(listener: (purpose: TranscriptionPurpose) => void): void {
  startListeners.add(listener)
}
/** Recognition failed; it is reported stopped right after. */
export function onTranscriptionError(listener: (message: string) => void): void {
  errorListeners.add(listener)
}
export function onConversationSentence(
  listener: (text: string, final: boolean, source: AudioSource) => void
): void {
  sentenceListeners.add(listener)
}
export function onTranscriptionEnd(listener: () => void): void {
  endListeners.add(listener)
}
export function isTranscriptionRunning(wanted: TranscriptionPurpose): boolean {
  return (sessions.size > 0 || groqSessions.size > 0) && purpose === wanted
}
function send(channel: string, ...args: unknown[]) {
  const window = global.mainWindow
  if (window && !window.isDestroyed()) window.webContents.send(channel, ...args)
}
function cleanupGroq() {
  for (const session of groqSessions.values()) {
    session.closed = true
    clearInterval(session.timer)
    session.preRoll = []
    session.chunks = []
    session.totalBytes = 0
    session.voicedBytes = 0
  }
  groqSessions.clear()
}
function cleanup() {
  cleanupGroq()
  for (const session of sessions.values()) {
    session.rejectStart(new Error('Voice transcription stopped'))
    session.resolveStop?.()
    session.socket.removeAllListeners()
    // ws emits an asynchronous error when close() cancels a pending handshake.
    // This session is detached: consume shutdown errors without affecting a new start.
    session.socket.on('error', () => undefined)
    if (
      session.socket.readyState === WebSocket.OPEN ||
      session.socket.readyState === WebSocket.CONNECTING
    )
      session.socket.close()
  }
  sessions.clear()
}
function reportStopped() {
  send('transcription-stopped')
  endListeners.forEach((listener) => listener())
}
/** A failure from `ws` / Node (`code` like `ENOTFOUND`), or a `task-failed` event's code and message */
type AsrFailure = Error & { code?: string }

const NETWORK_CODES =
  /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EPIPE)$|CERT|SSL|TLS/

/**
 * A failure in words the user can act on, with the recogniser's own code (or
 * HTTP status) in brackets for anyone searching it. `shared` failures (the key,
 * the account, the network) hit every source alike, so they name none; the
 * others start with 语音识别, which `fail()` may prefix with the source
 */
function describeFailure(error: AsrFailure): { message: string; shared: boolean } {
  const status = /Unexpected server response: (\d+)/.exec(error.message)?.[1]
  const code = error.code ?? (status ? `HTTP ${status}` : undefined)
  const said = `${error.code ?? ''} ${error.message}`
  const detail = ` (${code ?? error.message})`
  if (status === '401' || /InvalidApiKey|Invalid API-?key/i.test(said))
    return {
      message: `Invalid DashScope API Key; please re-enter it in Settings -> Voice${detail}`,
      shared: true
    }
  if (status === '403' || /Arrearage|AccessDenied|good standing/i.test(said))
    return {
      message: `DashScope rejected voice transcription; verify your account balance and Fun-ASR real-time recognition access${detail}`,
      shared: true
    }
  if (status === '429' || /Throttling/i.test(said))
    return {
      message: `DashScope voice transcription rate limit exceeded; please try again shortly${detail}`,
      shared: true
    }
  if (error.code === 'ETIMEDOUT')
    return {
      message: `Timed out connecting to DashScope; please check your network${detail}`,
      shared: true
    }
  if (error.code && NETWORK_CODES.test(error.code))
    return {
      message: `Unable to connect to DashScope; please check your network${detail}`,
      shared: true
    }
  if (status)
    return { message: `DashScope voice transcription connection failed${detail}`, shared: true }
  return {
    message: `Voice transcription failed: ${error.message}${error.code ? ` (${error.code})` : ''}`,
    shared: false
  }
}

/**
 * `error` is a recogniser / connection failure to describe, or a message of
 * ours (starting with Voice transcription) as it is
 */
function fail(session: Session, error: AsrFailure | string) {
  if (sessions.get(session.source) !== session) return
  const { message: text, shared } =
    typeof error === 'string' ? { message: error, shared: false } : describeFailure(error)
  // Name the source only when two are running; 截图模式 and single-source listening have one
  const message =
    sessions.size > 1 && !shared
      ? `${session.source === 'microphone' ? 'Microphone' : 'System audio'} ${text}`
      : text
  // The same words for a start still waiting on it (the page shows that one)
  session.rejectStart(new Error(message))
  if (stopping) {
    session.resolveStop?.()
    return
  }
  send('transcription-error', message)
  errorListeners.forEach((listener) => listener(message))
  cleanup()
  reportStopped()
}
function isGroqApiKey(apiKey: string): boolean {
  return apiKey.trim().startsWith('gsk_')
}

function pcmRms(pcm: Buffer): number {
  const sampleCount = Math.floor(pcm.length / 2)
  if (sampleCount === 0) return 0
  let sumSq = 0
  for (let i = 0; i < sampleCount; i++) {
    const sample = pcm.readInt16LE(i * 2)
    sumSq += sample * sample
  }
  return Math.sqrt(sumSq / sampleCount)
}

function encodeWav(pcm: Buffer, sampleRate = GROQ_SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

const GROQ_HALLUCINATION_EXACT = new Set([
  'thank you',
  'thanks',
  'thank you very much',
  'thank you so much',
  'thanks a lot',
  'thanks very much',
  'thanks for watching',
  'thank you for watching',
  'thank you for listening',
  'thanks for listening',
  'bye',
  'bye bye',
  'goodbye',
  'you',
  'music',
  'applause',
  'silence',
  'the end'
])

const GROQ_HALLUCINATION_PATTERN =
  /^(?:\[.*\]|\(.*\)|\.+|…+)$|subtitles?\s+by|captions?\s+by|amara\.org|transcribed\s+by|请不吝点赞|订阅|转发|打赏|字幕|谢谢观看|感谢观看|谢谢大家|ありがとう|시청해주셔서/i

const NON_ENGLISH_SCRIPT = /[\u3000-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0e00-\u0e7f]/u

function isGroqHallucination(text: string): boolean {
  const cleaned = text.trim()
  if (!cleaned) return true
  if (NON_ENGLISH_SCRIPT.test(cleaned)) return true
  if (GROQ_HALLUCINATION_PATTERN.test(cleaned)) return true
  const normalized = cleaned
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!normalized || GROQ_HALLUCINATION_EXACT.has(normalized)) return true
  return false
}

interface GroqSegment {
  text?: unknown
  no_speech_prob?: unknown
  avg_logprob?: unknown
  compression_ratio?: unknown
}

function extractGroqText(body: { text?: unknown; segments?: unknown }): string {
  if (Array.isArray(body?.segments) && body.segments.length > 0) {
    const kept: string[] = []
    for (const seg of body.segments as GroqSegment[]) {
      const segText = typeof seg?.text === 'string' ? seg.text.trim() : ''
      if (!segText) continue
      const noSpeech = typeof seg.no_speech_prob === 'number' ? seg.no_speech_prob : 0
      const avgLogprob = typeof seg.avg_logprob === 'number' ? seg.avg_logprob : 0
      const compression = typeof seg.compression_ratio === 'number' ? seg.compression_ratio : 1
      if (noSpeech > 0.78 || avgLogprob < -1.25 || compression > 2.6) continue
      kept.push(segText)
    }
    return kept.join(' ').trim()
  }
  return typeof body?.text === 'string' ? body.text.trim() : ''
}

function emitRecognizedText(text: string, source: AudioSource) {
  const cleaned = text.trim()
  if (!cleaned) return
  if (purpose === 'conversation') {
    sentenceListeners.forEach((listener) => listener(cleaned, true, source))
  } else {
    accumulatedText += (accumulatedText ? ' ' : '') + cleaned
    currentPartial = ''
    send('transcription-text', { text: getTranscriptionText(), isPartial: false })
  }
}

function failGroq(session: GroqSession, message: string) {
  if (groqSessions.get(session.source) !== session) return
  if (stopping) return
  send('transcription-error', message)
  errorListeners.forEach((listener) => listener(message))
  cleanup()
  reportStopped()
}

async function transcribeGroqBuffer(session: GroqSession, pcm: Buffer): Promise<void> {
  if (session.closed || pcm.length < GROQ_MIN_AUDIO_BYTES) return
  if (pcmRms(pcm) < GROQ_MIN_BUFFER_RMS) return
  const wav = encodeWav(pcm)
  const form = new FormData()
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'audio.wav')
  form.append('model', GROQ_ASR_MODEL)
  form.append('language', 'en')
  form.append('temperature', '0')
  form.append('response_format', 'verbose_json')
  form.append('prompt', session.prompt || DEFAULT_GROQ_PROMPT)

  let res: Response
  try {
    res = await fetch(GROQ_ASR_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.apiKey.trim()}` },
      body: form,
      signal: AbortSignal.timeout(15_000)
    })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    failGroq(session, `Failed to connect to Groq voice transcription; check your network${code ? ` (${code})` : ''}`)
    return
  }

  if (session.closed) return
  if (res.status === 401 || res.status === 403) {
    failGroq(
      session,
      `Invalid Groq API Key or insufficient permissions; please re-enter it in Settings -> Voice (HTTP ${res.status})`
    )
    return
  }
  if (res.status === 429) {
    failGroq(
      session,
      'Groq voice transcription rate limit exceeded; please try listening again shortly (HTTP 429)'
    )
    return
  }
  if (!res.ok) {
    failGroq(session, `Groq voice transcription failed (HTTP ${res.status})`)
    return
  }

  try {
    const body = (await res.json()) as { text?: unknown; segments?: unknown }
    const text = extractGroqText(body)
    if (text && !isGroqHallucination(text)) {
      emitRecognizedText(text, session.source)
    }
  } catch (error) {
    console.error('Failed to parse Groq transcription response:', error)
  }
}

function flushGroqSession(session: GroqSession): Promise<void> {
  if (!session.hasSpeech || session.chunks.length === 0 || session.voicedBytes < GROQ_MIN_AUDIO_BYTES) {
    session.chunks = []
    session.totalBytes = 0
    session.voicedBytes = 0
    session.hasSpeech = false
    return session.pending
  }
  const pcm = Buffer.concat(session.chunks)
  session.chunks = []
  session.totalBytes = 0
  session.voicedBytes = 0
  session.hasSpeech = false
  session.pending = session.pending.then(() => transcribeGroqBuffer(session, pcm))
  return session.pending
}

function startGroqTranscription(apiKey: string, sources: AudioSource[], options: TranscriptionOptions) {
  const silenceMs = options.maxSentenceSilence
    ? Math.min(5000, Math.max(300, options.maxSentenceSilence))
    : 900
  const prompt = options.prompt?.trim().slice(0, 800) || ''
  for (const source of sources) {
    const session: GroqSession = {
      apiKey,
      source,
      silenceMs,
      prompt,
      preRoll: [],
      chunks: [],
      totalBytes: 0,
      voicedBytes: 0,
      hasSpeech: false,
      lastSpeechAt: 0,
      timer: setInterval(() => {
        if (
          session.hasSpeech &&
          Date.now() - session.lastSpeechAt >= session.silenceMs
        ) {
          void flushGroqSession(session)
        }
      }, 200),
      pending: Promise.resolve(),
      closed: false
    }
    groqSessions.set(source, session)
  }
  startListeners.forEach((listener) => listener(purpose))
}

async function startTranscription(apiKey: string, options: TranscriptionOptions = {}) {
  stopping = false
  purpose = options.purpose ?? 'screenshot'
  const sources: AudioSource[] =
    purpose === 'conversation'
      ? [...new Set<AudioSource>(options.sources ?? ['system'])]
      : ['system']
  if (!sources.length || sources.some((source) => source !== 'system' && source !== 'microphone'))
    throw new Error('Invalid audio source')
  if (isGroqApiKey(apiKey)) {
    startGroqTranscription(apiKey, sources, options)
    return
  }
  const owned = new Set<Session>()
  try {
    await Promise.all(
      sources.map(
        (source) =>
          new Promise<void>((resolve, reject) => {
            const socket = new WebSocket(WS_URL, { headers: { Authorization: `bearer ${apiKey}` } })
            const timeout = setTimeout(
              () => fail(session, Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })),
              8000
            )
            const session: Session = {
              socket,
              taskId: randomUUID(),
              source,
              started: false,
              buffered: [],
              resolveStart: () => {
                clearTimeout(timeout)
                resolve()
              },
              rejectStart: (error) => {
                clearTimeout(timeout)
                reject(error)
              }
            }
            owned.add(session)
            sessions.set(source, session)
            socket.on('open', () => {
              socket.send(
                JSON.stringify({
                  header: { action: 'run-task', task_id: session.taskId, streaming: 'duplex' },
                  payload: {
                    task_group: 'audio',
                    task: 'asr',
                    function: 'recognition',
                    model: 'fun-asr-realtime',
                    parameters: {
                      format: 'pcm',
                      sample_rate: 16000,
                      ...(options.maxSentenceSilence
                        ? {
                            max_sentence_silence: Math.min(
                              // The recogniser accepts 200–6000ms
                              6000,
                              Math.max(200, options.maxSentenceSilence)
                            )
                          }
                        : {})
                    },
                    input: {}
                  }
                })
              )
            })
            socket.on('message', (data: WebSocket.Data) => {
              if (sessions.get(source) !== session) return
              try {
                const message = JSON.parse(data.toString())
                const event = message.header?.event
                if (event === 'task-started') {
                  session.started = true
                  session.buffered.forEach((chunk) => socket.send(chunk))
                  session.buffered = []
                  session.resolveStart()
                } else if (event === 'result-generated') {
                  const sentence = message.payload?.output?.sentence
                  if (!sentence) return
                  const text: string = sentence.text || ''
                  const final = sentence.sentence_end === true
                  if (purpose === 'conversation')
                    sentenceListeners.forEach((listener) => listener(text, final, source))
                  else {
                    if (final) {
                      accumulatedText += text
                      currentPartial = ''
                    } else currentPartial = text
                    send('transcription-text', { text: getTranscriptionText(), isPartial: !final })
                  }
                } else if (event === 'task-failed')
                  fail(
                    session,
                    Object.assign(new Error(message.header?.error_message || 'Unknown error'), {
                      code: message.header?.error_code || undefined
                    })
                  )
                else if (event === 'task-finished') {
                  if (stopping) session.resolveStop?.()
                  else fail(session, 'Voice transcription connection ended; please start listening again')
                }
              } catch (error) {
                console.error('Failed to parse transcription message:', error)
              }
            })
            socket.on('error', (error) => fail(session, error))
            socket.on('close', () => {
              if (stopping) session.resolveStop?.()
              else fail(session, 'Voice transcription connection interrupted; please start listening again')
            })
          })
      )
    )
    startListeners.forEach((listener) => listener(purpose))
  } catch (error) {
    if ([...owned].some((session) => sessions.get(session.source) === session)) {
      cleanup()
      reportStopped()
    }
    throw error
  }
}
function stopTranscription(): Promise<void> {
  if (stopPromise) return stopPromise
  if (!sessions.size && !groqSessions.size) return Promise.resolve()
  stopPromise = (async () => {
    stopping = true
    if (groqSessions.size) {
      let flushTimeout: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        Promise.all([...groqSessions.values()].map((session) => flushGroqSession(session))),
        new Promise<void>((resolve) => {
          flushTimeout = setTimeout(resolve, 5500)
        })
      ]).finally(() => {
        if (flushTimeout) clearTimeout(flushTimeout)
      })
    }
    await Promise.all(
      [...sessions.values()].map(
        (session) =>
          new Promise<void>((resolve) => {
            const timeout = setTimeout(resolve, 700)
            session.resolveStop = () => {
              clearTimeout(timeout)
              resolve()
            }
            if (session.started && session.socket.readyState === WebSocket.OPEN)
              session.socket.send(
                JSON.stringify({
                  header: { action: 'finish-task', task_id: session.taskId, streaming: 'duplex' },
                  payload: { input: {} }
                })
              )
            else session.resolveStop()
          })
      )
    )
    cleanup()
    stopping = false
    reportStopped()
  })().finally(() => {
    stopPromise = undefined
  })
  return stopPromise
}
async function requestStart(key: string, options?: TranscriptionOptions): Promise<void> {
  const request = ++lifecycle
  await stopTranscription()
  if (request !== lifecycle) throw new Error('Audio start cancelled')
  await startTranscription(key, options)
  if (request !== lifecycle) throw new Error('Audio start cancelled')
}
function requestStop(): Promise<void> {
  lifecycle++
  return stopTranscription()
}

function handleAudioChunk(chunk: ArrayBuffer, source: AudioSource = 'system') {
  if (stopping) return
  const groq = groqSessions.get(source)
  if (groq) {
    const buffer = Buffer.from(chunk)
    if (pcmRms(buffer) >= GROQ_SPEECH_RMS) {
      if (!groq.hasSpeech && groq.preRoll.length) {
        for (const pre of groq.preRoll) {
          groq.chunks.push(pre)
          groq.totalBytes += pre.length
        }
        groq.preRoll = []
      }
      groq.hasSpeech = true
      groq.voicedBytes += buffer.length
      groq.lastSpeechAt = Date.now()
    }
    if (groq.hasSpeech) {
      groq.chunks.push(buffer)
      groq.totalBytes += buffer.length
      if (groq.totalBytes >= GROQ_MAX_SEGMENT_BYTES) {
        void flushGroqSession(groq)
      }
    } else {
      groq.preRoll.push(buffer)
      if (groq.preRoll.length > GROQ_PREROLL_CHUNKS) groq.preRoll.shift()
    }
    return
  }
  const session = sessions.get(source)
  if (!session) return
  const buffer = Buffer.from(chunk)
  if (session.started && session.socket.readyState === WebSocket.OPEN) session.socket.send(buffer)
  else {
    session.buffered.push(buffer)
    if (session.buffered.length > 16) session.buffered.shift()
  }
}
export function getTranscriptionText(): string {
  return accumulatedText + currentPartial
}
export function clearTranscriptionText() {
  accumulatedText = ''
  currentPartial = ''
}
ipcMain.handle('start-transcription', (_event, key: string, options?: TranscriptionOptions) =>
  requestStart(key, options)
)
ipcMain.handle('stop-transcription', () => requestStop())
ipcMain.on('transcription-audio-chunk', (_event, chunk: ArrayBuffer, source?: AudioSource) =>
  handleAudioChunk(chunk, source)
)
ipcMain.handle('get-transcription-text', () => getTranscriptionText())
ipcMain.handle('clear-transcription-text', () => clearTranscriptionText())
