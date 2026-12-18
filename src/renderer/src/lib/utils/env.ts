export const isMac = navigator.userAgent.includes('Mac')
export const isAndroid = /Android/i.test(navigator.userAgent)
export const isMobileStandalone =
  typeof window !== 'undefined' &&
  (!('electron' in window) || 'Capacitor' in window)

/** Alt on macOS, CommandOrControl (i.e. Ctrl) on Windows */
export const platformAlt = isMac ? 'Alt' : 'CommandOrControl'
