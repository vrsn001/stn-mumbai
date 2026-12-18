// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute, type RoutePlan } from '../src/core/router';
import { defaultStore, type StoreData } from '../src/core/store';
import { createTrackerState, setManualPosition } from '../src/core/tracker';
import { filterStations, mountRoute } from '../src/ui/route';
import { meSchematicPoint, mountMap, schematicPoint } from '../src/ui/map';
import { mountLines } from '../src/ui/lines';
import {
  MUMBAI_ONE_ANDROID_PACKAGE,
  mountTicket,
  resolveMumbaiOneUrl,
  resolveRapidoUrl,
} from '../src/ui/ticket';

const idx = buildIndex(network as NetworkData);

function mountRouteHarness(initial: Partial<StoreData> = {}) {
  document.body.innerHTML = '<div id="r"></div><dialog id="p"></dialog>';
  const container = document.getElementById('r')!;
  const picker = document.getElementById('p')!;
  let store: StoreData = { ...defaultStore(), ...initial };
  const cb = {
    onPatch: vi.fn(),
    onStartTrip: vi.fn(),
    onShowOnMap: vi.fn(),
    onOpenTicket: vi.fn(),
    onToast: vi.fn(),
  };
  const ctrl = mountRoute(container, picker, idx, cb);
  cb.onPatch.mockImplementation((patch: Partial<StoreData>) => {
    store = { ...store, ...patch };
    ctrl.render({ store, meStationId: 'r_andheri' });
  });
  ctrl.render({ store, meStationId: 'r_andheri' });
  return { container, picker, ctrl, cb, getStore: () => store };
}

