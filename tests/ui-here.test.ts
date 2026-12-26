// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { evaluateTripAlarm } from '../src/core/alarm';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute } from '../src/core/router';
import { defaultStore, patchStore, type StoreData } from '../src/core/store';
import { resetStationCrowdCacheForTest } from '../src/core/stationCrowd';
import {
  createTrackerState,
  onGpsFix,
  setManualPosition,
  tickDeadReckoning,
  toggleEstimating,
} from '../src/core/tracker';
import { advanceTripLeg, createActiveTrip } from '../src/core/trip';
import { closeDialogSafe, esc, lineChipsHtml, morphHtml, openDialogSafe, showToast } from '../src/ui/dom';
import { mountDrawer } from '../src/ui/drawer';
import { mountHeader } from '../src/ui/header';
import { mountHere } from '../src/ui/here';
import { mountSheet } from '../src/ui/sheet';
import { bindTabs, tabsHtml } from '../src/ui/tabs';
import { mountAlarmOverlay, requestNotificationPermission } from '../src/ui/alarmOverlay';

const idx = buildIndex(network as NetworkData);

function makeNoopHereCallbacks() {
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
    onToast: vi.fn(),
  };
}

describe('UI helpers (dom.ts)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('escapes HTML entities and builds deduplicated line chips with lumContrast and max limit', () => {
    expect(esc('<script>"a"&\'b\'</script>')).toBe(
      '&lt;script&gt;&quot;a&quot;&amp;&#39;b&#39;&lt;/script&gt;',
    );

    const dadarChips = lineChipsHtml(idx, 'r_dadar');
    expect(dadarChips).toContain('class="chip"');
    expect(dadarChips).toContain('>W<');
    expect(dadarChips).toContain('>C<');
    expect(dadarChips.match(/class="chip"/g)).toHaveLength(2);

    // L2A yellow (#ffd400) has high luminance -> dark #0b0b0b text
    const andheriChips = lineChipsHtml(idx, 'm2a_andheriwest');
    expect(andheriChips).toContain('#ffd400');
    expect(andheriChips).toContain('color:#0b0b0b');

    const capped = lineChipsHtml(idx, 'r_dadar', 1);
    expect(capped.match(/class="chip"/g)).toHaveLength(1);
  });

  it('opens and closes <dialog> safely both with and without native showModal()', () => {
    const dlg = document.createElement('dialog');
    document.body.appendChild(dlg);

    // Simulate jsdom without showModal/close
    Object.defineProperty(dlg, 'showModal', { value: undefined, configurable: true });
    Object.defineProperty(dlg, 'close', { value: undefined, configurable: true });

    openDialogSafe(dlg);
    expect(dlg.hasAttribute('open')).toBe(true);
    expect(dlg.classList.contains('on')).toBe(true);

    closeDialogSafe(dlg);
    expect(dlg.hasAttribute('open')).toBe(false);
    expect(dlg.classList.contains('on')).toBe(false);

    // Simulate native browser showModal/close
    const showModalSpy = vi.fn(() => dlg.setAttribute('open', ''));
    const closeSpy = vi.fn(() => dlg.removeAttribute('open'));
    Object.defineProperty(dlg, 'showModal', { value: showModalSpy, configurable: true });
    Object.defineProperty(dlg, 'close', { value: closeSpy, configurable: true });

    openDialogSafe(dlg);
    expect(showModalSpy).toHaveBeenCalledTimes(1);
    expect(dlg.classList.contains('on')).toBe(true);

    closeDialogSafe(dlg);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(dlg.classList.contains('on')).toBe(false);
  });

  it('displays and auto-clears toast notifications', () => {
    const toastEl = document.createElement('div');
    toastEl.className = 'toast';
    document.body.appendChild(toastEl);

    showToast(toastEl, 'Report copied', 2000);
    expect(toastEl.textContent).toBe('Report copied');
    expect(toastEl.classList.contains('on')).toBe(true);

    vi.advanceTimersByTime(2000);
    expect(toastEl.classList.contains('on')).toBe(false);
  });
});

describe('Snackbar action', () => {
  it('runs the action once and hides, and a later plain message has no button', () => {
    const el = document.createElement('div');
    const onAction = vi.fn();
    showToast(el, 'Switched', 2000, { label: 'Undo', onAction });
    el.querySelector('button')!.click();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(el.classList.contains('on')).toBe(false);
    showToast(el, 'Copied');
    expect(el.textContent).toBe('Copied');
    expect(el.querySelector('button')).toBeNull();
  });
});

