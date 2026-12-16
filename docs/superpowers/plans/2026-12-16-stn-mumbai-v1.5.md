# STN. Mumbai v1.5 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild STN. Mumbai from a single-file v1 prototype into a verified, offline-first Vite + TypeScript brutalist transit PWA with OSM-verified coordinates, decoupled underground dead-reckoning, multi-leg trip alarms, Fast/Slow suburban routing, an octilinear schematic SVG map, Mumbai One handoff, and GitHub → Vercel CI deployment.

**Architecture:** Plain TypeScript + DOM + SVG (zero UI framework overhead) organized into pure, unit-tested core engines (`src/core/`), verified transit topology (`src/data/network.json`), modular brutalist UI views (`src/ui/`), and a self-hosted Vite PWA build (`vite-plugin-pwa` + `@fontsource` `.woff2` fonts). Local Git tracks `main` + `feat/v1.5` and integrates with GitHub `vrsn001/stn-mumbai` and Vercel `stn-mumbai`.

**Tech Stack:** Vite 6, TypeScript 5, Vitest, `vite-plugin-pwa`, `@fontsource/anton`, `@fontsource/ibm-plex-mono`, Node 24 verification scripts (Overpass API), Git + Vercel CLI/MCP.

**Spec:** `C:\Users\HP\Projects\STN-Mumbai\docs\superpowers\specs\2026-12-16-stn-mumbai-v1.5-design.md`

## Global Constraints

- Zero UI frameworks (no React, Vue, Tailwind, Leaflet, Mapbox).
- Strictly `border-radius: 0` globally, `3px solid var(--ink)` borders, `0px` box-shadows; active press feedback uses `transform: translate(2px, 2px)`.
- Default theme is Light ("Signal Paper"): `--bg: #f1efe8`, `--surface-2: #e5e2d8`, `--ink: #0b0b0b`, `--mut: #5b5a55`; Dark ("Night Coach") uses `--bg: #0b0b0b`, `--surface-2: #161614`, `--ink: #f1efe8`, `--mut: #a3a199`, explicitly toggled and persisted in `stn.theme` (`'light' | 'dark' | 'auto'`).
- Semantic colors: `--hi: #ffd400`, `--ok: #00c853`, `--warn: #ff9100`, `--err: #ec1c24`. Line colors are the only categorical colors; text on colored surfaces uses luminance contrast `lum(hex) > 0.6 ? '#0b0b0b' : '#ffffff'`.
- Display font `Anton` (400) reserved for `STN.`, billboard station names, primary metric numbers, and view headings; `IBM Plex Mono` (400, 600, 700, `tabular-nums`) for all controls, inputs, tabs, chips, and lists; self-hosted offline `.woff2` only (no Google Fonts CDN).
- Minimum touch target `46px` (`64px` bottom tabs); all icons are crisp authored SVGs with uniform `2.5px` stroke (no Unicode `⇅`/`◎` or emoji icons).
- Remove `<meta name="claude:search" ...>` from HTML; never ship direction contracts or internal planning notes in browser bundles.
- Total offline precache target `<= 350 KB` including bundled `.woff2` fonts.
- Every estimated position must be explicitly labeled `ESTIMATED`; every coordinate retains source tag `'datameet' | 'osm' | 'approx'`.

## Review Focus

