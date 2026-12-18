import { useSettingsStore } from '@/lib/store/settings'
import { isMac, isMobileStandalone } from '@/lib/utils/env'
import {
  getAndroidAudioCaptureMode,
  hasNativePlugin,
  startNativeAudio
} from '@/lib/native-bridge'
import type { AudioSource, ConversationAudioMode } from '../../../shared/conversation'

const streams: MediaStream[] = []
const processors: ScriptProcessorNode[] = []
let audioContext: AudioContext | null = null
let nativeStop: (() => Promise<void>) | null = null
let stopping = false
let generation = 0

function downsampleTo16k(float32: Float32Array, inputRate: number): Float32Array {
  if (!inputRate || inputRate === 16000) return float32
  const ratio = inputRate / 16000
  const outLen = Math.max(1, Math.floor(float32.length / ratio))
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(float32.length - 1, Math.floor(i * ratio))
    out[i] = float32[idx]
  }
  return out
}

function sendPCM(float32: Float32Array, source: AudioSource, inputRate = 16000): void {
  const resampled = downsampleTo16k(float32, inputRate)
  const int16 = new Int16Array(resampled.length)
  for (let i = 0; i < resampled.length; i++) {
    const sample = Math.max(-1, Math.min(1, resampled[i]))
    int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  window.api.sendTranscriptionAudioChunk(int16.buffer, source)
}

async function openMicrophone(deviceId: string, ownSpeech = false): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      // Only enable echo cancellation for user's own mic in dual mode;
      // keeping it off for speaker pickup lets phone/laptop YouTube audio pass through cleanly.
      echoCancellation: ownSpeech,
      noiseSuppression: ownSpeech,
      autoGainControl: !ownSpeech
    },
    video: false
  })
}

async function openSystem(): Promise<MediaStream> {
  if (isMobileStandalone || !navigator.mediaDevices?.getDisplayMedia) {
    return openMicrophone('', false)
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true })
  stream.getVideoTracks().forEach((track) => track.stop())
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((track) => track.stop())
    throw new Error('No computer audio received — make sure system audio sharing is enabled')
  }
  return stream
}

/** With no options, preserve screenshot mode's selected input and single ASR session. */
export async function startAudioCapture(options?: {
  mode: ConversationAudioMode
}): Promise<AudioSource[]> {
  await stopAudioCapture()
  stopping = false
  const current = ++generation
  const { audioInputDeviceId, audioOutputDeviceId, conversationMicrophoneDeviceId } =
    useSettingsStore.getState()
  const sources: AudioSource[] = options
    ? options.mode === 'dual'
      ? ['system', 'microphone']
      : [options.mode]
    : ['system']

  // On Android APK with native plugin, use Android AudioRecord / AudioPlaybackCapture directly
  // so WebView getUserMedia / AudioContext restrictions never block capture.
  if (isMobileStandalone && hasNativePlugin()) {
    try {
      const nativeMode = getAndroidAudioCaptureMode()
      const stopFn = await startNativeAudio(
        nativeMode,
        (pcmBuf) => {
          if (current !== generation || stopping) return
          window.api.sendTranscriptionAudioChunk(pcmBuf, 'system')
        },
        (msg) => {
          console.error('Native audio error:', msg)
          void stopAudioCapture()
          void window.api.reportListenFailure(msg)
          void window.api.stopTranscription()
        }
      )
      if (current !== generation) {
        await stopFn()
        throw new Error('Audio capture canceled')
      }
      nativeStop = stopFn
      return ['system']
    } catch (err) {
      throw captureFailure(err, 'microphone')
    }
  }

  try {
    if (
      options?.mode === 'dual' &&
      audioInputDeviceId &&
      audioInputDeviceId === conversationMicrophoneDeviceId
    ) {
      throw new Error('Speaker source and your microphone cannot use the same device')
    }
    audioContext = new AudioContext({ sampleRate: 16000 })
    if (audioContext.state === 'suspended') {
      await audioContext.resume()
    }
    if (audioOutputDeviceId && 'setSinkId' in audioContext) {
      try {
        await (
          audioContext as AudioContext & { setSinkId: (id: string) => Promise<void> }
        ).setSinkId(audioOutputDeviceId)
      } catch (error) {
        console.warn('Failed to set audio output device:', error)
      }
    }
    for (const source of sources) {
      let stream: MediaStream
      if (source === 'system' && audioInputDeviceId) {
        try {
          stream = await openMicrophone(audioInputDeviceId)
        } catch (error) {
          // Preserve screenshot mode's historical selected-input fallback.
          if (options) throw captureFailure(error, 'microphone')
          stream = await openSystem()
        }
      } else
        try {
          stream = await (source === 'microphone'
            ? openMicrophone(conversationMicrophoneDeviceId || '', true)
            : openSystem())
        } catch (error) {
          throw captureFailure(error, source)
        }
      if (current !== generation) {
        stream.getTracks().forEach((track) => track.stop())
        throw new Error('Audio capture canceled')
      }
      streams.push(stream)
      if (source === 'microphone' && audioInputDeviceId && sources.length > 1) {
        const otherDevice = streams[0].getAudioTracks()[0]?.getSettings?.().deviceId
        const ownDevice = stream.getAudioTracks()[0]?.getSettings?.().deviceId
        if (otherDevice && ownDevice && otherDevice === ownDevice) {
          throw new Error('Speaker source and microphone resolved to the same device; please pick distinct devices')
        }
      }
      for (const track of stream.getAudioTracks())
        track.addEventListener('ended', () => {
          if (stopping || current !== generation) return
          void stopAudioCapture()
          void window.api.stopTranscription()
        })
      const node = audioContext!.createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
      const processor = audioContext!.createScriptProcessor(2048, 1, 1)
      const actualRate = audioContext!.sampleRate || 16000
      processor.onaudioprocess = (event) =>
        sendPCM(event.inputBuffer.getChannelData(0), source, actualRate)
      // Keep the processing graph alive without feeding either input back to speakers.
      const mute = audioContext!.createGain()
      mute.gain.value = 0
      node.connect(processor)
      processor.connect(mute)
      mute.connect(audioContext!.destination)
      processors.push(processor)
    }
    return sources
  } catch (error) {
    if (current === generation) void stopAudioCapture()
    throw error
  }
}

export function describeCaptureError(failure: string, err: unknown): string {
  const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  const source = (err as { source?: AudioSource } | null)?.source
  const hint =
    source === 'microphone'
      ? '; please check microphone permissions and selected device'
      : isMac
        ? ': allow this app in System Settings → Privacy & Security → Screen & System Audio Recording, then quit (Cmd+Q) and reopen'
        : '; please check system audio permissions'
  return `${failure}${hint} (${detail})`
}

function captureFailure(error: unknown, source: AudioSource): Error {
  const failure = error instanceof Error ? error : new Error(String(error))
  return Object.assign(failure, { source })
}

export async function stopAudioCapture(): Promise<void> {
  stopping = true
  generation++
  if (nativeStop) {
    const fn = nativeStop
    nativeStop = null
    await fn().catch(() => undefined)
  }
  for (const processor of processors) {
    processor.onaudioprocess = null
    processor.disconnect()
  }
  processors.length = 0
  for (const stream of streams) stream.getTracks().forEach((track) => track.stop())
  streams.length = 0
  if (audioContext) {
    void audioContext.close()
    audioContext = null
  }
}
