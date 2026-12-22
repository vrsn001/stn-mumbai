---
name: STN. Mumbai
description: Material 3 Expressive commute companion for a moving Mumbai train. Brand-matched warm paper, deep ink, and transit yellow mapped onto official M3 tonal roles, with real @material/web ripples and GPS spinner.
colors:
  primary-light: "#161614"
  primary-dark: "#ffd400"
  primary-container-light: "#ffd400"
  surface-light: "#f4f2eb"
  card-light: "#ffffff"
  surface-dark: "#0f1012"
  card-dark: "#1a1c20"
  card-tonal-dark: "#23262b"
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
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "clamp(32px, 8vw, 36px)"
    fontWeight: 700
    lineHeight: 1.2
  headline:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.2
  title:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "22px"
    fontWeight: 500
    lineHeight: 1.2
  metric:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "22px"
    fontWeight: 500
    lineHeight: 1.2
  body:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
  body-small:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.33
  label-small:
    fontFamily: "Google Sans Flex Variable, Noto Sans Devanagari, Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.33
  icons:
    fontFamily: "Material Symbols Rounded"
rounded:
  small: "8px"
  medium: "12px"
  large: "16px"
  extra-large: "28px"
  full: "9999px"
elevation:
  level-1: "var(--md-sys-elevation-1)"
  level-2: "var(--md-sys-elevation-2)"
  level-3: "var(--md-sys-elevation-3)"
  level-4: "var(--md-sys-elevation-4)"
---

# STN. Mumbai — Material 3 Expressive Design System

Built on **official `@material/web` (`v2.5.0`)** interactive primitives (`<md-ripple>`, `<md-circular-progress>`) layered cleanly onto native HTML `<button>`, `<a>`, and `<dialog>` semantics so keyboard navigation, accessibility, and offline PWA speed remain intact.

## Core Principles
1. **Tonal hierarchy in both Daylight & Night Coach.**
   - Light mode uses crisp white cards (`#ffffff`) over warm signal paper (`#f4f2eb`).
   - Dark mode elevates cards **lighter** than the canvas (`#1a1c20` / `#23262b` over `#0f1012`) following Material 3 dark-theme elevation rules.
2. **Every screen edge respects notches, Dynamic Island, pinhole cameras, and gesture bars.**
   - `viewport-fit=cover` with `env(safe-area-inset-top|right|bottom|left)` on `.top`, `.main`, `.tabs`, `#mapBox`, `.mctl`, `.map-key-wrap`, `.map-route-card`, `.map-pick-pill`, `.map-nearby`, `.sheet`, `.picker-modal`, `.ticket-modal`, and `.toast`.
3. **Genuine Material 3 shape & motion grammar.**
   - Full-pill (`9999px`) buttons, segmented `Local | Metro` control, navigation bar/rail active indicators, and search field.
   - `16px` elevated tonal cards (`--md-sys-shape-corner-large`), `28px` modal bottom sheet with drag handle pill & dialogs (`--md-sys-shape-corner-extra-large`).
   - All motion uses M3 emphasized curves (`--md-sys-motion-easing-*`) and disables cleanly under `prefers-reduced-motion: reduce`.
4. **Mumbai-specific typography & honesty.**
   - Station titles, UI body, controls, and schematic labels use **Google Sans Flex Variable** + **Noto Sans Devanagari** (for offline Marathi/Hindi); all sizes come from the Material 3 type scale tokens in three weights (400, 500, 700); numeric telemetry, times, speeds, distances, and helpline numbers use the same family with `tabular-nums`; all navigation/header/map chrome icons use **Material Symbols Rounded** (variable `FILL` 0 → 1).
   - Line codes on `.chip` and `.ln .sw` are the only uppercase chrome.
   - Estimates (`ESTIMATED`, fare bands, typical hours, FOB/exit tips) are explicitly labeled and never disguised as live railway feeds.
5. **Minimum `46px` touch targets** across primary controls, zoom buttons, map key chips, and navigation items.