describe('Sticky Header (header.ts)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<header class="top"></header>';
  });

  it('renders brand, live status pills, menu button, and ticket button', () => {
    const headerEl = document.querySelector<HTMLElement>('header.top')!;
    const onOpenMenu = vi.fn();
    const onOpenTicket = vi.fn();
    const onGpsAction = vi.fn();

    const header = mountHeader(headerEl, { onOpenMenu, onOpenTicket, onGpsAction });

    const base = createTrackerState();
    header.render({ tracker: base });
    expect(headerEl.querySelector('.brand')?.textContent).toBe('STN.');
    expect(headerEl.querySelector('.gps')?.textContent).toContain('GPS off');
    expect(headerEl.querySelector('.menu-btn .msr')).not.toBeNull();
    expect(headerEl.querySelector('.ticket-btn')?.textContent).toContain('Ticket');
    expect(headerEl.querySelector('.ticket-btn .msr')).not.toBeNull();
    expect(headerEl.querySelector('.ride-switch')?.getAttribute('data-mode')).toBe('local');
    expect(headerEl.querySelector('.ride-note')?.textContent).toContain('Suburban');

    // GPS LIVE
    const versova = idx.stationMap.get('m1_versova')!;
    const liveTracker = onGpsFix(
      { ...base, gpsActive: true },
      idx,
      { lat: versova.lat, lng: versova.lng, acc: 15, time: 1_000 },
    );
    header.render({ tracker: liveTracker });
    expect(headerEl.querySelector('.gps')?.textContent).toContain('GPS live');
    expect(headerEl.querySelector('.dot')?.classList.contains('on')).toBe(true);

    // ESTIMATED
    const manualEst = setManualPosition(base, idx, 'm3_bkc', 'L3', 1, 1_000);
    header.render({ tracker: manualEst });
    expect(headerEl.querySelector('.gps')?.textContent).toContain('Estimated');
    expect(headerEl.querySelector('.dot')?.classList.contains('est')).toBe(true);

    // MANUAL (static)
    const manualStatic = setManualPosition(base, idx, 'm3_bkc', 'L3', 0, 1_000);
    header.render({ tracker: manualStatic });
    expect(headerEl.querySelector('.gps')?.textContent).toContain('Manual');
    expect(headerEl.querySelector('.dot')?.classList.contains('manual')).toBe(true);

    // DEMO RIDE
    const demoTracker = onGpsFix(base, idx, { lat: versova.lat, lng: versova.lng, acc: 10, time: 1_000 }, undefined, 'demo');
    header.render({ tracker: demoTracker });
    expect(headerEl.querySelector('.gps')?.textContent).toContain('Demo ride');
    expect(headerEl.querySelector('.dot')?.classList.contains('on')).toBe(true);

    // GPS ERROR
    header.render({ tracker: base, gpsError: 'Location blocked' });
    expect(headerEl.querySelector('.gps')?.textContent).toContain('Location blocked');
    expect(headerEl.querySelector('.dot')?.classList.contains('err')).toBe(true);
    headerEl.querySelector<HTMLButtonElement>('.gps')!.click();
    expect(onGpsAction).toHaveBeenCalledTimes(1);

    headerEl.querySelector<HTMLButtonElement>('.menu-btn')!.click();
    headerEl.querySelector<HTMLButtonElement>('.ticket-btn')!.click();
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(onOpenTicket).toHaveBeenCalledTimes(1);

    header.destroy();
  });
});

