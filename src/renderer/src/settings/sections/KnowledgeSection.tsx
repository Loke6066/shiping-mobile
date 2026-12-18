import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import {
  FileText,
  FileUp,
  LibraryBig,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { MODE_NAMES } from '@/lib/use-mode-page'
import type { AppMode } from '@/lib/store/settings'
import {
  formatChars,
  formatTokens,
  knowledgeUsage,
  useKnowledgeDocs,
  KNOWLEDGE_CHAR_LIMIT,
  type KnowledgeDoc,
  type KnowledgeImportResult
} from '@/lib/knowledge'
import { SettingsCard } from '../components'
import { ExternalKnowledgeCard } from '../ExternalKnowledgeCard'

const MODES: { mode: AppMode; label: string }[] = [
  { mode: 'screenshot', label: 'Screenshot' },
  { mode: 'conversation', label: 'Live' }
]

/** One toast for what came in, one per file that did not */
function reportImport(result: KnowledgeImportResult) {
  const { added, failed } = result
  if (added.length === 1) toast.success(`Imported "${added[0].name}"`)
  else if (added.length > 1) toast.success(`Imported ${added.length} documents`)
  for (const { name, error } of failed)
    toast.error(`Failed to import "${name}"`, { description: error })
}

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')

/**
 * 资料库: material the AI should draw on (resume, prepared Q&A, notes). Main
 * keeps it on disk; each piece is sent with the modes ticked on it, in front of
 * that mode's system prompt. Files can be picked or dropped anywhere here.
 */
export function KnowledgeSection() {
  const [docs, setDocs] = useKnowledgeDocs()
  const [editing, setEditing] = useState<KnowledgeDoc | 'new' | null>(null)
  const [deleting, setDeleting] = useState<KnowledgeDoc | null>(null)
  const [dragging, setDragging] = useState(false)
  // dragenter / dragleave fire for every child crossed; only the outermost pair counts
  const dragDepth = useRef(0)

  // A file dropped beside the drop zone would otherwise replace the app with the file
  useEffect(() => {
    const block = (e: Event) => e.preventDefault()
    window.addEventListener('dragover', block)
    window.addEventListener('drop', block)
    return () => {
      window.removeEventListener('dragover', block)
      window.removeEventListener('drop', block)
    }
  }, [])

  const replaceDoc = (doc: KnowledgeDoc) =>
    setDocs((list) => list?.map((d) => (d.id === doc.id ? doc : d)) ?? null)

  const handleImport = (result: KnowledgeImportResult | null) => {
    if (!result) return
    setDocs((list) => [...(list ?? []), ...result.added])
    reportImport(result)
  }

  const toggleMode = async (doc: KnowledgeDoc, mode: AppMode) => {
    const on = doc.modes.includes(mode)
    const modes = MODES.map((m) => m.mode).filter((m) => (m === mode ? !on : doc.modes.includes(m)))
    replaceDoc({ ...doc, modes })
    const saved = await window.api.updateKnowledge(doc.id, { modes })
    if (saved) replaceDoc(saved)
  }

  const reimport = async (doc: KnowledgeDoc) => {
    const { doc: updated, error } = await window.api.reimportKnowledge(doc.id)
    if (updated) {
      replaceDoc(updated)
      toast.success(`Reimported from "${doc.source}"`)
    } else {
      toast.error('Reimport failed', { description: error })
    }
  }

  const remove = async (doc: KnowledgeDoc) => {
    setDeleting(null)
    setDocs((list) => list?.filter((d) => d.id !== doc.id) ?? null)
    await window.api.removeKnowledge(doc.id)
  }

  const dropHandlers = {
    onDragEnter: (e: DragEvent) => {
      if (!hasFiles(e)) return
      dragDepth.current++
      setDragging(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!hasFiles(e)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setDragging(false)
    },
    onDrop: async (e: DragEvent) => {
      dragDepth.current = 0
      setDragging(false)
      const paths = [...e.dataTransfer.files]
        .map((file) => window.api.getPathForFile(file))
        .filter(Boolean)
      if (paths.length > 0) handleImport(await window.api.importKnowledgeFiles(paths))
    }
  }

  return (
    <>
      <div className="relative" {...dropHandlers}>
        <SettingsCard Icon={LibraryBig} title="Knowledge Base">
          <p className="-mt-2 mb-4 text-xs font-light">
            Import your resume, prepared Q&As, or notes as priority context for AI answers, enabled
            per mode. Documents are stored locally on your machine and sent with each request to your
            configured AI provider.
          </p>

          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={async () => handleImport(await window.api.pickKnowledgeFiles())}
            >
              <FileUp className="h-4 w-4" />
              Import File
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="bg-white"
              onClick={() => setEditing('new')}
            >
              <Plus className="h-4 w-4" />
              New Note
            </Button>
            <span className="text-xs font-light">
              Supports PDF, Word (.docx), Markdown, TXT — or drag & drop files here
            </span>
          </div>

          {docs && docs.length === 0 && (
            <div className="rounded-md border border-dashed border-gray-400 px-4 py-6 text-center text-sm text-gray-600">
              No documents yet. Import a resume (PDF / Word) or paste prepared Q&As as a note.
            </div>
          )}

          {docs && docs.length > 0 && (
            <>
              <ul className="space-y-2">
                {docs.map((doc) => (
                  <DocRow
                    key={doc.id}
                    doc={doc}
                    onToggleMode={(mode) => toggleMode(doc, mode)}
                    onEdit={() => setEditing(doc)}
                    onReimport={() => reimport(doc)}
                    onDelete={() => setDeleting(doc)}
                  />
                ))}
              </ul>
              <UsageMeter docs={docs} />
            </>
          )}
        </SettingsCard>

        {dragging && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg border-2 border-dashed border-blue-500 bg-blue-50/80 text-sm font-medium text-blue-700">
            Drop files to import
          </div>
        )}

        <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
          {editing && (
            <DocEditor
              key={editing === 'new' ? 'new' : editing.id}
              target={editing}
              onClose={() => setEditing(null)}
              onSaved={(doc) =>
                editing === 'new' ? setDocs((list) => [...(list ?? []), doc]) : replaceDoc(doc)
              }
            />
          )}
        </Dialog>

        <Dialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Delete Document</DialogTitle>
              <DialogDescription>
                Delete &ldquo;{deleting?.name}&rdquo;? This cannot be undone
                {deleting?.source && '; the original file on disk will not be touched'}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => deleting && remove(deleting)}>
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
      {/* Outside the drop zone: a file dropped here is not an import */}
      <ExternalKnowledgeCard />
    </>
  )
}