1. **Underground boarding with GPS permission denied:** Denying geolocation (`gpsActive === false`) and choosing `I'm here` → `Towards <End>` on Line 3 must immediately start 5s dead-reckoning (`estimating = true`) and resist noisy `acc > 65` m Wi-Fi/cell fixes from snapping to surface `WR`/`CR`. *(Pinned to Task 4)*
2. **Interchange alert on a 1-stop first leg:** Planning a 2-leg trip where Leg 1 is 1 stop must immediately warn `CHANGE AT <TRANSFER>` (`left === 1`) and advance cleanly to Leg 2 on dismiss without re-triggering Leg 1. *(Pinned to Task 5)*
3. **Parallel-corridor oscillation (`WR` vs `L7`):** Noisy GPS fix 120 m closer to `L7` while riding `WR` must stay on `WR` via `-160 m` sticky hysteresis while surfacing `[ON L7 INSTEAD?]`, and clicking that override must lock `lockedLine = 'L7'`. *(Pinned to Task 3 & Task 4)*
4. **Fast + Slow suburban rail handoff:** Planning `Andheri → Matunga Road` (`WR`) with `FAST` enabled must route Fast `Andheri → Bandra → Dadar` then Slow `Dadar → Matunga Road`, never overshooting or returning null. *(Pinned to Task 5)*
5. **Legacy v1 / corrupt `localStorage` migration:** Existing v1 `localStorage.getItem('stn')` (`{ dest, rf, rt }`) or invalid JSON must safely load without throwing or breaking boot. *(Pinned to Task 6)*

---

### Task 1: Git Initialization, Work Branch, Vite/TypeScript/PWA Scaffold & Impeccable Product Context

**Files:**
- Create: `.gitignore`
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `PRODUCT.md`
- Create: `tests/smoke.test.ts`
- Modify: `index.html` (after archiving v1 baseline into `archive/v1-index.html` for extraction, or extracting directly from git `HEAD~1`)

**Interfaces:**
- Produces: runnable `npm test` (Vitest), `npm run typecheck` (`tsc --noEmit`), `npm run build` (`vite build` outputting `dist/` with precached SW + bundled `.woff2` fonts).

- [ ] **Step 1: Initialize Git repository, archive v1 baseline commit on `main`, and branch `feat/v1.5`**

Run:
```powershell
git init -b main
git add index.html sw.js manifest.webmanifest icon-192.png icon-512.png docs/superpowers/specs/2026-12-16-stn-mumbai-v1.5-design.md docs/superpowers/plans/2026-12-16-stn-mumbai-v1.5.md
git commit -m "chore: archive v1 baseline and design/plan docs"
git checkout -b feat/v1.5
```
Expected: `main` contains clean v1 snapshot; working on `feat/v1.5`.

- [ ] **Step 2: Write `.gitignore`, `package.json`, `tsconfig.json`, `vite.config.ts`, and `PRODUCT.md`**

Create `.gitignore`:
```text
node_modules/
dist/
.vercel/
.superpowers/
.impeccable/mocks/
.impeccable/review/
coverage/
.DS_Store
```
Create `package.json` with dependencies `@fontsource/anton`, `@fontsource/ibm-plex-mono` and devDependencies `vite`, `typescript`, `vitest`, `vite-plugin-pwa`, `@vitest/coverage-v8`, `jsdom`. Scripts: `"dev": "vite"`, `"build": "tsc --noEmit && vite build"`, `"preview": "vite preview"`, `"test": "vitest run"`, `"typecheck": "tsc --noEmit"`.
Configure `vite.config.ts` with `VitePWA({ registerType: 'prompt', includeAssets: ['icon-192.png', 'icon-512.png'], manifest: false, workbox: { globPatterns: ['**/*.{js,css,html,woff2,png,webmanifest,json}'], navigateFallback: 'index.html' } })` (using existing `public/manifest.webmanifest` + icons).
Move `icon-192.png`, `icon-512.png`, `manifest.webmanifest` into `public/` (updating `start_url` to `"./"` so Vite serves them at root cleanly).
Write `PRODUCT.md` matching Impeccable `init.md` schema (`<!-- impeccable:product-schema 1 -->`) from the approved spec.

- [ ] **Step 3: Write failing smoke test `tests/smoke.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('scaffold smoke', () => {
  it('loads index shell without legacy claude meta tag', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('STN. Mumbai');
    expect(html).not.toContain('claude:search');
  });
});
```

- [ ] **Step 4: Install packages and verify RED then GREEN**

