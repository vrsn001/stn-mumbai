<!-- impeccable:product-schema 1 -->
# STN. Mumbai

## Platform

web

## Stack

delegated: Vite + TypeScript + Plain DOM/SVG PWA

## Users

Mumbai suburban rail and Metro commuters—especially newcomers to the city—riding Western, Central, Harbour, Trans-Harbour, and Uran local trains alongside elevated Metro lines (1, 2A, 2B, 7, 9, NM1) and the underground Aqua Line (Line 3), typically holding a phone one-handed in crowded coaches.

## Product Purpose

STN. Mumbai is an offline-first transit companion kept open *while riding*. With zero login and zero lag, it answers three questions in under one second:
1. **Where am I right now?** Current station or between-station segment, active line color, and the 6 nearest stations with walking minutes.
2. **What's next & which way am I moving?** Next stop, remaining distance, speed, and instant corridor/direction override.
3. **Wake me before I miss my stop.** Visual, audio, and vibration alarms one stop before every interchange and before the final destination, paired with a one-tap handoff to Mumbai One when a ticket is needed.

## Positioning

Unlike official ticketing apps (such as Mumbai One, 67+ MB, login-gated, and dependent on online lookup that breaks during Metro Line 3 tunnel blackouts), STN. Mumbai does not sell QR tickets or require accounts. It pairs with Mumbai One as a lightweight, instant, completely offline situational-awareness instrument built for in-transit reliability.

## Operating Context

- **Environment:** Crowded train coaches, elevated platforms under harsh midday sun, dim night stations, and zero-signal underground Metro tunnels (Line 3).
- **Impeccable mode:** **Operate** — task speed, scanability, semantic state clarity, and physical legibility beat ornament.
- **Visual world:** *"The Signal Box"* — pinned brutalist industrial aesthetic inspired by Mumbai railway departure indicator boards (`#f1efe8` Signal Paper light default, `#0b0b0b` Night Coach dark mode, `0px` border radius, `3px` hard rules, self-hosted `Anton` display + `IBM Plex Mono` tabular UI type).

## Capabilities and Constraints

- **Offline-first PWA:** Bundled network data, schematic SVG map, and self-hosted `@fontsource` `.woff2` fonts precached via Workbox (`vite-plugin-pwa`); zero runtime network dependency for tracking, routing, or alarms.
- **Zero-framework runtime:** Vanilla TypeScript + Plain DOM/SVG (no React, Vue, Tailwind, Leaflet, or Mapbox) keeping total payload lean and responsive on low-end mobile devices.
- **Physical touch & contrast constraints:** Minimum `46px` touch targets (`64px` bottom tab bar), explicit Light default so OS dark mode does not silently override outdoor readability, and dynamic foreground contrast over every line color (`lum(hex) > 0.6`).
- **Explicit v1.5 scope boundary:** No in-app QR ticketing, payments, login, BEST bus stops, Devanagari dual-script station labels, or fare/timetable tables (deferred to v2).

## Brand Commitments

- **Truthfulness over polish:** Every coordinate preserves its verification tag (`datameet` | `osm` | `approx`), and dead-reckoned underground positions always display `ESTIMATED`.
- **Brutalist clarity:** No rounded corners, drop shadows, gradients, SaaS chrome, or onboarding splash screens.
- **One-handed speed:** Instant searchable station overlay, 1-tap corridor/direction switches, 1-tap `Home <-> Work` commute triggers, and 1-tap station recalibration.

## Evidence on Hand

- Live v1 baseline (`1ef644f`) covering 222 stations, 17 lines, and 21 transfers across MMR rail/metro/monorail, deployed at `https://stn-mumbai.vercel.app`.
- Master v1.5 design specification (`docs/superpowers/specs/2026-12-16-stn-mumbai-v1.5-design.md`) documenting 144 approximate coordinates needing OSM verification, Aqua Line underground dead-reckoning requirements, missing transfers (e.g. Parel CR <-> Prabhadevi WR), and Line 2B / Line 4 / Line 9 / Monorail status updates as of Dec 2026.

## Product Principles

1. **Answer in under one second:** High-contrast billboard station typography (`Anton`) paired with tabular mono metrics (`IBM Plex Mono`) so position and next stop read at a glance.
2. **Never silently lose the rider:** Surface underground dead-reckoning (`ESTIMATED`), parallel-corridor ambiguity (`[ON L7 INSTEAD?]`), and WakeLock drops explicitly with one-tap recovery.
3. **Earn every pixel:** Only semantic state (`--hi`, `--ok`, `--warn`, `--err`) and official transit line colors carry hue; every control stays crisp, boxy, and immediately operable.
