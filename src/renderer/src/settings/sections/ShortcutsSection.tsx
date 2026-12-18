import { Keyboard } from 'lucide-react'
import { CustomShortcuts, ResetDefaultShortcuts } from '../CustomShortcuts'
import { SettingsCard } from '../components'

export function ShortcutsSection() {
  return (
    <SettingsCard
      Icon={Keyboard}
      title="Shortcuts"
      extra={
        <>
          <div className="text-sm font-light ml-2 mt-1">
            Active on Screenshot and Live pages; click any keybinding to rebind
          </div>
          <ResetDefaultShortcuts />
        </>
      }
    >
      <CustomShortcuts />
    </SettingsCard>
  )
}