function DocRow({
  doc,
  onToggleMode,
  onEdit,
  onReimport,
  onDelete
}: {
  doc: KnowledgeDoc
  onToggleMode: (mode: AppMode) => void
  onEdit: () => void
  onReimport: () => void
  onDelete: () => void
}) {
  const meta = [doc.source && `From ${doc.source}`, formatChars(doc.chars)]
  if (doc.modes.length === 0) meta.push('Disabled')

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-gray-400/60 bg-white/40 px-3 py-2">
      <FileText className="h-4 w-4 shrink-0 text-gray-600" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{doc.name}</div>
        <div className="truncate text-xs text-gray-600">{meta.filter(Boolean).join(' · ')}</div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {MODES.map(({ mode, label }) => {
          const on = doc.modes.includes(mode)
          return (
            <button
              key={mode}
              className={cn(
                'rounded-md border px-2 py-0.5 text-xs transition-colors cursor-pointer',
                on
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-gray-300 text-gray-500 hover:border-blue-400'
              )}
              title={on ? `Click to disable for ${MODE_NAMES[mode]}` : `Click to enable for ${MODE_NAMES[mode]}`}
              onClick={() => onToggleMode(mode)}
            >
              {label}
            </button>
          )
        })}
        <RowAction title="View / Edit text" onClick={onEdit}>
          <Pencil className="h-3.5 w-3.5" />
        </RowAction>
        {doc.sourcePath ? (
          <RowAction title="Reimport from original file (overwrites edits made here)" onClick={onReimport}>
            <RefreshCw className="h-3.5 w-3.5" />
          </RowAction>
        ) : (
          // Pasted text has nothing to reimport; keep the columns lined up with the rows that do
          <span className="w-6.5" />
        )}
        <RowAction title="Delete" onClick={onDelete} danger>
          <Trash2 className="h-3.5 w-3.5" />
        </RowAction>
      </div>
    </li>
  )
}

