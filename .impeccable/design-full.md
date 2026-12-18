---
name: STN. Mumbai
description: Operate-mode commute screen for a moving Mumbai train. Warm paper and ink, official line colors as the only hue, readable at a glance.
colors:
  signal-paper: "#f1efe8"
  signal-paper-deep: "#e5e2d8"
  ink: "#0b0b0b"
  pencil: "#5b5a55"
  night-coach: "#0b0b0b"
  night-coach-raised: "#161614"
  night-ink: "#f1efe8"
  night-pencil: "#a3a199"
  rule: "#c8c4b8"
  night-rule: "#3f3c36"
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
  station:
    fontFamily: "Fraunces, Georgia, serif"
    fontSize: "clamp(32px, 8vw, 40px)"
    fontWeight: 600
    lineHeight: 1.12
  metric:
    fontFamily: "Figtree, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.15
  body:
    fontFamily: "Figtree, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Figtree, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  control: "8px"
spacing:
  xs: "6px"
  sm: "10px"
  md: "14px"
  lg: "18px"
components:
  button:
    backgroundColor: "{colors.signal-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 14px"
    height: "46px"
  button-inverse:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.signal-paper}"
    rounded: "{rounded.control}"
    padding: "10px 14px"
    height: "46px"
  input:
    backgroundColor: "{colors.signal-paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "10px 12px"
    height: "46px"
  tab:
    backgroundColor: "{colors.signal-paper}"
    textColor: "{colors.ink}"
    height: "64px"
  tab-active:
    backgroundColor: "{colors.signal-paper-deep}"
    textColor: "{colors.ink}"
    height: "64px"
  chip:
    backgroundColor: "{colors.signal-paper-deep}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "2px 6px"
---

# Design System: STN. Mumbai

## Overview

**North star:** read the next stop on a moving train.

The rider is standing in a packed coach, one hand on a rail, glancing at the phone in harsh sun or in a dim tunnel. The station name and the next metric have to read in under a second. Nothing else on screen should shout over that.

The UI is flat. Separation is a 1px warm rule, not a heavy black frame. Colour is rationed: neutrals are paper and ink, and hue appears only as an official transit line colour or as a semantic state (live, estimated, alert, attention).

No shadows, gradients, glass, or decorative illustration. Daylight paper stays the default.

**Key characteristics:**
- Fraunces 600 for station names (32–40px, normal case) paired with Figtree for metrics, controls, and dense lists.
- 1px warm rules. 8px corners on buttons, inputs, chips, toasts, and sheets. Tab bar stays full-bleed.
- Line colours are data; they never decorate.
- Daylight is the default. Night is an explicit toggle, never an OS surprise.
- Estimated or unverified information is always labelled as such.

## Colors

Two neutral worlds (paper and ink) plus a small semantic set. All other hue belongs to transit lines.

