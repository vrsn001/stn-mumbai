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
    fontSize: "clamp(38px, 11.5vw, 104px)"
    fontWeight: 400
    lineHeight: 0.95
    letterSpacing: "0.01em"
  metric:
    fontFamily: "Anton, sans-serif"
    fontSize: "clamp(20px, 5.4vw, 40px)"
    fontWeight: 400
    lineHeight: 1.05
  title:
    fontFamily: "Anton, sans-serif"
    fontSize: "44px"
    fontWeight: 400
    lineHeight: 0.95
  heading:
    fontFamily: "Anton, sans-serif"
    fontSize: "24px"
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
  micro:
    fontFamily: "IBM Plex Mono, ui-monospace, Menlo, monospace"
    fontSize: "11px"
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

<!-- impeccable:design-map -->
Name: STN. Mumbai
Colors: primary: ink #0b0b0b; secondary: highlight #ffd400; tertiary: alert-red #f2262e; neutral: signal-paper #f1efe8; tertiary: estimate-orange #ff9100; tertiary: live-green #00c853
Fonts: Anton (display, metric, title); IBM Plex Mono (body, label)
Spacing: xs 6px, sm 10px, md 14px, lg 18px
Radius: none 0px
North Star: "The Signal Box"
Rules:
- The Only Hue Rule. Colour means a line or a state.
- The Honest Estimate Rule. Anything not from a live fix is orange and says ESTIMATED.
- The Board-Only Rule. Anton is for reading, never for tapping.
- The Zero Shadow Rule. If something needs to stand out, invert it or box it.
Don't:
- Don't add shadows, gradients, rounded corners, glass or decorative illustration.
- Don't use hue for anything that is not a line or a state.
- Don't set Anton on buttons, inputs or dense lists.
- Don't add onboarding splash screens or marketing chrome to the live rider view.
- Don't let OS dark mode silently override the Daylight default.
Do:
- Do keep every border 3px ink (2px inside components) and every corner square.
- Do reserve Anton for the station name, metrics and titles.
- Do show ESTIMATED, NO GPS, or APPROXIMATE whenever data is not a live verified fix.
- Do choose text colour over a line colour by measured contrast, and use ink on alert red.
- Do keep every control at least 46px tall and keep Daylight the default theme.
- Do keep focus rings theme-aware: ink on Daylight paper, Highlight Yellow in Night Coach, swapped on inverse surfaces, always at least 3:1 against the adjacent surface.
- Do disable all motion under `prefers-reduced-motion`; state must read without animation.
Full: .impeccable/design-full.md (read a section when you need its detail)
