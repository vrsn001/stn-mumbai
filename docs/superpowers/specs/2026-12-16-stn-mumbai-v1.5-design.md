# STN. Mumbai v1.5 — Master Design Specification

**Date:** 2026-12-16
**Target Project:** `C:\Users\HP\Projects\STN-Mumbai`
**Live Deployment:** `https://stn-mumbai.vercel.app` (Vercel project `stn-mumbai`, `prj_SRQH6czMUrlXaXaaRAPUEYW2lhpx`, team `laksh-rohillas-projects`)
**Target Repository:** `https://github.com/vrsn001/stn-mumbai` (to be initialized and linked)

---

## 1. Intent & Product Truth

### Why This Exists
The owner is new to Mumbai and commutes daily across Metro and suburban rail. Official apps like **Mumbai One** are built around login, QR ticketing, and online journey lookup (67+ MB, broken during Metro Line 3 underground network blackouts). **STN. Mumbai** is the app you keep open *while riding*: instant zero-login, zero-lag, offline-first situational awareness that answers three questions in under one second with one hand on a crowded train:

1. **Where am I right now?** (Current station or segment between two stations, line color, and nearest 6 stations with walking time.)
2. **What's next & which way am I moving?** (Next stop, remaining distance, speed, and instant corridor/direction clarity.)
3. **Wake me before I miss my stop** (Visual + audio + vibration alarm one stop before every interchange and before the final destination — plus a fast handoff button to **Mumbai One** when a ticket is needed.)

