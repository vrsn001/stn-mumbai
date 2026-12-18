---
name: STN. Mumbai
description: Brutalist signal-box transit instrument for riders in motion: black ink on signal paper, hard rules, official line colors as the only hue.
colors:
  signal-paper: "#f1efe8"
  signal-paper-deep: "#e5e2d8"
  ink: "#0b0b0b"
  pencil: "#5b5a55"
  night-coach: "#0b0b0b"
  night-coach-raised: "#161614"
  night-ink: "#f1efe8"
  night-pencil: "#a3a199"
  highlight: "#ffd400"
  live-green: "#00c853"
  estimate-orange: "#ff9100"
  alert-red: "#f2262e"
  line-blue-1: "#1f5cff"
  line-yellow-2a: "#ffd400"
  line-amber-2b: "#e0a100"
  line-aqua-3: "#00b2b8"
  line-green-4: "#2e7d32"
  line-red-7: "#f2262e"
  line-maroon-9: "#a1122f"
  line-pink-nm1: "#ff2e93"
  line-grey-mono: "#7d7d7d"
  line-orange-western: "#ff6a00"
  line-green-central: "#08823a"
  line-violet-harbour: "#6b2bd9"
  line-brown-trans-harbour: "#8a5a00"
  line-slate-uran: "#3d6e8f"
typography:
  display:
    fontFamily: "Anton, sans-serif"
    fontSize: "clamp(44px, 13vw, 108px)"
    fontWeight: 400
    lineHeight: 0.95
    letterSpacing: "0.01em"
  metric:
    fontFamily: "Anton, sans-serif"
    fontSize: "clamp(22px, 6vw, 40px)"
    fontWeight: 400
    lineHeight: 1.05
  title:
    fontFamily: "Anton, sans-serif"
    fontSize: "44px"
    fontWeight: 400
    lineHeight: 0.95
  body:
    fontFamily: "IBM Plex Mono, ui-monospace, Menlo, monospace"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "IBM Plex Mono, ui-monospace, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 700
    letterSpacing: "0.03em"
rounded:
  none: "0px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "14px"
  lg: "18px"
components:
  button:
    backgroundColor: "{colors.signal-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "10px 14px"
    height: "46px"
  button-inverse:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.signal-paper}"
    rounded: "{rounded.none}"
    padding: "10px 14px"
    height: "46px"
  input:
    backgroundColor: "{colors.signal-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "10px 12px"
    height: "46px"
  tab:
    backgroundColor: "{colors.signal-paper}"
    textColor: "{colors.ink}"
    height: "64px"
  tab-active:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.signal-paper}"
  chip:
    backgroundColor: "{colors.signal-paper-deep}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "2px 6px"
---

# Design System: STN. Mumbai

## Overview

**Creative North Star: "The Signal Box"**

A Mumbai departure indicator board turned into a pocket instrument. The rider is standing in a packed coach, one hand on a rail, glancing at the phone in harsh sun or in a dim tunnel. Everything on screen is built to be read in under a second: hard black rules, one billboard station name, tabular numbers, and nothing that does not carry state.

Density is high but never fussy. The system is flat, boxy and rectangular. Depth comes from 3px ink rules and ink/paper inversion, not shadows. Colour is rationed: neutrals are paper and ink, and hue appears only as an official transit line colour or as a semantic state (live, estimated, alert, attention).

It explicitly rejects SaaS chrome: no rounded corners, drop shadows, gradients, onboarding splash screens or decorative illustration. The cream "Signal Paper" ground is a pinned brief (black ink on off-white for outdoor legibility), not a default.

**Key Characteristics:**
- Zero radius, zero shadow, 3px structural rules.
- Two typefaces with strict jobs: Anton for the board, IBM Plex Mono for everything operable.
- Line colours are data; they never decorate.
- Light is the default theme; Night Coach is an explicit toggle, never an OS surprise.
- Estimated or unverified information is always labelled as such.

## Colors

Two neutral worlds (paper and ink) plus a small semantic set. All other hue belongs to transit lines.

