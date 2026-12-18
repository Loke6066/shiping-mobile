import { Download, ExternalLink, LoaderCircle, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/lib/store/app'
import type { AvailableUpdate } from '../../../shared/update'

/** A newer release: installed in place on Windows, downloaded from its page on macOS */
export function UpdateNotice() {
  const update = useAppStore((state) => state.update)
  if (!update) return null

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-emerald-600/50 bg-emerald-600/10 p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="font-semibold">
          Update available: v{update.version}
          <a
            href={update.url}
            target="_blank"
            rel="noreferrer"
            className="ml-2 text-sm font-normal text-blue-600 hover:underline"
          >
            Release Notes
          </a>
        </h3>
        <p className="text-sm break-words text-gray-700">{describe(update)}</p>
        <p className="text-sm break-words text-amber-900">
          Updates may affect Stealth Mode behavior. Re-test screen sharing after upgrading.
        </p>
      </div>
      <UpdateAction update={update} />
    </div>
  )
}

function describe(update: AvailableUpdate): string {
  if (!update.installable) {
    return 'Download the dmg from the releases page and drag it into Applications to replace the old version. Your settings and knowledge base are preserved.'
  }
  switch (update.phase) {
    case 'available':
      return 'Restart after downloading to install. Settings and data will be kept.'
    case 'downloading':
      return `Downloading... ${update.percent ?? 0}%`
    case 'downloaded':
      return 'Download complete. Restart to install, or install automatically on exit.'
    case 'failed':
      return `Download failed: ${update.error ?? 'Unknown error'}. Try again or download manually from the releases page.`
  }
}

function UpdateAction({ update }: { update: AvailableUpdate }) {
  if (!update.installable) {
    return (
      <Button asChild size="sm">
        <a href={update.url} target="_blank" rel="noreferrer">
          <ExternalLink />
          Download
        </a>
      </Button>
    )
  }
  switch (update.phase) {
    case 'available':
      return (
        <Button size="sm" onClick={() => window.api.downloadUpdate()}>
          <Download />
          Download Update
        </Button>
      )
    case 'downloading':
      return (
        <Button size="sm" disabled>
          <LoaderCircle className="animate-spin" />
          Downloading
        </Button>
      )
    case 'downloaded':
      return (
        <Button size="sm" onClick={() => window.api.installUpdate()}>
          <RotateCw />
          Restart & Install
        </Button>
      )
    case 'failed':
      return (
        <Button size="sm" onClick={() => window.api.downloadUpdate()}>
          <Download />
          Retry
        </Button>
      )
  }
}