### Primary
- **Ink** (#0b0b0b): text, and the face of a primary action. In Night it becomes the ground. Borders use the warm rule, not ink.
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

**Fonts:** Fraunces (self-hosted, weight 600) for station titles; Figtree (self-hosted, weights 400, 500, 600, and 700) for metrics, buttons, inputs, and lists. Metrics use tabular numbers so changing digits do not jitter.

### Hierarchy
- **Station** (Fraunces 600, clamp(32px, 8vw, 40px), 1.12): the current station, the sheet name, and the alarm name. Normal case. Nothing else is larger.
- **Metric** (Figtree 600, 22px, 1.15, tabular-nums): NEXT, DISTANCE, SPEED, and route summary values.
- **Title / heading** (Figtree 600, 22–24px): view titles and section headings. Quieter than the station name.
- **Body** (Figtree 400, 16px, 1.45): rows, notes, descriptions, and inputs.
- **Label** (Figtree 600, 13px): captions above values, buttons, and tabs. Normal case.
- **Token ramp:** `--fs-micro` 11, `--fs-label` 13, `--fs-meta` 13, `--fs-ui` 14, `--fs-body` 16, `--fs-input` 16, `--fs-code` 16, `--fs-control` 16, `--fs-subhead` 22, `--fs-heading` 24, `--fs-section` 22, `--fs-title` 24, `--fs-hero` and `--fs-sheet-title` clamp to 40px, `--fs-metric` 22, `--fs-alarm-title` 40, `--fs-alarm-compact` 32. All CSS font sizes use these tokens.

### Named rule
Uppercase is only for short line-code chips. Buttons, tabs, labels, toasts, and badges stay in normal case.

## Layout

Single column on mobile, one hand, thumb at the bottom. A sticky header (48px) sits over four views (HERE, ROUTE, MAP, LINES) switched by a fixed 64px bottom tab bar with hash routing. Rows are full-bleed bands separated by 1px rules, with 14px side padding and 10-18px vertical rhythm. Metric cells sit in a three-column grid. Minimum touch target is 46px everywhere, 64px for tabs. The map box fits the viewport minus header and tabs and reserves space for controls and legend; stations accept a 24px tap radius and labels declutter around controls and legend.

On laptops and desktops (≥1024px) the bottom tabs become a fixed 220px left navigation rail; text views are framed at max-width 1160px and centred in the remaining area (1px side borders at ≥1384px). HERE splits into two panels below the station (main operations left, NEARBY open by default on the right). ROUTE becomes a master-detail split: a sticky 380px form beside live results, with an empty state centred in the results pane. MAP goes full-bleed in the viewport beside the rail.

## Elevation & Depth

Flat: no box-shadow anywhere. Hierarchy comes from the station name, weight, and 1px warm rules. The active tab uses a heavier weight and the raised paper background, not an inverted black block. Modal sheets sit on a dim scrim with the same 1px rule and 8px corners. A pressed button darkens its face. It does not move.

### Named rule
**The Zero Shadow Rule.** If something needs to stand out, change its weight or its ground. Never blur it.

## Shapes

The page reset is square, so lists and the tab bar stay full-bleed. Buttons, inputs, chips, toasts, and sheets use 8px corners. Structural dividers are 1px solid rule colour (`#c8c4b8` in Daylight, `#3f3c36` at night). Line identity is a solid colour bar (18px on the hero and route legs, 64px swatch on the Lines list); walking transfers are a dashed bar. Map stations are small ink-ringed circles, hubs larger; transfers are dotted connectors. Do not restyle the map geometry.

## Components

### Buttons
- **Shape:** 8px corners, 1px rule border, min-height 46px, 10px 14px padding, Figtree 600, normal case.
- **Default:** paper face, ink text; hover shifts to Signal Paper Deep.
- **Inverse (primary):** ink face, paper text, for the main action and the alarm dismiss.
- **Press / Focus:** press darkens the face; 4px theme-aware focus outline (Ink on Daylight paper, Highlight Yellow in Night; swapped on inverse surfaces) with a 2px offset or a 6px inset offset on flush rows, always ≥3:1 against the adjacent surface.
- **Disabled:** 45% opacity.

### Chips
- **Line chip:** line colour fill with contrast-chosen ink, 1px border, 8px corners, uppercase line code only; deduplicated by line family (Dadar shows W / C / 3).
- **Status badge:** 1px border, 8px corners, normal case; upcoming in orange, suspended in alert red, partial in yellow, all with ink text.

### Inputs / Fields
- **Style:** paper face, 1px rule border, 8px corners, 16px text (prevents iOS zoom), 46px min height.
- **Station picker:** full-screen fixed overlay with a PICK FROM / PICK TO context strip, autofocused search, ME / HOME / WORK quick chips, filtered rows (name + line chips; the current station is marked `aria-selected` with an inverted SELECTED badge and raised face) and focus returning to the trigger on choose. No datalist.

### Navigation
- **Tab bar:** fixed bottom, four equal cells, 64px, full-bleed, 1px top rule. The active tab is heavier type on the raised paper ground.
- **Header:** wordmark, GPS status, theme toggle, ticket button. The bar is paper with a 1px bottom rule.

### Station Sheet
Full-height anchored modal dialog (bottom-anchored on phones, centred on larger screens): station name in Fraunces over a line-colour bar, verification badge, two-column action grid. I'm here expands an inline direction choice with `aria-expanded` / `aria-controls`, no second modal, inserting the direction group before the action grid and moving focus to its first button. Switching lines keeps focus on the selected line.

### Lines list
Column of line rows with a 64px line-colour swatch, name, and station count (`aria-label` "N stations"). Each line header is a button with `aria-expanded` / `aria-controls`; focus is restored to the same control across re-renders, and expanded lists flow into 2-3 columns on wider screens.

### Route empty states
A short kicker, a 22px title, and body copy explain how to pick from/to, why the stations match, or how to enable a line. Route actions stay in 2 columns on phones, 4 on tablets and wide desktops, collapsing to 1 below 360px.

### Route legs
Rows with an 18px line-colour bar, route name, service badge (FAST / SLOW / METRO), direction, stops and minutes; expandable stop list; dashed bar for walks.

### Schematic map
Octilinear SVG over a smooth Mumbai Island/Salsette, Navi Mumbai, creek, and SGNP vector backdrop: paired fast/slow tracks with line casings, white all-train stop dots, hollow slow-only rings, outer terminus pills, and greedy label decluttering. Top-right collapsible Map Key filters line families; bottom-center pill enables 2-tap source-to-destination routing directly on the map; bottom card shows the nearest stop and distance. Active route dims everything else to 25% and redraws the route with an ink casing and origin / change / destination markers.

### Alarm overlay
Full-screen Highlight Yellow ground, station name at 40px (32px when the screen is short), one inverse dismiss button. Flashes in 2 hard steps at 1 Hz with 880 Hz audio, vibration and notification. Moves focus to the dismiss button, makes the background inert and restores focus when stopped. Alarm behavior does not change with the type size.

## Do's and Don'ts

### Do:
- **Do** keep borders at 1px in the warm rule colour. Use 8px corners on buttons, inputs, chips, toasts, and sheets. Keep the tab bar full-bleed.
- **Do** set the station name in Fraunces 600, 32–40px, normal case. Keep metrics at 22px Figtree, weight 600, tabular numbers.
- **Do** show ESTIMATED, NO GPS, or APPROXIMATE whenever data is not a live verified fix.
- **Do** choose text colour over a line colour by measured contrast, and use ink on alert red.
- **Do** keep every control at least 46px tall and keep Daylight the default theme.
- **Do** keep focus rings at least 3:1: ink on Daylight paper, Highlight Yellow at night, swapped on inverse surfaces. Highlight Yellow is the alarm ground.
- **Do** disable all motion under `prefers-reduced-motion`; state must read without animation.

### Don't:
- **Don't** add shadows, gradients, glass, or decorative illustration.
- **Don't** use hue for anything that is not a line or a state.
- **Don't** set type above 40px.
- **Don't** uppercase buttons, tabs, labels, toasts, or badges. Uppercase is only for line-code chips.
- **Don't** add onboarding splash screens or marketing chrome to the live rider view.
- **Don't** let OS dark mode silently override the Daylight default.