describe('Route station picker', () => {
  it('filters by station name and line code, merging same-name interchange stations', () => {
    const andheri = filterStations(idx, 'andheri');
    expect(andheri.length).toBeGreaterThan(0);
    expect(andheri.some((e) => e.station.name === 'Andheri')).toBe(true);
    const names = andheri.map((e) => e.station.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length); // no duplicate names

    const l3 = filterStations(idx, 'L3');
    expect(l3.length).toBeGreaterThan(0);
    expect(filterStations(idx, 'zzzzqq')).toEqual([]);
    expect(filterStations(idx, '').length).toBeGreaterThan(50);
  });

  it('opens a datalist-free picker, shows line chips and selects a station', () => {
    const { container, picker, cb } = mountRouteHarness();
    expect(container.querySelector('datalist')).toBeNull();
    expect(picker.querySelector('datalist')).toBeNull();

    container.querySelector<HTMLElement>('[data-pick="from"]')!.click();
    expect(picker.hasAttribute('open') || picker.classList.contains('on')).toBe(true);

    const input = picker.querySelector<HTMLInputElement>('input')!;
    input.value = 'Andheri';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    const rows = picker.querySelectorAll<HTMLElement>('[data-station]');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].textContent).toContain('Andheri');
    expect(rows[0].querySelector('.chip')).not.toBeNull();

    rows[0].click();
    expect(cb.onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ routeFrom: rows[0].dataset.station }),
    );
    expect(picker.hasAttribute('open') || picker.classList.contains('on')).toBe(false);
  });

  it('FAST / SLOW toggle patches trainSpeed and recalculates the route summary', () => {
    const { container, cb } = mountRouteHarness({
      routeFrom: 'r_churchgate',
      routeTo: 'r_borivali',
      trainSpeed: 'fast',
    });
    const fast = planRoute(idx, 'r_churchgate', 'r_borivali', { trainSpeed: 'fast' })!;
    const slow = planRoute(idx, 'r_churchgate', 'r_borivali', { trainSpeed: 'slow' })!;
    expect(fast.totalMinutes).toBeLessThan(slow.totalMinutes);

    expect(container.querySelector('.sum')?.textContent).toContain(`${Math.round(fast.totalMinutes)} min`);
    expect(container.querySelectorAll('.leg').length).toBeGreaterThan(0);

    expect(container.querySelector('.sum')?.textContent).not.toMatch(/\d\.\d/);
    container.querySelector<HTMLElement>('[data-speed="slow"]')!.click();
    expect(cb.onPatch).toHaveBeenCalledWith({ trainSpeed: 'slow' });
    expect(container.querySelector('.sum')?.textContent).toContain(`${Math.round(slow.totalMinutes)} min`);
    expect(container.querySelector('[data-speed="slow"]')?.classList.contains('on')).toBe(true);
  });

  it('wires START TRIP ALARM, SHOW ON MAP and BUY TICKET actions with the plan', () => {
    const { container, cb } = mountRouteHarness({
      routeFrom: 'r_churchgate',
      routeTo: 'r_borivali',
    });
    container.querySelector<HTMLElement>('[data-route-action="alarm"]')!.click();
    container.querySelector<HTMLElement>('[data-route-action="map"]')!.click();
    container.querySelector<HTMLElement>('[data-route-action="ticket"]')!.click();
    const plan = cb.onStartTrip.mock.calls[0][0] as RoutePlan;
    expect(plan.fromId).toBe('r_churchgate');
    expect(plan.toId).toBe('r_borivali');
    expect(cb.onShowOnMap).toHaveBeenCalledWith(plan);
    expect(cb.onOpenTicket).toHaveBeenCalled();
    expect(container.querySelector('[data-route-action="ticket"]')?.textContent).toContain(
      'Mumbai One',
    );
  });

  it('labels FROM/TO context, marks the selected option, and restores focus after choosing', () => {
    const { container, picker, cb } = mountRouteHarness({ routeFrom: 'r_churchgate' });

    container.querySelector<HTMLElement>('[data-pick="from"]')!.click();
    expect(picker.querySelector('.picker-context .lab')?.textContent).toBe('Pick from');
    const input = picker.querySelector<HTMLInputElement>('input')!;
    input.value = 'Churchgate';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const rows = [...picker.querySelectorAll<HTMLElement>('[role="option"]')];
    const selectedRow = rows.find((row) => row.textContent?.includes('Churchgate'));
    expect(selectedRow?.getAttribute('aria-selected')).toBe('true');

    input.value = 'Andheri';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const target = picker.querySelector<HTMLElement>('[data-station]')!;
    target.click();
    expect(cb.onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ routeFrom: target.dataset.station }),
    );
    expect(document.activeElement).toBe(container.querySelector('[data-pick="from"]'));

    container.querySelector<HTMLElement>('[data-pick="to"]')!.click();
    expect(picker.querySelector('.picker-context .lab')?.textContent).toBe('Pick to');
    expect(picker.getAttribute('aria-label')).toBe('Pick destination station');
  });

  it('restores focus to the SHOW STOPS control after toggling stops', () => {
    const { container } = mountRouteHarness({
      routeFrom: 'r_churchgate',
      routeTo: 'r_borivali',
    });
    const toggle = container.querySelector<HTMLButtonElement>('[data-toggle-stops]')!;
    expect(toggle.getAttribute('aria-controls')).toBeTruthy();
    toggle.focus();
    toggle.click();
    const next = container.querySelector<HTMLButtonElement>('[data-toggle-stops]')!;
    expect(next.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(next);
    expect(container.querySelector('.leg-stops')).not.toBeNull();
  });

  it('swap exchanges from and to', () => {
    const { container, cb } = mountRouteHarness({
      routeFrom: 'r_churchgate',
      routeTo: 'r_borivali',
    });
    container.querySelector<HTMLElement>('[data-route-action="swap"]')!.click();
    expect(cb.onPatch).toHaveBeenCalledWith({ routeFrom: 'r_borivali', routeTo: 'r_churchgate' });
  });

  it('supports ArrowDown, ArrowUp, and Enter keyboard navigation in the station picker', () => {
    const { container, picker, cb } = mountRouteHarness({ rideMode: 'metro' });
    container.querySelector<HTMLElement>('[data-pick="to"]')!.click();

    const input = picker.querySelector<HTMLInputElement>('input')!;
    input.value = 'Andheri';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    const rows = picker.querySelectorAll<HTMLElement>('[data-station]');
    expect(rows.length).toBeGreaterThan(1);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(rows[0]);

    rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(rows[1]);

    rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(rows[0]);

    rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(cb.onPatch).toHaveBeenCalledWith(
      expect.objectContaining({ routeTo: rows[0].dataset.station }),
    );
  });
});

