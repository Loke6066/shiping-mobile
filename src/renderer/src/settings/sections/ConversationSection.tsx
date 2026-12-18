import { useEffect, useState } from 'react'
import { FileText, Lightbulb, MessagesSquare, TriangleAlert, Mic } from 'lucide-react'
import type { ConversationAudioMode } from '../../../../shared/conversation'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore, type HintMode } from '@/lib/store/settings'
import { KnowledgeField } from '../KnowledgeField'
import { ModeProfileSelect } from '../ModeProfileSelect'
import { SceneEditor } from '../SceneEditor'
import { Advanced, Field, SaveDirField, SettingsCard } from '../components'

/** Silence that ends a sentence; the recogniser's own default is 1300ms */
const SILENCE_OPTIONS = [
  { value: 500, label: '0.5s (Fastest, may split sentences)' },
  { value: 800, label: '0.8s (Default)' },
  { value: 1200, label: '1.2s (Steady, good for slower speakers)' },
  { value: 1600, label: '1.6s (Very steady)' }
]

const MIN_CHARS_OPTIONS = [2, 4, 6, 8]

const SMART_DEBOUNCE_OPTIONS = [
  { value: 0, label: 'Off (Trigger immediately)' },
  { value: 1500, label: '1.5s extra wait' },
  { value: 1900, label: '1.9s (Default, stops 2-part splits)' },
  { value: 2200, label: '2.2s extra wait' }
]

const MERGE_WINDOW_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 2500, label: '2.5s merge window' },
  { value: 3500, label: '3.5s (Default)' },
  { value: 5000, label: '5.0s merge window' }
]

const AUTO_COOLDOWN_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 3000, label: '3.0s cooldown' },
  { value: 4000, label: '4.0s (Default)' },
  { value: 5000, label: '5.0s cooldown' }
]

