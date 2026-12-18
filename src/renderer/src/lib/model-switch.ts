import { toast } from 'sonner'
import { findProvider, normalizeBaseURL } from './providers'
import { useSettingsStore } from './store/settings'

/**
 * Change the API Base URL; when the model is switched along with it, say so in
 * a toast that can undo the switch.
 */
export function changeApiBaseURL(url: string): void {
  const change = useSettingsStore.getState().setApiBaseURL(url)
  if (!change) return

  const name = findProvider(url)?.name
  const title = {
    translated: `Switched model spelling for ${name}`,
    remembered: `Restored last model used with ${name ?? 'this endpoint'}`,
    default: change.from
      ? `No matching model on ${name}; switched to recommended model`
      : `Selected recommended model for ${name}`
  }[change.reason]
  const keyNote = change.keySwitched ? ` (API Key updated for ${name ?? 'provider'})` : ''

  toast(`${title}${keyNote}`, {
    description: change.from ? `${change.from} → ${change.to}` : change.to,
    duration: 8000,
    action: change.from
      ? {
          label: 'Undo',
          onClick: () => {
            const state = useSettingsStore.getState()
            // Only undo while nothing has been changed since
            if (
              normalizeBaseURL(state.apiBaseURL) === normalizeBaseURL(url) &&
              state.model === change.to
            ) {
              state.setModel(change.from)
            }
          }
        }
      : undefined
  })
}
