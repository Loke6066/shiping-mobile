import { TriangleAlert } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore, type AppMode, type ApiProfile } from '@/lib/store/settings'
import { thinkingTag } from '@/lib/api-profiles'
import { Field } from './components'

const NOTES: Record<AppMode, string> = {
  screenshot: 'Screenshot Mode requires a vision-capable model; text-only profiles are disabled',
  conversation: 'Sends text only — a fast non-thinking model gives quicker hints'
}

function describe(profile: ApiProfile, mode: AppMode): string {
  const tags = [
    profile.model || 'No model',
    thinkingTag(profile),
    profile.vision === true && mode === 'screenshot' && 'Vision',
    profile.vision === false && 'Text-only'
  ].filter(Boolean)
  return `${profile.name.trim() || 'Unnamed Profile'} (${tags.join(' · ')})`
}

/**
 * Which saved profile a mode sends its requests with. 截图模式 cannot pick a
 * profile known to take no images; an unknown one is allowed, since most
 * platforms never say.
 */
export function ModeProfileSelect({
  mode,
  onEdit
}: {
  mode: AppMode
  /** Open the profile in the AI 模型 group */
  onEdit: (profileId: string) => void
}) {
  const { apiProfiles, setModeProfile } = useSettingsStore()
  const selectedId = useSettingsStore((s) =>
    mode === 'screenshot' ? s.screenshotProfileId : s.conversationProfileId
  )
  const selected = apiProfiles.find((p) => p.id === selectedId)

  return (
    <div>
      <Field
        label="AI Profile"
        note={
          <>
            {NOTES[mode]}
            {selected && (
              <button
                className="ml-1 text-blue-700 hover:underline cursor-pointer"
                onClick={() => onEdit(selected.id)}
              >
                Edit
              </button>
            )}
          </>
        }
      >
        <Select value={selectedId} onValueChange={(id) => setModeProfile(mode, id)}>
          <SelectTrigger className="w-60 shrink-0 bg-white">
            <SelectValue placeholder="Select Profile" />
          </SelectTrigger>
          <SelectContent>
            {apiProfiles.map((profile) => (
              <SelectItem
                key={profile.id}
                value={profile.id}
                disabled={mode === 'screenshot' && profile.vision === false}
              >
                {describe(profile, mode)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {mode === 'screenshot' && selected?.vision === false && (
        <p className="mt-1.5 flex items-start justify-end gap-1 text-right text-xs text-amber-800">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>This profile&apos;s model does not support images; pick a vision model</span>
        </p>
      )}
      {selected && !selected.apiKey.trim() && (
        <p className="mt-1.5 flex items-start justify-end gap-1 text-right text-xs text-amber-800">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>This profile has no API Key configured yet</span>
        </p>
      )}
    </div>
  )
}
