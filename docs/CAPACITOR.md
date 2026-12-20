# Native Android & iOS Build (Capacitor)

Wrap the exact offline-first Vite app into a native **Google Play Store** / **App Store** build to unlock:
- **Google Play Services Fused Location** (~0.5 s GPS lock vs 10–30 s in mobile browsers)
- **Android Foreground Service** lock-screen live trip notifications (Swiggy/Rapido style)
- **Reliable background wake-up alarms** even when the phone is locked

## 1. Install Capacitor
```bash
npm install @capacitor/core @capacitor/geolocation @capacitor/haptics
npm install -D @capacitor/cli @capacitor/android
```

## 2. Build & Add Android
```bash
npm run build
npx cap add android
npx cap sync android
npx cap open android
```

## 3. Global Corridor Status Persistence (Optional)
In **Vercel Project Settings → Environment Variables**, link **Upstash Redis** or **Vercel KV** (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`). `api/corridor.ts` automatically upgrades from in-memory fallback to persistent global storage with a 45-minute TTL.

## 4. Visual Screenshot Smoke Checks
```bash
npm run build
npx vite preview --port 4173 &
npm i -D playwright && npx playwright install chromium
node scripts/visual-check.mjs http://127.0.0.1:4173
```
