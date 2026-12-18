import { Bot } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { REASONING_EFFORT_LABELS, type ReasoningEffort } from '@/lib/api-profiles'
import { normalizeReasoningEffort, REASONING_EFFORTS } from '../../../../shared/api-profile'
import { useSettingsStore } from '@/lib/store/settings'
import { changeApiBaseURL } from '@/lib/model-switch'
import { ApiProfiles, ApiSaveStatus } from '../ApiProfiles'
import { ApiHeadersField } from '../ApiHeadersField'
import { ModelField } from '../ModelField'
import { SelectBaseURL } from '../SelectBaseURL'
import { Advanced, Field, SecretInput, SettingsCard } from '../components'

/** Radix Select reserves the empty value for "nothing selected", so the default gets a name */
const DEFAULT_EFFORT = 'default'

function effortValue(effort: ReasoningEffort): string {
  return effort || DEFAULT_EFFORT
}

/** Every saved AI profile; the modes pick theirs in their own groups or via 「用于」 */
export function AiModelsSection() {
  const { apiBaseURL, apiKey, apiHeaders, disableThinking, reasoningEffort, updateCredential } =
    useSettingsStore()

  return (
    <SettingsCard Icon={Bot} title="AI Models" extra={<ApiSaveStatus />}>
      <p className="-mt-2 mb-4 text-xs font-light">
        Save your AI provider profiles here; Screenshot Mode and Live Mode each pick their own
        independently
      </p>
      <ApiProfiles>
        <Field label="API Base URL" note="Choose a preset platform or enter any OpenAI-compatible URL">
          <SelectBaseURL value={apiBaseURL} onChange={changeApiBaseURL} />
        </Field>

        <Field label="API Key">
          <SecretInput
            value={apiKey}
            onChange={(value) => updateCredential({ apiKey: value })}
            placeholder="Enter API Key"
          />
        </Field>

        <ModelField />

        <Field
          label="Disable Thinking"
          note="Skip internal reasoning tokens for faster output; automatically ignored if unsupported"
        >
          <Switch
            className="scale-y-90"
            checked={disableThinking}
            onCheckedChange={(checked) => updateCredential({ disableThinking: checked })}
          />
        </Field>

        {/* Thinking that is off has no strength, so the level waits until it is back on */}
        {!disableThinking && (
          <Field
            label="Reasoning Effort"
            note="For reasoning-capable models: higher effort improves accuracy on hard problems at higher latency"
          >
            <Select
              value={effortValue(reasoningEffort)}
              onValueChange={(value) =>
                updateCredential({ reasoningEffort: normalizeReasoningEffort(value) })
              }
            >
              <SelectTrigger className="w-32 shrink-0 bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONING_EFFORTS.map((effort) => (
                  <SelectItem key={effort || DEFAULT_EFFORT} value={effortValue(effort)}>
                    {REASONING_EFFORT_LABELS[effort]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        <Advanced defaultOpen={!!apiHeaders.trim()}>
          <ApiHeadersField />
        </Advanced>
      </ApiProfiles>
    </SettingsCard>
  )
}