describe('Here View (here.ts)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<section id="v-here" class="view on"></section>';
  });

  it('renders est: true mode with ESTIMATED · NO GPS, FROM EST. POSITION, [SNAP: AT <NEXT>], and nearby rows', () => {
    const container = document.querySelector<HTMLElement>('#v-here')!;
    const callbacks = makeNoopHereCallbacks();
    const here = mountHere(container, idx, callbacks);

    let tracker = setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 1, 10_000);
    tracker = tickDeadReckoning(tracker, idx, 48_000); // 38s elapsed -> between BKC and Dharavi

    const store = defaultStore();
    const alarm = evaluateTripAlarm(idx, null, null, false, tracker);

    here.render({ tracker, store, alarm, nowMs: 48_000 });
    here.openPage('nearby');

    const status = container.querySelector('.status')!;
    expect(status.classList.contains('est')).toBe(true);
    expect(status.textContent).toContain('Estimated · No GPS');
    expect(status.textContent).toContain('38s No GPS');

    expect(container.querySelector('#nbFrom')?.textContent).toBe('From estimated position');

    const snapBtn = container.querySelector<HTMLButtonElement>('.snap-btn');
    expect(snapBtn).not.toBeNull();
    expect(container.querySelector('.hero-name')?.textContent).toBe('Dharavi');
    expect(container.querySelector('.hero-name')?.textContent).not.toContain('/');
    expect(container.querySelector('.passed-lab')?.textContent).toContain('Passed');
    expect(snapBtn!.textContent).toContain('Snap: at Dharavi');
    snapBtn!.click();
    expect(callbacks.onSnapStation).toHaveBeenCalledWith('m3_dharavi');

    const nearbyRows = container.querySelectorAll('#nearby .row[data-s]');
    expect(nearbyRows).toHaveLength(6);
    expect(nearbyRows[0].textContent).toMatch(/min/);

    // Clicking a nearby station row notifies onSelectStation
    (nearbyRows[0] as HTMLButtonElement).click();
    expect(callbacks.onSelectStation).toHaveBeenCalledWith(
      nearbyRows[0].getAttribute('data-s'),
    );

    // Button 3 in manual moving mode shows PAUSE EST. and invokes onToggleEst
    const pauseBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.acts button')).find(
      (b) => b.textContent?.includes('Pause estimate'),
    );
    expect(pauseBtn).toBeDefined();
    pauseBtn!.click();
    expect(callbacks.onToggleEst).toHaveBeenCalledTimes(1);

    // Corridor bar includes [USE LIVE GPS] and direction flip
    const liveGpsBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.corridor-bar button'),
    ).find((b) => b.textContent?.includes('Use live GPS'));
    expect(liveGpsBtn).toBeDefined();
    liveGpsBtn!.click();
    expect(callbacks.onUseLiveGps).toHaveBeenCalledTimes(1);

    here.destroy();
  });

  it('displays [ON <CODE> INSTEAD?] when ambiguous corridor is detected', () => {
    const container = document.querySelector<HTMLElement>('#v-here')!;
    const callbacks = makeNoopHereCallbacks();
    const here = mountHere(container, idx, callbacks);

    // Jogeshwari-Ram Mandir WR corridor + noisy fix ~120 m closer to L7 Jogeshwari E-Goregaon E
    const jog = idx.stationMap.get('r_jogeshwari')!;
    const ram = idx.stationMap.get('r_rammandir')!;
    const wrMidLat = (jog.lat + ram.lat) / 2;
    const wrMidLng = (jog.lng + ram.lng) / 2;

    const l7Jog = idx.stationMap.get('m7_jogeshwarieast')!;
    const l7Gor = idx.stationMap.get('m7_goregaoneast')!;
    const l7MidLat = (l7Jog.lat + l7Gor.lat) / 2;
    const l7MidLng = (l7Jog.lng + l7Gor.lng) / 2;

    let tracker = { ...createTrackerState(), gpsActive: true };
    tracker = onGpsFix(tracker, idx, { lat: wrMidLat, lng: wrMidLng, acc: 20, time: 1_000 });
    tracker = onGpsFix(tracker, idx, {
      lat: (wrMidLat + l7MidLat) / 2 + (l7MidLat - wrMidLat) * 0.06,
      lng: (wrMidLng + l7MidLng) / 2 + (l7MidLng - wrMidLng) * 0.06,
      acc: 450,
      time: 5_000,
    });

    expect(tracker.line).toBe('WR');
    expect(tracker.state?.ambiguousLine).toBe('L7');

    const store = defaultStore();
    const alarm = evaluateTripAlarm(idx, null, null, false, tracker);
    here.render({ tracker, store, alarm, nowMs: 5_000 });

    const switchChip = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.corridor-bar button'),
    ).find((b) => b.textContent?.includes('On 7 instead?'));
    expect(switchChip).toBeDefined();
    switchChip!.click();
    expect(callbacks.onSwitchLine).toHaveBeenCalledWith('L7');

    const flipBtn = container.querySelector<HTMLButtonElement>(
      '.corridor-bar button[data-action="flip-dir"]',
    );
    expect(flipBtn).not.toBeNull();
    flipBtn!.click();
    expect(callbacks.onFlipDir).toHaveBeenCalledTimes(1);

    here.destroy();
  });

  it('renders active multi-leg alarm bar, quick commute bar, and WakeLock drop warning', async () => {
    const container = document.querySelector<HTMLElement>('#v-here')!;
    const callbacks = makeNoopHereCallbacks();
    const here = mountHere(container, idx, callbacks);

    // Mock WakeLock API
    const releaseListeners: Array<() => void> = [];
    const mockSentinel = {
      released: false,
      release: vi.fn().mockResolvedValue(undefined),
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === 'release') releaseListeners.push(cb);
      }),
      removeEventListener: vi.fn(),
    };
    const wakeRequest = vi.fn().mockResolvedValue(mockSentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: wakeRequest },
      configurable: true,
    });

    const plan = planRoute(idx, 'm1_sakinaka', 'm3_bkc', { trainSpeed: 'fast' })!;
    const trip = createActiveTrip(plan, 1_000);
    // Sakinaka -> Marol Naka on L1 is dir = -1 (towards Versova)
    const tracker = setManualPosition(createTrackerState(), idx, 'm1_sakinaka', 'L1', -1, 1_000);
    const store: StoreData = {
      ...defaultStore(),
      home: 'r_andheri',
      work: 'm3_bkc',
      activeTrip: trip,
    };
    const alarm = evaluateTripAlarm(idx, trip, null, false, tracker);

    here.render({ tracker, store, alarm, nowMs: 2_000 });

    // Active multi-leg alarm bar
    const alarmEl = container.querySelector('.alarm')!;
    expect(alarmEl.classList.contains('active')).toBe(true);
    expect(alarmEl.textContent).toContain('Leg 1 of 2 · Change at Marol Naka');
    expect(alarmEl.textContent).toContain('1 stop to Marol Naka (interchange)');

    const nextLegBtn = alarmEl.querySelector<HTMLButtonElement>('[data-action="next-leg"]')!;
    const clearBtn = alarmEl.querySelector<HTMLButtonElement>('[data-action="clear-alarm"]')!;
    nextLegBtn.click();
    clearBtn.click();
    expect(callbacks.onNextLeg).toHaveBeenCalledTimes(1);
    expect(callbacks.onClearAlarm).toHaveBeenCalledTimes(1);

    // Home / Work tiles
    const homeBtn = container.querySelector<HTMLButtonElement>('[data-quick-tile="home"]')!;
    const workBtn = container.querySelector<HTMLButtonElement>('[data-quick-tile="work"]')!;
    expect(homeBtn.closest('.trip-card')?.textContent).toContain('Andheri');
    expect(workBtn.closest('.trip-card')?.textContent).toContain('BKC');
    homeBtn.click();
    workBtn.click();
    expect(callbacks.onQuickCommute).toHaveBeenNthCalledWith(1, 'home');
    expect(callbacks.onQuickCommute).toHaveBeenNthCalledWith(2, 'work');

    // WakeLock acquisition & release warning banner
    const screenBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-wake"]')!;
    screenBtn.click();
    await Promise.resolve();
    expect(wakeRequest).toHaveBeenCalledWith('screen');

    const warnBanner = container.querySelector<HTMLElement>('.wakelock-warn')!;
    expect(warnBanner.classList.contains('on')).toBe(false);

    for (const cb of releaseListeners) cb();
    expect(warnBanner.classList.contains('on')).toBe(true);

    // Also verify visibilitychange to hidden triggers warning while tracking/alarming
    here.dismissWakeWarn();
    expect(warnBanner.classList.contains('on')).toBe(false);

    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      configurable: true,
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(warnBanner.classList.contains('on')).toBe(true);

    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
    here.destroy();
  });

  it('handles OFF NETWORK, RESUME EST., DEMO RIDE/STOP DEMO, FINAL STOP alarm, and strip clicks', () => {
    const container = document.querySelector<HTMLElement>('#v-here')!;
    const callbacks = makeNoopHereCallbacks();
    const here = mountHere(container, idx, callbacks);

    // 1. OFF NETWORK state hides corridor bar and shows nearest station + TO STATION
    const offTracker = onGpsFix(
      { ...createTrackerState(), gpsActive: true },
      idx,
      { lat: 19.07, lng: 72.7, acc: 25, time: 1_000 },
    );
    here.renderHere({
      tracker: offTracker,
      store: defaultStore(),
      alarm: evaluateTripAlarm(idx, null, null, false, offTracker),
      nowMs: 1_000,
    });
    expect(container.querySelector('.status')?.textContent).toContain('Off network');
    expect(container.querySelector<HTMLElement>('.corridor-bar')?.hidden).toBe(true);
    expect(container.querySelector('.cell-dist-lab')?.textContent).toBe('To station');
    expect(container.querySelector('[data-action="toggle-gps"]')?.textContent).toBe('Stop GPS');
    expect(container.querySelector('[data-action="act-third"] .act-t')?.textContent).toBe('Demo ride');
    expect((container.querySelector('.acts') as HTMLElement).hidden).toBe(true);

    container.querySelector<HTMLButtonElement>('[data-action="toggle-gps"]')!.click();
    container.querySelector<HTMLButtonElement>('[data-action="act-third"]')!.click();
    expect(callbacks.onToggleGps).toHaveBeenCalledTimes(1);
    expect(callbacks.onToggleDemo).toHaveBeenCalledTimes(1);

    // 2. Paused estimation shows RESUME EST.; final trip leg shows FINAL STOP and omits NEXT LEG
    const plan = planRoute(idx, 'm1_sakinaka', 'm3_bkc', { trainSpeed: 'fast' })!;
    const finalTrip = advanceTripLeg(createActiveTrip(plan, 1_000))!;
    const pausedManual = toggleEstimating(
      setManualPosition(createTrackerState(), idx, 'm3_marolnaka', 'L3', 1, 1_000),
      2_000,
    );
    const finalAlarm = evaluateTripAlarm(idx, finalTrip, null, false, pausedManual);
    here.renderHere({
      tracker: pausedManual,
      store: { ...defaultStore(), activeTrip: finalTrip },
      alarm: finalAlarm,
      nowMs: 3_000,
    });

    expect(container.querySelector('.acts [data-action="act-third"] .act-t')?.textContent).toBe('Resume estimate');
    expect(container.querySelector('.alarm')?.textContent).toContain('Leg 2 of 2 · Final stop · BKC');
    expect(container.querySelector('[data-action="next-leg"]')).toBeNull();
    expect(container.querySelector('[data-action="clear-alarm"]')).not.toBeNull();

    // Strip station click opens sheet for that station
    const stripBkc = container.querySelector<HTMLButtonElement>('.strip .s[data-s="m3_bkc"]')!;
    expect(stripBkc.classList.contains('dest')).toBe(true);
    stripBkc.click();
    expect(callbacks.onSelectStation).toHaveBeenCalledWith('m3_bkc');

    // Demo mode shows STOP DEMO
    const versova = idx.stationMap.get('m1_versova')!;
    const demoTracker = onGpsFix(
      createTrackerState(),
      idx,
      { lat: versova.lat, lng: versova.lng, acc: 15, time: 1_000 },
      undefined,
      'demo',
    );
    here.renderHere({
      tracker: demoTracker,
      store: defaultStore(),
      alarm: evaluateTripAlarm(idx, null, null, false, demoTracker),
      nowMs: 1_000,
    });
    expect(container.querySelector('.acts [data-action="act-third"] .act-t')?.textContent).toBe('Stop demo');

    here.destroy();
  });

  it('opens destination search, shows the crowd chip and last-train banner, and promotes the commute', () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const onOpenRouteSearch = vi.fn();
    const here = mountHere(view, idx, { ...makeNoopHereCallbacks(), onOpenRouteSearch });

    view.querySelector<HTMLButtonElement>('[data-action="open-route"]')!.click();
    expect(onOpenRouteSearch).toHaveBeenCalledTimes(1);

    const morning = new Date(2026, 11, 16, 9, 0, 0).getTime();
    const tracker = setManualPosition(createTrackerState(), idx, 'r_andheri', 'WR', -1, morning);
    const store: StoreData = { ...defaultStore(), home: 'r_andheri', work: 'r_churchgate' };
    const alarm = evaluateTripAlarm(idx, null, null, false, tracker);
    const chip = view.querySelector<HTMLElement>('.hero-crowd')!;
    const banner = view.querySelector<HTMLElement>('.here-night')!;

    here.render({ tracker, store, alarm, nowMs: morning });
    expect(chip.hidden).toBe(true);
    expect(banner.hidden).toBe(true);
    const firstTile = view.querySelector<HTMLElement>('.trip-card')!;
    expect(firstTile.dataset.trip).toBe('work');
    expect(firstTile.classList.contains('is-suggested')).toBe(true);
    expect(firstTile.textContent).toMatch(/Andheri[\s\S]*Churchgate[\s\S]*~\d+ min · by \d{1,2}:\d\d (AM|PM)/);

    localStorage.setItem(
      'stn-station-crowd',
      JSON.stringify({ r_andheri: { level: 'packed', count: 2, updatedAt: morning } }),
    );
    resetStationCrowdCacheForTest();
    here.render({ tracker, store, alarm, nowMs: morning });
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toBe('Packed');

    here.render({ tracker, store, alarm, nowMs: new Date(2026, 11, 16, 23, 45, 0).getTime() });
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toMatch(/Western typically ~12:45 AM, about 1 h left/);
    expect(view.querySelector('.is-suggested')).toBeNull();

    localStorage.removeItem('stn-station-crowd');
    resetStationCrowdCacheForTest();
    here.destroy();
  });

  it('shows the banner until a ride starts, then puts the live card above the trips', () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const onSetPlace = vi.fn();
    const here = mountHere(view, idx, { ...makeNoopHereCallbacks(), onSetPlace });
    const hero = view.querySelector<HTMLElement>('.home-hero')!;
    const tripsFirst = (): boolean =>
      Boolean(view.querySelector('.trips')!.compareDocumentPosition(view.querySelector('.live-card')!) & Node.DOCUMENT_POSITION_FOLLOWING);
    const off = createTrackerState();
    const alarm = evaluateTripAlarm(idx, null, null, false, off);
    const nowMs = new Date(2026, 11, 16, 13, 0, 0).getTime();

    here.render({ tracker: off, store: defaultStore(), alarm, nowMs });
    expect(hero.hidden).toBe(false);
    expect(tripsFirst()).toBe(true);
    view.querySelector<HTMLButtonElement>('[data-set-place="home"]')!.click();
    expect(onSetPlace).toHaveBeenCalledWith('home');

    const tracker = setManualPosition(createTrackerState(), idx, 'r_andheri', 'WR', -1, 1_000);
    here.render({ tracker, store: defaultStore(), alarm, nowMs });
    expect(hero.hidden).toBe(true);
    expect(tripsFirst()).toBe(false);

    here.render({ tracker: off, store: defaultStore(), alarm, nowMs });
    expect(hero.hidden).toBe(false);
    expect(tripsFirst()).toBe(true);

    here.render({ tracker: off, store: defaultStore(), alarm, nowMs: new Date(2026, 11, 16, 23, 45, 0).getTime() });
    expect(hero.hidden).toBe(false);
    expect(tripsFirst()).toBe(false);
    here.destroy();
  });

  it('glides one train marker along the strip and fades the stops behind it', () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const here = mountHere(view, idx, makeNoopHereCallbacks());
    const wr = idx.lineMap.get('WR')!;
    const alarm = evaluateTripAlarm(idx, null, null, false, createTrackerState());
    const renderAt = (stationId: string) => {
      const tracker = setManualPosition(createTrackerState(), idx, stationId, 'WR', -1, 1_000);
      here.render({ tracker, store: defaultStore(), alarm });
      return view.querySelector<HTMLElement>('.strip-train')!;
    };
    const stop = (id: string) => view.querySelector<HTMLElement>(`.strip .s[data-s="${id}"]`)!;

    const train = renderAt('r_andheri');
    expect(Number(train.style.getPropertyValue('--at'))).toBe(wr.stations.indexOf('r_andheri'));
    expect(stop('r_jogeshwari').classList.contains('passed')).toBe(true);
    expect(stop('r_andheri').classList.contains('passed')).toBe(false);
    expect(stop('r_bandra').classList.contains('passed')).toBe(false);

    // Same element after moving, so the CSS transition can run.
    expect(renderAt('r_bandra')).toBe(train);
    expect(Number(train.style.getPropertyValue('--at'))).toBe(wr.stations.indexOf('r_bandra'));
    expect(stop('r_andheri').classList.contains('passed')).toBe(true);
    here.destroy();
  });

  it('does not claim to be arriving while the stops left are unknown', () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const here = mountHere(view, idx, makeNoopHereCallbacks());
    const base = evaluateTripAlarm(idx, null, null, false, createTrackerState());
    const alarm = { ...base, active: true, targetId: 'r_andheri', targetName: 'Andheri', stopsLeft: null };
    here.render({ tracker: createTrackerState(), store: defaultStore(), alarm });
    expect(view.querySelector('.live-eta-meta')?.textContent).toBe('Starts when you move');
    here.render({ tracker: createTrackerState(), store: defaultStore(), alarm: { ...alarm, stopsLeft: 0 } });
    expect(view.querySelector('.live-eta-meta')?.textContent).toBe('Arriving now');
    here.destroy();
  });

  it('names the closer station when between stops with no direction yet', () => {
    const view = document.createElement('section');
    document.body.appendChild(view);
    const here = mountHere(view, idx, makeNoopHereCallbacks());
    const from = idx.stationMap.get('r_andheri')!;
    const to = idx.stationMap.get('r_jogeshwari')!;
    const heroAt = (frac: number): string | null | undefined => {
      const lat = from.lat + (to.lat - from.lat) * frac;
      const lng = from.lng + (to.lng - from.lng) * frac;
      const tracker = onGpsFix(createTrackerState(), idx, { lat, lng, acc: 15, time: 1_000 });
      expect(tracker.state?.state).toBe('between');
      expect(tracker.dir).toBe(0);
      here.render({ tracker, store: defaultStore(), alarm: evaluateTripAlarm(idx, null, null, false, tracker) });
      expect(view.querySelector('.hero-pre')?.textContent).toBe('Nearest stop');
      expect(view.querySelector('.strip .me')?.textContent).toBe(view.querySelector('.hero-name')?.textContent);
      return view.querySelector('.hero-name')?.textContent;
    };
    expect(heroAt(0.3)).toBe('Andheri');
    expect(heroAt(0.7)).toBe('Jogeshwari');
    here.destroy();
  });

  it('keeps Nearby, Tips, Tools and Helplines on their own pages until opened', () => {
    const container = document.querySelector<HTMLElement>('#v-here')!;
    const here = mountHere(container, idx, makeNoopHereCallbacks());
    const page = (id: string): HTMLElement => container.querySelector<HTMLElement>(`[data-page="${id}"]`)!;

    expect(here.isPageOpen()).toBe(false);
    container.querySelector<HTMLButtonElement>('[data-open-page="nearby"]')!.click();
    expect(page('nearby').hasAttribute('open')).toBe(true);

    here.openPage('help');
    expect(page('nearby').hasAttribute('open')).toBe(false);
    expect(page('help').querySelector('a[href="tel:112"]')).not.toBeNull();

    page('help').querySelector<HTMLButtonElement>('[data-action="close-page"]')!.click();
    expect(here.isPageOpen()).toBe(false);
    here.destroy();
  });
});

