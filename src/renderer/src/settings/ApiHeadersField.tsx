import { TriangleAlert } from 'lucide-react'
import { Textarea } from '@/components/ui/textarea'
import { useSettingsStore } from '@/lib/store/settings'
import { parseRequestHeaders } from '../../../shared/request-headers'

/** Extra request headers, for platforms and gateways that need more than the API Key */
export function ApiHeadersField() {
  const { apiHeaders, updateCredential } = useSettingsStore()
  const { invalidLines } = parseRequestHeaders(apiHeaders)

  return (
    <div>
      <div className="flex items-start justify-between">
        <label className="text-sm font-medium">
          Custom Headers
          <span className="ml-2 text-xs font-light">
            Optional, required by some gateways, one &ldquo;Name: Value&rdquo; per line
          </span>
        </label>
        <Textarea
          value={apiHeaders}
          onChange={(e) => updateCredential({ apiHeaders: e.target.value })}
          placeholder={'HTTP-Referer: https://example.com\nX-Title: Shiping'}
          className="w-60 min-h-9 max-h-40 bg-white font-mono text-xs md:text-xs"
          spellCheck={false}
        />
      </div>
      {invalidLines.length > 0 && (
        <p className="mt-1.5 flex items-start justify-end gap-1 text-right text-xs text-amber-800">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            Line {invalidLines.join(', ')} will be ignored: must be &ldquo;Name: Value&rdquo; with
            ASCII characters
          </span>
        </p>
      )}
    </div>
  )
}
