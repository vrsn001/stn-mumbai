// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute, type RoutePlan } from '../src/core/router';
import { defaultStore, type StoreData } from '../src/core/store';
import { createTrackerState, onGpsFix, setManualPosition } from '../src/core/tracker';
import {
  createGeoBackdropGroup,
  GEO_CANVAS_BOUNDS,
  GEO_FEATURES,
  GEO_NETWORK_BOUNDS,
  GEO_PARK_LABEL,
  GEO_SVG_NS,
  geoPolygonPath,
  renderGeoBackdropMarkup,
} from '../src/data/mapBackdrop';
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
  function mountMapHarness(callbacks?: Partial<Parameters<typeof mountMap>[2]>) {
    document.body.innerHTML = '<div id="m"></div>';
    const container = document.getElementById('m')!;
    const cb = { onSelectStation: vi.fn(), ...callbacks };
    const ctrl = mountMap(container, idx, cb);
    return { container, ctrl, cb };
  }

  function tapStation(container: HTMLElement, stationId: string): void {
    const svg = container.querySelector('svg')!;
    const [vx, vy, vw, vh] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
    const st = idx.stationMap.get(stationId)!;
    const clientX = ((st.mx - vx) / vw) * 390;
    const clientY = ((st.my - vy) / vh) * 640;
    const pointer = (type: string, x: number, y: number): MouseEvent => {
      const ev = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      return ev;
    };
    const target = svg.querySelector(`[data-station="${stationId}"]`) ?? svg;
    target.dispatchEvent(pointer('pointerdown', clientX, clientY));
    window.dispatchEvent(pointer('pointerup', clientX, clientY));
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

  it('renders g-geo backdrop before g-lines with sea, land, waterways, park, label, and network bounds', () => {
    const { container, ctrl } = mountMapHarness();
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });

    const staticLayer = container.querySelector('.layer-static')!;
    const gGeo = staticLayer.querySelector('.g-geo')!;
    const gLines = staticLayer.querySelector('.g-lines')!;
    expect(gGeo).not.toBeNull();
    expect(gGeo.getAttribute('aria-hidden')).toBe('true');
    expect(staticLayer.children[0]).toBe(gGeo);
    expect(staticLayer.children[1]).toBe(gLines);

    const sea = gGeo.querySelector<SVGRectElement>('[data-geo="arabian-sea"]')!;
    expect(sea.classList.contains('geo-water')).toBe(true);
    expect(sea.classList.contains('geo-sea')).toBe(true);
    expect(Number(sea.getAttribute('x'))).toBe(GEO_CANVAS_BOUNDS.minX);
    expect(Number(sea.getAttribute('y'))).toBe(GEO_CANVAS_BOUNDS.minY);
    expect(Number(sea.getAttribute('width'))).toBe(GEO_CANVAS_BOUNDS.width);
    expect(Number(sea.getAttribute('height'))).toBe(GEO_CANVAS_BOUNDS.height);

    for (const landId of ['salsette', 'mainland', 'navi-mumbai']) {
      expect(gGeo.querySelector(`[data-geo="${landId}"].geo-land`)).not.toBeNull();
    }
    for (const waterId of ['vasai-creek', 'thane-creek', 'mahim-bay', 'back-bay']) {
      expect(gGeo.querySelector(`[data-geo="${waterId}"].geo-water`)).not.toBeNull();
    }
    expect(gGeo.querySelector('[data-geo="sgnp"].geo-park')).not.toBeNull();
    const parkLabel = gGeo.querySelector(`[data-geo="${GEO_PARK_LABEL.id}"].geo-label`)!;
    expect(parkLabel.textContent).toContain('Sanjay Gandhi');
    expect(parkLabel.textContent).toContain('National Park');

    // Remains present in metro mode as well
    ctrl.render({
      tracker: createTrackerState(),
      store: { ...defaultStore(), rideMode: 'metro' },
      activeRoute: null,
    });
    const metroStatic = container.querySelector('.layer-static')!;
    expect(metroStatic.children[0].classList.contains('g-geo')).toBe(true);
    expect(metroStatic.children[1].classList.contains('g-lines')).toBe(true);

    // Direct mapBackdrop invariants & bounds
    for (const st of idx.data.stations) {
      expect(st.mx).toBeGreaterThanOrEqual(GEO_NETWORK_BOUNDS.minX);
      expect(st.mx).toBeLessThanOrEqual(GEO_NETWORK_BOUNDS.maxX);
      expect(st.my).toBeGreaterThanOrEqual(GEO_NETWORK_BOUNDS.minY);
      expect(st.my).toBeLessThanOrEqual(GEO_NETWORK_BOUNDS.maxY);
    }
    expect(renderGeoBackdropMarkup({ includeLabels: false })).not.toContain(GEO_PARK_LABEL.id);
    const domGroup = createGeoBackdropGroup(GEO_SVG_NS);
    expect(domGroup.children.length).toBe(GEO_FEATURES.length + 2);
    expect(geoPolygonPath([[0, 0], [10, 0], [10, 10]])).toBe('M0 0 L10 0 L10 10 Z');
  });

  it('renders parallel fast/slow tracks, slow/all stop markers, and outer terminus badges', () => {
    const { container, ctrl } = mountMapHarness();
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });

    // WR and CR have fast/slow splits
    const wrSlow = container.querySelector<SVGPolylineElement>('polyline.track-slow[data-line="WR"]')!;
    const wrFast = container.querySelector<SVGPolylineElement>('polyline.track-fast[data-fast-line="WR"]')!;
    expect(wrSlow).not.toBeNull();
    expect(wrFast).not.toBeNull();
    expect(wrSlow.getAttribute('points')).not.toBe(wrFast.getAttribute('points'));
    expect(container.querySelector('polyline.track-fast[data-fast-line="CR"]')).not.toBeNull();

    // CRK (all fastStops) and HR (no fastStops) render single tracks
    expect(container.querySelector('polyline[data-line="CRK"]:not(.track-slow)')).not.toBeNull();
    expect(container.querySelector('polyline.track-fast[data-fast-line="CRK"]')).toBeNull();
    expect(container.querySelector('polyline[data-line="HR"]:not(.track-slow)')).not.toBeNull();

    // Stop marker classification
    expect(container.querySelector('circle.st.st-slow[data-station="r_marinelines"]')).not.toBeNull();
    expect(container.querySelector('circle.st.st-all[data-station="r_mumbaicentral"]')).not.toBeNull();
    expect(container.querySelector('circle.st.st-major[data-station="r_churchgate"]')).not.toBeNull();

    // Outer terminus badges render; internal branch junctions do not
    const wrBadge = container.querySelector('.term-badge[data-line-badge="WR"][data-terminus="r_churchgate"]');
    expect(wrBadge?.textContent).toBe('W');
    expect(container.querySelector('.term-badge[data-line-badge="WR"][data-terminus="r_dahanuroad"]')).not.toBeNull();
    expect(container.querySelector('.term-badge[data-line-badge="CR"][data-terminus="r_csmt"]')).not.toBeNull();
    expect(container.querySelector('.term-badge[data-terminus="r_kalyan"]')).toBeNull();

    // Active route dims non-route parallel tracks and terminus badges
    const plan = planRoute(idx, 'r_churchgate', 'r_borivali', { trainSpeed: 'fast' })!;
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: plan });
    expect(container.querySelector('.track-fast[data-fast-line="CR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('.track-slow[data-line="CR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('.term-badge[data-line-badge="CR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('.track-fast[data-fast-line="WR"]')?.classList.contains('dim')).toBe(false);

    // Metro mode has no fast/slow split and renders metro/NM1/MONO terminus badges
    ctrl.render({
      tracker: createTrackerState(),
      store: { ...defaultStore(), rideMode: 'metro', includeUpcoming: true, includeSuspended: true },
      activeRoute: null,
    });
    expect(container.querySelector('.track-fast')).toBeNull();
    expect(container.querySelector('.track-slow')).toBeNull();
    expect(container.querySelector('.st-slow')).toBeNull();
    expect(container.querySelector('circle.st.st-all[data-station="m1_azadnagar"]')).not.toBeNull();
    expect(container.querySelector('.term-badge[data-line-badge="L1"][data-terminus="m1_versova"]')?.textContent).toBe('1');
    expect(container.querySelector('.term-badge[data-line-badge="NM1"][data-terminus="n1_pendhar"]')?.textContent).toBe('N1');
    expect(container.querySelector('.term-badge[data-line-badge="MONO"][data-terminus="mo_chembur"]')?.textContent).toBe('M');
  });

  it('toggles collapsible map key and filters line families via legend buttons', () => {
    const { container, ctrl } = mountMapHarness();
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });

    const toggle = container.querySelector<HTMLButtonElement>('.map-key-toggle')!;
    const card = container.querySelector<HTMLElement>('.map-key')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe('map-key-card');
    expect(toggle.textContent).toBe('Hide key');
    expect(card.dataset.open).toBe('true');
    expect(card.querySelector('[data-key-group="suburban"]')).not.toBeNull();
    expect(card.querySelector('[data-key-group="metro"]')).toBeNull();
    expect(card.querySelectorAll('.map-key-sym')).toHaveLength(5);

    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.textContent).toBe('Map key');
    expect(card.dataset.open).toBe('false');

    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(card.dataset.open).toBe('true');

    // Filter WR family via legend button
    const wrLegend = container.querySelector<HTMLButtonElement>('[data-legend-line="WR"]')!;
    expect(wrLegend.getAttribute('aria-pressed')).toBe('true');
    wrLegend.click();
    const wrLegendDim = container.querySelector<HTMLButtonElement>('[data-legend-line="WR"]')!;
    expect(wrLegendDim.classList.contains('dim')).toBe(true);
    expect(wrLegendDim.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.track-slow[data-line="WR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('.track-fast[data-fast-line="WR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('.term-badge[data-line-badge="WR"]')?.classList.contains('dim')).toBe(true);
    expect(container.querySelector('.track-fast[data-fast-line="CR"]')?.classList.contains('dim')).toBe(false);

    // Re-enable WR family
    wrLegendDim.click();
    expect(container.querySelector('[data-legend-line="WR"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.track-fast[data-fast-line="WR"]')?.classList.contains('dim')).toBe(false);

    // Narrow viewport defaults map key collapsed
    const prevWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    try {
      const narrow = mountMapHarness();
      narrow.ctrl.render({
        tracker: createTrackerState(),
        store: { ...defaultStore(), rideMode: 'metro', includeUpcoming: true, includeSuspended: true },
        activeRoute: null,
      });
      expect(narrow.container.querySelector('.map-key-toggle')?.getAttribute('aria-expanded')).toBe('false');
      expect(narrow.container.querySelector<HTMLElement>('.map-key')?.dataset.open).toBe('false');
      expect(narrow.container.querySelector('[data-key-group="metro"]')).not.toBeNull();
      expect(narrow.container.querySelector('[data-key-group="navi-mumbai"]')).not.toBeNull();
      expect(narrow.container.querySelector('[data-key-group="monorail"]')).not.toBeNull();
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevWidth, configurable: true });
    }
  });

  it('supports Tap-to-Route two-station picking, inspect toggle, and Clear callback', () => {
    const onPlanRoute = vi.fn();
    const onClearRoute = vi.fn();
    const { container, ctrl, cb } = mountMapHarness({ onPlanRoute, onClearRoute });
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });

    expect(container.querySelector('.map-pick-text')?.textContent).toBe(
      'Tap on a stop to select source and destination',
    );
    expect(container.querySelector('[data-map-mode]')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-map-clear-route]')).toBeNull();

    // First tap sets origin and renders pick marker
    tapStation(container, 'r_churchgate');
    expect(onPlanRoute).not.toHaveBeenCalled();
    expect(cb.onSelectStation).not.toHaveBeenCalled();
    expect(container.querySelector('.map-pick-text')?.textContent).toBe(
      'From Churchgate · Tap destination',
    );
    const pickMarker = container.querySelector('.layer-pick .map-pick-marker');
    expect(pickMarker).not.toBeNull();
    expect(Number(pickMarker?.getAttribute('cx'))).toBe(idx.stationMap.get('r_churchgate')!.mx);
    expect(container.querySelector('[data-map-clear-route]')).not.toBeNull();

    // Tapping the same station again is ignored
    tapStation(container, 'r_churchgate');
    expect(onPlanRoute).not.toHaveBeenCalled();

    // Second tap plans the route
    tapStation(container, 'r_borivali');
    expect(onPlanRoute).toHaveBeenCalledTimes(1);
    expect(onPlanRoute).toHaveBeenCalledWith('r_churchgate', 'r_borivali');
    expect(container.querySelector('.map-pick-text')?.textContent).toBe('Churchgate → Borivali');
    expect(container.querySelector('.layer-pick .map-pick-marker')).toBeNull();

    // Clear resets selection and invokes onClearRoute
    container.querySelector<HTMLButtonElement>('[data-map-clear-route]')!.click();
    expect(onClearRoute).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.map-pick-text')?.textContent).toBe(
      'Tap on a stop to select source and destination',
    );
    expect(container.querySelector('[data-map-clear-route]')).toBeNull();
    expect(container.querySelector('.layer-pick .map-pick-marker')).toBeNull();

    // Switching to Inspect mode delegates station taps to onSelectStation
    container.querySelector<HTMLButtonElement>('[data-map-mode]')!.click();
    expect(container.querySelector('[data-map-mode]')?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('.map-pick-text')?.textContent).toBe(
      'Tap any stop for station info',
    );
    tapStation(container, 'r_dadar');
    expect(cb.onSelectStation).toHaveBeenCalledWith('r_dadar');
    expect(onPlanRoute).toHaveBeenCalledTimes(1);
  });

  it('updates the Nearby Stop footer bar from tracker position and opens station info on click', () => {
    const { container, ctrl, cb } = mountMapHarness();
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });

    const nearbyBtn = container.querySelector<HTMLButtonElement>('.map-nearby')!;
    expect(nearbyBtn.classList.contains('empty')).toBe(true);
    expect(nearbyBtn.disabled).toBe(true);
    expect(nearbyBtn.hasAttribute('data-nearby-station')).toBe(false);
    expect(nearbyBtn.textContent).toContain('Start GPS to see your nearest stop');
    nearbyBtn.click();
    expect(cb.onSelectStation).not.toHaveBeenCalled();

    const dadar = idx.stationMap.get('r_dadar')!;
    const located = onGpsFix(
      createTrackerState(),
      idx,
      { lat: dadar.lat, lng: dadar.lng, acc: 12, spd: 0, time: 1_000 },
      { rideMode: 'local' },
    );
    ctrl.render({ tracker: located, store: defaultStore(), activeRoute: null });

    expect(nearbyBtn.classList.contains('empty')).toBe(false);
    expect(nearbyBtn.disabled).toBe(false);
    expect(nearbyBtn.dataset.nearbyStation).toBe('r_dadar');
    expect(nearbyBtn.querySelector('.map-nearby-name')?.textContent).toBe('Dadar');
    expect(nearbyBtn.querySelector('.map-nearby-meta .chip')).not.toBeNull();
    expect(nearbyBtn.querySelector('.map-nearby-dist')?.textContent).toMatch(/away$/);

    nearbyBtn.click();
    expect(cb.onSelectStation).toHaveBeenCalledWith('r_dadar');

    // Clearing tracker position returns the bar to its empty state
    ctrl.render({ tracker: createTrackerState(), store: defaultStore(), activeRoute: null });
    expect(nearbyBtn.classList.contains('empty')).toBe(true);
    expect(nearbyBtn.disabled).toBe(true);
    expect(nearbyBtn.hasAttribute('data-nearby-station')).toBe(false);
    expect(nearbyBtn.textContent).toContain('Start GPS to see your nearest stop');

    // GPS on but no fix yet reads as locating
    ctrl.render({ tracker: { ...createTrackerState(), gpsActive: true }, store: defaultStore(), activeRoute: null });
    expect(nearbyBtn.textContent).toContain('Locating nearby stop…');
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
