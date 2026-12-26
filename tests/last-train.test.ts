// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { evaluateTripAlarm } from '../src/core/alarm';
import {
  getLastTrainCountdowns,
  lastTrainBannerWithCountdown,
  lastTrainCountdown,
} from '../src/core/lastTrain';
import { buildIndex } from '../src/core/networkIndex';
import { defaultStore, type StoreData } from '../src/core/store';
import { createTrackerState, setManualPosition } from '../src/core/tracker';
import { mountHere } from '../src/ui/here';

const idx = buildIndex(network as NetworkData);

const at = (h: number, m: number): Date => new Date(2026, 11, 16, h, m, 0);

function makeNoopCallbacks() {
  return {
    onToggleGps: vi.fn(),
    onToggleDemo: vi.fn(),
    onToggleEst: vi.fn(),
    onSwitchLine: vi.fn(),
    onFlipDir: vi.fn(),
    onUseLiveGps: vi.fn(),
    onSnapStation: vi.fn(),
    onNextLeg: vi.fn(),
    onClearAlarm: vi.fn(),
    onQuickCommute: vi.fn(),
    onSelectStation: vi.fn(),
    onShare: vi.fn(),
    onToast: vi.fn(),
  };
}

describe('Live Last-Train Countdown (lastTrain.ts)', () => {
  it('formats crisp countdown copy within 90 min for Metro lines', () => {
    expect(lastTrainCountdown(at(22, 42), [], 'metro')).toBe(
      'Last train: Metro 2A in 18 min · 7 in 18 min · 1 in 43 min · check board',
    );
    expect(lastTrainCountdown(at(22, 0), [], 'metro')).toBe(
      'Last train: Metro 3 in 30 min · 2A in 60 min · 7 in 60 min · 1 in 85 min · check board',
    );
  });

  it('includes the exact 90-minute boundary and returns null outside it', () => {
    expect(lastTrainCountdown(at(21, 0), ['L3'], 'metro')).toBe(
      'Last train: Metro 3 in 90 min · check board',
    );
    expect(lastTrainCountdown(at(20, 59), ['L3'], 'metro')).toBeNull();
    expect(lastTrainCountdown(at(23, 25), [], 'metro')).toBeNull();
    expect(lastTrainCountdown(at(5, 0), [], 'metro')).toBeNull();
  });

  it('handles midnight rollover cleanly for local lines', () => {
    expect(getLastTrainCountdowns(at(23, 30), [], 'local').map((x) => [x.lineId, x.minutesLeft])).toEqual([
      ['HR', 35],
      ['CR', 70],
      ['WR', 75],
    ]);
    expect(lastTrainCountdown(at(0, 10), [], 'local')).toBe(
      'Last train: Central in 30 min · Western in 35 min · check board',
    );
    expect(lastTrainCountdown(at(0, 50), [], 'local')).toBeNull();
  });

  it('skips suspended/upcoming lines and deduplicates inputs', () => {
    expect(getLastTrainCountdowns(at(22, 42), ['L4', 'MONO', 'L2A', 'L2A'], 'metro')).toHaveLength(1);
  });

  it('uses countdown on home banner with no tracked line and falls back cleanly otherwise', () => {
    expect(lastTrainBannerWithCountdown(at(22, 42), [], 'metro')).toBe(
      'Last train: Metro 2A in 18 min · 7 in 18 min · 1 in 43 min · check board',
    );
    expect(lastTrainBannerWithCountdown(at(23, 40), [], 'metro')).toMatch(/likely gone/);
    expect(lastTrainBannerWithCountdown(at(23, 45), ['WR'], 'local')).toMatch(
      /Western typically ~12:45 AM, about 1 h left/,
    );
  });
});

describe('Here UI: Last-train countdown + WhatsApp ETA share', () => {
  const originalShare = Object.getOwnPropertyDescriptor(navigator, 'share');
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalOpen = window.open;

  afterEach(() => {
    document.body.innerHTML = '';
    if (originalShare) Object.defineProperty(navigator, 'share', originalShare);
    else delete (navigator as { share?: unknown }).share;
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
    else delete (navigator as { clipboard?: unknown }).clipboard;
    window.open = originalOpen;
    vi.restoreAllMocks();
  });

  it('renders live Metro countdown in the night banner when no line is tracked', () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const here = mountHere(view, idx, makeNoopCallbacks());
    const tracker = createTrackerState();
    const store: StoreData = { ...defaultStore(), rideMode: 'metro' };
    const alarm = evaluateTripAlarm(idx, null, null, false, tracker);

    here.render({ tracker, store, alarm, nowMs: at(22, 42).getTime() });
    const banner = view.querySelector<HTMLElement>('.here-night')!;
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toBe(
      'Last train: Metro 2A in 18 min · 7 in 18 min · 1 in 43 min · check board',
    );

    here.destroy();
  });

  it('renders Share ETA button on saved trip cards with a computed route and uses navigator.share', async () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true });
    const callbacks = makeNoopCallbacks();
    const here = mountHere(view, idx, callbacks);

    const nowMs = at(22, 42).getTime();
    const tracker = setManualPosition(createTrackerState(), idx, 'm2a_andheriwest', 'L2A', -1, nowMs);
    const store: StoreData = {
      ...defaultStore(),
      rideMode: 'metro',
      home: 'm2a_mandapeshwar',
      work: 'm2a_andheriwest',
    };
    const alarm = evaluateTripAlarm(idx, null, null, false, tracker);

    here.render({ tracker, store, alarm, nowMs });

    const homeShareBtn = view.querySelector<HTMLButtonElement>('.share-eta-btn[data-share-trip="home"]')!;
    expect(homeShareBtn).not.toBeNull();
    expect(view.querySelector('.share-eta-btn[data-share-trip="work"]')).toBeNull();
    expect(homeShareBtn.dataset.shareText).toMatch(
      /^On Metro 2A · heading to Mandapeshwar, reaching ~\d{1,2}:\d{2} (AM|PM) \(STN\. Mumbai\)$/,
    );

    homeShareBtn.click();
    await Promise.resolve();
    expect(shareMock).toHaveBeenCalledWith({ text: homeShareBtn.dataset.shareText });

    here.destroy();
  });

  it('falls back to wa.me when navigator.share is unavailable and clipboard when window.open is missing', async () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    delete (navigator as { share?: unknown }).share;
    const openSpy = vi.fn();
    window.open = openSpy;

    const callbacks = makeNoopCallbacks();
    const here = mountHere(view, idx, callbacks);
    const nowMs = at(22, 42).getTime();
    const tracker = setManualPosition(createTrackerState(), idx, 'm2a_andheriwest', 'L2A', -1, nowMs);
    const store: StoreData = {
      ...defaultStore(),
      rideMode: 'metro',
      home: 'm2a_mandapeshwar',
      work: 'm2a_andheriwest',
    };
    const alarm = evaluateTripAlarm(idx, null, null, false, tracker);

    here.render({ tracker, store, alarm, nowMs });
    const btn = view.querySelector<HTMLButtonElement>('.share-eta-btn[data-share-trip="home"]')!;
    btn.click();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0][0]).toBe(
      `https://wa.me/?text=${encodeURIComponent(btn.dataset.shareText ?? '')}`,
    );

    // Simulate no window.open -> clipboard fallback + toast
    (window as { open?: unknown }).open = undefined;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    btn.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(btn.dataset.shareText);
    expect(callbacks.onToast).toHaveBeenCalledWith('ETA copied to clipboard');

    here.destroy();
  });
});