describe('Octilinear schematic Map', () => {
  function mountMapHarness() {
    document.body.innerHTML = '<div id="m"></div>';
    const container = document.getElementById('m')!;
    const ctrl = mountMap(container, idx, { onSelectStation: vi.fn() });
    return { container, ctrl };
  }

  it('renders all enabled lines and hides upcoming/suspended by default', () => {
    const { container, ctrl } = mountMapHarness();
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('[data-line="WR"]')).not.toBeNull();
    expect(container.querySelector('[data-line="L1"]')).toBeNull();

    ctrl.render({
      tracker: createTrackerState(),
      store: { ...defaultStore(), rideMode: 'metro' },
      activeRoute: null,
    });
    expect(container.querySelector('[data-line="L1"]')).not.toBeNull();
    expect(container.querySelector('[data-line="WR"]')).toBeNull();
    expect(container.querySelector('[data-line="L4"]')).toBeNull();
    expect(container.querySelector('[data-line="MONO"]')).toBeNull();

    ctrl.render({
      tracker: createTrackerState(),
      store: { ...defaultStore(), rideMode: 'metro', includeUpcoming: true, includeSuspended: true },
      activeRoute: null,
    });
    expect(container.querySelector('[data-line="L4"]')).not.toBeNull();
    expect(container.querySelector('[data-line="MONO"]')).not.toBeNull();
  });

  it('dims non-route lines when an active route is set', () => {
    const { container, ctrl } = mountMapHarness();
    const plan = planRoute(idx, 'r_churchgate', 'r_borivali', { trainSpeed: 'fast' })!;
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });
    expect(container.querySelectorAll('.dim').length).toBe(0);

    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: plan });
    expect(container.querySelector('[data-line="CR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('[data-line="WR"]')?.classList.contains('dim')).toBe(false);
    expect(container.querySelector('.route-overlay')).not.toBeNull();
    expect(container.querySelectorAll('.route-marker').length).toBeGreaterThanOrEqual(2);
  });

  it('interpolates meDot along schematic segments', () => {
    const line = idx.lineMap.get('L1')!;
    const a = idx.stationMap.get(line.stations[0])!;
    const b = idx.stationMap.get(line.stations[1])!;

    const start = schematicPoint(idx, 'L1', 0)!;
    expect(start).toEqual({ x: a.mx, y: a.my });
    const mid = schematicPoint(idx, 'L1', line.cumDist[1] / 2)!;
    expect(mid.x).toBeCloseTo((a.mx + b.mx) / 2, 5);
    expect(mid.y).toBeCloseTo((a.my + b.my) / 2, 5);
    const end = schematicPoint(idx, 'L1', 1e9)!;
    const last = idx.stationMap.get(line.stations[line.stations.length - 1])!;
    expect(end).toEqual({ x: last.mx, y: last.my });

    const tracker = {
      ...setManualPosition(createTrackerState(), idx, line.stations[0], 'L1', 1, 1000),
      t: line.cumDist[1] / 2,
    };
    expect(meSchematicPoint(idx, tracker)!.x).toBeCloseTo(mid.x, 5);

    const { container, ctrl } = mountMapHarness();
    ctrl.render({ tracker, store: defaultStore(), activeRoute: null });
    const dot = container.querySelector('.me')!;
    expect(Number(dot.getAttribute('cx'))).toBeCloseTo(mid.x, 3);
    expect(Number(dot.getAttribute('cy'))).toBeCloseTo(mid.y, 3);

    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });
    expect(container.querySelector('.me')).toBeNull();
  });

  it('snaps a tap near a station to the nearest rendered station and ignores drags', () => {
    document.body.innerHTML = '<div id="m"></div>';
    const container = document.getElementById('m')!;
    const onSelectStation = vi.fn();
    const ctrl = mountMap(container, idx, { onSelectStation });
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });

    const svg = container.querySelector('svg')!;
    const [vx, vy, vw, vh] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
    const st = idx.stationMap.get('r_churchgate')!;
    const clientX = ((st.mx - vx) / vw) * 390;
    const clientY = ((st.my - vy) / vh) * 640;

    const pointer = (type: string, x: number, y: number): MouseEvent => {
      const ev = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      return ev;
    };

    svg.dispatchEvent(pointer('pointerdown', clientX, clientY));
    window.dispatchEvent(pointer('pointerup', clientX, clientY));
    expect(onSelectStation).toHaveBeenCalledWith('r_churchgate');

    onSelectStation.mockClear();
    svg.dispatchEvent(pointer('pointerdown', clientX, clientY));
    window.dispatchEvent(pointer('pointermove', clientX + 20, clientY));
    window.dispatchEvent(pointer('pointerup', clientX + 20, clientY));
    expect(onSelectStation).not.toHaveBeenCalled();
  });

  it('legend chip toggles dimming of a line', () => {
    const { container, ctrl } = mountMapHarness();
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });
    container.querySelector<HTMLElement>('[data-legend-line="WR"]')!.click();
    expect(container.querySelector('[data-line="WR"]')?.classList.contains('dim')).toBe(true);
    container.querySelector<HTMLElement>('[data-legend-line="WR"]')!.click();
    expect(container.querySelector('[data-line="WR"]')?.classList.contains('dim')).toBe(false);
  });
});

