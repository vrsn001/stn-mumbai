# Native Android Build (Capacitor)

The `android/` project wraps the same offline-first Vite app. A small native service
(`TripAlarmService.java`) follows the trip and rings the stop alarm with the screen off.

## 1. Build the web app into Android
```bash
npm install
npm run build
npx cap sync android
```
Repeat the last two after every change to the web code.

## 2. Run it on a phone
Open the `android` folder (not the main folder) in Android Studio, connect a phone with
USB debugging on, and press Run. Or build the APK with `./gradlew assembleDebug` inside `android`;
it lands in `android/app/build/outputs/apk/debug/`.

## 3. Global Corridor Status Persistence (Optional)
In **Vercel Project Settings → Environment Variables**, link **Upstash Redis** or **Vercel KV** (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`). `api/corridor.ts` automatically upgrades from in-memory fallback to persistent global storage with a 45-minute TTL.

## 4. Visual Screenshot Smoke Checks
```bash
npm run build
npx vite preview --port 4173 &
npm i -D playwright && npx playwright install chromium
node scripts/visual-check.mjs http://127.0.0.1:4173
```
