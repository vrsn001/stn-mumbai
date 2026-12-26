import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon-192.png', 'icon-512.png'],
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff2,png,webmanifest,json}'],
        navigateFallback: 'index.html',
        // Take over from the legacy v1 worker (and later versions) immediately; the page shows a reload banner.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        // Station photos are too many to load up front. Each one stays offline once seen.
        runtimeCaching: [
          {
            urlPattern: /\/photos\/.+\.webp$/,
            handler: 'CacheFirst',
            options: { cacheName: 'station-photos', expiration: { maxEntries: 200 } },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
