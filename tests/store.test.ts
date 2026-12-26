// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute } from '../src/core/router';
import { createActiveTrip } from '../src/core/trip';
import {
  applyTheme,
  defaultStore,
  loadStore,
  patchStore,
  saveStore,
  type StoreData,
} from '../src/core/store';
import {
  iconAlert,
  iconArrowRight,
  iconChevronDown,
  iconClose,
  iconHome,
  iconLocate,
  iconMoon,
  iconSearch,
  iconSun,
  iconSwap,
  iconTicket,
  iconWork,
} from '../src/ui/icons';

const idx = buildIndex(network as NetworkData);

/** The app's styles in the order app.css imports them. */
const readAppCss = (): string =>
  [...readFileSync('src/styles/app.css', 'utf8').matchAll(/@import '\.\/(.+?)';/g)].map(([, file]) => readFileSync(`src/styles/${file}`, 'utf8')).join('');

describe('persistent store & legacy v1 migration', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.head.innerHTML = '<meta name="theme-color" content="#0b0b0b">';
  });

  it('returns clean defaultStore when localStorage is empty', () => {
    const store = loadStore(idx);
    expect(store).toEqual(defaultStore());
    expect(store).toEqual({
      theme: 'light',
      accent: 'gold',
      home: null,
      work: null,
      pins: [],
      trainSpeed: 'fast',
      rideMode: 'local',
      networks: 'both',
      onBus: false,
      includeUpcoming: false,
      includeSuspended: false,
      showLocalNames: false,
      weekdayArm: false,
      alarmLeadStops: 1,
      alarmMode: 'loud',
      lang: 'en',
      rideAuto: true,
      batterySaver: false,
      hapticsEnabled: true,
      livePillEnabled: true,
      routeFrom: null,
      routeTo: null,
      singleDest: null,
      lastTrip: null,
      activeTrip: null,
    });
  });

  it('migrates valid v1 keys (dest, rf, rt), drops unknown station IDs, and defaults theme to light', () => {
    localStorage.setItem(
      'stn',
      JSON.stringify({
        dest: 'm1_asalpha',
        rf: 'm1_versova',
        rt: 'm1_ghatkopar',
      }),
    );

    const migrated = loadStore(idx);
    expect(migrated.singleDest).toBe('m1_asalpha');
    expect(migrated.routeFrom).toBe('m1_versova');
    expect(migrated.routeTo).toBe('m1_ghatkopar');
    expect(migrated.theme).toBe('light');
    expect(migrated.trainSpeed).toBe('fast');

    // Unknown IDs in both legacy and v1.5 keys are dropped to null
    localStorage.setItem(
      'stn',
      JSON.stringify({
        dest: 'no_such_dest',
        rf: 'm1_versova',
        rt: 'bad_target',
        home: 'fake_home',
        work: 'r_dadar',
      }),
    );

    const partial = loadStore(idx);
    expect(partial.singleDest).toBeNull();
    expect(partial.routeFrom).toBe('m1_versova');
    expect(partial.routeTo).toBeNull();
    expect(partial.home).toBeNull();
    expect(partial.work).toBe('r_dadar');
  });

  it('does not overwrite existing v1.5 keys with legacy v1 keys', () => {
    localStorage.setItem(
      'stn',
      JSON.stringify({
        dest: 'm1_asalpha',
        singleDest: null,
        rf: 'm1_versova',
        routeFrom: 'r_andheri',
        rt: 'm1_ghatkopar',
        routeTo: 'r_dadar',
      }),
    );

    const store = loadStore(idx);
    expect(store.singleDest).toBeNull();
    expect(store.routeFrom).toBe('r_andheri');
    expect(store.routeTo).toBe('r_dadar');
  });

  it('handles corrupt JSON and non-object payloads safely without throwing', () => {
    localStorage.setItem('stn', '{not-valid-json');
    expect(loadStore(idx)).toEqual(defaultStore());

    for (const nonObject of ['null', '[]', '"hello"', '123', 'true']) {
      localStorage.setItem('stn', nonObject);
      expect(loadStore(idx)).toEqual(defaultStore());
    }
  });

  it('does not throw when localStorage throws on read or write', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => loadStore(idx)).not.toThrow();
    expect(loadStore(idx)).toEqual(defaultStore());
    expect(() => saveStore(defaultStore())).not.toThrow();

    getSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('round-trips home, work, theme, trainSpeed, toggles, and valid activeTrip cleanly', () => {
    const plan = planRoute(idx, 'm1_sakinaka', 'm3_bkc', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();
    const trip = createActiveTrip(plan!, 123_456);

    const toSave: StoreData = {
      theme: 'dark',
      accent: 'gold',
      home: 'r_andheri',
      work: 'm3_bkc',
      pins: [],
      trainSpeed: 'slow',
      rideMode: 'local',
      networks: 'both',
      onBus: false,
      includeUpcoming: true,
      includeSuspended: false,
      showLocalNames: false,
      weekdayArm: false,
      alarmLeadStops: 1,
      alarmMode: 'loud',
      lang: 'en',
      rideAuto: true,
      batterySaver: false,
      hapticsEnabled: true,
      livePillEnabled: true,
      routeFrom: 'm1_sakinaka',
      routeTo: 'm3_bkc',
      singleDest: 'r_dadar',
      lastTrip: null,
      activeTrip: trip,
    };

    saveStore(toSave);
    const loaded = loadStore(idx);
    expect(loaded).toEqual(toSave);

    const patched = patchStore(idx, loaded, {
      theme: 'auto',
      work: 'bad_station_id',
      includeSuspended: true,
      alarmLeadStops: 2,
      alarmMode: 'chime',
      lang: 'mr',
      rideAuto: false,
      batterySaver: true,
      accent: 'blue',
    });
    expect(patched.theme).toBe('auto');
    expect(patched.work).toBeNull();
    expect(patched.includeSuspended).toBe(true);
    expect(loadStore(idx)).toEqual(patched);
  });

  it('resets invalid or corrupted activeTrip to null while preserving other valid store fields', () => {
    const plan = planRoute(idx, 'm1_sakinaka', 'm3_bkc', { trainSpeed: 'fast' })!;
    const validTrip = createActiveTrip(plan, 50_000);

    const invalidTrips = [
      { ...validTrip, plan: { ...validTrip.plan, fromId: 'unknown_station' } },
      { ...validTrip, plan: { ...validTrip.plan, toId: 'unknown_station' } },
      {
        ...validTrip,
        plan: {
          ...validTrip.plan,
          legs: validTrip.plan.legs.map((leg, i) =>
            i === 0 && leg.kind === 'ride' ? { ...leg, lineId: 'BAD_LINE' } : leg,
          ),
        },
      },
      {
        ...validTrip,
        plan: {
          ...validTrip.plan,
          legs: validTrip.plan.legs.map((leg, i) =>
            i === 0 ? { ...leg, toId: 'unknown_stop' } : leg,
          ),
        },
      },
      { ...validTrip, activeLegIndex: 99 },
      { ...validTrip, activeLegIndex: -1 },
      { ...validTrip, alertedLegs: [false] },
    ];

    for (const badTrip of invalidTrips) {
      localStorage.setItem(
        'stn',
        JSON.stringify({
          theme: 'dark',
          home: 'r_dadar',
          activeTrip: badTrip,
        }),
      );
      const loaded = loadStore(idx);
      expect(loaded.theme).toBe('dark');
      expect(loaded.home).toBe('r_dadar');
      expect(loaded.activeTrip).toBeNull();
    }
  });

  it('applies theme to documentElement.dataset.theme and updates meta theme-color', () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!;

    applyTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(meta.getAttribute('content')).toBe('#f1efe8');

    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(meta.getAttribute('content')).toBe('#0b0b0b');

    const matchMediaSpy = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('dark'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMediaSpy);

    applyTheme('auto');
    expect(document.documentElement.dataset.theme).toBe('auto');
    expect(meta.getAttribute('content')).toBe('#0b0b0b');

    matchMediaSpy.mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    applyTheme('auto');
    expect(meta.getAttribute('content')).toBe('#f1efe8');

    vi.unstubAllGlobals();
  });
});

