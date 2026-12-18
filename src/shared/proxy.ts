export interface ProxySettings {
  mode: 'system' | 'direct' | 'custom'
  url: string
}

export const DEFAULT_PROXY: ProxySettings = { mode: 'system', url: '' }

/** Validate on both sides of IPC. Never include the rejected input in errors. */
export function normalizeProxySettings(value: unknown): ProxySettings {
  if (value === undefined) return { ...DEFAULT_PROXY }
  if (!value || typeof value !== 'object') throw new Error('Invalid proxy settings')
  const { mode, url } = value as Partial<ProxySettings>
  if (mode === 'system' || mode === 'direct') return { mode, url: '' }
  if (mode !== 'custom') throw new Error('Invalid proxy mode')
  let parsed: URL
  try {
    parsed = new URL(typeof url === 'string' ? url.trim() : '')
  } catch {
    throw new Error('Enter a complete proxy URL, e.g. http://127.0.0.1:20808')
  }
  if (
    !['http:', 'https:', 'socks5:'].includes(parsed.protocol) ||
    !parsed.hostname ||
    !/^[\w.\-[\]:]+$/.test(parsed.hostname) ||
    parsed.username ||
    parsed.password ||
    (parsed.pathname && parsed.pathname !== '/') ||
    parsed.search ||
    parsed.hash ||
    (parsed.protocol === 'socks5:' && !parsed.port)
  ) {
    throw new Error(
      'Proxy must be an HTTP, HTTPS, or SOCKS5 URL without credentials, path, or query parameters'
    )
  }
  return { mode, url: `${parsed.protocol}//${parsed.host}` }
}

/** Test the same /models endpoint as the model picker, without generating tokens. */
export function modelsURL(baseURL: string): string {
  let url: URL
  try {
    url = new URL(baseURL.trim() || 'https://api.openai.com/v1')
  } catch {
    throw new Error('Invalid API Base URL')
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'API Base URL must be HTTP or HTTPS without credentials, query parameters, or fragments'
    )
  }
  return `${url.href.replace(/\/+$/, '')}/models`
}

export interface ProxyDetection {
  route: string
  error?: string
}

export interface ProxyTestResult {
  reachable: boolean
  ok: boolean
  route: string
  elapsedMs: number
  status?: number
  message: string
}
