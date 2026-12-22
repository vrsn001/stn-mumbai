import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.stnmumbai.app',
  appName: 'STN. Mumbai',
  webDir: 'dist',
  backgroundColor: '#0f1012',
  plugins: {
    // Sends requests through Android, so community reports from the live site load here too.
    CapacitorHttp: { enabled: true },
  },
};

export default config;
