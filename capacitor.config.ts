import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.shiping.mobile',
  appName: 'Shiping',
  webDir: 'dist-mobile',
  android: {
    allowMixedContent: true,
    webContentsDebuggingEnabled: false
  },
  server: {
    androidScheme: 'https',
    cleartext: true
  }
}

export default config
