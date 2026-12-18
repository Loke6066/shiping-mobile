import { useEffect, useRef, useState } from 'react'
import { Network, LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useSettingsStore } from '@/lib/store/settings'
import { SettingsCard, Field } from '../components'
import {
  DEFAULT_PROXY,
  normalizeProxySettings,
  type ProxySettings,
  type ProxyDetection,
  type ProxyTestResult
} from '../../../../shared/proxy'

export function NetworkSection() {
  const { networkProxy, apiBaseURL, apiKey, apiHeaders, updateSetting } = useSettingsStore()
  const [draft, setDraft] = useState<ProxySettings>(networkProxy)
  const [detection, setDetection] = useState<ProxyDetection | null>(null)
  const [result, setResult] = useState<ProxyTestResult | null>(null)
  const [busy, setBusy] = useState<'detect' | 'test' | 'save' | null>(null)
  const [message, setMessage] = useState('')
  const generation = useRef({ value: 0 }).current

  // Discard results when credentials change or the user leaves this section.
  useEffect(() => {
    generation.value++
    setResult(null)
    setDetection(null)
    setBusy(null)
    return () => {
      generation.value++
    }
  }, [apiBaseURL, apiKey, apiHeaders, generation])

  let validation = ''
  try {
    normalizeProxySettings(draft)
  } catch (error) {
    validation = error instanceof Error ? error.message : 'Invalid proxy settings'
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(networkProxy)

  function edit(next: ProxySettings) {
    setDraft(next)
    setResult(null)
    setMessage('')
  }

  async function apply(value = draft) {
    const id = ++generation.value
    setBusy('save')
    setMessage('')
    try {
      const normalized = normalizeProxySettings(value)
      await window.api.updateAppSettings({ networkProxy: normalized })
      updateSetting('networkProxy', normalized)
      if (id === generation.value) {
        setDraft(normalized)
        setResult(null)
        setMessage('Saved — applies to your next AI and model list requests')
      }
    } catch {
      if (id === generation.value) setMessage('Save failed — check your proxy URL and retry')
    } finally {
      if (id === generation.value) setBusy(null)
    }
  }

  async function detect() {
    const id = ++generation.value
    setBusy('detect')
    setMessage('')
    try {
      const found = await window.api.detectSystemProxy(apiBaseURL)
      if (id === generation.value) setDetection(found)
    } catch {
      if (id === generation.value)
        setDetection({ route: '', error: 'Failed to detect system proxy; please retry' })
    } finally {
      if (id === generation.value) setBusy(null)
    }
  }

  async function test() {
    const id = ++generation.value
    setBusy('test')
    setResult(null)
    setMessage('')
    try {
      const tested = await window.api.testProxyConnection(normalizeProxySettings(draft), {
        apiBaseURL,
        apiKey,
        apiHeaders
      })
      if (id === generation.value) setResult(tested)
    } catch {
      if (id === generation.value) setMessage('Test failed — check your proxy settings and retry')
    } finally {
      if (id === generation.value) setBusy(null)
    }
  }

  return (
    <SettingsCard Icon={Network} title="Network Proxy">
      <div className="space-y-4">
        <p className="text-xs font-light leading-relaxed">
          Used for AI requests and model list lookups without modifying OS proxy settings. Voice
          recognition, mobile sync, and updates use their own connections.
        </p>
        <Field label="Connection Mode">
          <Select
            value={draft.mode}
            disabled={!!busy}
            onValueChange={(mode: ProxySettings['mode']) => edit({ ...draft, mode })}
          >
            <SelectTrigger aria-label="Connection Mode" className="w-60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">Auto (System Proxy)</SelectItem>
              <SelectItem value="custom">Custom Proxy</SelectItem>
              <SelectItem value="direct">Direct</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {draft.mode === 'custom' && (
          <div className="space-y-2">
            <label htmlFor="proxy-url" className="text-sm font-medium">
              Proxy URL
            </label>
            <input
              id="proxy-url"
              type="text"
              value={draft.url}
              disabled={!!busy}
              spellCheck={false}
              onChange={(event) => edit({ ...draft, url: event.target.value })}
              aria-invalid={!!validation}
              aria-describedby="proxy-url-note"
              placeholder="http://127.0.0.1:20808"
              className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm"
            />
            <p id="proxy-url-note" className="text-xs font-light">
              Supports http://, https://, socks5:// (host and port only; proxy authentication is
              not supported).
            </p>
          </div>
        )}
        {draft.mode === 'system' && (
          <p className="text-xs font-light">
            Automatically follows your system proxy rules (including PAC).
          </p>
        )}
        {draft.mode === 'direct' && (
          <p className="text-xs font-light">Bypasses system proxy and connects directly.</p>
        )}
        {validation && (
          <p role="alert" className="text-xs text-red-700">
            {validation}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={!!busy} onClick={detect}>
            Detect System Proxy
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy || !!validation} onClick={test}>
            Test Connection
          </Button>
          <Button size="sm" disabled={!!busy || !!validation} onClick={() => apply()}>
            Save & Apply
          </Button>
          {busy ? (
            <LoaderCircle aria-label="Working" className="h-4 w-4 animate-spin" />
          ) : (
            <span className="text-xs opacity-60">{dirty ? 'Unsaved changes' : 'Saved'}</span>
          )}
        </div>
        <p className="text-xs font-light">
          Tests the active AI profile&apos;s /models endpoint (10s timeout, no tokens spent) without
          saving draft proxy settings.
        </p>

        {detection && (
          <div role="status" className="rounded-md border border-gray-400/50 p-3 text-xs space-y-2">
            <p>
              System Detection:{' '}
              {detection.error ||
                (detection.route === 'DIRECT' ? 'Direct connection for this API URL' : detection.route)}
            </p>
            {!detection.error && (
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() => apply({ ...DEFAULT_PROXY })}
              >
                Apply System Proxy
              </Button>
            )}
          </div>
        )}
        {result && (
          <div role="status" className="rounded-md border border-gray-400/50 p-3 text-xs space-y-1">
            <p className={result.ok ? 'text-green-700' : 'text-amber-800'}>{result.message}</p>
            <p>
              {result.elapsedMs} ms{result.status ? ` · HTTP ${result.status}` : ''}
            </p>
            {result.route && <p className="break-all">Route: {result.route}</p>}
          </div>
        )}
        {message && (
          <p role="status" className="text-xs">
            {message}
          </p>
        )}
      </div>
    </SettingsCard>
  )
}
