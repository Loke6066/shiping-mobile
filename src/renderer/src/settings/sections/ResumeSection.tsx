import { FileText } from 'lucide-react'
import { ResumeJdFields } from '@/components/ResumeJdFields'
import { SettingsCard } from '../components'

/** Candidate Resume, optional JD, and Domain Vocabulary card in Settings. */
export function ResumeSection() {
  return (
    <SettingsCard Icon={FileText} title="Resume & Job Description (Optional)">
      <p className="-mt-2 mb-4 text-xs font-light">
        Injected automatically into interview prompts so answers speak from your real projects,
        configs, and metrics (not generic textbook definitions). You can also edit this quickly from
        the bottom bar in Live Mode.
      </p>
      <ResumeJdFields />
    </SettingsCard>
  )
}
