---
name: STN. Mumbai
description: Operate-mode commute screen for a moving Mumbai train. Warm paper and ink, official line colors as the only hue, readable at a glance.
colors:
  signal-paper: "#f1efe8"
  signal-paper-deep: "#e5e2d8"
  ink: "#0b0b0b"
  pencil: "#5b5a55"
  rule: "#c8c4b8"
  night-coach: "#0b0b0b"
  night-coach-raised: "#161614"
  night-ink: "#f1efe8"
  night-pencil: "#a3a199"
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
    fontFamily: "Noto Sans, sans-serif"
    fontSize: "clamp(32px, 8vw, 40px)"
    fontWeight: 600
    lineHeight: 1.15
  metric:
    fontFamily: "Noto Sans, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.15
  body:
    fontFamily: "Noto Sans, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Noto Sans, sans-serif"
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

<!-- impeccable:design-map -->
Name: STN. Mumbai
Colors: primary: ink #0b0b0b; secondary: highlight #ffd400; tertiary: alert-red #f2262e; neutral: signal-paper #f1efe8; tertiary: estimate-orange #ff9100; tertiary: live-green #00c853
Fonts: Noto Sans (station, metric, body, label)
Spacing: xs 6px, sm 10px, md 14px, lg 18px
Radius: control 8px
North Star: Read the next stop on a moving train
Rules:
- The Only Hue Rule. Colour means a line or a state.
- The Honest Estimate Rule. Anything not from a live fix is orange and says ESTIMATED.
- One sans. Noto Sans for station names, metrics, buttons, and lists. The station name is the loudest text: weight 600, 32–40px, line-height 1.15, normal case. Metrics are 22px, weight 600, tabular numbers. Body is 16px. Labels are 13px, weight 600.
- Borders are 1px in the warm rule colour (#c8c4b8 in Daylight, #3f3c36 at night). Buttons, inputs, chips, toasts, and sheets use 8px corners. The tab bar stays full-bleed with a 1px top rule. The active tab changes weight and background.
- Uppercase is only for short line-code chips.
- A pressed button darkens its face. It does not shift.
Don't:
- Don't add shadows, gradients, glass, or decorative illustration.
- Don't use hue for anything that is not a line or a state.
- Don't set type above 40px, and don't use a fluid size whose max is above 40px.
- Don't uppercase buttons, tabs, labels, toasts, or badges.
- Don't add onboarding splash screens or marketing chrome to the live rider view.
- Don't let OS dark mode silently override the Daylight default.
Do:
- Do keep Daylight paper #f1efe8 and ink #0b0b0b as the default. Night is an explicit theme.
- Do show ESTIMATED, NO GPS, or APPROXIMATE whenever data is not a live verified fix.
- Do choose text colour over a line colour by measured contrast, and use ink on alert red.
- Do keep every control at least 46px tall.
- Do keep focus rings theme-aware: ink on Daylight paper, Highlight Yellow in Night, swapped on inverse surfaces, always at least 3:1 against the adjacent surface. Highlight Yellow is the full-screen alarm ground.
- Do disable all motion under `prefers-reduced-motion`; state must read without animation.
Full: .impeccable/design-full.md (read a section when you need its detail)