Run:
```powershell
npm install
npm test -- tests/smoke.test.ts
```
Expected: FAIL before updating `index.html` (`claude:search` still present).

- [ ] **Step 5: Replace `index.html` with clean Vite entry shell, verify GREEN & production build**

Create minimal `src/main.ts` importing `@fontsource/anton/400.css`, `@fontsource/ibm-plex-mono/400.css`, `600.css`, `700.css`, and minimal `index.html` with `<script type="module" src="/src/main.ts"></script>`, `manifest.webmanifest`, icons, and no Google Fonts or `claude:search` meta tag.
Run: `npm test` and `npm run build`.
Expected: `smoke.test.ts` PASS, `dist/` contains `.woff2` fonts, hashed JS/CSS, and `sw.js`.

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "chore: scaffold Vite TypeScript PWA with bundled fonts and PRODUCT.md"
```

---

### Task 2: Transit Schema, v1 Extraction, OSM Overpass Verification & Dec 2026 Network Updates

**Files:**
- Create: `src/data/types.ts`
- Create: `src/data/network.json`
- Create: `scripts/extract-v1.mjs`
- Create: `scripts/verify-osm.mjs`
- Create: `scripts/schematic-layout.mjs`
- Create: `tests/network.test.ts`

**Interfaces:**
- Produces: `Station`, `LineDef`, `Transfer`, `NetworkData`, `VerifySource`, `LineStatus` in `src/data/types.ts` and validated `src/data/network.json`.

- [ ] **Step 1: Write failing network integrity test `tests/network.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';

const data = network as NetworkData;