describe('Lines view', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('flags L4 as UPCOMING and MONO as SUSPENDED and patches inclusion toggles', () => {
    document.body.innerHTML = '<div id="l"></div>';
    const container = document.getElementById('l')!;
    let store: StoreData = { ...defaultStore(), rideMode: 'metro' };
    const cb = { onPatch: vi.fn(), onSelectStation: vi.fn() };
    const ctrl = mountLines(container, idx, cb);
    cb.onPatch.mockImplementation((patch: Partial<StoreData>) => {
      store = { ...store, ...patch };
      ctrl.render({ store });
    });
    ctrl.render({ store });

    expect(container.querySelector('[data-line-id="WR"]')).toBeNull();
    expect(container.querySelector('[data-line-id="L4"] .status-badge.upcoming')?.textContent).toContain(
      'Upcoming',
    );
    expect(container.querySelector('[data-line-id="MONO"] .status-badge.suspended')?.textContent).toContain(
      'Suspended',
    );

    container.querySelector<HTMLElement>('[data-toggle="upcoming"]')!.click();
    expect(cb.onPatch).toHaveBeenCalledWith({ includeUpcoming: true });
    expect(container.querySelector('[data-toggle="upcoming"]')?.classList.contains('on')).toBe(true);

    container.querySelector<HTMLElement>('[data-toggle="suspended"]')!.click();
    expect(cb.onPatch).toHaveBeenCalledWith({ includeSuspended: true });
    expect(store.includeSuspended).toBe(true);
  });

  it('expands a line and selects a station, preserving focus and exposing aria state', () => {
    document.body.innerHTML = '<div id="l"></div>';
    const container = document.getElementById('l')!;
    let store = defaultStore();
    const cb = { onPatch: vi.fn(), onSelectStation: vi.fn() };
    const ctrl = mountLines(container, idx, cb);
    cb.onPatch.mockImplementation((patch: Partial<StoreData>) => {
      store = { ...store, ...patch };
      ctrl.render({ store });
    });
    ctrl.render({ store });

    const ln = container.querySelector<HTMLElement>('[data-line-id="WR"]')!;
    expect(ln.classList.contains('open')).toBe(false);
    const head = ln.querySelector<HTMLButtonElement>('button')!;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(head.getAttribute('aria-controls')).toBe('line-list-WR');
    expect(ln.querySelector('.ct')?.getAttribute('aria-label')).toMatch(/\d+ stations/);
    head.focus();
    head.click();
    const reopened = container.querySelector<HTMLButtonElement>('[data-line-id="WR"] > button')!;
    expect(container.querySelector('[data-line-id="WR"]')?.classList.contains('open')).toBe(true);
    expect(document.activeElement).toBe(reopened);
    expect(reopened.getAttribute('aria-expanded')).toBe('true');
    container.querySelector<HTMLElement>('[data-line-id="WR"] [data-station]')!.click();
    expect(cb.onSelectStation).toHaveBeenCalledWith('r_churchgate');
  });
});

