import './assets/main.css'

import { StrictMode, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { createStandaloneMobileApi, isMobileStandaloneEnv } from './lib/mobile-standalone-api'
import App from './App'
import { MiniBar } from './coder/MiniBar'
import { useSettingsStore } from './lib/store/settings'
import { applyTheme } from './lib/theme'

// When running outside Electron (e.g. Capacitor Android APK), install the standalone
// mobile backend so all Live Hints, Groq Whisper, Screen Q&A & Knowledge Base work natively.
if (typeof window !== 'undefined' && !window.api && isMobileStandaloneEnv()) {
  document.documentElement.dataset.mobileStandalone = 'true'
  ;(window as unknown as { api: ReturnType<typeof createStandaloneMobileApi> }).api =
    createStandaloneMobileApi()
}

// Paint before the first render: zustand rehydrates from localStorage
// synchronously, so the persisted theme is available here (no dark flash).
applyTheme(useSettingsStore.getState().theme)

// Open in the mode the app was left in. The main window loads without a hash;
// the toolbar loads its own route and is left alone (the region pickers have
// a page of their own, picker.html)
if (!window.location.hash || window.location.hash === '#/') {
  const { lastMode } = useSettingsStore.getState()
  if (lastMode === 'conversation') window.location.hash = '#/conversation'
}

// The mini bar owns its settings sync and must not run App.
const Root: ComponentType = window.location.hash === '#/mini-bar' ? MiniBar : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