export function ConversationSection({
  onEditProfile,
  onOpenVoice,
  onOpenKnowledge
}: {
  onEditProfile: (id: string) => void
  onOpenVoice: () => void
  onOpenKnowledge: () => void
}) {
  const {
    dashscopeApiKey,
    conversationHintMode,
    conversationAudioMode,
    conversationMicrophoneDeviceId,
    conversationSilenceMs,
    conversationSmartDebounceMs,
    conversationMergeWindowMs,
    conversationAutoCooldownMs,
    conversationAutoLockReading,
    teleprompterMode,
    conversationMinChars,
    conversationTranscriptHidden,
    conversationAutoSave,
    conversationSaveDir,
    updateSetting
  } = useSettingsStore()
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([])
  useEffect(() => {
    if (conversationAudioMode === 'system') return
    // Enumerating does not request microphone permission; starting own speech does.
    void navigator.mediaDevices.enumerateDevices().then(
      (devices) => setMicrophones(devices.filter((d) => d.kind === 'audioinput')),
      () => setMicrophones([])
    )
  }, [conversationAudioMode])

  return (
    <>
      {!dashscopeApiKey && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-600/40 bg-amber-100/80 px-4 py-2 text-sm text-amber-900">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          Live Mode uses voice recognition to hear the speaker — please add a Voice API Key first
          <button
            className="ml-auto text-blue-700 hover:underline cursor-pointer"
            onClick={onOpenVoice}
          >
            Configure
          </button>
        </div>
      )}

      <SettingsCard Icon={MessagesSquare} title="AI & Prompts">
        <div className="space-y-4">
          <ModeProfileSelect mode="conversation" onEdit={onEditProfile} />
          <SceneEditor mode="conversation" />
          <KnowledgeField mode="conversation" onOpen={onOpenKnowledge} />
        </div>
      </SettingsCard>

      <SettingsCard Icon={Mic} title="Audio Sources">
        <div className="space-y-4">
          <Field
            label="Recording Source"
            note="By default captures only the speaker's audio. Dual mode also transcribes your own microphone; takes effect on next start"
          >
            <Select
              value={conversationAudioMode}
              onValueChange={(val) =>
                updateSetting('conversationAudioMode', val as ConversationAudioMode)
              }
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="system">Speaker Audio Only (Default)</SelectItem>
                <SelectItem value="dual">Speaker + My Microphone</SelectItem>
                <SelectItem value="microphone">My Microphone Only (Notes)</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          {conversationAudioMode !== 'system' && (
            <Field
              label="My Microphone"
              note="Use headphones so speaker audio doesn't bleed into your mic. Mic-only mode logs your speech without triggering hints."
            >
              <Select
                value={conversationMicrophoneDeviceId || 'default'}
                onValueChange={(val) =>
                  updateSetting('conversationMicrophoneDeviceId', val === 'default' ? '' : val)
                }
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue placeholder="System Default Mic" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="default">System Default Mic</SelectItem>
                  {microphones
                    .filter((d) => d.deviceId && d.deviceId !== 'default')
                    .map((d) => (
                      <SelectItem key={d.deviceId} value={d.deviceId}>
                        {d.label || d.deviceId}
                      </SelectItem>
                    ))}
                  {conversationMicrophoneDeviceId &&
                    !microphones.some((d) => d.deviceId === conversationMicrophoneDeviceId) && (
                      <SelectItem value={conversationMicrophoneDeviceId}>
                        {conversationMicrophoneDeviceId} (Saved)
                      </SelectItem>
                    )}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>
      </SettingsCard>

      <SettingsCard Icon={Lightbulb} title="Hints">
        <div className="space-y-4">
          <Field
            label="Hint Mode"
            note="Auto: trigger automatically when an interview question starter is detected (otherwise wait in Question Clipboard); Manual: generate only on Enter / shortcut"
          >
            <Select
              value={conversationHintMode}
              onValueChange={(val) => updateSetting('conversationHintMode', val as HintMode)}
            >
              <SelectTrigger className="w-60 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto (Default)</SelectItem>
                <SelectItem value="manual">Manual</SelectItem>
              </SelectContent>
            </Select>
          </Field>

          <Field
            label="Show Transcript Column"
            note="Turn off to give hints the full window width (each hint still shows its question above)"
          >
            <Switch
              className="scale-y-90"
              checked={!conversationTranscriptHidden}
              onCheckedChange={(checked) => updateSetting('conversationTranscriptHidden', !checked)}
            />
          </Field>

          <Field
            label="Teleprompter Line Dimming"
            note="Dims already-read top lines as you advance with Next Line / click, keeping eye focus steady"
          >
            <Switch
              className="scale-y-90"
              checked={teleprompterMode}
              onCheckedChange={(checked) => updateSetting('teleprompterMode', checked)}
            />
          </Field>

          <Field
            label="Reading Freeze Guard"
            note="While reading an active answer, ignores short non-question remarks under 5 words so the card never gets overwritten"
          >
            <Switch
              className="scale-y-90"
              checked={conversationAutoLockReading}
              onCheckedChange={(checked) => updateSetting('conversationAutoLockReading', checked)}
            />
          </Field>

          <Advanced>
            <Field
              label="Smart Statement Debounce"
              note="Wait extra time before triggering on non-question setup statements so 2-part questions merge cleanly"
            >
              <Select
                value={String(conversationSmartDebounceMs)}
                onValueChange={(val) => updateSetting('conversationSmartDebounceMs', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SMART_DEBOUNCE_OPTIONS.map(({ value, label }) => (
                    <SelectItem key={value} value={String(value)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field
              label="Post-Trigger Cooldown (Auto)"
              note="After an Auto answer triggers, ignore follow-up speech for 3-4s and keep it out of Question Clipboard so the current answer stays undisturbed"
            >
              <Select
                value={String(conversationAutoCooldownMs)}
                onValueChange={(val) => updateSetting('conversationAutoCooldownMs', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AUTO_COOLDOWN_OPTIONS.map(({ value, label }) => (
                    <SelectItem key={value} value={String(value)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field
              label="2-Part Merge Window"
              note="If Part 2 arrives within this window after a Part 1 stream started, abort Part 1 and merge both into one call"
            >
              <Select
                value={String(conversationMergeWindowMs)}
                onValueChange={(val) => updateSetting('conversationMergeWindowMs', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MERGE_WINDOW_OPTIONS.map(({ value, label }) => (
                    <SelectItem key={value} value={String(value)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field
              label="Sentence Pause"
              note="Silence duration that ends a sentence; shorter = faster hints. Takes effect on next start"
            >
              <Select
                value={String(conversationSilenceMs)}
                onValueChange={(val) => updateSetting('conversationSilenceMs', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SILENCE_OPTIONS.map(({ value, label }) => (
                    <SelectItem key={value} value={String(value)}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            <Field
              label="Min Trigger Length"
              note="Skip automatic hints for short utterances below this character count (e.g. 'Okay')"
            >
              <Select
                value={String(conversationMinChars)}
                onValueChange={(val) => updateSetting('conversationMinChars', Number(val))}
              >
                <SelectTrigger className="w-60 shrink-0 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MIN_CHARS_OPTIONS.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {n} chars{n === 4 ? ' (Default)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </Advanced>
        </div>
      </SettingsCard>

      <SettingsCard Icon={FileText} title="Save Conversation Logs">
        <div className="space-y-4">
          <Field
            label="Auto-Save Transcripts & Hints"
            note="Saves each conversation as a Markdown file locally; clearing starts a new file"
          >
            <Switch
              className="scale-y-90"
              checked={conversationAutoSave}
              onCheckedChange={(checked) => updateSetting('conversationAutoSave', checked)}
            />
          </Field>
          {conversationAutoSave && (
            <SaveDirField
              dir={conversationSaveDir}
              placeholder="Default: Documents/Shiping"
              pick={window.api.selectConversationDir}
              onChange={(dir) => updateSetting('conversationSaveDir', dir)}
            />
          )}
        </div>
      </SettingsCard>
    </>
  )
}