### Target Users & Operating Scene
- **Primary user:** Mumbai rail/metro commuters (especially newcomers) holding a phone one-handed inside crowded Western/Central local trains, elevated Metro corridors, and underground Aqua Line tunnels with zero mobile signal, under harsh midday sun or dim night stations.
- **Impeccable mode:** **Operate** (task speed, scanability, semantic state clarity, and physical legibility beat ornament), rendered in a **pinned brutalist signal-box aesthetic**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
1. **Verified network data (Dec 2026 reality):** Replace all 144 approximate coordinates (`flag = 0`) using an OpenStreetMap Overpass verification pipeline; add missing transfers (**Parel CR ↔ Prabhadevi WR**, **King's Circle ↔ Matunga/Matunga Rd**, **Kharghar / Belapur** links); add/verify **Line 2B** Chembur extension; keep **Line 9 Phase 1** live; structure **Line 4 (Thane)** behind an `upcoming` status flag; mark **Monorail** as `SUSPENDED` and exclude it from default GPS snapping and routing unless toggled on.
2. **Rock-solid tracking & underground mode:** Fix parallel-corridor ambiguity (WR vs. Line 2A/7; CR vs. Aqua Line) with a 1-tap corridor/direction switch; enable underground dead-reckoning both after GPS dropout **and** after manual `"I'm here"` + direction selection; keep `Nearby` and the map marker updating continuously during estimation; add a 1-tap `"I'm at [Next Station]"` recalibration action.
3. **Multi-leg trip & reliable alarms:** Promote planned routes into an **Active Trip** that alerts 1 stop before *each* interchange and 1 stop before the final stop, paired with Web Notifications, WakeLock-drop warning, audio beep, and vibration.
4. **Fast mobile UX & true schematic map:** Replace `<datalist>` with an instant searchable station picker; support **Fast vs. Slow** suburban routing on Western and Central lines; replace raw lat/lng plotting with an **octilinear (45°/90°) schematic SVG map** that separates overlapping corridors and draws the active route; add 1-tap **Home ↔ Work** pinned commute; add a **"BUY TICKET → MUMBAI ONE"** handoff action.
5. **True offline PWA + clean engineering pipeline:** Self-host fonts (`Anton` + `IBM Plex Mono`), fix `sw.js` stale-HTML caching via Vite build-hashed precaching, migrate to Vite + TypeScript with automated tests, and connect local Git → GitHub (`vrsn001/stn-mumbai`) → Vercel (`stn-mumbai.vercel.app`).

### Non-Goals (Deferred to v2)
- In-app QR ticketing, payments, or login (delegated to Mumbai One).
- BEST bus network stops.
- Devanagari (Marathi/Hindi) dual-script station labels (keep English billboard type crisp in v1.5; add dual-script toggle in v2).
- Exact station-by-station fare tables and live first/last train timetables.

### Anti-Goals
- No UI framework bloat (no React, Vue, Tailwind, or map tile libraries like Leaflet/Mapbox).
- No rounded corners, drop shadows, gradients, SaaS chrome, or onboarding/marketing splash screens.
- No silent data guesses: every coordinate keeps its source tag (`datameet` | `osm` | `approx`), and every estimated position clearly displays `ESTIMATED`.

---

## 3. Approaches Considered & Decisions Made

*(Note: The user delegated architectural and workflow decisions with "Okay, you are the boss... Use every skill that you have." Choices below marked **[Our call]** were made by us on their behalf and remain open for adjustment.)*

| Decision | Options Considered | Selected Choice & Rationale |
|---|---|---|
| **Codebase Architecture** | **A:** Modular Vanilla ES Modules + `stations.json` (zero build step)<br>**B:** Vite + TypeScript + Plain DOM/SVG PWA | **[Our call] Approach B (Vite + TypeScript + Plain DOM/SVG).** Gives strict typing across the GPS/dead-reckoning/multi-leg state machine, Vitest unit tests, automated OSM coordinate verification, and automatic hashed service-worker precaching (preventing `stn-v1` stale cache bugs), while keeping runtime zero-framework and under ~300 KB. Matches `portfolio-react` Vite → Vercel pattern. |
| **Git & Deployment** | Delete/recreate Vercel project vs. keep `stn-mumbai.vercel.app`; Public vs. Private GitHub repo | **[Our call] Keep `stn-mumbai.vercel.app` (`prj_SRQH6czMUrlXaXaaRAPUEYW2lhpx`) on `laksh-rohillas-projects`; create Public repo `vrsn001/stn-mumbai` and link to Vercel.** Public repo enables community station-coordinate fix PRs/issues via the in-app "Copy fix report" flow. *(Can be flipped to Private if preferred before pushing.)* |
| **v1.5 Scope Boundary** | Include Marathi/Hindi + fares now vs. focus on daily commute reliability | **[Our call] Daily Commute Ready (v1.5), holding Marathi/Hindi labels & fares for v2.** Avoids crowding 120px billboard station names while landing accurate coordinates, underground dead-reckoning, multi-leg alarms, fast trains, schematic map, and Home ↔ Work pins first. |

---

## 4. Brutalist Signal-Box Design System (Impeccable Contract)

### Visual World & Tokens
- **Creative North Star:** *"The Signal Box"* — Mumbai railway departure indicator board meets pocket industrial instrument.
- **Themes:**
  - **Light (Default — "Signal Paper"):** `--bg: #f1efe8`, `--surface-2: #e5e2d8`, `--ink: #0b0b0b`, `--mut: #5b5a55`. Default is **explicitly Light** (honoring the user's "black on off-white" brief) rather than letting OS dark mode override silently.
  - **Dark ("Night Coach"):** `--bg: #0b0b0b`, `--surface-2: #161614`, `--ink: #f1efe8`, `--mut: #a3a199`.
  - Persisted via `stn.theme` (`'light' | 'dark' | 'auto'`), toggled from a single header button (`[DAY]` / `[NIGHT]`).
- **Semantic & Line Colors (Only Color Allowed):**
  - `--hi: #ffd400` (focus outline `4px`, active station marker, flashing alarm ground)
  - `--ok: #00c853` (GPS live dot)
  - `--warn: #ff9100` (underground / estimated dot & banner)
  - `--err: #ec1c24` (GPS blocked / error / suspended line)
  - **Line Colors:** L1 `#1f5cff`, L2A `#ffd400`, L2B `#e0a100`, L3 `#00b2b8`, L7 `#ec1c24`, L9 `#a1122f`, NM1 `#ff2e93`, L4 (upcoming) `#2e7d32`, MONO `#7d7d7d`, WR `#ff6a00`, CR/CRK/CRX `#0b8a3e`, HR/HRW `#6b2bd9`, THR/THR2 `#8a5a00`, UR `#3d6e8f`.
  - Contrast rule: foreground text over any line color is dynamically chosen via perceptual luminance `lum(hex) > 0.6 ? '#0b0b0b' : '#ffffff'`.
- **Typography (Self-Hosted Offline via `@fontsource`):**
  - **Display (`Anton`, 400):** Reserved strictly for the brand mark (`STN.`), billboard current-station name (`clamp(44px, 13vw, 108px)`), metric numbers (`NEXT`, `TO NEXT`, `SPEED`, route summary stats), and view `<h1>`/`<h2>` titles.
  - **UI / Controls / Data (`IBM Plex Mono`, 400/600/700):** All buttons, inputs, tabs, chips, station rows, status bars, and tabular numeric metrics (`font-variant-numeric: tabular-nums`). *(Impeccable Operate rule: never use display fonts for clickable labels or dense lists.)*
- **Geometry, Spacing & Motion:**
  - `border-radius: 0` globally; `3px solid var(--ink)` hard structural dividers; `0px` box-shadows; active button press uses `transform: translate(2px, 2px)`.
  - Minimum touch target height: `46px` (header/buttons/rows), `64px` (bottom tab bar), `18px` left line-color bar on hero & route legs.
  - Motion is strictly state-driven: `150ms` sheet/panel transitions, `1s steps(2)` live position pulse, `0.5s steps(2)` alarm flash; fully disabled under `prefers-reduced-motion: reduce`.

### Screen-by-Screen Interaction Architecture

1. **Sticky Header**
   - Left: `STN.` wordmark.
   - Center: Live status pill (`● GPS LIVE` / `● ESTIMATED` / `● MANUAL` / `● GPS OFF`).
   - Right: Compact `NIGHT`/`DAY` toggle button + `TICKET` button (opens Mumbai One handoff).

2. **Tab 1 — `HERE` (Live Rider View)**
   - **Status Strip:** Full-width line-colored bar showing `AT STATION` / `BETWEEN` / `ESTIMATED · NO GPS` / `OFF NETWORK` + active line code + accuracy (`±12 m` or `38s NO GPS`).
   - **Corridor Override Row (Conditional):** Whenever `locate()` detects an ambiguous parallel corridor (within 150 m score of another line) OR user is in `manual` / `estimated` mode, render compact inline chips right below the status bar: e.g. `[ON L7 INSTEAD?]` and `[⇄ REVERSE DIR]` (`TOWARDS CUFFE PARADE` / `TOWARDS AAREY JVLR`).
   - **Hero:** Billboard current station (or `Station A / Station B`), line chips, and if estimating underground: a 1-tap `[SNAP: AT <NEXT STATION>]` recalibration button.
   - **Metric Grid (3 columns):** `NEXT` | `TO NEXT` | `SPEED` (shows `EST.` badge when estimated).
   - **Line Strip:** Horizontal snap-scroll track with active station highlighted; tapping any node opens the Station Sheet.
   - **Action Bar (3 columns):**
     - Column 1: `START GPS` / `STOP GPS` (toggles `gpsActive` browser `watchPosition` independently of manual estimation).
     - Column 2: `SCREEN ON` (WakeLock toggle; displays inline warning banner if OS releases WakeLock on tab switch).
     - Column 3: When not estimating manually: `DEMO RIDE`. When `estimating === true` (manual or GPS-lost dead-reckoning): `PAUSE EST.` / `RESUME` (and if `mode === 'manual'`, a compact `[USE LIVE GPS]` chip appears if `gpsActive` is off or suppressed).
   - **Active Trip / Stop Alarm Bar:**
     - When an `ActiveTrip` is running: shows `LEG 1 OF 2 · ALIGHT AT MAROL NAKA` (or `FINAL STOP · CUFFE PARADE`), live `N STOPS LEFT`, `[NEXT LEG]` / `[CLEAR]`.
     - When single-stop alarm is set: shows target station, stops remaining (or distance if off-line), `[CLEAR]`.
   - **Pinned Commute Strip:** If `Home` and `Work` stations are saved in `localStorage`, show 1-tap `[→ WORK]` and `[→ HOME]` buttons that immediately compute the route and arm the Active Trip.
   - **Nearby (6 stations):** Updates continuously from real GPS *or* interpolated estimated coordinates (`#nbFrom` displays `FROM GPS` vs `FROM EST. POSITION`), showing line bar, chips, distance, and walking minutes.

3. **Tab 2 — `ROUTE` (Offline Planner)**
   - **Instant Station Picker Overlay:** Tapping `From` or `To` opens a full-height fixed sheet (`position: fixed; inset: 0`, avoiding clipping) with autofocused search input, `[ME]`, `[HOME]`, `[WORK]` quick chips, and instant filtered list showing station name + line chips (`Dadar · W / C / 3`). Includes `[SWAP ⇅]` button.
   - **Train Speed Toggle:** `[ALL / FAST]` vs `[SLOW ONLY]` toggle for suburban rail (`WR`, `CR`, `CRK`, `CRX`).
   - **Results:**
     - 3-cell summary (`TIME ≈`, `STOPS`, `CHANGES`).
     - Leg cards with line color stripe, `FAST` / `SLOW` / `METRO` badge, boarding direction (`towards Virar`), stop count + expandable stop list, and walking transfer cards (`Walk ~3 min · FOB to Prabhadevi`).
     - Action bar: **`START TRIP ALARM`** (arms leg-by-leg interchange + destination alerts and switches to `HERE`), **`SHOW ON MAP`** (highlights route on `MAP`), and **`BUY TICKET → MUMBAI ONE`**.

4. **Tab 3 — `MAP` (Octilinear Schematic SVG)**
   - Renders stations and lines using precomputed **octilinear schematic `(mx, my)` coordinates** (45°/90° metro diagram geometry) rather than raw lat/lng, eliminating stacked overlaps at Dadar, CSMT, Churchgate, Andheri, Kurla, and separating parallel `WR` + `HRW` and `CR` + `HR` tracks.
   - Zoom/pan/pinch + `+` / `−` / `◎ ME` controls + line legend chips (tapping a line chip toggles highlighting/filtering that line).
   - **Active Route Overlay:** When a route is planned or an `ActiveTrip` is active, non-route lines dim to 25% opacity while route legs + transfer dashed connectors render full-width with origin/interchange/destination markers.
   - **Live Rider Marker (`meDot`):** Positioned via piecewise linear interpolation along the active line's schematic segments during both GPS tracking and underground estimation (falls back to nearest schematic anchor when off-network).
   - **Smart Label Visibility:** Major interchanges/terminals always visible; intermediate station names appear above zoom threshold with alternating left/right/top/bottom label anchor hints (`lp`) per station so labels never collide.

5. **Tab 4 — `LINES` & Station Sheet**
   - Grouped line accordion with explicit status badges (`PHASE 1 ONLY`, `UPCOMING · TRIALS` for Line 4, `SUSPENDED` for Monorail).
   - Optional toggles at top/bottom of Lines tab: `[SHOW UPCOMING (LINE 4)]` and `[INCLUDE SUSPENDED (MONORAIL)]` (persisted in `localStorage`, defaulting to `false` for routing/GPS snapping).
   - Station Sheet (fixed modal/dialog): Station name, line chips, coordinate verification status (`OSM VERIFIED` / `DATAMEET` / `APPROX`), and action grid:
     - `I'M HERE` — clicking opens a compact inline 3-way sub-choice right inside the sheet (no second modal): **`[PIN STATIC]`** (marks station with `dir = 0`, `estimating = false` so `Nearby` and `"Me"` stay pinned), **`[→ TOWARDS <END>]`** (sets `dir = +1`, `estimating = true`), or **`[← TOWARDS <START>]`** (sets `dir = -1`, `estimating = true`). Terminal stations show only `PIN STATIC` + the single valid outbound direction.
     - `ALARM HERE`, `ROUTE FROM`, `ROUTE TO`, `SET HOME / WORK`, `WALK IN MAPS` (Google/Apple Maps link to exact station lat/lng), plus `COPY FIX REPORT` (for reporting wrong coordinates).

6. **Mumbai One Ticket Handoff (`src/ui/ticket.ts`)**
   - Opens a focused brutalist modal showing the active/planned `From → To` route (with a 1-tap `COPY ROUTE` button) and direct launch button `OPEN MUMBAI ONE` (Android Google Play package / iOS App Store `id6478221525` / MMRDA fallback URL — builder verifies exact official Android Play Store ID before shipping) with clear copy explaining that official QR tickets are purchased in Mumbai One.

---

## 5. Data & OSM Verification Architecture (`data/` & `scripts/`)

### Normalized Data Format (`src/data/network.json`)
```ts
export type VerifySource = 'datameet' | 'osm' | 'approx';
export type LineStatus = 'live' | 'partial' | 'upcoming' | 'suspended';

export interface Station {
  id: string;
  name: string;
  lat: number;
  lng: number;
  verified: VerifySource;
  mx: number; // schematic X coordinate
  my: number; // schematic Y coordinate
  lp?: 'r' | 'l' | 't' | 'b'; // schematic label anchor
}

export interface LineDef {
  id: string;
  code: string;
  family: string;
  name: string;
  color: string;
  kind: 'metro' | 'rail' | 'mono';
  avgSpeedKmh: number;
  fastSpeedKmh?: number;
  fastStops?: string[]; // ordered subset of station IDs served by Fast locals
  underground: boolean;
  status: LineStatus;
  statusNote?: string;
  stations: string[];
}

export interface Transfer {
  from: string;
  to: string;
  walkMin: number;
  note?: string;
}
```

### Verification & Network Update Pipeline
1. **Extract baseline:** Export the existing 222 stations, 17 lines, and 21 transfers from current [index.html](file:///C:/Users/HP/Projects/STN-Mumbai/index.html) into structured `src/data/network.json`.
2. **OSM Overpass Script (`scripts/verify-osm.mjs`):**
   - Queries Overpass API (`Accept: application/json`, proper `User-Agent`, retry/mirror fallback) for Mumbai / Navi Mumbai Metro (`L1`, `L2A`, `L2B`, `L3`, `L7`, `L9`, `NM1`, `L4`), Monorail, and Harbour/Trans-Harbour/Uran/South-Western railway stations.
   - Matches stations cleanly by normalized name + proximity sanity threshold (`< 2.5 km` from baseline coordinate, inside MMR bbox `18.85–20.05 N`, `72.70–73.55 E`) so bad fuzzy matches never corrupt valid stations.
   - Upgrades matched stations from `approx` to `osm` and outputs a verification diff report (how many updated, how many remaining `approx` needing manual review).
3. **Network Corrections & Additions:**
   - **Line 2B:** Verify and include Chembur extension (`Deshbhakt N.G. Acharya Udyan` / Chembur Naka alongside Diamond Garden–Mandale) and confirm its transfer to `r_chembur`.
   - **Line 9:** Confirm Phase 1 (`Dahisar East` – `Kashigaon`) coordinates and mark `status: 'partial'`.
   - **Line 4 (Green Line):** Add Phase 1 stations (`Cadbury Junction` – `Gaimukh`) with `status: 'upcoming'`, `statusNote: 'Trial runs · awaiting CMRS'`.
   - **Monorail:** Update `status: 'suspended'`, `statusNote: 'Service temporarily suspended pending safety clearance'`.
   - **Missing Transfers (`D.W`):** Add `r_parel ↔ r_prabhadevi` (`3 min` FOB), `r_kingscircle ↔ r_matunga` / `r_matungaroad` (`6 min`), and verify `n1_utsavchowk` / `n1_belapurterminal` links to Harbour line (`r_kharghar`, `r_belapur`).
   - **Fast Local Stop Lists:** Encode standard Western Railway (`Churchgate`, `Mumbai Central`, `Dadar`, `Bandra`, `Andheri`, `Borivali`, `Bhayandar`, `Vasai Road`, `Virar`, plus beyond-Virar stops) and Central Railway (`CSMT`, `Byculla`, `Dadar`, `Kurla`, `Ghatkopar`, `Mulund`, `Thane`, `Dombivli`, `Kalyan`, plus Karjat/Kasara branches) fast-halt patterns. *(Note: Fast locals also have minor peak/non-peak variations at Jogeshwari/Vikhroli/Bhandup; document clearly in UI as "Standard Fast" estimate.)*
4. **Schematic Layout Generator/Validator (`scripts/validate-network.mjs`):**
   - Generates/validates `(mx, my)` schematic coordinates on a clean integer grid so all 17+ lines run at 0°/45°/90°, parallel tracks have >=18 schematic units of separation, and no two stations share the same `(mx, my)`.

---

## 6. Tracking, Underground & Multi-Leg Trip Engine (`src/core/`)

### Modules
- `src/core/geo.ts`: `hav()`, planar `xy()` projection around Mumbai center (`19.07, 72.88`), segment point projection.
- `src/core/locate.ts`:
  - `locate(lat, lng, acc, state, options)` -> `{ state: 'at' | 'between' | 'off', line, stationId?, fromId?, toId?, t, distM, nearby[], ambiguousLine? }`.
  - Excludes `upcoming` and `suspended` lines unless user opted in.
  - Sticky corridor hysteresis (`-160 m` current line, `-120 m` same family) prevents jitter; records `ambiguousLine` whenever a different-family line scores within `150 m` of the winning line.
- `src/core/tracker.ts`:
  - **[Our call] Explicit decoupled state flags:** Keep `gpsActive: boolean` (whether `navigator.geolocation.watchPosition` is running), `mode: 'gps' | 'manual' | 'demo' | null`, `estimating: boolean` (whether the 5s dead-reckoning ticker advances position), `lockedLine: string | null` (set by manual `"I'm here"` or `[ON <LINE> INSTEAD?]`), and `consecutiveGoodGps: number`.
  - Pure state transitions:
    1. `setManualPosition(stationId, lineId, dir: -1 | 0 | 1)`: sets `mode = 'manual'`, `lockedLine = lineId`, `dir`, and `estimating = (dir !== 0)`. **Does not require `gpsActive === true`** — so an Aqua Line 3 rider (or any rider with GPS off/blocked/denied) who taps `"I'm here"` + a direction immediately begins dead-reckoning (`estimating = true`) on any line, while choosing `PIN STATIC` (`dir = 0`) keeps the position stationary (`estimating = false`).
    2. `tickDeadReckoning(nowMs)`: runs every 5s whenever `estimating === true && line !== null && dir !== 0` (activated either directly by `setManualPosition(..., dir != 0)` **or** automatically when `gpsActive === true && mode === 'gps' && line !== null && dir !== 0 && nowMs - lastFixTime >= 20_000`). Uses `line.avgSpeedKmh * 0.8` (dwell-adjusted) to advance `t`, clamps to `[0, totalLength]`, computes continuous interpolated `(lat, lng)` along the active segment so `Nearby` and `Map` (`meDot`) update live, and sets `est: true`.
    3. `onGpsFix(fix)` **Coarse-fix & underground reclaim gate:**
       - If `mode === 'manual'` on an underground line (`LN[line].underground === true`) or while `lockedLine !== null`, ignore coarse cell/Wi-Fi fixes (`fix.acc > 65` m) so noisy 200–800 m underground/urban fixes never snap a Line 3 rider onto surface `WR`/`CR` or zero out `dir`.
       - Require **2 consecutive** high-accuracy fixes (`fix.acc <= 65` m) to reclaim control from `mode === 'manual'` back to `mode = 'gps'` (and clear `lockedLine`), or let the rider tap `[USE LIVE GPS]` anytime to reclaim immediately.
       - If GPS failed/stopped (`stopGPS()`), `gpsActive` becomes `false`, **leaving manual `estimating` intact**.
    4. `switchLine(lineId)`, `flipDirection()`, `toggleEstimating()`, and `snapToStation(stationId)` (resets `t` to that station's exact `cum` distance and `lastFixTime = nowMs` with zero drift).
- `src/core/router.ts`:
  - Time-weighted Dijkstra graph builder supporting `trainSpeed: 'fast' | 'slow'`.
  - When `'fast'` is enabled, adds `fast` edges connecting consecutive `fastStops` on WR/CR/CRK/CRX at `fastSpeedKmh` (52 km/h) with 0.4 min dwell per fast halt, alongside normal all-stop edges (`avgSpeedKmh`) so the planner mixes fast trains + metro/slow feeders automatically (e.g., Andheri → Dadar Fast → Aqua Line, or Virar → Andheri Fast → Line 1).
- `src/core/trip.ts` & `src/core/alarm.ts`:
  - `ActiveTrip`: holds `legs[]`, `activeLegIndex`, `alertedLegs[]`.
  - Computes next target for the current ride leg (`leg.to`). Fires **1 stop before `leg.to`** (or immediately if already at `leg.to - 1` or `leg.to`), showing `CHANGE AT <STATION>` for intermediate legs or `FINAL STOP · <STATION>` for the last leg.
  - Dismissing an intermediate alarm advances `activeLegIndex` to the next ride leg (or prompts `"Walk to [Next Line]"`).
  - Fires screen flash (`#ffd400`/`#0b0b0b`), WebAudio 880 Hz square pulse, `navigator.vibrate`, and `new Notification(...)` (if permission granted).
  - Subscribes to `document.visibilitychange` and `wakeLock.addEventListener('release')` to show a prominent `"SCREEN UNLOCKED / BACKGROUNDED — KEEP TAB OPEN FOR ALARM"` warning if the lock drops.

---

## 7. PWA, Offline Bundle & Caching (`vite.config.ts` & `sw.ts`)

- **Build Tooling:** `vite` + `typescript` + `vitest` + `vite-plugin-pwa`.
- **Fonts:** `@fontsource/anton` + `@fontsource/ibm-plex-mono` imported in `src/main.ts` (`latin` `.woff2` subsets only), removing external `fonts.googleapis.com` links so cold offline loads look identical to online loads.
- **Service Worker (`vite-plugin-pwa`):**
  - `registerType: 'prompt'` (or immediate `skipWaiting` + non-blocking `"NEW DATA AVAILABLE · RELOAD"` toast when a new deployment lands, avoiding breaking an active ride mid-session!).
  - Precaches all Vite-built JS/CSS/font/manifest/icon/HTML assets with content-hashed revisions; clean navigation fallback to `index.html` ONLY for navigation requests (`navigateFallback: '/index.html'`), fixing the v1 bug where failed asset requests returned HTML.
- **Metadata cleanup:** Remove `<meta name="claude:search" ...>` from `index.html`; keep `<link rel="manifest">`, `theme-color`, and icons.

---

## 8. Git, GitHub & Vercel Pipeline Setup

1. **Local Git Initialization (`C:\Users\HP\Projects\STN-Mumbai`):**
   - `git init -b main`
   - Create `.gitignore` (`node_modules/`, `dist/`, `.vercel/`, `.impeccable/mocks/`, `.impeccable/review/`, `coverage/`, `.DS_Store`).
   - Preserve baseline v1 in an initial commit before building v1.5 so history is clean and inspectable.
2. **GitHub Repository (`vrsn001/stn-mumbai`):**
   - Create Public repository `vrsn001/stn-mumbai` (requires either `gh auth login` or user creating empty repo in GitHub UI once; push via stored `vrsn001` credentials).
3. **Vercel Integration (`prj_SRQH6czMUrlXaXaaRAPUEYW2lhpx`):**
   - Update project settings via Vercel MCP / CLI (`framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`).
   - Link local folder via `vercel link --repo --scope laksh-rohillas-projects`.
   - Connect GitHub repository `vrsn001/stn-mumbai` to the existing `stn-mumbai` Vercel project (in Vercel Dashboard → Project Settings → Git, or via CLI/API) so every push to `main` builds and deploys to `https://stn-mumbai.vercel.app`, and feature branches get preview deployments.
   - *(Note: `ssoProtection` on `stn-mumbai` is currently `all_except_custom_domains`, meaning `stn-mumbai.vercel.app` is publicly accessible while preview URLs require Vercel login unless changed to `null` or `preview` if sharing preview links on mobile without login.)*

---

## 9. Verification Plan

1. **Automated Unit & Integrity Tests (`vitest`):**
   - `network.test.ts`: Zero orphan station IDs in lines/transfers/fastStops; all coordinates inside Mumbai MMR bounding box; consecutive station spacing `< 15 km`; every station has unique schematic `(mx, my)`.
   - `locate.test.ts`: Station snap vs. corridor interpolation; parallel corridor sticky hysteresis & ambiguity detection; `upcoming` / `suspended` filtering.
   - `tracker.test.ts`:
     - Underground/manual dead-reckoning starting with `gpsActive === false` when `setManualPosition(id, line, dir !== 0)` is called on any line (`L3` underground or surface line).
     - `PIN STATIC` (`dir === 0`) keeps `estimating === false` and does not advance on `tickDeadReckoning`.
     - `gpsActive === true` auto-enters dead-reckoning after `>= 20_000` ms without a fix, and `stopGPS()` does not cancel manual `estimating`.
     - Coarse-fix reclaim gate: `acc > 65` m fixes ignored while `mode === 'manual'` with `lockedLine` / `underground`, and 2 consecutive `acc <= 65` m fixes cleanly reclaim `mode = 'gps'`.
     - Continuous `Nearby` coordinate updates during estimation + `snapToStation` recalibration.
   - `router-trip.test.ts`: Fast vs. Slow route time savings; Parel ↔ Prabhadevi transfer; multi-leg interchange alert firing 1 stop early and advancing to next leg; final destination alert.
2. **Production Build & Browser Inspection (Impeccable Finish Gate):**
   - Run `npm run build` and inspect bundle size (target <= 350 KB total precache including self-hosted `.woff2` fonts).
   - Serve `dist/` locally and capture screenshots at desktop (`1280x800`) and mobile (`390x844`, plus light & dark themes) across:
     - `Here` (GPS live, underground `ESTIMATED`, flashing alarm overlay)
     - `Route` (station search overlay + Fast/Slow results)
     - `Map` (full network schematic + zoomed active route)
     - `Lines` + Station Sheet
   - Run Impeccable detector (`impeccable detect --json`) + `impeccable-finish-reviewer` + `impeccable-documenter` (generating `PRODUCT.md`, `DESIGN.md`, and `.impeccable/design.json`).

---

## 10. Open Items Left for the Builder / Implementation Plan

- Verify the exact Google Play Store package ID for **Mumbai One** before wiring `src/ui/ticket.ts` (`com.mmrda` vs. current official package ID on Google Play).
- Confirm during `scripts/verify-osm.mjs` run which of the 144 approximate stations match cleanly via Overpass API and manually inspect any unmatched Harbour/Line 2B/Line 9 coordinates.
- Hand-tune dense hub schematic offsets (`Dadar`, `CSMT`, `Churchgate`, `Andheri`, `Kurla`, `Thane`) after the schematic generator runs so zero station labels overlap at mobile zoom levels.
