export interface ShipingStreamStatus {
  running: boolean
  viewers: number
  port: number
  tailscaleIp: string
  ips: string[]
}

interface ShipingNativePluginInterface {
  startAudioCapture(opts: { mode: 'mic' | 'internal' }): Promise<{ ok: boolean; mode: string; fallback?: boolean }>
  stopAudioCapture(): Promise<void>
  startStreamServer(opts?: { port?: number }): Promise<ShipingStreamStatus>
  stopStreamServer(): Promise<void>
  getStreamStatus(): Promise<ShipingStreamStatus>
  updateHintsView(opts: { html: string; dark: boolean; scrollRatio: number }): Promise<void>
  readClipboard(): Promise<{ text: string }>
  writeClipboard(opts: { text: string }): Promise<void>
  addListener(
    event: 'audioChunk' | 'audioError',
    cb: (data: { pcm?: string; source?: string; message?: string }) => void
  ): Promise<{ remove: () => Promise<void> }>
}

function plugin(): ShipingNativePluginInterface | null {
  if (typeof window === 'undefined') return null
  const cap = (window as unknown as { Capacitor?: { Plugins?: { ShipingNative?: ShipingNativePluginInterface } } })
    .Capacitor
  return cap?.Plugins?.ShipingNative ?? null
}

export function hasNativePlugin(): boolean {
  return plugin() !== null
}

export function getAndroidAudioCaptureMode(): 'mic' | 'internal' {
  try {
    return localStorage.getItem('shiping-android-audio-mode') === 'internal' ? 'internal' : 'mic'
  } catch {
    return 'mic'
  }
}

export function setAndroidAudioCaptureMode(mode: 'mic' | 'internal'): void {
  try {
    localStorage.setItem('shiping-android-audio-mode', mode)
  } catch {
    // ignore
  }
}

export async function startNativeAudio(
  mode: 'mic' | 'internal',
  onChunk: (pcm: ArrayBuffer) => void,
  onError: (message: string) => void
): Promise<() => Promise<void>> {
  const p = plugin()
  if (!p) throw new Error('Native audio plugin unavailable')
  const h1 = await p.addListener('audioChunk', (data) => {
    if (!data?.pcm) return
    const bin = atob(data.pcm)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    onChunk(bytes.buffer)
  })
  const h2 = await p.addListener('audioError', (data) => {
    if (data?.message) onError(data.message)
  })
  try {
    await p.startAudioCapture({ mode })
  } catch (err) {
    await h1.remove().catch(() => undefined)
    await h2.remove().catch(() => undefined)
    throw err
  }
  return async () => {
    await h1.remove().catch(() => undefined)
    await h2.remove().catch(() => undefined)
    await p.stopAudioCapture().catch(() => undefined)
  }
}

export async function startNativeStreamServer(port = 8585): Promise<ShipingStreamStatus | null> {
  const p = plugin()
  if (!p) return null
  return p.startStreamServer({ port })
}

export async function stopNativeStreamServer(): Promise<void> {
  const p = plugin()
  if (!p) return
  await p.stopStreamServer()
}

export async function getNativeStreamStatus(): Promise<ShipingStreamStatus | null> {
  const p = plugin()
  if (!p) return null
  return p.getStreamStatus()
}

export async function updateNativeHintsView(opts: {
  html: string
  dark: boolean
  scrollRatio: number
}): Promise<void> {
  const p = plugin()
  if (!p) return
  await p.updateHintsView(opts)
}

export async function readNativeClipboard(): Promise<string | null> {
  const p = plugin()
  if (!p) return null
  const res = await p.readClipboard()
  return res?.text ?? ''
}

export async function writeNativeClipboard(text: string): Promise<boolean> {
  const p = plugin()
  if (!p) return false
  await p.writeClipboard({ text })
  return true
}
