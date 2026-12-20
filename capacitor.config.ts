/**
 * Capacitor configuration for wrapping STN. Mumbai into native Android & iOS apps
 * (Play Store / App Store) with native Fused Location & Foreground Service notifications.
 *
 * Install steps: see docs/CAPACITOR.md
 */
const config = {
  appId: 'in.stnmumbai.app',
  appName: 'STN. Mumbai',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 0,
      backgroundColor: '#0f1012',
    },
  },
};

export default config;
