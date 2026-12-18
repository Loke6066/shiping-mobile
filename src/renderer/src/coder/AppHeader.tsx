import { useEffect, useState } from 'react'
import { Camera, HelpCircle, MessagesSquare, Minus, SettingsIcon, Video, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/lib/store/app'
import { useSettingsStore, type AppMode } from '@/lib/store/settings'
import { MODE_NAMES, MODE_PATHS } from '@/lib/use-mode-page'
import { isMobileStandalone } from '@/lib/utils/env'

const TITLES: Record<AppMode, string> = {
  screenshot: 'Screenshot Q&A',
  conversation: 'Live Hints'
}

export function AppHeader({ mode }: { mode: AppMode }) {
  const navigate = useNavigate()
  const { ignoreMouse, update } = useAppStore()
  // A shortcut or a toolbar hover can switch either unnoticed, so both stay in view
  const model = useSettingsStore((state) => {
    const id = mode === 'screenshot' ? state.screenshotProfileId : state.conversationProfileId
    return state.apiProfiles.find((p) => p.id === id)?.model
  })
  const sceneName = useSettingsStore((state) => {
    const id = mode === 'screenshot' ? state.activeSceneId : state.conversationSceneId
    return state.scenes.find((s) => s.id === id)?.name
  })
  const context = [sceneName, model].filter(Boolean).join(' · ')
  const hideHelp = useSettingsStore((state) => state.hideHeaderHelp)
  const hideQuit = useSettingsStore((state) => state.hideHeaderQuit)
  const [appVersion, setAppVersion] = useState('')
  const [webcamDocked, setWebcamDocked] = useState(false)

  useEffect(() => {
    window.api.getAppVersion().then(setAppVersion)
  }, [])

  useEffect(() => {
    window.api.onWebcamOverlayChanged(setWebcamDocked)
    return () => {
      window.api.removeWebcamOverlayChangedListener()
    }
  }, [])

  return (
    <div id="app-header" className="flex items-center gap-1">
      {/*
        Flex shrink decides what survives a narrow window. The higher the
        factor, the sooner that item is squeezed, and it disappears once it
        reaches `min-width: 0`:
          title    flex: 0 8 auto  compressed first, being the least informative
          context  flex: 0 4 auto  next (scene · model); still in the settings page
          switch   shrink-0        never compressed — it is how the page is changed
        The two `ml-auto` (switch, context) split the free space between them,
        centering the switch between the title and the context.
        Only the title gives way, not the version or the badge after it: as a
        `minmax(0, auto)` column it adds nothing to the group's minimum width.
      */}
      <div
        className="grid grid-flow-col grid-cols-[minmax(0,auto)] items-baseline gap-1.5 whitespace-nowrap pl-3"
        style={{ flex: '0 8 auto' }}
      >
        <span className="truncate">{TITLES[mode]}</span>
        {appVersion && <span className="text-[10px] opacity-60">v{appVersion}</span>}
        {update && (
          // Details and the download are on the help page
          <button
            className="cursor-pointer rounded-sm bg-emerald-600 px-1 text-[10px] leading-4 text-white [-webkit-app-region:no-drag] hover:bg-emerald-500"
            onClick={() => navigate('/help')}
          >
            Update Available
          </button>
        )}
      </div>
      <ModeSwitch
        mode={mode}
        className={cn('ml-auto', ignoreMouse && 'pointer-events-none')}
        onSwitch={(next) => navigate(MODE_PATHS[next])}
      />
      {context && (
        <span
          className="ml-auto min-w-0 truncate pr-2 text-[10px] opacity-60 pointer-events-none"
          style={{ flex: '0 4 auto', minWidth: 0 }}
        >
          {context}
        </span>
      )}
      <div className={`actions flex items-center ${ignoreMouse ? 'pointer-events-none' : ''}`}>
        {!isMobileStandalone && (
          <Button
            variant="ghost"
            aria-label="Webcam top-center dock"
            className={cn(
              'size-8 cursor-pointer hover:opacity-50',
              webcamDocked && 'text-emerald-400'
            )}
            onClick={() => void window.api.toggleWebcamOverlay()}
          >
            <Video />
          </Button>
        )}
        <Button
          variant="ghost"
          className="size-8 cursor-pointer hover:opacity-50"
          onClick={() => navigate(`/settings?tab=${mode}`)}
        >
          <SettingsIcon />
        </Button>
        {!hideHelp && (
          <Button
            variant="ghost"
            className="size-8 cursor-pointer hover:opacity-50"
            onClick={() => navigate('/help')}
          >
            <HelpCircle />
          </Button>
        )}
        {/* Two buttons, so each means one thing; 退出 can be turned off, 隐藏 cannot */}
        {!isMobileStandalone && (
          <Button
            variant="ghost"
            aria-label="Hide window"
            className="size-8 cursor-pointer hover:opacity-50"
            onClick={() => void window.api.hideMainWindow()}
          >
            <Minus />
          </Button>
        )}
        {!isMobileStandalone && !hideQuit && (
          <Button
            variant="ghost"
            aria-label="Quit Shiping"
            className="size-8 cursor-pointer hover:opacity-50 hover:text-red-500"
            onClick={() => window.close()}
          >
            <X />
          </Button>
        )}
      </div>
    </div>
  )
}

/** Two icon buttons, the current mode lit; no `title`, which would draw outside content protection */
function ModeSwitch({
  mode,
  className,
  onSwitch
}: {
  mode: AppMode
  className?: string
  onSwitch: (mode: AppMode) => void
}) {
  const items: { value: AppMode; Icon: typeof Camera }[] = [
    { value: 'screenshot', Icon: Camera },
    { value: 'conversation', Icon: MessagesSquare }
  ]
  return (
    <div
      className={cn(
        'flex shrink-0 items-center rounded-md bg-app-chip p-0.5 [-webkit-app-region:no-drag]',
        className
      )}
      aria-label="Switch mode"
    >
      {items.map(({ value, Icon }) => (
        <button
          key={value}
          aria-label={MODE_NAMES[value]}
          className={cn(
            'flex h-6 items-center gap-1 rounded px-1.5 text-[11px] transition-colors',
            value === mode
              ? 'bg-[var(--app-hover-bg)]'
              : 'opacity-60 hover:opacity-100 cursor-pointer'
          )}
          onClick={() => value !== mode && onSwitch(value)}
        >
          <Icon className="size-3.5" />
          <span className="max-[520px]:hidden">{value === 'screenshot' ? 'Screen' : 'Live'}</span>
        </button>
      ))}
    </div>
  )
}
