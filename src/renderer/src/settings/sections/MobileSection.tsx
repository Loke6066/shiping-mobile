import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import { Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import ShortcutRenderer from '@/components/ShortcutRenderer'
import { useSettingsStore } from '@/lib/store/settings'
import { useShortcutsStore } from '@/lib/store/shortcuts'
import { isMac } from '@/lib/utils/env'
import type { MobileLinkState, MobileSyncStatus } from '../../../../shared/mobile'
import { Advanced, Field, SecretInput, SettingsCard } from '../components'

/** Main reports how the sync is doing; read often enough to follow a Wi-Fi switch or a phone joining */
const STATUS_POLL = 2000

const newLanKey = () => crypto.randomUUID().replaceAll('-', '')

function useMobileStatus(): MobileSyncStatus | null {
  const [status, setStatus] = useState<MobileSyncStatus | null>(null)
  useEffect(() => {
    let alive = true
    const read = () =>
      window.api.getMobileStatus().then((next) => {
        if (alive) setStatus(next)
      })
    read()
    const timer = setInterval(read, STATUS_POLL)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])
  return status
}

/**
 * The QR code holds the viewer token, which is as good as the key for reading
 * along. It is safe here only because this window is hidden from screen
 * sharing; never show it anywhere else.
 */
function QrCode({ text }: { text: string }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    let alive = true
    QRCode.toDataURL(text, { margin: 1, width: 360, errorCorrectionLevel: 'M' }).then(
      (url) => alive && setSrc(url),
      (error) => console.error('Failed to draw the QR code:', error)
    )
    return () => {
      alive = false
    }
  }, [text])
  return src ? <img src={src} alt="" className="h-44 w-44 rounded bg-white" /> : null
}

function ViewerLink({
  url,
  viewers,
  maxViewers
}: {
  url: string
  viewers: number
  maxViewers?: number
}) {
  const full = maxViewers !== undefined && viewers >= maxViewers
  return (
    <div className="flex items-start gap-4">
      <QrCode text={url} />
      <div className="min-w-0 space-y-2 text-xs">
        <div>Scan with your phone camera to open in a mobile browser</div>
        <div className="break-all text-gray-600 select-text">{url}</div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              navigator.clipboard.writeText(url).then(
                () => toast('Link copied'),
                () => toast.error('Copy failed — please select and copy the URL manually')
              )
            }
          >
            Copy Link
          </Button>
          <span className={full ? 'text-red-700' : 'text-gray-600'}>
            {viewers > 0 ? `${viewers} connected` : 'No phones connected yet'}
            {maxViewers !== undefined && ` (max ${maxViewers}${full ? ', full' : ''})`}
          </span>
        </div>
      </div>
    </div>
  )
}

const STATE_TEXT: Record<MobileLinkState, string> = {
  off: '',
  starting: 'Connecting...',
  on: 'Ready',
  error: 'Error'
}

function LinkState({ state, error }: { state: MobileLinkState; error?: string }) {
  if (state === 'off') return null
  return (
    <div className={state === 'error' ? 'text-xs text-red-700' : 'text-xs text-gray-700'}>
      {STATE_TEXT[state]}
      {error && `: ${error}`}
    </div>
  )
}

/** With the answer and the hints on the phone, the desktop needs no more than a few buttons */
function MiniBarField() {
  const { shortcuts } = useShortcutsStore()
  const key = shortcuts.toggleMiniBar?.key
  return (
    <Field
      label="Mini Bar"
      note="Collapses the main window into a compact floating bar while you view answers on your phone"
    >
      <div className="flex shrink-0 items-center gap-2">
        {key && <ShortcutRenderer shortcut={key} className="text-xs" />}
        <Button
          variant="outline"
          size="sm"
          onClick={() => window.api.triggerAction('toggleMiniBar')}
        >
          Collapse to Mini Bar
        </Button>
      </div>
    </Field>
  )
}

