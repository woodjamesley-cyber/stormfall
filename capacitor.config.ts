import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.stormfall.game',
  appName: 'STORMFALL',
  webDir: 'dist',
  backgroundColor: '#0b1020',
  server: {
    androidScheme: 'https',
  },
};

export default config;