### Primary
- **Ink** (#0b0b0b): text, borders, inverted buttons, active tab. In Night Coach it becomes the ground.
- **Signal Paper** (#f1efe8): the Daylight ground and button face. Warm, matte, readable in sun.

### Secondary
- **Highlight Yellow** (#ffd400): Night Coach focus ring, active-station marker, and the flashing alarm ground. In Daylight the focus ring is Ink (#0b0b0b); both rings swap on inverse surfaces so every ring stays at least 3:1 against the adjacent surface.

### Tertiary
- **Live Green** (#00c853): GPS-live dot.
- **Estimate Orange** (#ff9100): underground / dead-reckoned position bar and wake-lock warning.
- **Alert Red** (#f2262e): GPS error and suspended-line badge. Pair with ink text (never white; white is 4.1:1).

### Neutral
- **Signal Paper Deep** (#e5e2d8): raised surfaces, summary rows, chip face.
- **Pencil** (#5b5a55): secondary labels on paper.
- **Night Coach** (#0b0b0b), **Night Raised** (#161614), **Night Ink** (#f1efe8), **Night Pencil** (#a3a199): the dark theme mirror.
- **Fixed semantic tokens:** bright semantic grounds (Highlight Yellow, Estimate Orange, Alert Red, toast, alarm) always pair with fixed ink (#0b0b0b) text and fixed paper (#f1efe8) on inverse controls, so Night Coach never flips dark text light on a bright ground. Print uses fixed white paper and ink.

### Transit lines (data colours)
Line 1 #1f5cff, 2A #ffd400, 2B #e0a100, 3 #00b2b8, 4 #2e7d32, 7 #f2262e, 9 #a1122f, NM1 #ff2e93, Monorail #7d7d7d, Western #ff6a00, Central #08823a, Harbour #6b2bd9, Trans-Harbour #8a5a00, Uran #3d6e8f. Foreground over any line colour is whichever of ink or white has the higher WCAG contrast (`lumContrast`).

### Named Rules
**The Only Hue Rule.** Colour means a line or a state. If it is neither, it is paper or ink.
**The Honest Estimate Rule.** Anything not from a live fix is orange and says ESTIMATED.

## Typography

**Display Font:** Anton (self-hosted, 400)
**Body / Label / Data Font:** IBM Plex Mono (self-hosted, 400 / 600 / 700)

**Character:** Anton is the departure board: tall, condensed, shouting one fact. Plex Mono carries every control and number with tabular alignment, so changing digits never jitter.

### Hierarchy
- **Display** (Anton 400, clamp(38px, 11.5vw, 104px), 0.95): the current station name only.
- **Metric** (Anton 400, clamp(20px, 5.4vw, 40px), 1.05): NEXT / DISTANCE / SPEED and route summary values.
- **Title** (Anton 400, 44px, 0.95): view titles (ROUTE) and section headings.
- **Sheet / Alarm Display** (Anton 400, clamp(34px, 9.5vw, 64px) / clamp(44px, 16vw, 144px), 0.95): station sheet and alarm overlay names.
- **Headings** (Anton 400, 22-28px, 0.95-1.05): subheads, section headings and empty-state titles.
- **UI / Body** (Plex Mono 400, 14-16px, 1.45): rows, notes, descriptions and inputs.
- **Label / Micro** (Plex Mono 700, 11-13px, +0.03em, uppercase): captions above values, buttons, chips, tabs.
- **Token ramp:** `--fs-micro` 11, `--fs-label` 12, `--fs-meta` 13, `--fs-ui` 14, `--fs-body` 15, `--fs-input` 16, `--fs-code` 18, `--fs-control` 20, `--fs-subhead` 22, `--fs-heading` 24, `--fs-section` 28, `--fs-title` 44, plus the display clamps above. All CSS font sizes use these tokens.

### Named Rules
**The Board-Only Rule.** Anton is for reading, never for tapping. Buttons, inputs, tabs and dense lists are always Plex Mono.

## Layout

Single column on mobile, one hand, thumb at the bottom. A sticky header (48px) sits over four views (HERE, ROUTE, MAP, LINES) switched by a fixed 64px bottom tab bar with hash routing. Rows are full-bleed bands separated by 3px rules, with 14px side padding and 10-18px vertical rhythm. Metric cells sit in a three-column grid. Minimum touch target is 46px everywhere, 64px for tabs. The map box fits the viewport minus header and tabs and reserves space for controls and legend; stations accept a 24px tap radius and labels declutter around controls and legend.

On laptops and desktops (≥1024px) the bottom tabs become a fixed 220px left navigation rail; text views are framed at max-width 1160px and centred in the remaining area (3px side borders at ≥1384px). HERE splits into two equal-height panels below the board (main operations left, NEARBY open by default on the right). ROUTE becomes a master-detail split: a sticky 380px form beside live results, with an empty state centred in the results pane. MAP goes full-bleed in the viewport beside the rail.

## Elevation & Depth

Flat by definition: no box-shadow anywhere. Hierarchy is made with 3px rules, ink/paper inversion (active tab, primary button, current station) and a 2px secondary rule inside components. Modal sheets are separated by a 60% black scrim and the same hard border. Pressed buttons move 2px down and right.

### Named Rules
**The Zero Shadow Rule.** If something needs to stand out, invert it or box it. Never blur it.

## Shapes

Right angles only: `border-radius: 0` is set globally. Structural dividers are 3px solid ink, internal dividers 2px. Line identity is a solid colour bar (18px on hero and route legs, 64px swatch on the Lines list); walking transfers are a dashed bar. Map stations are small ink-ringed circles, hubs larger; transfers are dotted connectors.

## Components

### Buttons
- **Shape:** square, 3px ink border, min-height 46px, 10px 14px padding, uppercase Plex Mono 700.
- **Default:** paper face, ink text; hover shifts to Signal Paper Deep.
- **Inverse (primary):** ink face, paper text (START GPS, START TRIP ALARM, CLOSE).
- **Press / Focus:** 2px translate on press; 4px theme-aware focus outline (Ink on Daylight paper, Highlight Yellow in Night Coach; inverted on inverse surfaces) with a 2px offset or a 6px inset offset on ruled grids, always ≥3:1 against the adjacent surface.
- **Disabled:** 45% opacity.

### Chips
- **Line chip:** line colour fill with contrast-chosen ink, 2px border, 12px uppercase; deduplicated by line family (Dadar shows W / C / 3).
- **Status badge:** 2px border; UPCOMING in orange, SUSPENDED in alert red, PHASE 1 ONLY in yellow, all with ink text.

### Inputs / Fields
- **Style:** paper face, 3px ink border, 16px text (prevents iOS zoom), 46px min height, no radius.
- **Station picker:** full-screen fixed overlay with a PICK FROM / PICK TO context strip, autofocused search, ME / HOME / WORK quick chips, filtered rows (name + line chips; the current station is marked `aria-selected` with an inverted SELECTED badge and raised face) and focus returning to the trigger on choose. No datalist.

### Navigation
- **Tab bar:** fixed bottom, four equal cells, 64px, 3px rules between; active tab is inverted.
- **Header:** STN. wordmark on ink, GPS status pill, NIGHT/DAY toggle, TICKET button.

### Station Sheet
Full-height anchored modal dialog (bottom-anchored on phones, centred on larger screens): station name in Anton over a line-colour bar, verification badge (OSM VERIFIED / DATAMEET / COORDS APPROXIMATE), two-column action grid. I'M HERE expands an inline 3-way choice (PIN STATIC / towards each terminus) with `aria-expanded` / `aria-controls`, no second modal, inserting the direction group before the action grid and moving focus to its first button. Switching lines keeps focus on the selected line.

### Lines list
Column of line rows with a 64px line-colour swatch, name, and station count (`aria-label` "N stations"). Each line header is a button with `aria-expanded` / `aria-controls`; focus is restored to the same control across re-renders, and expanded lists flow into 2-3 columns on wider screens.

### Route empty states
Centred kicker, Anton title, and short Plex Mono copy explain how to pick FROM/TO, why the stations match, or how to enable a line. Byline and route actions stay in 2 columns on phones, 4 on tablets and wide desktops, collapsing to 1 below 360px; ticket action reads BUY IN MUMBAI ONE.

### Route legs
Rows with an 18px line-colour bar, route name, service badge (FAST / SLOW / METRO), direction, stops and minutes; expandable stop list; dashed bar for walks.

### Schematic map
Octilinear SVG: 7px line strokes in line colours, hub labels first, minor labels only when zoomed, greedy label declutter that flips and shifts labels to stay clear of edges, controls and the legend. Stations accept taps within 24px and prefer hub stations on near-ties. Active route dims everything else to 25% and redraws the route with an ink casing and origin / change / destination markers. The rider dot is yellow and blinks in 2 steps.

### Alarm overlay
Full-screen Highlight Yellow ground, giant Anton station name, one inverse dismiss button. Flashes in 2 hard steps at 1 Hz with 880 Hz audio, vibration and notification. Moves focus to the dismiss button, makes the background inert and restores focus when stopped.

## Do's and Don'ts

### Do:
- **Do** keep every border 3px ink (2px inside components) and every corner square.
- **Do** reserve Anton for the station name, metrics and titles.
- **Do** show ESTIMATED, NO GPS, or APPROXIMATE whenever data is not a live verified fix.
- **Do** choose text colour over a line colour by measured contrast, and use ink on alert red.
- **Do** keep every control at least 46px tall and keep Daylight the default theme.
- **Do** disable all motion under `prefers-reduced-motion`; state must read without animation.

### Don't:
- **Don't** add shadows, gradients, rounded corners, glass or decorative illustration.
- **Don't** use hue for anything that is not a line or a state.
- **Don't** set Anton on buttons, inputs or dense lists.
- **Don't** add onboarding splash screens or marketing chrome to the live rider view.
- **Don't** let OS dark mode silently override the Daylight default.
