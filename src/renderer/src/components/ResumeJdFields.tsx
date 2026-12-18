import { FileUp, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useSettingsStore } from '@/lib/store/settings'
import { cn } from '@/lib/utils'

/**
 * Shared Resume, optional Job Description, and Domain Keywords editor.
 * Used both in Settings -> Resume & JD and in Live Mode's collapsible drawer.
 */
export function ResumeJdFields({ compact = false }: { compact?: boolean }) {
  const candidateResume = useSettingsStore((state) => state.candidateResume)
  const jobDescription = useSettingsStore((state) => state.jobDescription)
  const domainKeywords = useSettingsStore((state) => state.domainKeywords)
  const updateSetting = useSettingsStore((state) => state.updateSetting)

  const importFile = async (target: 'candidateResume' | 'jobDescription') => {
    const result = await window.api.pickTextFile()
    if (!result) return
    if ('error' in result) {
      toast.error('Failed to import file', { description: result.error })
      return
    }
    updateSetting(target, result.text)
    toast.success(
      `Loaded "${result.name}" into ${target === 'candidateResume' ? 'Resume' : 'Job Description'}`
    )
  }

  return (
    <div className={cn('space-y-3', compact && 'text-xs')}>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className={cn('font-medium', compact ? 'text-xs' : 'text-sm')}>
            Resume / Experience
          </label>
          <div className="flex items-center gap-1.5">
            {candidateResume.trim() && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-xs opacity-70 hover:opacity-100"
                onClick={() => updateSetting('candidateResume', '')}
              >
                <Trash2 className="mr-1 h-3 w-3" />
                Clear
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-xs text-black bg-white hover:bg-gray-100"
              onClick={() => void importFile('candidateResume')}
            >
              <FileUp className="mr-1 h-3 w-3" />
              Import PDF / DOCX
            </Button>
          </div>
        </div>
        <Textarea
          value={candidateResume}
          onChange={(e) => updateSetting('candidateResume', e.target.value)}
          placeholder="Paste your resume, projects, T-codes, tech stack, metrics... AI answers will speak in first person from your experience."
          className={cn(
            'bg-white text-black font-sans text-xs',
            compact ? 'min-h-16 max-h-28' : 'min-h-28 max-h-56'
          )}
        />
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className={cn('font-medium', compact ? 'text-xs' : 'text-sm')}>
            Job Description (Optional)
          </label>
          <div className="flex items-center gap-1.5">
            {jobDescription.trim() && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-xs opacity-70 hover:opacity-100"
                onClick={() => updateSetting('jobDescription', '')}
              >
                <Trash2 className="mr-1 h-3 w-3" />
                Clear
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-xs text-black bg-white hover:bg-gray-100"
              onClick={() => void importFile('jobDescription')}
            >
              <FileUp className="mr-1 h-3 w-3" />
              Import File
            </Button>
          </div>
        </div>
        <Textarea
          value={jobDescription}
          onChange={(e) => updateSetting('jobDescription', e.target.value)}
          placeholder="Optional: paste the target role JD so answers align with the exact stack & responsibilities."
          className={cn(
            'bg-white text-black font-sans text-xs',
            compact ? 'min-h-14 max-h-24' : 'min-h-20 max-h-44'
          )}
        />
      </div>

      <div>
        <label className={cn('mb-1 block font-medium', compact ? 'text-xs' : 'text-sm')}>
          Domain Keywords / STT Vocabulary (Optional)
        </label>
        <Input
          value={domainKeywords}
          onChange={(e) => updateSetting('domainKeywords', e.target.value)}
          placeholder="e.g. FBZP, F110, DMEE, IDoc, OData, RFC, SM59, Kubernetes, Terraform"
          className="h-8 bg-white text-black text-xs"
        />
        {!compact && (
          <p className="mt-1 text-xs font-light">
            Passed to both the LLM prompt and Groq Whisper&apos;s{' '}
            <code className="text-[11px]">prompt</code> parameter to recognize accents and technical
            jargon accurately.
          </p>
        )}
      </div>
    </div>
  )
}