describe('Navigation drawer (drawer.ts)', () => {
  it('opens, reports the chosen item and closes', async () => {
    document.body.innerHTML = '<dialog id="drawer"></dialog>';
    const el = document.querySelector<HTMLElement>('#drawer')!;
    const onSelect = vi.fn();
    const drawer = mountDrawer(el, onSelect);
    drawer.open({ dark: false });
    expect(el.hasAttribute('open')).toBe(true);
    expect(el.querySelector('[data-drawer="theme"]')?.textContent).toContain('Dark theme');
    el.querySelector<HTMLButtonElement>('[data-drawer="settings"]')!.click();
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith('settings'));
    expect(el.hasAttribute('open')).toBe(false);
  });
});

describe('Network choice', () => {
  it('is picked in the menu, which stays open', () => {
    document.body.innerHTML = '<dialog id="drawer"></dialog>';
    const el = document.querySelector<HTMLElement>('#drawer')!;
    const onNetworks = vi.fn();
    mountDrawer(el, vi.fn(), onNetworks).open({ dark: false, networks: 'both' });
    const metro = el.querySelector<HTMLButtonElement>('[data-networks="metro"]')!;
    expect(metro.getAttribute('aria-pressed')).toBe('false');
    metro.click();
    expect(onNetworks).toHaveBeenCalledWith('metro');
    expect(metro.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('[data-networks="both"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(el.hasAttribute('open')).toBe(true);
  });

  it('survives a save, and puts the rider on the only network shown', () => {
    const saved = patchStore(idx, defaultStore(), { networks: 'metro' });
    expect(saved.networks).toBe('metro');
    expect(saved.rideMode).toBe('metro');
    expect(patchStore(idx, saved, { networks: 'both' }).rideMode).toBe('metro');
  });

  it('hides the Local / Metro switch when only one is used', () => {
    document.body.innerHTML = '<header class="top"></header>';
    const el = document.querySelector<HTMLElement>('header.top')!;
    const header = mountHeader(el, { onOpenTicket: vi.fn() });
    header.render({ tracker: createTrackerState(), rideMode: 'metro', showSwitch: false });
    expect(el.querySelector<HTMLElement>('.ride-switch')!.hidden).toBe(true);
    header.render({ tracker: createTrackerState(), rideMode: 'metro', showSwitch: true });
    expect(el.querySelector<HTMLElement>('.ride-switch')!.hidden).toBe(false);
    header.destroy();
  });
});

describe('Tabs (tabs.ts)', () => {
  it('shows one panel at a time by tap and arrow key', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const items = ['a', 'b'].map((id) => ({ id, label: id, body: id }));
    root.innerHTML = tabsHtml('x', items, 'a');
    const onChange = vi.fn();
    bindTabs(root, onChange);
    const panel = (id: string): HTMLElement => root.querySelector<HTMLElement>(`#panel-x-${id}`)!;
    expect([panel('a').hidden, panel('b').hidden]).toEqual([false, true]);
    root.querySelector<HTMLElement>('#tab-x-b')!.click();
    expect([panel('a').hidden, panel('b').hidden]).toEqual([true, false]);
    expect(onChange).toHaveBeenCalledWith('x', 'b');
    root.querySelector('#tab-x-b')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(panel('a').hidden).toBe(false);
    root.remove();
  });
});

describe('morphHtml (dom.ts)', () => {
  it('keeps unchanged elements, open folds and ripples in place', () => {
    const el = document.createElement('div');
    morphHtml(el, '<details><summary>A</summary>1</details><button class="x">Go</button>');
    const details = el.querySelector('details')!;
    const btn = el.querySelector('button')!;
    details.open = true;
    btn.dataset.mdRipple = '1';
    btn.append(document.createElement('md-ripple'));

    morphHtml(el, '<details><summary>A</summary>2</details><button class="y">Stop</button><p>new</p>');
    expect(el.querySelector('details')).toBe(details);
    expect(details.open).toBe(true);
    expect(details.textContent).toBe('A2');
    expect(el.querySelector('button')).toBe(btn);
    expect(btn.className).toBe('y');
    expect(btn.textContent).toBe('Stop');
    expect(btn.querySelector('md-ripple')).not.toBeNull();
    expect(el.querySelector('p')?.textContent).toBe('new');
  });

  it('replaces an element whose data-key changed, and drops extras', () => {
    const el = document.createElement('div');
    morphHtml(el, '<div data-key="a">x</div><i></i>');
    const first = el.firstElementChild;
    morphHtml(el, '<div data-key="b">x</div>');
    expect(el.firstElementChild).not.toBe(first);
    expect(el.children).toHaveLength(1);
  });

  it('creates SVG children in the SVG namespace', () => {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    morphHtml(g, '<circle r="2"/>');
    const circle = g.firstElementChild!;
    expect(circle.namespaceURI).toBe('http://www.w3.org/2000/svg');
    morphHtml(g, '<circle r="3"/>');
    expect(g.firstElementChild).toBe(circle);
    expect(circle.getAttribute('r')).toBe('3');
  });
});

describe('Station Sheet (sheet.ts)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<dialog class="sheet"></dialog>';
  });

  it('reveals 3-way I\'M HERE choices (PIN STATIC, → TOWARDS, ← TOWARDS) and invokes dir = 1', () => {
    const dlg = document.querySelector<HTMLDialogElement>('dialog.sheet')!;
    const onSetHere = vi.fn();
    const sheet = mountSheet(dlg, idx, {
      onSetHere,
      onAlarmHere: vi.fn(),
      onRouteFrom: vi.fn(),
      onRouteTo: vi.fn(),
      onSetHome: vi.fn(),
      onSetWork: vi.fn(),
    });

    sheet.open('m3_bkc', { preferredLineId: 'L3' });
    expect(sheet.isOpen()).toBe(true);
    expect(dlg.querySelector('.hd .big')?.textContent).toBe('BKC');
    expect(dlg.querySelector('.hd .lab')?.textContent).toContain('OSM verified');

    const dirGrid = dlg.querySelector<HTMLElement>('.dir-grid')!;
    expect(dirGrid.hidden).toBe(true);

    const hereBtn = dlg.querySelector<HTMLButtonElement>('[data-sheet-action="here"]')!;
    hereBtn.click();
    expect(dirGrid.hidden).toBe(false);
    expect(hereBtn.getAttribute('aria-expanded')).toBe('true');
    expect(hereBtn.getAttribute('aria-controls')).toBe('sheetDirGrid');
    expect(document.activeElement).toBe(dirGrid.querySelector('button'));

    const staticBtn = dirGrid.querySelector<HTMLButtonElement>('[data-dir="0"]')!;
    const fwdBtn = dirGrid.querySelector<HTMLButtonElement>('[data-dir="1"]')!;
    const revBtn = dirGrid.querySelector<HTMLButtonElement>('[data-dir="-1"]')!;

    expect(staticBtn.textContent).toContain('Pin static');
    expect(fwdBtn.textContent).toContain('→ Towards Cuffe Parade');
    expect(revBtn.textContent).toContain('← Towards Aarey JVLR');

    fwdBtn.click();
    expect(onSetHere).toHaveBeenCalledWith('m3_bkc', 'L3', 1);
    expect(sheet.isOpen()).toBe(false);
    expect(hereBtn.getAttribute('aria-expanded')).toBe('false');

    sheet.destroy();
  });

  it('omits out-of-bounds direction at terminal stations and offers line selector on interchanges', () => {
    const dlg = document.querySelector<HTMLDialogElement>('dialog.sheet')!;
    const onSetHere = vi.fn();
    const sheet = mountSheet(dlg, idx, {
      onSetHere,
      onAlarmHere: vi.fn(),
      onRouteFrom: vi.fn(),
      onRouteTo: vi.fn(),
      onSetHome: vi.fn(),
      onSetWork: vi.fn(),
    });

    // Terminal start station (Versova on L1) has PIN STATIC + → TOWARDS Ghatkopar only
    sheet.open('m1_versova');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="here"]')!.click();
    const dirGrid = dlg.querySelector<HTMLElement>('.dir-grid')!;
    expect(dirGrid.querySelector('[data-dir="0"]')).not.toBeNull();
    expect(dirGrid.querySelector('[data-dir="1"]')).not.toBeNull();
    expect(dirGrid.querySelector('[data-dir="-1"]')).toBeNull();

    // Multi-line interchange (Dadar serves WR and CR) lets user switch boarded line
    sheet.open('r_dadar', { preferredLineId: 'WR' });
    expect(dlg.querySelector('.hd .lab')?.textContent).toContain('OSM verified');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="here"]')!.click();

    const crBtn = dirGrid.querySelector<HTMLButtonElement>('[data-select-line="CR"]')!;
    expect(crBtn).not.toBeNull();
    crBtn.click();
    expect(document.activeElement).toBe(dirGrid.querySelector('[data-select-line="CR"]'));

    const crFwd = dirGrid.querySelector<HTMLButtonElement>('[data-dir="1"]')!;
    expect(crFwd.textContent).toContain('→ Towards Kalyan');
    crFwd.click();
    expect(onSetHere).toHaveBeenCalledWith('r_dadar', 'CR', 1);

    // Approx verification badge check
    sheet.open('r_gavhan');
    expect(dlg.querySelector('.hd .lab')?.textContent).toContain('Approximate');

    sheet.destroy();
  });

  it('wires ALARM HERE, ROUTE FROM/TO, SET HOME/WORK, WALK IN MAPS, COPY FIX REPORT, and CLOSE', async () => {
    const dlg = document.querySelector<HTMLDialogElement>('dialog.sheet')!;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const onAlarmHere = vi.fn();
    const onRouteFrom = vi.fn();
    const onRouteTo = vi.fn();
    const onSetHome = vi.fn();
    const onSetWork = vi.fn();
    const onOpenMaps = vi.fn();
    const onToast = vi.fn();

    const sheet = mountSheet(dlg, idx, {
      onSetHere: vi.fn(),
      onAlarmHere,
      onRouteFrom,
      onRouteTo,
      onSetHome,
      onSetWork,
      onOpenMaps,
      onToast,
    });

    sheet.open('m3_bkc', {
      gpsMode: 'gps',
      gpsFix: { lat: 19.0601, lng: 72.8551, acc: 12, time: 1_000 },
    });

    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="alarm"]')!.click();
    expect(onAlarmHere).toHaveBeenCalledWith('m3_bkc');
    expect(sheet.isOpen()).toBe(false);

    sheet.open('m3_bkc');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="from"]')!.click();
    expect(onRouteFrom).toHaveBeenCalledWith('m3_bkc');

    sheet.open('m3_bkc');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="to"]')!.click();
    expect(onRouteTo).toHaveBeenCalledWith('m3_bkc');

    sheet.open('m3_bkc');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="home"]')!.click();
    expect(onSetHome).toHaveBeenCalledWith('m3_bkc');

    sheet.open('m3_bkc');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="work"]')!.click();
    expect(onSetWork).toHaveBeenCalledWith('m3_bkc');

    sheet.open('m3_bkc');
    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="maps"]')!.click();
    expect(onOpenMaps).toHaveBeenCalledTimes(1);
    expect(onOpenMaps.mock.calls[0][1]).toContain('google.com/maps');

    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="report"]')!.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('BKC');
    expect(writeText.mock.calls[0][0]).toContain('m3_bkc');

    dlg.querySelector<HTMLButtonElement>('[data-sheet-action="close"]')!.click();
    expect(sheet.isOpen()).toBe(false);

    // Escape key & backdrop click close the sheet cleanly
    sheet.open('m3_bkc');
    expect(sheet.isOpen()).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(sheet.isOpen()).toBe(false);

    sheet.open('m3_bkc');
    expect(sheet.isOpen()).toBe(true);
    dlg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(sheet.isOpen()).toBe(false);

    sheet.destroy();
  });
});

