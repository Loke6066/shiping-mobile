import { toast } from 'sonner'
import { useSettingsStore } from '@/lib/store/settings'
import { useTranscriptionStore } from '@/lib/store/transcription'
import { useConversationStore } from '@/lib/store/conversation'
import { describeCaptureError, startAudioCapture, stopAudioCapture } from '@/lib/audio-capture'
import { buildTranscriptionPrompt } from '../../../shared/interview-profile'

export function resolveVoiceKey(): string {
  const s = useSettingsStore.getState()
  const direct = (s.dashscopeApiKey || '').trim()
  if (direct) return direct
  const w = typeof window !== 'undefined' ? (window as unknown as { electron?: unknown; Capacitor?: unknown }) : null
  const mobile = Boolean(w && (!w.electron || w.Capacitor))
  if (!mobile) return ''
  const profileGroq = s.apiProfiles?.find((p) => p.apiKey?.trim().startsWith('gsk_'))?.apiKey?.trim()
  if (profileGroq) return profileGroq
  return s.apiKey?.trim().startsWith('gsk_') ? s.apiKey.trim() : ''
}

/**
 * Listening to the other side: the audio is captured here and recognised in
 * main (`purpose: 'conversation'`), which turns each sentence into the
 * conversation. It keeps running while the settings or help page is open, so
 * adjusting something mid-call does not drop what is being said.
 */
let operation = 0
let starting = false

export async function startListening(): Promise<void> {
  if (starting) return
  const request = ++operation
  starting = true
  const {
    conversationSilenceMs,
    conversationAudioMode,
    candidateResume,
    jobDescription,
    domainKeywords
  } = useSettingsStore.getState()
  const voiceKey = resolveVoiceKey()
  const { setErrorMessage } = useConversationStore.getState()
  if (!voiceKey) {
    starting = false
    const msg = 'Please enter a Groq API Key (gsk_...) in Settings → Voice before listening'
    setErrorMessage(msg)
    toast.error(msg)
    return
  }
  let phase: 'capture' | 'asr' = 'asr'
  try {
    await window.api.stopTranscription()
    if (request !== operation) return
    phase = 'capture'
    const sources = await startAudioCapture({ mode: conversationAudioMode || 'system' })
    if (request !== operation) return
    phase = 'asr'
    const prompt = buildTranscriptionPrompt({ candidateResume, jobDescription, domainKeywords })
    await window.api.startTranscription(voiceKey, {
      purpose: 'conversation',
      sources,
      maxSentenceSilence: conversationSilenceMs,
      ...(prompt ? { prompt } : {})
    })
    if (request !== operation) return
    useConversationStore.getState().beginListeningTurn?.()
    useTranscriptionStore.getState().setIsTranscribing(true)
    setErrorMessage(null)
  } catch (err) {
    if (request !== operation) return
    console.error('Failed to start listening:', err)
    stopAudioCapture()
    await window.api.stopTranscription()
    if (request !== operation) return
    useTranscriptionStore.getState().setIsTranscribing(false)
    const message =
      phase === 'capture'
        ? describeCaptureError('Failed to start recording', err)
        : err instanceof Error
          ? err.message
          : String(err)
    setErrorMessage(message)
    // Phones show why listening is off too; a capture failure is known only here
    void window.api.reportListenFailure(message)
  } finally {
    if (request === operation) starting = false
  }
}

export async function stopListening(): Promise<void> {
  const request = ++operation
  starting = false
  stopAudioCapture()
  await window.api.stopTranscription()
  if (request === operation) {
    useTranscriptionStore.getState().setIsTranscribing(false)
    useConversationStore.getState().syncHeardSpeechToDraft?.()
  }
}

export function toggleListening(): void {
  if (starting || useTranscriptionStore.getState().isTranscribing) void stopListening()
  else void startListening()
}

/**
 * `toggle-transcription` from main: the shortcut toggles (`want` absent), a
 * phone's button names what it wants, so a second tap before the first one's
 * start shows on the phone does not stop it again
 */
export function setListening(want?: boolean): void {
  if (want === undefined) return toggleListening()
  const on = starting || useTranscriptionStore.getState().isTranscribing
  if (want && !on) void startListening()
  else if (!want && on) void stopListening()
}

export function toggleHintMode(): void {
  const { conversationHintMode, updateSetting } = useSettingsStore.getState()
  const next = conversationHintMode === 'auto' ? 'manual' : 'auto'
  updateSetting('conversationHintMode', next)
  toast(next === 'auto' ? 'Switched to Auto Hints' : 'Switched to Manual Hints', {
    description:
      next === 'auto'
        ? 'Triggers automatically only when an interview question starter is detected; otherwise waits in Question Clipboard'
        : 'Generates a hint only when pressing the hint shortcut',
    duration: 3000
  })
}