describe('Mumbai network integrity', () => {
  it('has valid MMR bounding box and zero orphan station refs', () => {
    const ids = new Set(data.stations.map(s => s.id));
    expect(data.stations.length).toBeGreaterThanOrEqual(222);
    for (const s of data.stations) {
      expect(s.lat).toBeGreaterThan(18.85);
      expect(s.lat).toBeLessThan(20.05);
      expect(s.lng).toBeGreaterThan(72.70);
      expect(s.lng).toBeLessThan(73.55);
      expect(['datameet', 'osm', 'approx']).toContain(s.verified);
      expect(Number.isFinite(s.mx)).toBe(true);
      expect(Number.isFinite(s.my)).toBe(true);
    }
    for (const l of data.lines) {
      for (const sid of l.stations) expect(ids.has(sid)).toBe(true);
      for (const fid of l.fastStops ?? []) expect(l.stations).toContain(fid);
    }
    for (const t of data.transfers) {
      expect(ids.has(t.from)).toBe(true);
      expect(ids.has(t.to)).toBe(true);
    }
  });

  it('includes Dec 2026 updates: Parel-Prabhadevi, Line 4 upcoming, Monorail suspended, Fast WR/CR', () => {
    const hasParelPrabhadevi = data.transfers.some(
      t => (t.from === 'r_parel' && t.to === 'r_prabhadevi') || (t.to === 'r_parel' && t.from === 'r_prabhadevi')
    );
    expect(hasParelPrabhadevi).toBe(true);
    const mono = data.lines.find(l => l.id === 'MONO');
    expect(mono?.status).toBe('suspended');
    const l4 = data.lines.find(l => l.id === 'L4');
    expect(l4?.status).toBe('upcoming');
    const wr = data.lines.find(l => l.id === 'WR');
    expect(wr?.fastStops?.length).toBeGreaterThan(5);
  });

  it('has unique schematic coordinates per station with minimum separation', () => {
    const coords = data.stations.map(s => `${s.mx},${s.my}`);
    expect(new Set(coords).size).toBe(data.stations.length);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/network.test.ts`
Expected: FAIL (missing `src/data/network.json` and `src/data/types.ts`).

- [ ] **Step 3: Create `src/data/types.ts` and extraction/verification/schematic scripts**

- Implement `src/data/types.ts` per Section 5 of the spec.
- Implement `scripts/extract-v1.mjs`: reads `git show main:index.html` (`const D = ...`), converts stations/lines/transfers, adds `r_parel ↔ r_prabhadevi` (`walkMin: 3`), `r_kingscircle ↔ r_matunga` (`walkMin: 6`), `r_kingscircle ↔ r_matungaroad` (`walkMin: 7`), `n1_utsavchowk ↔ r_kharghar` (`walkMin: 12`), adds Line 2B Chembur extension station if verified via OSM/official name (`m2b_chembur` or confirms `m2b_diamondgarden`), adds Line 4 Phase 1 stations (`Cadbury Junction`–`Gaimukh` with `status: 'upcoming'`), sets `MONO.status = 'suspended'`, and encodes `fastStops` + `fastSpeedKmh: 52` on `WR`, `CR`, `CRK`, `CRX`.
- Implement `scripts/verify-osm.mjs`: queries Overpass API (`https://overpass-api.de/api/interpreter` with fallback mirror `https://overpass.kumi.systems/api/interpreter`, `Accept: application/json`, custom `User-Agent: STN-Mumbai-Verifier/1.5`) for Mumbai MMR `railway=station|halt|subway_entrance` & metro relations, upgrades `approx` stations matching normalized names within `< 2.5 km` to `verified: 'osm'`, and logs counts.
- Implement `scripts/schematic-layout.mjs`: generates clean integer-grid octilinear `(mx, my, lp)` schematic coordinates separating parallel `WR` / `HRW` / `L2A` / `L7` and `CR` / `HR` / `L3` tracks and fanning hubs (`Dadar`, `CSMT`, `Churchgate`, `Andheri`, `Kurla`, `Thane`, `Belapur`) with `>= 18` units separation so no two stations collide.

- [ ] **Step 4: Run scripts to generate & verify `src/data/network.json`, then verify GREEN**

Run:
```powershell
node scripts/extract-v1.mjs
node scripts/verify-osm.mjs
node scripts/schematic-layout.mjs
npm test -- tests/network.test.ts
```
Expected: All assertions in `tests/network.test.ts` PASS; report printed of `osm` vs `datameet` vs `approx` station counts; also add consecutive spacing `< 15 km` test inside `tests/network.test.ts`.

- [ ] **Step 5: Commit**

```powershell
git add src/data/ scripts/ tests/network.test.ts
git commit -m "feat(data): verify Mumbai network via OSM, add Dec 2026 lines and schematic grid"
```

---

### Task 3: Geo Projection & Corridor Location Engine (`src/core/geo.ts`, `src/core/locate.ts`)

**Files:**
- Create: `src/core/geo.ts`
- Create: `src/core/locate.ts`
- Create: `src/core/networkIndex.ts`
- Create: `tests/locate.test.ts`

**Interfaces:**
- Produces `NetworkIndex` (`buildIndex(data: NetworkData)`), `hav`, `xy`, `fmtDist`, `walkMinutes`, `lumContrast`, `locate(lat, lng, acc, ctx, opts): LocateResult`.

- [ ] **Step 1: Write failing tests `tests/locate.test.ts` (including Review Focus #3)**

Test:
1. Snaps to `m1_andheri` / `r_andheri` at exact coordinate (`state === 'at'`).
2. Interpolates `state === 'between'` when midpoint between `m1_marolnaka` and `m1_sakinaka`.
3. Excludes `MONO` (`suspended`) and `L4` (`upcoming`) by default, includes them only when `opts.includeSuspended` / `opts.includeUpcoming` is true.
4. **Parallel corridor hysteresis & ambiguity detection (Review Focus #3):** When `currentLine === 'WR'` near Jogeshwari/Andheri and a noisy fix sits 120 m closer to `L7`, `locate()` stays on `WR` (due to `-160 m` hysteresis) AND sets `ambiguousLine` to `'L7'` (`<= 150 m` score delta across different family).
5. `off` network returns nearest 6 stations sorted ascending.

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- tests/locate.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement `src/core/geo.ts`, `src/core/networkIndex.ts`, `src/core/locate.ts`**

Keep `buildIndex()` pure so all engines (`locate`, `tracker`, `router`, `map`) share precomputed `cumDist`, `byStation`, `stationMap`, `lineMap`, and `xy` coordinates.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- tests/locate.test.ts`
Expected: PASS (all cases green).

- [ ] **Step 5: Commit**

```powershell
git add src/core/geo.ts src/core/networkIndex.ts src/core/locate.ts tests/locate.test.ts
git commit -m "feat(core): add geo helpers, network index, and corridor-aware locator"
```

---

### Task 4: Decoupled Tracker & Underground Dead-Reckoning State Machine (`src/core/tracker.ts`)

**Files:**
- Create: `src/core/tracker.ts`
- Create: `tests/tracker.test.ts`

**Interfaces:**
- Consumes `NetworkIndex`, `locate`, `LocateResult`.
- Produces `TrackerState`, `createTrackerState()`, `setManualPosition(st, idx, stationId, lineId, dir)`, `onGpsFix(st, idx, fix, opts)`, `tickDeadReckoning(st, idx, nowMs)`, `switchLine(st, idx, lineId)`, `flipDirection(st, idx)`, `toggleEstimating(st)`, `snapToStation(st, idx, stationId)`, `stopGps(st)`, `getInterpolatedCoord(idx, lineId, t)`.

- [ ] **Step 1: Write failing tests `tests/tracker.test.ts` (including Review Focus #1 & #3)**

Test:
1. **Underground manual dead-reckoning without GPS (Review Focus #1):** `setManualPosition(st, idx, 'm3_bkc', 'L3', 1)` with `gpsActive === false` sets `estimating === true`, `mode === 'manual'`, `lockedLine === 'L3'`; advancing `tickDeadReckoning` by 90s advances `t`, updates `state.est === true`, updates interpolated `[lat, lng]`, and recomputes `state.nearby` (6 stations).
2. **`PIN STATIC` (`dir === 0`):** Sets `estimating === false`; `tickDeadReckoning` is a no-op.
3. **Coarse-fix reclaim gate (Review Focus #1 & #3):** When `mode === 'manual'` on `L3` (underground) or with `lockedLine !== null`:
   - Fix with `acc = 250` m is ignored (does not overwrite `L3` or zero `dir`).
   - Single fix with `acc = 40` m increments `consecutiveGoodGps = 1` without yet dropping `lockedLine`.
   - Second consecutive fix with `acc = 40` m reclaims `mode = 'gps'`, clears `lockedLine = null`.
4. **Surface GPS dropout auto-estimation & `stopGps()`:** When `gpsActive === true`, `mode === 'gps'`, `dir === 1`, and `nowMs - lastFixTime >= 20_000`, `tickDeadReckoning` sets `estimating = true` and advances; calling `stopGps()` sets `gpsActive = false` while leaving manual `estimating` untouched.
5. `switchLine`, `flipDirection`, `snapToStation` (zeros drift and resets `lastFixTime`).

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- tests/tracker.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/core/tracker.ts`**

Follow exact state contract from Spec Section 6.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- tests/tracker.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/core/tracker.ts tests/tracker.test.ts
git commit -m "feat(core): implement decoupled tracker and underground dead-reckoning engine"
```

---

### Task 5: Fast/Slow Multimodal Router & Multi-Leg Active Trip / Alarm Engine (`src/core/router.ts`, `src/core/trip.ts`, `src/core/alarm.ts`)

**Files:**
- Create: `src/core/router.ts`
- Create: `src/core/trip.ts`
- Create: `src/core/alarm.ts`
- Create: `tests/router-trip.test.ts`

**Interfaces:**
- Produces: `planRoute(idx, fromId, toId, opts): RoutePlan | null`, `createActiveTrip(plan): ActiveTrip`, `advanceTripLeg(trip): ActiveTrip | null`, `evaluateTripAlarm(idx, trip, tracker): AlarmStatus`.

- [ ] **Step 1: Write failing tests `tests/router-trip.test.ts` (including Review Focus #2 & #4)**

Test:
1. **Fast vs. Slow savings (`WR`/`CR`):** `planRoute(idx, 'r_virar', 'r_churchgate', { trainSpeed: 'fast' })` yields faster total time and `kind: 'fast'` legs compared to `trainSpeed: 'slow'`.
2. **Fast + Slow handoff (Review Focus #4):** `planRoute(idx, 'r_andheri', 'r_matungaroad', { trainSpeed: 'fast' })` returns a valid route (e.g. Fast `Andheri → Bandra → Dadar` + Slow `Dadar → Matunga Road`) and never overshoots or returns null.
3. **Parel ↔ Prabhadevi interchange:** `planRoute(idx, 'r_parel', 'r_lowerparel', ...)` uses the 3-min walk link `r_parel ↔ r_prabhadevi`.
4. **Multi-leg alarm on 1-stop first leg (Review Focus #2):** Trip with Leg 1 (`m1_sakinaka → m1_marolnaka`, 1 stop) and Leg 2 (`m3_marolnaka → m3_bkc`): while at `m1_sakinaka` moving towards Ghatkopar (`dir = 1`), `evaluateTripAlarm` returns `{ hit: true, kind: 'interchange', targetId: 'm1_marolnaka', stopsLeft: 1 }`; calling `advanceTripLeg(trip)` moves to Leg 2 (`m3_marolnaka → m3_bkc`), marks Leg 1 alerted, and does not re-fire Leg 1.
5. Final stop alarm fires 1 stop early (`left === 1` when `at`, `left === 0` when `between`), and falls back to `< 1300 m` distance if off active leg line in GPS mode.

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- tests/router-trip.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/core/router.ts`, `src/core/trip.ts`, `src/core/alarm.ts`**

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- tests/router-trip.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/core/router.ts src/core/trip.ts src/core/alarm.ts tests/router-trip.test.ts
git commit -m "feat(core): add fast/slow multimodal router and multi-leg trip alarm engine"
```

---

### Task 6: Persistence Store, Legacy Migration, Brutalist CSS System & SVG Icons

**Files:**
- Create: `src/core/store.ts`
- Create: `src/ui/icons.ts`
- Create: `src/styles/tokens.css`
- Create: `src/styles/app.css`
- Create: `tests/store.test.ts`

**Interfaces:**
- Produces: `loadStore(idx)`, `saveStore(patch)`, `applyTheme(theme)` in `src/core/store.ts`; SVG icon helpers `iconSwap`, `iconLocate`, `iconSun`, `iconMoon`, `iconTicket`, `iconClose`, `iconSearch`, `iconAlert` in `src/ui/icons.ts`.

- [ ] **Step 1: Write failing persistence & migration test `tests/store.test.ts` (Review Focus #5)**

Test:
1. Valid `stn` v1 payload `{ dest: 'm1_asalpha', rf: 'm1_versova', rt: 'm1_ghatkopar' }` safely migrates `dest` into single-stop target, ignores unknown station IDs, and defaults `theme` to `'light'`.
2. Corrupt JSON string in `localStorage` does not throw and resets safely to default store.
3. Saving `home`, `work`, `theme`, `trainSpeed`, and `activeTrip` round-trips cleanly.

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- tests/store.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/core/store.ts`, `src/ui/icons.ts`, `src/styles/tokens.css`, `src/styles/app.css`**

- Ensure `tokens.css` + `app.css` enforce Global Constraints (`#f1efe8` default Daylight, `#0b0b0b` Night Coach, `0px` radius, `3px solid var(--ink)` borders, `tabular-nums`, browser surface theming for `::selection`, `caret-color`, custom scrollbars, `:focus-visible`, `prefers-reduced-motion: reduce`, zero `box-shadow`).
- All icons in `src/ui/icons.ts` share a uniform `viewBox="0 0 24 24"`, `stroke-width="2.5"`, `stroke-linecap="square"`.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- tests/store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/core/store.ts src/ui/icons.ts src/styles/ src/ui/icons.ts tests/store.test.ts
git commit -m "feat(ui): add persistent store with v1 migration, SVG icons, and signal-box CSS"
```

---

### Task 7: `Here` View, Header, Station Sheet & Active Alarm / WakeLock UI

**Files:**
- Create: `src/ui/dom.ts`
- Create: `src/ui/header.ts`
- Create: `src/ui/here.ts`
- Create: `src/ui/sheet.ts`
- Create: `src/ui/alarmOverlay.ts`
- Create: `tests/ui-here.test.ts`

**Interfaces:**
- Consumes `TrackerState`, `ActiveTrip`, `AlarmStatus`, `Store`, `NetworkIndex`.
- Produces UI mount/render controllers with callback hooks (`onRouteFrom`, `onRouteTo`, `onOpenTicket`, `onSelectStation`, `onShowOnMap`).

- [ ] **Step 1: Write failing DOM interaction test `tests/ui-here.test.ts` (jsdom)**

Test:
1. Rendering `Here` in `est: true` mode displays `ESTIMATED · NO GPS` in status bar, updates `#nbFrom` to `FROM EST. POSITION`, renders `[SNAP: AT <NEXT>]` button, and updates `Nearby` rows.
2. Opening Station Sheet and clicking `I'M HERE` reveals the 3-way sub-choice (`PIN STATIC`, `→ TOWARDS ...`, `← TOWARDS ...`); clicking `→ TOWARDS ...` invokes handler with `dir = 1`.
3. Rendering ambiguous corridor displays `[ON <LINE> INSTEAD?]`.
4. Alarm overlay renders `CHANGE AT ...` vs `FINAL STOP` copy cleanly and calls dismiss handler.

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- tests/ui-here.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `dom.ts`, `header.ts`, `here.ts`, `sheet.ts`, `alarmOverlay.ts`**

Include WakeLock `release` & `visibilitychange` warning banner, WebAudio 880 Hz square beep, `navigator.vibrate`, `Notification` request on alarm arming, and `→ WORK` / `→ HOME` quick commute bar.

- [ ] **Step 4: Run tests to verify GREEN**

Run: `npm test -- tests/ui-here.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/ui/dom.ts src/ui/header.ts src/ui/here.ts src/ui/sheet.ts src/ui/alarmOverlay.ts tests/ui-here.test.ts
git commit -m "feat(ui): build Here view, sticky header, 3-way station sheet, and trip alarm overlay"
```

---

### Task 8: `Route` Search Picker, Octilinear `Map`, `Lines` View, Mumbai One Ticket Modal & `main.ts` Wiring

**Files:**
- Create: `src/ui/route.ts`
- Create: `src/ui/map.ts`
- Create: `src/ui/lines.ts`
- Create: `src/ui/ticket.ts`
- Modify: `src/main.ts`
- Modify: `index.html`
- Create: `tests/ui-route-map.test.ts`

**Interfaces:**
- Consumes `planRoute`, `createActiveTrip`, `NetworkIndex`, `getInterpolatedCoord`.
- Produces complete runnable application in `src/main.ts` + SW registration via `virtual:pwa-register`.

- [ ] **Step 1: Verify official Mumbai One Google Play package ID & write failing test `tests/ui-route-map.test.ts`**

Test:
1. Station search picker filters stations by name and line code (`Andheri` shows `Andheri` with line chips), triggers selection without `<datalist>`.
2. `FAST` / `SLOW` toggle recalculates route summary and leg cards.
3. Octilinear schematic SVG renders all active lines, dims non-route lines when `activeRoute` is set, and interpolates `meDot` along schematic `(mx, my)` segments.
4. `Lines` view flags `L4` as `UPCOMING` and `MONO` as `SUSPENDED` and persists inclusion toggles.
5. `Ticket` modal renders `From → To` summary and Mumbai One launch link.

- [ ] **Step 2: Run test to verify RED**

Run: `npm test -- tests/ui-route-map.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `route.ts`, `map.ts`, `lines.ts`, `ticket.ts`, `main.ts`, `index.html`**

- Map uses schematic `(mx, my, lp)` coordinates, active route overlay, line legend filter, zoom/pan/pinch, and SVG `iconLocate`.
- `route.ts` includes `START TRIP ALARM`, `SHOW ON MAP`, and `BUY TICKET → MUMBAI ONE`.
- `main.ts` wires hash routing, 5s dead-reckoning interval, `navigator.geolocation.watchPosition`, `virtual:pwa-register` non-blocking update banner (`"NEW VERSION READY · RELOAD"`), and demo ride (`L1` or active line).

- [ ] **Step 4: Run full test suite, typecheck & build**

Run: `npm test && npm run build`
Expected: All unit tests PASS, `tsc --noEmit` exit 0, `vite build` exit 0, `dist/` precache <= 350 KB.

- [ ] **Step 5: Commit**

```powershell
git add src/ index.html tests/ui-route-map.test.ts
git commit -m "feat(app): complete Route picker, octilinear schematic Map, Lines, Ticket modal, and PWA entry"
```

---

### Task 9: Visual Verification (Impeccable Audit & Finish Review), `DESIGN.md`, Branch Merge & Git/Vercel Setup

**Files:**
- Create: `DESIGN.md`
- Create: `.impeccable/design.json`
- Create/Update: `.impeccable/config.json` (if applicable)

- [ ] **Step 1: Serve production `dist/` and capture mobile (`390x844`) & desktop (`1280x800`) screenshots**

Run `.agent/skills/impeccable/scripts/impeccable.cmd` (or browser subagent / Playwright screenshot pass against `vite preview`) across:
- `Here` (Daylight + Night Coach + Underground `ESTIMATED` + Flashing Alarm)
- `Route` (Station Picker open + Fast route results)
- `Map` (Full schematic + active route highlight)
- `Lines` + Station Sheet + Ticket modal
Run `impeccable.cmd detect --json` on built/source targets; fix any visual or mechanical findings in one batch.

- [ ] **Step 2: Dispatch `impeccable-finish-reviewer` and `impeccable-documenter` (or generate `DESIGN.md` & `.impeccable/design.json` per Impeccable `document.md`)**

Ensure `DESIGN.md` frontmatter and `.impeccable/design.json` reflect actual implemented tokens and components; re-run `npm test && npm run build` after any final edits.

- [ ] **Step 3: Fast-forward/merge `feat/v1.5` into `main` cleanly**

Run:
```powershell
git checkout main
git merge --ff-only feat/v1.5
```
Expected: `main` contains clean tested history.

- [ ] **Step 4: Connect GitHub (`vrsn001/stn-mumbai`) and Vercel (`stn-mumbai.vercel.app`)**

- Update Vercel project `stn-mumbai` (`prj_SRQH6czMUrlXaXaaRAPUEYW2lhpx`) settings: `framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`.
- Check `gh auth status`: if authenticated, create public repo `vrsn001/stn-mumbai`, `git push -u origin main`, and link in Vercel (`vercel link --repo --scope laksh-rohillas-projects` + Git integration). If `gh` is not authenticated yet, ask user to complete the 1-time GitHub login/repo creation so push + Vercel auto-deploy link completes cleanly (or deploy latest `dist/` via `vercel deploy --prod` with user approval while GitHub link finishes).