function RowAction({
  title,
  onClick,
  danger,
  children
}: {
  title: string
  onClick: () => void
  danger?: boolean
  children: ReactNode
}) {
  return (
    <button
      className={cn(
        'rounded p-1.5 text-gray-600 transition-colors cursor-pointer hover:bg-black/10',
        danger ? 'hover:text-red-600' : 'hover:text-gray-900'
      )}
      title={title}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** How much each mode sends with every request, against the suggested limit */
function UsageMeter({ docs }: { docs: KnowledgeDoc[] }) {
  const usages = MODES.map(({ mode }) => ({ mode, ...knowledgeUsage(docs, mode) }))

  return (
    <div className="mt-4 space-y-2">
      {usages.map(({ mode, count, chars, tokens, over }) => (
        <div key={mode}>
          <div className="mb-1 flex justify-between gap-2 text-xs">
            <span>Sent per {MODE_NAMES[mode]} request</span>
            <span className={over ? 'font-medium text-amber-800' : 'text-gray-600'}>
              {count > 0
                ? `${count} docs · ${formatChars(chars)} (${formatTokens(tokens)})`
                : 'No docs attached'}
              <span className="text-gray-500">
                {' '}
                / Suggested max {formatChars(KNOWLEDGE_CHAR_LIMIT)}
              </span>
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-black/10">
            <div
              className={cn('h-full rounded-full', over ? 'bg-amber-600' : 'bg-blue-600')}
              style={{ width: `${Math.min(100, (chars / KNOWLEDGE_CHAR_LIMIT) * 100)}%` }}
            />
          </div>
        </div>
      ))}
      {usages.some((u) => u.over) && (
        <p className="flex items-start gap-1 text-xs text-amber-800">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            Over suggested limit: large context slows responses, raises token usage, and may exceed
            model limits. Trim unused sections or disable documents for modes that don&apos;t need
            them.
          </span>
        </p>
      )}
    </div>
  )
}

/** Paste a new piece of material, or view and correct one (a PDF's layout often needs it) */
function DocEditor({
  target,
  onClose,
  onSaved
}: {
  target: KnowledgeDoc | 'new'
  onClose: () => void
  onSaved: (doc: KnowledgeDoc) => void
}) {
  const isNew = target === 'new'
  const [name, setName] = useState(isNew ? '' : target.name)
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(!isNew)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (target === 'new') return
    let alive = true
    window.api.getKnowledgeText(target.id).then((saved) => {
      if (!alive) return
      setText(saved)
      setLoading(false)
    })
    return () => {
      alive = false
    }
  }, [target])

  const save = async () => {
    setSaving(true)
    const doc = isNew
      ? await window.api.createKnowledge(name, text)
      : await window.api.updateKnowledge(target.id, { name, text })
    setSaving(false)
    if (doc) onSaved(doc)
    onClose()
  }

  return (
    <DialogContent className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{isNew ? 'New Note' : 'Edit Document'}</DialogTitle>
        <DialogDescription>
          {isNew
            ? 'Paste a resume, job description, prepared Q&A, or notes'
            : 'Edit the text sent to AI (e.g. remove noise or fix PDF formatting); applies on next request'}
        </DialogDescription>
      </DialogHeader>
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder='Document name, e.g. "My Resume" or "System Design Notes"'
        maxLength={40}
        autoFocus={isNew}
      />
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={loading}
        placeholder={
          loading
            ? 'Loading...'
            : 'Paste content here. For Q&As, e.g.:\nQ: Why did you leave your previous role?\nA: ...'
        }
        className="max-h-[50vh] min-h-48 bg-white overflow-y-auto"
      />
      <DialogFooter className="items-center sm:justify-between">
        <span className="text-xs text-gray-600">{formatChars(text.trim().length)}</span>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={loading || saving || !text.trim()}>
            Save
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  )
}