describe('Alarm Overlay (alarmOverlay.ts)', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div class="boom"></div>';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders CHANGE AT for interchange vs GET READY · NEXT STOP for final and calls onDismiss', () => {
    const boomEl = document.querySelector<HTMLElement>('.boom')!;
    const onDismiss = vi.fn();

    const oscStart = vi.fn();
    const oscStop = vi.fn();
    const oscConnect = vi.fn().mockReturnValue({ connect: vi.fn() });
    const mockOsc = {
      type: 'sine',
      frequency: { value: 440 },
      connect: oscConnect,
      start: oscStart,
      stop: oscStop,
    };
    const mockCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      resume: vi.fn().mockResolvedValue(undefined),
      createOscillator: vi.fn(() => mockOsc),
      createGain: vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn() })),
    };
    vi.stubGlobal(
      'AudioContext',
      vi.fn(() => mockCtx),
    );
    const vibrateSpy = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrateSpy, configurable: true });

    const overlay = mountAlarmOverlay(boomEl, { onDismiss });

    // Interchange alarm
    overlay.trigger({
      active: true,
      hit: true,
      kind: 'interchange',
      targetId: 'm1_marolnaka',
      targetName: 'Marol Naka',
      stopsLeft: 1,
      distM: 400,
      message: 'Next stop! Change at Marol Naka',
    });

    expect(overlay.isOpen()).toBe(true);
    expect(boomEl.classList.contains('on')).toBe(true);
    expect(boomEl.querySelector('.lab')?.textContent).toBe('Change at');
    expect(boomEl.querySelector('.big')?.textContent).toBe('Marol Naka');
    expect(boomEl.querySelector('button')?.textContent).toBe('Got off');
    expect(mockOsc.type).toBe('square');
    expect(mockOsc.frequency.value).toBe(880);
    expect(oscStart).toHaveBeenCalled();
    expect(vibrateSpy).toHaveBeenCalled();

    boomEl.querySelector('button')!.click();
    expect(overlay.isOpen()).toBe(false);
    expect(onDismiss).toHaveBeenCalledWith('interchange');

    // Final stop alarm
    overlay.trigger({
      active: true,
      hit: true,
      kind: 'final',
      targetId: 'm3_bkc',
      targetName: 'BKC',
      stopsLeft: 1,
      distM: 500,
      message: 'Next stop! BKC',
    });

    expect(overlay.isOpen()).toBe(true);
    expect(boomEl.querySelector('.lab')?.textContent).toBe('Next stop');
    expect(boomEl.querySelector('.big')?.textContent).toBe('BKC');
    expect(boomEl.querySelector('button')?.textContent).toBe('Get off');

    boomEl.querySelector('button')!.click();
    expect(overlay.isOpen()).toBe(false);
    expect(onDismiss).toHaveBeenCalledWith('final');

    overlay.destroy();
  });

  it('moves focus to dismiss, traps Tab, inerts the background and restores focus', () => {
    document.body.innerHTML =
      '<div id="app"><button id="opener" type="button">OPEN</button><div class="boom"></div></div>';
    const opener = document.getElementById('opener') as HTMLButtonElement;
    const boomEl = document.querySelector<HTMLElement>('.boom')!;
    const onDismiss = vi.fn();
    const overlay = mountAlarmOverlay(boomEl, { onDismiss });

    opener.focus();
    expect(document.activeElement).toBe(opener);

    overlay.trigger({
      active: true,
      hit: true,
      kind: 'final',
      targetId: 'm3_bkc',
      targetName: 'BKC',
      stopsLeft: 1,
      distM: 300,
      message: 'Next stop! BKC',
    });

    const dismiss = boomEl.querySelector<HTMLButtonElement>('button')!;
    expect(document.activeElement).toBe(dismiss);
    expect(opener.hasAttribute('inert')).toBe(true);
    expect(boomEl.getAttribute('role')).toBe('alertdialog');
    expect(boomEl.getAttribute('aria-labelledby')).toBeTruthy();

    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dismiss);

    dismiss.click();
    expect(overlay.isOpen()).toBe(false);
    expect(opener.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onDismiss).toHaveBeenCalledWith('final');
    overlay.destroy();
  });

  it('requests notification permission and fires Notification safely when granted', async () => {
    const boomEl = document.querySelector<HTMLElement>('.boom')!;
    const notifSpy = vi.fn();
    const requestPermission = vi.fn().mockResolvedValue('granted');

    class MockNotification {
      static permission: NotificationPermission = 'default';
      static requestPermission = async () => {
        const res = await requestPermission();
        MockNotification.permission = res;
        return res;
      };
      constructor(title: string, options?: NotificationOptions) {
        notifSpy(title, options);
      }
    }
    vi.stubGlobal('Notification', MockNotification);

    const perm = await requestNotificationPermission();
    expect(perm).toBe('granted');
    expect(requestPermission).toHaveBeenCalledTimes(1);

    const overlay = mountAlarmOverlay(boomEl, { onDismiss: vi.fn() });
    overlay.trigger({
      active: true,
      hit: true,
      kind: 'final',
      targetId: 'm3_bkc',
      targetName: 'BKC',
      stopsLeft: 1,
      distM: 300,
      message: 'Next stop! BKC',
    });
    expect(notifSpy).toHaveBeenCalledTimes(1);
    expect(notifSpy.mock.calls[0][0]).toContain('BKC');

    overlay.destroy();
  });

  it('safely operates when AudioContext and Notification are unavailable', async () => {
    const boomEl = document.querySelector<HTMLElement>('.boom')!;
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    vi.stubGlobal('Notification', undefined);

    expect(await requestNotificationPermission()).toBe('unsupported');

    const overlay = mountAlarmOverlay(boomEl, { onDismiss: vi.fn() });
    expect(() => {
      overlay.unlockAudio();
      overlay.trigger({
        active: true,
        hit: true,
        kind: 'final',
        targetId: 'm3_bkc',
        targetName: 'BKC',
        stopsLeft: 1,
        distM: 300,
        message: 'Next stop! BKC',
      });
    }).not.toThrow();
    expect(overlay.isOpen()).toBe(true);

    overlay.destroy();
  });
});
