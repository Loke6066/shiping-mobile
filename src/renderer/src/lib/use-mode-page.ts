import { useEffect } from 'react'
import { toast } from 'sonner'
import { useSettingsStore, type AppMode } from './store/settings'
import { useAppStore } from './store/app'
import { thinkingTag } from './api-profiles'

export const MODE_PATHS: Record<AppMode, string> = {
  screenshot: '/',
  conversation: '/conversation'
}

export const MODE_NAMES: Record<AppMode, string> = {
  screenshot: 'Screenshot Mode',
  conversation: 'Live Mode'
}

export const otherMode = (mode: AppMode): AppMode =>
  mode === 'screenshot' ? 'conversation' : 'screenshot'

/**
 * What both mode pages do alike: apply the window opacity, remember the last
 * mode, and answer the shortcuts that act on "the current mode" (its AI
 * profile and its prompt scene). Active-page reporting and `switch-mode` live
 * at the router root (`RouteStateController` in App.tsx) so switches stay atomic.
 */
export function useModePage(mode: AppMode): void {
  const opacity = useSettingsStore((state) => state.opacity)
  const syncAppState = useAppStore((state) => state.syncAppState)

  useEffect(() => {
    document.body.style.opacity = opacity.toString()
    return () => {
      document.body.style.opacity = ''
    }
  }, [opacity])

  // The next start opens where the user left off
  useEffect(() => {
    useSettingsStore.getState().updateSetting('lastMode', mode)
  }, [mode])

  useEffect(() => {
    window.api.onSyncAppState((state) => syncAppState(state))
    return () => {
      window.api.removeSyncAppStateListener()
    }
  }, [syncAppState])

  useEffect(() => {
    window.api.onAdjustOpacity((delta) => {
      useSettingsStore.getState().adjustOpacity(delta)
    })
    return () => {
      window.api.removeAdjustOpacityListener()
    }
  }, [])

  useEffect(() => {
    window.api.onSwitchApiProfile((direction) => {
      const profile = useSettingsStore.getState().cycleProfile(mode, direction)
      if (!profile) {
        toast(
          mode === 'screenshot'
            ? 'No other vision-capable AI profile to switch to'
            : 'Only one AI profile configured'
        )
        return
      }
      toast(`${MODE_NAMES[mode]} switched to "${profile.name}"`, {
        description: [profile.model || 'No model selected', thinkingTag(profile)]
          .filter(Boolean)
          .join(' · '),
        duration: 3000
      })
    })
    return () => {
      window.api.removeSwitchApiProfileListener()
    }
  }, [mode])

  useEffect(() => {
    window.api.onCycleScene(() => {
      const name = useSettingsStore.getState().cycleScene(mode)
      if (!name) return
      // An answer already streaming keeps the prompt it started with
      toast(`Switched to "${name}"`, { description: 'Applies to your next request', duration: 3000 })
    })
    return () => {
      window.api.removeCycleSceneListener()
    }
  }, [mode])

  // Main already resent the request without the switch; this only explains why
  // the answer may be slower than the setting promises
  useEffect(() => {
    window.api.onThinkingUnsupported((model) => {
      toast('Model does not support disabling thinking; using default request', {
        description: `${model}: You can turn off "Disable Thinking" for this profile in Settings`,
        duration: 5000
      })
    })
    return () => {
      window.api.removeThinkingUnsupportedListener()
    }
  }, [])

  // Same for reasoning effort: the request already went again without it
  useEffect(() => {
    window.api.onReasoningEffortUnsupported((model) => {
      toast('Model does not support reasoning effort; using default request', {
        description: `${model}: You can reset "Reasoning Effort" to Default in Settings`,
        duration: 5000
      })
    })
    return () => {
      window.api.removeReasoningEffortUnsupportedListener()
    }
  }, [])

  // The answer goes on without the passages; this says why it may know less
  useEffect(() => {
    window.api.onExternalKnowledgeError((message) => {
      toast(message, {
        description: 'You can test the connection in Settings → Knowledge → External Knowledge Base',
        duration: 4000
      })
    })
    return () => {
      window.api.removeExternalKnowledgeErrorListener()
    }
  }, [])
}
