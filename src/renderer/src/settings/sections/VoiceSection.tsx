import { useEffect, useState } from 'react'
import { Mic } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore } from '@/lib/store/settings'
import { isMobileStandalone } from '@/lib/utils/env'
import {
  getAndroidAudioCaptureMode,
  hasNativePlugin,
  setAndroidAudioCaptureMode
} from '@/lib/native-bridge'
import { Advanced, Field, SecretInput, SettingsCard } from '../components'

/** Speech recognition, shared by both modes: 截图模式 attaches it, 对话模式 is built on it */
export function VoiceSection() {
  const { dashscopeApiKey, audioInputDeviceId, audioOutputDeviceId, updateSetting } =
    useSettingsStore()
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([])
  const [androidMode, setAndroidMode] = useState<'mic' | 'internal'>(() => getAndroidAudioCaptureMode())

  useEffect(() => {
    const loadDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        setAudioDevices(devices)
      } catch (err) {
        console.error('Failed to enumerate audio devices:', err)
      }
    }
    loadDevices()
  }, [])

  return (
    <SettingsCard Icon={Mic} title="Voice Recognition">
      <div className="space-y-4">
        <Field
          label="Voice API Key (Groq / DashScope)"
          note={
            <>
              Use a Groq API Key (<code className="text-[11px]">gsk_...</code> for Groq Whisper) or
              an Alibaba{' '}
              <a
                href="https://bailian.console.aliyun.com/cn-beijing?tab=model#/api-key"
                target="_blank"
                rel="noopener noreferrer"
                className="px-0.5 text-blue-700 hover:underline"
              >
                DashScope
              </a>{' '}
              API Key. Required for Live Mode; optional for Screenshot Mode.
            </>
          }
        >
          <SecretInput
            value={dashscopeApiKey}
            onChange={(value) => updateSetting('dashscopeApiKey', value)}
            placeholder="Enter Groq (gsk_...) or DashScope Key"
          />
        </Field>

        {isMobileStandalone && hasNativePlugin() ? (
          <Field
            label="Android Audio Capture"
            note="Use Phone Mic to hear YouTube/calls played on your speaker, or Internal Audio (Android 10+) to capture directly inside apps"
          >
            <Select
              value={androidMode}
              onValueChange={(val: 'mic' | 'internal') => {
                setAndroidMode(val)
                setAndroidAudioCaptureMode(val)
              }}
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mic">Phone Mic (Speaker / YouTube)</SelectItem>
                <SelectItem value="internal">Phone Internal Audio (Android 10+)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        ) : (
          <Field
            label="Speaker Audio Source"
            note="Captures system audio (other party in meetings) by default, or select a virtual audio input device"
          >
            <Select
              value={audioInputDeviceId || 'system'}
              onValueChange={(val) =>
                updateSetting('audioInputDeviceId', val === 'system' ? '' : val)
              }
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue placeholder="System Audio (Default)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="system">System Audio (Default)</SelectItem>
                {audioDevices
                  .filter((d) => d.kind === 'audioinput' && d.deviceId)
                  .map((d) => (
                    <SelectItem key={d.deviceId} value={d.deviceId}>
                      {d.label || d.deviceId}
                    </SelectItem>
                  ))}
                {audioInputDeviceId &&
                  !audioDevices.some((d) => d.deviceId === audioInputDeviceId) && (
                    <SelectItem value={audioInputDeviceId}>{audioInputDeviceId} (Saved)</SelectItem>
                  )}
              </SelectContent>
            </Select>
          </Field>
        )}

        <Advanced defaultOpen={!!audioOutputDeviceId}>
          <Field
            label="Audio Output Device"
            note="Audio is muted during recognition; does not affect transcription"
          >
            <Select
              value={audioOutputDeviceId || 'default'}
              onValueChange={(val) =>
                updateSetting('audioOutputDeviceId', val === 'default' ? '' : val)
              }
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue placeholder="Default Device" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">Default Device</SelectItem>
                {audioDevices
                  .filter((d) => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default')
                  .map((d) => (
                    <SelectItem key={d.deviceId} value={d.deviceId}>
                      {d.label || d.deviceId}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
        </Advanced>
      </div>
    </SettingsCard>
  )
}
