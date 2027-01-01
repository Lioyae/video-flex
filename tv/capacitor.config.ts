import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.videoflex.tv',
  appName: 'VideoFlex TV',
  webDir: 'dist',
  backgroundColor: '#050608',
  server: {
    androidScheme: 'https',
    cleartext: true
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#00000000'
  }
}

export default config