/** What goes wrong in practice, folded so the page stays short */
function Notes() {
  const { shortcuts } = useShortcutsStore()
  const key = (action: string) =>
    shortcuts[action] && (
      <ShortcutRenderer shortcut={shortcuts[action].key} className="mx-1 text-xs" />
    )
  return (
    <Advanced label="Usage Notes">
      <ul className="list-disc space-y-1.5 pl-4 text-xs text-gray-700">
        <li>
          <b>Phone cannot connect:</b> Usually blocked by your firewall.
          {isMac
            ? ' Allow incoming connections for this app in System Settings → Network → Firewall → Options.'
            : ' Allow this app through Windows Firewall for your current network profile (Private / Public).'}
          {' '}Avoid guest Wi-Fi networks and disable VPN/proxy on the phone.
        </li>
        <li>Changing Wi-Fi networks changes your IP address, so scan the new QR code.</li>
        <li>
          Pressing {key('pageUp')}/{key('pageDown')} scrolls the phone view too; phone buttons can
          trigger screenshots, hints, listening, stop, paging, and mode switching.
        </li>
        <li>
          Keep the QR URL private — anyone with it can view and control the session. Click
          &ldquo;Rotate QR Code&rdquo; anytime to revoke old links.
        </li>
        <li>LAN links use plain http://; be mindful on untrusted public Wi-Fi.</li>
      </ul>
    </Advanced>
  )
}

/** Mobile sync: the answers mirrored to a phone, over the LAN or through a public relay */
export function MobileSection() {
  const {
    mobileLanEnabled,
    mobileLanKey,
    mobileRelayEnabled,
    mobileRelayURL,
    mobileRelayKey,
    updateSetting
  } = useSettingsStore()
  const status = useMobileStatus()
  const [addressIndex, setAddressIndex] = useState(0)

  const lanUrls = status?.lan.urls ?? []
  const lanUrl = lanUrls[Math.min(addressIndex, lanUrls.length - 1)]

  return (
    <SettingsCard Icon={Smartphone} title="Mobile Sync">
      <div className="space-y-4">
        <p className="text-xs text-gray-700">
          Mirror Screenshot answers and Live hints to your phone browser in real time, and control
          capture, listening, mode switching, and scrolling from your phone. Avoid opening this page
          while screen sharing if Stealth Mode is off.
        </p>

        <Field
          label="LAN Sync"
          note={`Same Wi-Fi network as this computer${isMac ? '' : '; allow firewall prompt on first launch'}`}
        >
          <Switch
            className="scale-y-90"
            checked={mobileLanEnabled}
            onCheckedChange={(checked) => {
              if (checked && !mobileLanKey) updateSetting('mobileLanKey', newLanKey())
              updateSetting('mobileLanEnabled', checked)
            }}
          />
        </Field>
        {mobileLanEnabled && status && (
          <div className="space-y-3 pl-4 border-l-2 border-gray-400/70">
            <LinkState state={status.lan.state} error={status.lan.error} />
            {status.lan.state === 'on' && !lanUrl && (
              <div className="text-xs text-red-700">No LAN address found — is Wi-Fi connected?</div>
            )}
            {lanUrl && (
              <ViewerLink
                url={lanUrl}
                viewers={status.lan.viewers}
                maxViewers={status.lan.maxViewers}
              />
            )}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {lanUrls.length > 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAddressIndex((addressIndex + 1) % lanUrls.length)}
                >
                  Switch IP ({(addressIndex % lanUrls.length) + 1}/{lanUrls.length})
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  updateSetting('mobileLanKey', newLanKey())
                  toast('QR code rotated — previously connected phones must rescan')
                }}
              >
                Rotate QR Code
              </Button>
            </div>
          </div>
        )}

        <Field
          label="Public Relay"
          note="Sync over mobile data via your own relay server (see relay/README.md)"
        >
          <Switch
            className="scale-y-90"
            checked={mobileRelayEnabled}
            onCheckedChange={(checked) => updateSetting('mobileRelayEnabled', checked)}
          />
        </Field>
        {mobileRelayEnabled && (
          <div className="space-y-3 pl-4 border-l-2 border-gray-400/70">
            <Field label="Relay URL" note="e.g. http://1.2.3.4:8787">
              <Input
                className="w-60 shrink-0 bg-white"
                value={mobileRelayURL}
                onChange={(e) => updateSetting('mobileRelayURL', e.target.value)}
                placeholder="http://server-ip:8787"
              />
            </Field>
            <Field label="Relay Key" note="Must match RELAY_KEY on your server">
              <SecretInput
                value={mobileRelayKey}
                onChange={(value) => updateSetting('mobileRelayKey', value)}
                placeholder="RELAY_KEY"
              />
            </Field>
            {status && (
              <>
                <LinkState state={status.relay.state} error={status.relay.error} />
                {status.relay.url && (
                  <ViewerLink
                    url={status.relay.url}
                    viewers={status.relay.viewers}
                    maxViewers={status.relay.maxViewers}
                  />
                )}
              </>
            )}
          </div>
        )}

        <MiniBarField />

        <Notes />
      </div>
    </SettingsCard>
  )
}