describe('Mumbai One ticket modal', () => {
  it('renders From → To summary and the Mumbai One launch link', () => {
    document.body.innerHTML = '<dialog id="t"></dialog>';
    const dlg = document.getElementById('t')!;
    const ctrl = mountTicket(dlg, { onToast: vi.fn() });
    ctrl.open({ fromName: 'Churchgate', toName: 'Borivali' });

    expect(dlg.textContent).toContain('Churchgate');
    expect(dlg.textContent).toContain('Borivali');
    expect(dlg.textContent).toContain('→');
    const link = dlg.querySelector<HTMLAnchorElement>('a[data-mumbai-one]')!;
    expect(link.href).toMatch(/mmrda|apps\.apple\.com|play\.google\.com/);
    expect(link.textContent).toContain('Open Mumbai One');
    const rapido = dlg.querySelector<HTMLAnchorElement>('a[data-rapido]')!;
    expect(rapido.textContent).toContain('Open Rapido');
    expect(rapido.href).toMatch(/rapido|play\.google\.com|apps\.apple\.com|intent:/);
    expect(dlg.querySelector('[data-ticket-action="copy"]')).not.toBeNull();
    expect(ctrl.isOpen()).toBe(true);
    ctrl.close();
    expect(ctrl.isOpen()).toBe(false);
  });

  it('resolves platform-specific URLs', () => {
    expect(MUMBAI_ONE_ANDROID_PACKAGE).toBe('com.mmrda');
    expect(resolveMumbaiOneUrl('Mozilla/5.0 (Linux; Android 14)')).toContain(
      'play.google.com/store/apps/details?id=com.mmrda',
    );
    expect(resolveMumbaiOneUrl('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toContain(
      'apps.apple.com/in/app/mumbai-one/id6478221525',
    );
    expect(resolveMumbaiOneUrl('Mozilla/5.0 (Windows NT 10.0)')).toMatch(/^https:\/\//);
    expect(resolveRapidoUrl('Mozilla/5.0 (Linux; Android 14)')).toContain('com.rapido.passenger');
    expect(resolveRapidoUrl('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)')).toContain('id1198464606');
    expect(resolveRapidoUrl('Mozilla/5.0 (Windows NT 10.0)')).toContain('rapido.bike/Mumbai');
  });

  it('shows a no-route state without a route', () => {
    document.body.innerHTML = '<dialog id="t"></dialog>';
    const dlg = document.getElementById('t')!;
    const ctrl = mountTicket(dlg, {});
    ctrl.open(null);
    expect(dlg.querySelector('a[data-mumbai-one]')).not.toBeNull();
    expect(dlg.querySelector('[data-ticket-action="copy"]')).toBeNull();
  });

  it('clears the open class when the native dialog close event fires', () => {
    document.body.innerHTML = '<dialog id="t"></dialog>';
    const dlg = document.getElementById('t')!;
    const ctrl = mountTicket(dlg, {});
    ctrl.open({ fromName: 'Churchgate', toName: 'Borivali' });
    expect(dlg.classList.contains('on')).toBe(true);
    dlg.removeAttribute('open');
    dlg.dispatchEvent(new Event('close'));
    expect(dlg.classList.contains('on')).toBe(false);
    ctrl.destroy();
  });
});
