import { ArrowDownToLine, Pause } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/lib/store/app'
import { useSettingsStore } from '@/lib/store/settings'
import { AUTO_SCROLL_SPEEDS } from '@/lib/use-auto-scroll'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

/**
 * Toggle button + speed selector (0.2x .. 1x) for hands-free reading of
 * generated answers. Only scrolls when toggled ON by the user.
 */
export function AutoScrollControl({ className }: { className?: string }) {
  const enabled = useAppStore((state) => state.autoScrollEnabled)
  const toggleAutoScroll = useAppStore((state) => state.toggleAutoScroll)
  const speed = useSettingsStore((state) => state.autoScrollSpeed)
  const updateSetting = useSettingsStore((state) => state.updateSetting)

  return (
    <div className={cn('flex shrink-0 items-center gap-1 select-none', className)}>
      <button
        type="button"
        onClick={toggleAutoScroll}
        title={enabled ? 'Pause Auto Scroll' : 'Start Auto Scroll'}
        className={cn(
          'flex items-center gap-1 rounded px-1.5 py-0.5 text-xs cursor-pointer transition-colors',
          enabled
            ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
            : 'hover:bg-[var(--app-hover-bg)] opacity-85 hover:opacity-100'
        )}
      >
        {enabled ? <Pause className="size-3" /> : <ArrowDownToLine className="size-3" />}
        <span>{enabled ? 'Auto Scroll On' : 'Auto Scroll'}</span>
      </button>

      <Select
        value={String(speed)}
        onValueChange={(val) => updateSetting('autoScrollSpeed', Number(val))}
      >
        <SelectTrigger
          size="sm"
          aria-label="Auto scroll speed"
          title="Auto Scroll Speed"
          className="h-5.5! gap-1 border-app-border bg-app-bg/40 px-1.5 py-0 text-[11px] text-app-panel-fg shadow-none"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {AUTO_SCROLL_SPEEDS.map((s) => (
            <SelectItem key={s} value={String(s)} className="text-xs">
              {s}x
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
