import { useEffect, useRef, useState } from 'react'
import { Check, Copy, Mic } from 'lucide-react'
import { toast } from 'sonner'
import { useTranscriptionStore } from '@/lib/store/transcription'

export function TranscriptionBar() {
  const { isTranscribing, transcriptionText } = useTranscriptionStore()
  const [copied, setCopied] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [transcriptionText])

  if (!isTranscribing && !transcriptionText) return null

  const handleCopy = async () => {
    const clean = transcriptionText.trim()
    if (!clean) return
    try {
      await window.api.writeClipboardText(clean)
      setCopied(true)
      toast.success('Copied to clipboard')
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('Clipboard copy failed')
    }
  }

  return (
    <div className="absolute top-10 left-0 right-0 px-6 pb-2 z-10">
      <div className="flex items-start gap-2 bg-app-panel rounded-lg px-2 py-1">
        {isTranscribing && <Mic className="w-4 h-4 mt-0.5 flex-shrink-0 opacity-70" />}
        <div
          ref={scrollRef}
          className="transcription-scroll text-sm text-app-panel-fg max-h-[4.2em] overflow-y-auto leading-[1.4em] flex-1 whitespace-pre-wrap break-words"
        >
          {transcriptionText || (isTranscribing ? 'Listening for speech...' : '')}
        </div>
        {transcriptionText.trim() && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            title="Copy transcribed text"
            className="mt-0.5 shrink-0 rounded p-1 text-app-muted-fg hover:bg-[var(--app-hover-bg)] hover:text-app-panel-fg cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>
    </div>
  )
}
