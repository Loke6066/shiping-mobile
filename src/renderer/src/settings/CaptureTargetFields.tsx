import { useCallback, useEffect, useState } from 'react'
import { Crop } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { CAPTURE_SCREEN_CURSOR, useSettingsStore } from '@/lib/store/settings'
import { regionToPixels } from '../../../shared/capture-region'

type DisplayOption = Awaited<ReturnType<Window['api']['getDisplays']>>[number]

/** e.g. `屏幕 1 · 主屏 · 2560×1440 · DELL U2720Q` */
function describeDisplay(display: DisplayOption, index: number): string {
  return [
    `Display ${index + 1}`,
    display.primary && 'Primary',
    `${display.width}×${display.height}`,
    display.label
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Where screenshots come from: which screen, and optionally just one area of
 * it. Both only matter to main at capture time; a screen that is gone is
 * passed over there, and the choice is kept for when it is plugged back in.
 */
export function CaptureTargetFields() {
  const { captureScreen, captureRegion, updateSetting } = useSettingsStore()
  const [displays, setDisplays] = useState<DisplayOption[]>([])
  const [picking, setPicking] = useState(false)

  // Also re-read on every open, so a monitor plugged in while this page is up shows up
  const refreshDisplays = useCallback(() => {
    void window.api.getDisplays().then(setDisplays)
  }, [])
  useEffect(refreshDisplays, [refreshDisplays])

  // Before the list arrives, no screen is known to be gone
  const isGone = (id: string) => displays.length > 0 && !displays.some((d) => d.id === id)

  const followsCursor = captureScreen === CAPTURE_SCREEN_CURSOR
  const screenGone = !followsCursor && isGone(captureScreen)

  const regionIndex = captureRegion
    ? displays.findIndex((d) => d.id === captureRegion.displayId)
    : -1
  const regionGone = captureRegion !== null && isGone(captureRegion.displayId)
  // A region pins the capture to its own screen, overriding the screen choice
  const regionActive = captureRegion !== null && !regionGone
  const regionSize =
    captureRegion && regionIndex >= 0 && regionToPixels(captureRegion, displays[regionIndex])

  // The result reaches the store through App's `onCaptureRegionPicked`, the
  // same way as a pick started from the toolbar or the shortcut
  const pickRegion = async () => {
    setPicking(true)
    try {
      await window.api.pickCaptureRegion()
    } finally {
      setPicking(false)
    }
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <label className="text-sm font-medium">
          Capture Screen
          <span className="ml-2 text-xs font-light">
            {regionActive
              ? 'Locked to the selected region display'
              : followsCursor
                ? 'Captures the screen under your mouse cursor by default'
                : screenGone
                  ? 'Selected display is disconnected; temporarily following cursor until reconnected'
                  : 'Always captures this display regardless of cursor position'}
          </span>
        </label>
        <Select
          value={captureScreen}
          disabled={regionActive}
          onValueChange={(val) => updateSetting('captureScreen', val)}
          onOpenChange={(open) => open && refreshDisplays()}
        >
          <SelectTrigger className="w-60 bg-white">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CAPTURE_SCREEN_CURSOR}>Follow Mouse (Default)</SelectItem>
            {displays.map((display, index) => (
              <SelectItem key={display.id} value={display.id}>
                {describeDisplay(display, index)}
              </SelectItem>
            ))}
            {screenGone && <SelectItem value={captureScreen}>Disconnected Display</SelectItem>}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center justify-between">
        <label className="text-sm font-medium">
          Capture Region
          <span className="ml-2 text-xs font-light">
            {!captureRegion
              ? 'Captures the full screen by default; select a region for faster, more accurate analysis'
              : regionGone
                ? 'Region display is disconnected; temporarily capturing full screen'
                : regionSize
                  ? `Crops to ${regionSize.width}×${regionSize.height} on Display ${regionIndex + 1}`
                  : 'Crops to the selected region'}
          </span>
        </label>
        <div className="flex w-60 gap-2">
          <Button
            variant="outline"
            className="flex-1 bg-white"
            disabled={picking}
            onClick={() => void pickRegion()}
          >
            <Crop />
            {picking ? 'Selecting...' : captureRegion ? 'Reselect' : 'Select Region'}
          </Button>
          {captureRegion && (
            <Button
              variant="outline"
              className="flex-1 bg-white"
              onClick={() => updateSetting('captureRegion', null)}
            >
              Full Screen
            </Button>
          )}
        </div>
      </div>
    </>
  )
}
