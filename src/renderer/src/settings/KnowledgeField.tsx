import { cn } from '@/lib/utils'
import type { AppMode } from '@/lib/store/settings'
import { formatChars, knowledgeUsage, useKnowledgeDocs } from '@/lib/knowledge'
import { Field } from './components'

/** A mode's share of the 资料库, with the way to it; the material itself is managed there */
export function KnowledgeField({ mode, onOpen }: { mode: AppMode; onOpen: () => void }) {
  const [docs] = useKnowledgeDocs()
  const usage = docs && knowledgeUsage(docs, mode)

  return (
    <Field
      label="Knowledge Base"
      note="Resumes, Q&As, and notes enabled for this mode are sent as priority context"
    >
      <button
        className={cn(
          'max-w-60 shrink-0 truncate text-xs transition-colors cursor-pointer hover:underline',
          usage?.over ? 'text-amber-800' : 'text-blue-700'
        )}
        onClick={onOpen}
      >
        {!usage
          ? ''
          : usage.count > 0
            ? `${usage.count} docs · ${formatChars(usage.chars)}${usage.over ? ' (Over limit)' : ''}`
            : 'None enabled — open Knowledge Base'}
      </button>
    </Field>
  )
}