describe('SVG signal-box icons', () => {
  it('renders crisp inline SVGs with uniform 24x24 grid and zero emojis/unicode glyphs', () => {
    const icons = [
      iconSwap(),
      iconLocate(),
      iconSun(),
      iconMoon(),
      iconTicket(),
      iconClose(),
      iconSearch(),
      iconAlert(),
      iconHome(),
      iconWork(),
      iconArrowRight(),
      iconChevronDown(),
    ];

    for (const markup of icons) {
      expect(markup).toMatch(/^<svg\b/);
      expect(markup).toContain('viewBox="0 0 24 24"');
      expect(markup).toContain('fill="none"');
      expect(markup).toContain('stroke="currentColor"');
      expect(markup).toContain('stroke-width="2.5"');
      expect(markup).toContain('stroke-linecap="square"');
      expect(markup).toContain('stroke-linejoin="miter"');
      expect(markup).toContain('aria-hidden="true"');
      expect(markup).not.toMatch(/[^\x20-\x7E]/);
    }
  });
});

describe('operate-mode CSS token system', () => {
  it('defines light/dark/auto/semantic tokens in tokens.css', () => {
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    expect(tokens).toContain('--md-sys-color-surface: #f4f2eb');
    expect(tokens).toContain('--md-sys-color-surface-container-high: #e8e4d8');
    expect(tokens).toContain('#0b0b0b');
    expect(tokens).toContain('--md-sys-color-primary: #161614');
    expect(tokens).toContain('--md-sys-color-on-surface-variant: #59554c');
    expect(tokens).toContain('--md-sys-color-on-surface-variant: #b0ada3');
    expect(tokens).toContain('#ffd400');
    expect(tokens).toContain('#00c853');
    expect(tokens).toContain('#ff9100');
    expect(tokens).toContain('#f2262e');
    expect(tokens).toContain('--geo-water');
    expect(tokens).toContain('--geo-land');
    expect(tokens).toContain('--geo-park');
    expect(tokens).toContain('--map-card-bg');
    expect(tokens).toContain('data-theme="light"');
    expect(tokens).toContain('data-theme="dark"');
    expect(tokens).toContain('data-theme="auto"');
    expect(tokens).toContain('prefers-color-scheme: dark');
    expect(tokens).toContain('--t-fast');
  });

  it('drives type, focus and fixed semantic colors from tokens', () => {
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    expect(tokens).toContain('--fixed-ink: #0b0b0b');
    expect(tokens).toContain('--fixed-paper: #f1efe8');
    expect(tokens).toContain('--focus: var(--fixed-ink)');
    expect(tokens).toContain('--focus-inv: var(--hi)');
    expect(tokens).toContain('--md-sys-typescale-label-small-size: 11px');
    expect(tokens).toContain('--md-sys-typescale-headline-small-size: 24px');

    const appCss = readAppCss();
    expect(appCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(appCss).not.toMatch(/font-size:\s*\d/);
    expect(appCss).toContain('outline: 4px solid var(--focus)');
    expect(appCss).toMatch(/\.dot\s*\{[^}]*border:\s*var\(--b2\)/);
    expect(appCss).toMatch(/\.boom\.on\s*\{[^}]*animation:\s*fl 1s step-end infinite/);

    const sheetBlock = appCss.match(/\.sheet\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(sheetBlock).toContain('margin: 0');
    expect(sheetBlock).toContain('height: 100%');

    expect(appCss).toContain('.picker-context');
    expect(appCss).toContain('.res-empty');
    expect(appCss).toContain('.empty-title');
  });

  it('enforces Material 3 Expressive tokens, shapes, elevation, and Figtree/Fraunces in app.css', () => {
    const tokens = readFileSync('src/styles/tokens.css', 'utf8');
    expect(tokens).toContain('--md-sys-color-primary');
    expect(tokens).toContain('--md-sys-color-surface-container-low');
    expect(tokens).toContain('--md-sys-color-secondary-container');
    expect(tokens).toContain('--md-sys-shape-corner-full');
    expect(tokens).toContain('--md-sys-shape-corner-extra-large');
    expect(tokens).toContain('--md-sys-elevation-1');
    expect(tokens).toContain('--md-sys-elevation-3');

    const appCss = readAppCss();
    expect(appCss).toContain('md-ripple');
    expect(appCss).toContain('.gps-spin[hidden]');
    expect(appCss).toContain('.map-layer-pill');
    expect(appCss).toContain('.map-live-hud');
    expect(appCss).toContain('.nb-split');
    expect(appCss).toContain('.help-fold');
    expect(appCss).toContain('var(--md-sys-shape-corner-full)');
    expect(appCss).toContain('var(--md-sys-elevation-1)');
    expect(appCss).toContain('var(--md-sys-color-secondary-container)');
    expect(appCss).toContain('::selection');
    expect(appCss).toContain('caret-color: var(--ink)');
    expect(appCss).toContain(':focus-visible');
    expect(appCss).toContain('prefers-reduced-motion: reduce');
    expect(appCss).toContain('font-variant-numeric: tabular-nums');
    expect(appCss).not.toContain('translate(2px, 2px)');
    expect(appCss).toContain('filter: brightness(0.92)');
    // One family from the tokens, and only the scale's sizes and three weights.
    expect(tokens).toContain('Google Sans Flex Variable');
    expect(tokens).toContain('Noto Sans Devanagari');
    expect(appCss).not.toContain('Roboto Mono');
    for (const [, value] of appCss.matchAll(/font-size:\s*([^;]+);/g)) expect(value).toContain('var(--md-sys-typescale-');
    for (const [, value] of appCss.matchAll(/font-weight:\s*([^;]+);/g)) expect(value).toMatch(/^(normal|var\(--md-ref-typeface-weight-(regular|medium|bold)\))$/);
    expect(appCss).toContain('Material Symbols Rounded');
    expect(appCss).not.toMatch(/Anton/);
    expect(appCss).not.toMatch(/IBM Plex Mono/);
    expect(appCss).not.toMatch(/3px solid/);
    expect(appCss).toContain('scrollbar-width');
    expect(appCss).toContain('::-webkit-scrollbar');
    expect(appCss).toContain('min-height: 46px');
    expect(appCss).toContain('min-height: 64px');

    // Verify key layout selectors exist
    for (const sel of [
      '.top',
      '.sw-toast',
      '.corridor-bar',
      '.snap-btn',
      '.commute-bar',
      '.picker-modal',
      '.speed-toggle',
      '.leg-badge',
      '.hi-route',
      '.g-geo',
      '.track-fast',
      '.track-slow',
      '.st-slow',
      '.st-all',
      '.term-badge',
      '.map-pick-pill',
      '.map-key-wrap',
      '.map-key-toggle',
      '.map-key',
      '.map-nearby',
      '.status-badge',
      '.dir-grid',
      '.ticket-modal',
      '.boom',
      '.toast',
    ]) {
      expect(appCss).toContain(sel);
    }

    const upperSelectors = [...appCss.matchAll(/([^{}]+)\{[^}]*text-transform:\s*uppercase[^}]*\}/g)].map(
      (match) => match[1] ?? '',
    );
    expect(upperSelectors).toHaveLength(2);
    expect(upperSelectors.some((selector) => selector.includes('.chip'))).toBe(true);
    expect(upperSelectors.some((selector) => selector.includes('.ln .sw'))).toBe(true);
    for (const selector of upperSelectors) {
      expect(selector).not.toContain('button');
      expect(selector).not.toContain('.tabs');
      expect(selector).not.toContain('.lab');
      expect(selector).not.toContain('.toast');
    }
  });

  it('includes full UA <dialog> resets on .picker-modal and .ticket-modal in app.css', () => {
    const appCss = readAppCss();

    const extractBlock = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const match = appCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
      return match?.[1] ?? '';
    };

    const pickerBlock = extractBlock('.picker-modal');
    const pickerBackdrop = extractBlock('.picker-modal::backdrop');
    const ticketBlock = extractBlock('.ticket-modal');
    const ticketBackdrop = extractBlock('.ticket-modal::backdrop');

    for (const block of [pickerBlock, ticketBlock]) {
      expect(block).toContain('width: 100%');
      expect(block).toContain('height: 100%');
      expect(block).toContain('max-width: none');
      expect(block).toContain('max-height: none');
      expect(block).toContain('margin: 0');
      expect(block).toContain('border: 0');
      expect(block).toContain('color: var(--ink)');
    }

    expect(pickerBlock).toContain('padding: 0');
    expect(pickerBackdrop).toContain('background: transparent');
    expect(ticketBackdrop).toContain('background: transparent');
  });
});
