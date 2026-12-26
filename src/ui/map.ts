import type { Station } from '../data/types';
import { renderGeoBackdropMarkup } from '../data/mapBackdrop';
import {
  crowdBand,
  fareBreakdown,
  fastDecision,
  localLabel,
  nightNote,
  routeShareText,
  routeShareUrl,
  shortLoopTrap,
  sundayBlockNote,
} from '../core/everyday';
import { fmtDist, hav, lumContrast, walkMinutes, WALK_MAX_M } from '../core/geo';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';
import { getLivePings, syncVehiclePings, type PingMode } from '../core/livePings';
import { getActiveScheduledTrains } from '../core/activeTrains';
import { isRailTimetableLoaded, loadRailTimetable } from '../core/railTimetable';
import type { RoutePlan } from '../core/router';
import { onlyNetwork, type StoreData } from '../core/store';
import type { TrackerState } from '../core/tracker';
import { esc, morphHtml, plainLabel, shortLineName, stationPrimaryLine } from './dom';
import { iconClose, iconSwap } from './icons';
import { msr } from './m3Icon';

export interface MapRenderInput {
  tracker: TrackerState;
  store: StoreData;
  activeRoute: RoutePlan | null;
  gpsError?: string | null;
}

export interface MapCallbacks {
  onSelectStation: (stationId: string) => void;
  onPlanRoute?: (fromId: string, toId: string) => void;
  onClearRoute?: () => void;
  onStartTrip?: (plan: RoutePlan) => void;
  onOpenTicket?: (plan: RoutePlan) => void;
  onOpenRouteTab?: (plan: RoutePlan) => void;
  onSwapRoute?: (fromId: string, toId: string) => void;
  onPatchStore?: (patch: Partial<StoreData>) => void;
  onOpenSearch?: () => void;
  onShareRoute?: (text: string) => void;
  onRequestGps?: () => void;
  onToast?: (msg: string) => void;
}

export interface MapController {
  render: (input: MapRenderInput) => void;
  zoomBy: (factor: number) => void;
  centerOnMe: () => void;
  focusStation: (stationId: string) => void;
  toggleFrame: () => void;
  destroy: () => void;
}

interface Pt {
  x: number;
  y: number;
}

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FALLBACK_BOX_W = 390;
const FALLBACK_BOX_H = 640;
const MINOR_LABEL_ZOOM = 1.45;
const TERMINAL_LABEL_ZOOM = 0;
const TAP_RADIUS_PX = 24;
const SVG_NS = 'http://www.w3.org/2000/svg';

function hapticTick(ms = 10): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // ignore unsupported or blocked vibration API
  }
}

/**
 * Piecewise-linear point on the octilinear schematic at cumulative distance `t` (meters) along a line.
 */
export function schematicPoint(idx: NetworkIndex, lineId: string, t: number): Pt | null {
  if (!Number.isFinite(t)) return null;
  const line = idx.lineMap.get(lineId);
  if (!line || line.stations.length === 0) return null;
  const sts = line.stations.map((id) => idx.stationMap.get(id));
  if (sts.some((s) => !s)) return null;
  const at = (i: number): Pt => ({ x: sts[i]!.mx, y: sts[i]!.my });

  const total = line.cumDist[line.cumDist.length - 1] ?? 0;
  if (line.stations.length === 1 || t <= 0) return at(0);
  if (t >= total) return at(line.stations.length - 1);

  let i = 0;
  while (i < line.cumDist.length - 2 && line.cumDist[i + 1] < t) i++;
  const seg = line.cumDist[i + 1] - line.cumDist[i];
  const u = seg > 0 ? Math.min(1, Math.max(0, (t - line.cumDist[i]) / seg)) : 0;
  const a = sts[i]!;
  const b = sts[i + 1]!;
  return { x: a.mx + (b.mx - a.mx) * u, y: a.my + (b.my - a.my) * u };
}

function nearestSchematicStation(idx: NetworkIndex, lat: number, lng: number): Pt | null {
  let best: Station | null = null;
  let bestD = Infinity;
  for (const s of idx.data.stations) {
    const d = hav(lat, lng, s.lat, s.lng);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best ? { x: best.mx, y: best.my } : null;
}

/**
 * Rider position on the schematic: interpolated along the tracked line, else the nearest station anchor.
 */
export function meSchematicPoint(idx: NetworkIndex, tracker: TrackerState): Pt | null {
  const onNetwork = tracker.state && tracker.state.state !== 'off';
  if (onNetwork && tracker.line && tracker.t !== null) {
    const p = schematicPoint(idx, tracker.line, tracker.t);
    if (p) return p;
  }
  const coord = tracker.estCoord ?? tracker.fix;
  return coord ? nearestSchematicStation(idx, coord.lat, coord.lng) : null;
}

function labelAttrs(lp: Station['lp']): { dx: number; dy: number; anchor: string } {
  switch (lp) {
    case 'l':
      return { dx: -10, dy: 5, anchor: 'end' };
    case 't':
      return { dx: 0, dy: -11, anchor: 'middle' };
    case 'b':
      return { dx: 0, dy: 20, anchor: 'middle' };
    default:
      return { dx: 10, dy: 5, anchor: 'start' };
  }
}

const LABEL_OVERRIDES: Readonly<Record<string, { dx: number; dy: number; anchor: string }>> = {
  m2b_chembur: { dx: -12, dy: 5, anchor: 'end' },
  m2b_mandale: { dx: 0, dy: 26, anchor: 'end' },
  // Outermost station: a label on the right would run off the screen.
  r_khopoli: { dx: -12, dy: 5, anchor: 'end' },
  // Between the two walkways that cross the Western line just above and below.
  r_dadar: { dx: 12, dy: 17, anchor: 'start' },
};

function stationLabelAttrs(st: Station): { dx: number; dy: number; anchor: string } {
  return LABEL_OVERRIDES[st.id] ?? labelAttrs(st.lp);
}

function pointsAttr(pts: Pt[]): string {
  return pts.map((p) => `${p.x},${p.y}`).join(' ');
}

const TRACK_OFFSET = 2.6;

/** Offsets an octilinear polyline perpendicular to each segment (mitered at vertices). */
function offsetPolyline(pts: Pt[], offset: number): Pt[] {
  if (pts.length < 2 || offset === 0) return pts;
  const segNorms: Pt[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1].x - pts[i].x;
    const dy = pts[i + 1].y - pts[i].y;
    const len = Math.hypot(dx, dy);
    segNorms.push(len > 0 ? { x: -dy / len, y: dx / len } : { x: 0, y: 0 });
  }
  return pts.map((p, i) => {
    if (i === 0) {
      const n = segNorms[0];
      return { x: p.x + n.x * offset, y: p.y + n.y * offset };
    }
    if (i === pts.length - 1) {
      const n = segNorms[segNorms.length - 1];
      return { x: p.x + n.x * offset, y: p.y + n.y * offset };
    }
    const n1 = segNorms[i - 1];
    const n2 = segNorms[i];
    const mx = n1.x + n2.x;
    const my = n1.y + n2.y;
    const mLen = Math.hypot(mx, my);
    if (mLen < 1e-6) {
      return { x: p.x + n1.x * offset, y: p.y + n1.y * offset };
    }
    const ux = mx / mLen;
    const uy = my / mLen;
    const dot = ux * n1.x + uy * n1.y;
    const miter = dot > 0.25 ? Math.min(2, 1 / dot) : 1;
    return { x: p.x + ux * offset * miter, y: p.y + uy * offset * miter };
  });
}

function hasFastSlowSplit(line: IndexedLine): boolean {
  return (
    Array.isArray(line.fastStops) &&
    line.fastStops.length > 0 &&
    line.fastStops.length < line.stations.length
  );
}

function terminusBadgeCode(line: IndexedLine): string {
  if (line.id === 'MONO') return 'M';
  if (line.id === 'NM1') return 'N1';
  return line.code;
}

/**
 * Non-colliding schematic offsets `[dx, dy]` for outer line terminus badges.
 * Internal branch junctions (`r_kalyan`, `r_wadalaroad`, `r_turbhe`) are omitted,
 * and so is Dahisar East for Lines 7 and 9: both carry a badge at their other end.
 */
const TERMINUS_BADGE_OFFSETS: Readonly<Record<string, readonly [number, number]>> = {
  'WR:r_churchgate': [24, 0],
  'WR:r_dahanuroad': [24, 0],
  'CR:r_csmt': [-24, -14],
  'CRK:r_khopoli': [0, 24],
  'CRX:r_kasara': [24, 0],
  'HR:r_csmt': [-52, -14],
  'HR:r_panvel': [0, 24],
  'HRW:r_goregaon': [24, 0],
  'THR:r_thane': [0, 38],
  'THR:r_vashi': [14, 24],
  'THR2:r_juinagar': [-26, 16],
  'UR:r_seawoods': [-22, 22],
  'UR:r_uran': [0, 24],
  'L1:m1_versova': [-32, -16],
  'L1:m1_ghatkopar': [-24, 0],
  'L2A:m2a_dahisareast': [-24, -22],
  'L2A:m2a_andheriwest': [28, -10],
  'L2B:m2b_chembur': [0, 42],
  'L2B:m2b_mandale': [26, 0],
  'L3:m3_aareyjvlr': [8, -26],
  'L3:m3_cuffeparade': [0, 24],
  'L4:m4_cadburyjunction': [24, 0],
  'L4:m4_gaimukh': [0, -24],
  'L7:m7_gundavali': [-20, -1],
  'L9:m9_kashigaon': [0, -24],
  'NM1:n1_belapurterminal': [-25, 1],
  'NM1:n1_pendhar': [0, -24],
  'MONO:mo_chembur': [-24, -14],
  'MONO:mo_santgadgemaharajchowk': [0, 24],
};

function renderTerminusBadge(line: IndexedLine, st: Station, dim: boolean): string {
  const offset = TERMINUS_BADGE_OFFSETS[`${line.id}:${st.id}`];
  if (!offset) return '';
  const code = terminusBadgeCode(line);
  const bx = st.mx + offset[0];
  const by = st.my + offset[1];
  const bw = code.length > 1 ? 28 : 22;
  const bh = 22;
  const fg = lumContrast(line.color);
  return `<g class="term-badge${dim ? ' dim' : ''}" data-line-badge="${esc(line.id)}" data-terminus="${esc(st.id)}"><rect x="${bx - bw / 2}" y="${by - bh / 2}" width="${bw}" height="${bh}" rx="6" fill="${esc(line.color)}" stroke="var(--geo-land)" stroke-width="2.2"/><text x="${bx}" y="${by}" dy="0.35em" text-anchor="middle" font-size="13" style="fill:${fg};stroke:none;font-weight:700">${esc(code)}</text></g>`;
}

interface KeyGroupDef {
  id: 'suburban' | 'metro' | 'navi-mumbai' | 'monorail';
  label: string;
  match: (line: IndexedLine) => boolean;
}

const KEY_GROUPS: readonly KeyGroupDef[] = [
  { id: 'suburban', label: 'Suburban', match: (l) => l.kind === 'rail' },
  { id: 'metro', label: 'Metro', match: (l) => l.kind === 'metro' && l.id !== 'NM1' },
  { id: 'navi-mumbai', label: 'Navi Mumbai Metro', match: (l) => l.id === 'NM1' },
  { id: 'monorail', label: 'Monorail', match: (l) => l.kind === 'mono' },
];

function renderKeySymbols(): string {
  return `
    <div class="map-key-symbols" aria-label="Map symbols">
      <div class="map-key-sym">
        <span class="map-key-swatch sw-tracks" aria-hidden="true"></span>
        <span>Fast &amp; slow tracks</span>
      </div>
      <div class="map-key-sym">
        <span class="map-key-swatch sw-all" aria-hidden="true"></span>
        <span>All trains</span>
      </div>
      <div class="map-key-sym">
        <span class="map-key-swatch sw-slow" aria-hidden="true"></span>
        <span>Slow only</span>
      </div>
      <div class="map-key-sym">
        <span class="map-key-swatch sw-major" aria-hidden="true"></span>
        <span>Interchange</span>
      </div>
      <div class="map-key-sym">
        <span class="map-key-swatch sw-tunnel" aria-hidden="true"></span>
        <span>Underground (L3)</span>
      </div>
      <div class="map-key-sym">
        <span class="map-key-swatch sw-upcoming" aria-hidden="true"></span>
        <span>Upcoming / suspended</span>
      </div>
    </div>
  `;
}

function compactLocalName(stationId: string): string | null {
  const full = localLabel(stationId);
  if (!full) return null;
  const parts = full.split(' · ');
  return parts[parts.length - 1] ?? full;
}

const MAP_HINT_KEY = 'stn-map-hint-done';

function mapHintSeen(): boolean {
  try {
    return localStorage.getItem(MAP_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function markMapHintSeen(): void {
  try {
    localStorage.setItem(MAP_HINT_KEY, '1');
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Mounts the octilinear schematic SVG map with zoom/pan/pinch, collapsible map key, tap-to-route pill, nearby stop bar, route overlay and live rider dot.
 */
export function mountMap(
  container: HTMLElement,
  idx: NetworkIndex,
  callbacks: MapCallbacks,
): MapController {
  const supportsRoutePick = typeof callbacks.onPlanRoute === 'function';
  let keyOpen = false;
  let mapMode: 'route' | 'inspect' = supportsRoutePick ? 'route' : 'inspect';
  let layerFilter: 'all' | 'local' | 'metro' = 'all';
  let pickFrom: string | null = null;
  let pickTo: string | null = null;
  let routeCardCollapsed = true;
  /** What the map is framed on while a route is planned. */
  let routeBounds: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
  let lastPlanKey: string | null = null;
  let focusedStationId: string | null = null;

  container.innerHTML = `
    <div id="mapBox">
      <svg id="svg" xmlns="${SVG_NS}" role="img" aria-label="Mumbai network schematic map">
        <g class="layer-static"></g>
        <g class="layer-pick"></g>
        <g class="layer-vehicles"></g>
        <g class="layer-me"></g>
      </svg>
      <div class="map-live-hud" role="status" aria-live="polite" hidden></div>
      <div class="map-route-card" role="region" aria-label="Route summary" hidden></div>
      <div class="map-pick-pill" role="region" aria-label="Map route selection"></div>
      <div class="mctl">
        ${callbacks.onOpenSearch ? `<button type="button" data-map="search" aria-label="Search stations">${msr('search')}</button>` : ''}
        <button type="button" data-map="zoom-in" aria-label="Zoom in">${msr('add')}</button>
        <button type="button" data-map="zoom-out" aria-label="Zoom out">${msr('remove')}</button>
        <button type="button" data-map="me" aria-label="Centre on my position">${msr('my_location')}</button>
        <button type="button" data-map="frame" aria-label="Show full MMR network" aria-pressed="false">MMR</button>
      </div>
      <div class="map-key-wrap">
        <button type="button" class="map-key-toggle" data-map-key-toggle aria-expanded="${keyOpen}" aria-controls="map-key-card" aria-label="Map options">${msr('layers')}</button>
        <div class="map-layer-pill" role="group" aria-label="Map network filter" data-layer-idx="0">
          <span class="layer-thumb" aria-hidden="true"></span>
          <button type="button" data-map-layer="all" class="on" aria-pressed="true">All</button>
          <button type="button" data-map-layer="local" aria-pressed="false">Local</button>
          <button type="button" data-map-layer="metro" aria-pressed="false">Metro</button>
        </div>
        <div id="map-key-card" class="map-key" data-open="${keyOpen}"></div>
      </div>
      <button type="button" class="map-nearby empty" disabled aria-live="polite">Start GPS to see your nearest stop</button>
    </div>
  `;
  const boxEl = container.querySelector<HTMLElement>('#mapBox')!;
  const svgEl = container.querySelector<SVGSVGElement>('#svg')!;
  const staticEl = container.querySelector<SVGGElement>('.layer-static')!;
  const pickLayerEl = container.querySelector<SVGGElement>('.layer-pick')!;
  const vehiclesLayerEl = container.querySelector<SVGGElement>('.layer-vehicles')!;
  const meLayerEl = container.querySelector<SVGGElement>('.layer-me')!;
  const frameBtnEl = container.querySelector<HTMLButtonElement>('[data-map="frame"]')!;
  const layerPillEl = container.querySelector<HTMLElement>('.map-layer-pill')!;
  const liveHudEl = container.querySelector<HTMLElement>('.map-live-hud')!;
  const routeCardEl = container.querySelector<HTMLElement>('.map-route-card')!;
  const pickPillEl = container.querySelector<HTMLElement>('.map-pick-pill')!;
  const keyToggleEl = container.querySelector<HTMLButtonElement>('.map-key-toggle')!;
  const keyCardEl = container.querySelector<HTMLElement>('.map-key')!;
  const nearbyEl = container.querySelector<HTMLButtonElement>('.map-nearby')!;

  // Prevent blinking/flickering/animation resets by only touching DOM when markup actually changes.
  const htmlCache = new WeakMap<Element, string>();
  /** Returns whether anything changed. */
  const setHtml = (el: Element, html: string): boolean => {
    if (htmlCache.get(el) === html) return false;
    htmlCache.set(el, html);
    morphHtml(el, html);
    if (el === nearbyEl || el === pickPillEl || el === routeCardEl) fitted = '';
    return true;
  };

  const hiddenFamilies = new Set<string>();
  let last: MapRenderInput | null = null;
  /** What the current framing was worked out for. Empty means it has to be worked out again. */
  let fitted = '';
  let drawn = '';
  let staticKey = '';
  let mePt: Pt | null = null;
  let userMoved = false;
  let followMe = false;

  let box: { w: number; h: number } | null = null;
  /** Measuring forces a full layout, so remember the size until the observer reports a new one. */
  const boxSize = (): { w: number; h: number } => {
    if (box) return box;
    const w = boxEl.clientWidth;
    const h = boxEl.clientHeight;
    if (!w || !h) return { w: w || FALLBACK_BOX_W, h: h || FALLBACK_BOX_H };
    const size = { w, h };
    if (typeof ResizeObserver !== 'undefined') box = size;
    return size;
  };

  const bounds = (() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const s of idx.data.stations) {
      minX = Math.min(minX, s.mx);
      minY = Math.min(minY, s.my);
      maxX = Math.max(maxX, s.mx);
      maxY = Math.max(maxY, s.my);
    }
    return { minX, minY, maxX, maxY };
  })();

  const CORE_BOUNDS = { minX: -205, minY: -805, maxX: 855, maxY: 475 };
  type FrameMode = 'core' | 'all';

  /** One network on its own gets the whole frame, with room for the labels at its edges. */
  const networkBounds = (kind: 'local' | 'metro'): typeof CORE_BOUNDS => {
    const sts = [...idx.lineMap.values()]
      .filter((l) => (l.kind === 'rail') === (kind === 'local') && l.kind !== 'mono')
      .flatMap((l) => l.stations.flatMap((id) => idx.stationMap.get(id) ?? []));
    const xs = sts.map((s) => s.mx);
    const ys = sts.map((s) => s.my);
    return { minX: Math.min(...xs) - 175, minY: Math.min(...ys) - 40, maxX: Math.max(...xs) + (kind === 'metro' ? 100 : 40), maxY: Math.max(...ys) + 45 };
  };
  const NETWORK_BOUNDS = { local: networkBounds('local'), metro: networkBounds('metro') };
  const coreBounds = (): typeof CORE_BOUNDS => {
    const only = layerFilter !== 'all' ? layerFilter : last ? onlyNetwork(last.store) : undefined;
    return only ? NETWORK_BOUNDS[only] : CORE_BOUNDS;
  };

  const fitViewFor = (b: { minX: number; minY: number; maxX: number; maxY: number }): View => {
    const { w: bw, h: bh } = boxSize();
    // Fit the network cleanly between top layer pill/key button and bottom pill + nearby bar.
    const nearbyH = Math.max(46, nearbyEl.offsetHeight || 46);
    const pillH = Math.max(44, pickPillEl.offsetHeight || 44);
    const topPad = 60;
    const cardH = routeCardEl.hidden ? 0 : routeCardEl.offsetHeight;
    const bottomPad = cardH > 0 ? cardH + 40 : nearbyH + pillH + 46;
    const sidePad = bw < 480 ? 22 : 32;
    const availW = Math.max(120, bw - sidePad * 2);
    const availH = Math.max(120, bh - topPad - bottomPad);
    const contentW = b.maxX - b.minX;
    const contentH = b.maxY - b.minY;
    const scale = Math.max(contentW / availW, contentH / availH);
    const w = bw * scale;
    const h = bh * scale;
    const leftPx = sidePad + (availW - contentW / scale) / 2;
    const topPx = topPad + (availH - contentH / scale) / 2;
    return {
      x: b.minX - leftPx * scale,
      y: b.minY - topPx * scale,
      w,
      h,
    };
  };

  const defaultFrameMode = (): FrameMode => {
    const { w, h } = boxSize();
    return w < 768 || h > w * 1.1 ? 'core' : 'all';
  };
  let frameMode: FrameMode = defaultFrameMode();
  let userToggledFrame = false;

  let fit = fitViewFor(bounds);
  const activeFit = (): View =>
    routeBounds ? fitViewFor(routeBounds) : frameMode === 'core' ? fitViewFor(coreBounds()) : fitViewFor(bounds);
  let view: View = { ...activeFit() };

  const syncFrameButton = (): void => {
    if (frameMode === 'core') {
      frameBtnEl.textContent = 'MMR';
      frameBtnEl.setAttribute('aria-pressed', 'false');
      frameBtnEl.setAttribute('aria-label', 'Show full MMR network');
    } else {
      frameBtnEl.textContent = 'Core';
      frameBtnEl.setAttribute('aria-pressed', 'true');
      frameBtnEl.setAttribute('aria-label', 'Frame Greater Mumbai core');
    }
  };
  syncFrameButton();

  /**
   * Static world-space label placement: EVERY station label stays permanently locked
   * to its exact schematic dot `(st.mx + base.dx, st.my + base.dy)` — zero shifting,
   * zero flipping, zero sliding while panning or zooming.
   */
  const declutterLabels = (): void => {
    const zoom = fit.w / Math.max(1, view.w);
    const showMinors = zoom >= MINOR_LABEL_ZOOM;
    const showTerminals = zoom >= TERMINAL_LABEL_ZOOM;

    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const items = [...staticEl.querySelectorAll<SVGTextElement>('.lbl')]
      .map((el) => ({
        el,
        st: idx.stationMap.get(el.dataset.station ?? ''),
        prio: Number(el.dataset.prio ?? 0),
        major: el.classList.contains('major'),
        len: (el.textContent ?? '').length,
      }))
      .sort((a, b) => b.prio - a.prio);

    const k = view.w / Math.max(1, boxSize().w);
    const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
    const majorFontW = 13 * clamp(k * 0.92, 0.85, 2.2);
    const minorFontW = 11 * clamp(k * 0.88, 0.85, 1.85);

    for (const it of items) {
      const interchange = it.prio >= 15;
      if (
        !it.st ||
        (!it.major && !showMinors) ||
        (it.major && !interchange && !showTerminals)
      ) {
        it.el.classList.add('hid');
        continue;
      }
      // Lock strictly to station's authored world coordinate — never shift or flip during pan/zoom.
      const base = stationLabelAttrs(it.st);
      const wx = it.st.mx + base.dx;
      const wy = it.st.my + base.dy;
      const fontWorld = it.major ? majorFontW : minorFontW;
      const widthW = Math.max(16, it.len * 0.56 * fontWorld);
      const x0 = base.anchor === 'end' ? wx - widthW : base.anchor === 'middle' ? wx - widthW / 2 : wx;
      const x1 = x0 + widthW;
      const y0 = wy - fontWorld * 0.9;
      const y1 = wy + fontWorld * 0.25;
      const gapX = it.major ? 4 * clamp(k * 0.7, 0.8, 1.6) : 3 * clamp(k * 0.7, 0.8, 1.4);
      const gapY = it.major ? 3 * clamp(k * 0.7, 0.8, 1.5) : 2 * clamp(k * 0.7, 0.8, 1.3);
      const clash = placed.some(
        (p) => x0 < p.x1 + gapX && x1 > p.x0 - gapX && y0 < p.y1 + gapY && y1 > p.y0 - gapY,
      );
      if (clash) {
        it.el.classList.add('hid');
        continue;
      }
      it.el.classList.remove('hid');
      it.el.setAttribute('x', String(wx));
      it.el.setAttribute('y', String(wy));
      it.el.setAttribute('text-anchor', base.anchor);
      placed.push({ x0, x1, y0, y1 });
    }
  };

  const applyView = (): void => {
    const viewBox = `${view.x} ${view.y} ${view.w} ${view.h}`;
    const { w: bw } = boxSize();
    const next = `${viewBox}|${bw}|${fit.w}|${staticKey}`;
    if (next === drawn) return;
    drawn = next;
    svgEl.setAttribute('viewBox', viewBox);
    const k = view.w / bw; // user units per CSS px
    svgEl.style.setProperty('--k', String(k));
    svgEl.dataset.zoom = String(Math.round((fit.w / view.w) * 100) / 100);
    svgEl.classList.toggle('zoomed', fit.w / view.w >= MINOR_LABEL_ZOOM);
    declutterLabels();
  };

  let rafId = 0;
  /** Coalesce high-frequency pan/pinch/wheel updates to one DOM write per frame. */
  const applyViewSoon = (): void => {
    if (rafId || typeof requestAnimationFrame === 'undefined') {
      if (!rafId) applyView();
      return;
    }
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      applyView();
    });
  };

  let animId = 0;
  const cancelAnim = (): void => {
    if (animId && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(animId);
    animId = 0;
  };
  /** Ease the viewBox to a target (150-250ms ease-out); instant under reduced motion. */
  const animateTo = (to: View, ms = 220): void => {
    cancelAnim();
    const reduce =
      typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || typeof requestAnimationFrame === 'undefined') {
      view = to;
      applyView();
      return;
    }
    const from = { ...view };
    const t0 = performance.now();
    const step = (now: number): void => {
      const t = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      view = {
        x: from.x + (to.x - from.x) * e,
        y: from.y + (to.y - from.y) * e,
        w: from.w + (to.w - from.w) * e,
        h: from.h + (to.h - from.h) * e,
      };
      applyView();
      animId = t < 1 ? requestAnimationFrame(step) : 0;
    };
    animId = requestAnimationFrame(step);
  };

  const zoomTarget = (factor: number, cx: number, cy: number, base: View): View => {
    const minW = Math.min(fit.w, fitViewFor(CORE_BOUNDS).w) / 10;
    const nextW = Math.min(fit.w * 1.4, Math.max(minW, base.w / factor));
    const f = nextW / base.w;
    return {
      x: cx - (cx - base.x) * f,
      y: cy - (cy - base.y) * f,
      w: nextW,
      h: base.h * f,
    };
  };

  const zoomAt = (factor: number, cx: number, cy: number): void => {
    cancelAnim();
    view = zoomTarget(factor, cx, cy, view);
    userMoved = true;
    applyViewSoon();
  };

  const zoomBy = (factor: number): void => {
    userMoved = true;
    animateTo(zoomTarget(factor, view.x + view.w / 2, view.y + view.h / 2, view));
  };

  const centerOnMe = (): void => {
    if (!mePt) {
      callbacks.onRequestGps?.();
      return;
    }
    const targetW = Math.min(view.w, fit.w / 3);
    const f = targetW / view.w;
    const h = view.h * f;
    userMoved = true;
    animateTo({ x: mePt.x - targetW / 2, y: mePt.y - h / 2, w: targetW, h });
  };

  const disableFollow = (): void => {
    if (!followMe) return;
    followMe = false;
    const btn = liveHudEl.querySelector<HTMLButtonElement>('[data-map-follow]');
    if (btn) {
      btn.classList.remove('on');
      btn.setAttribute('aria-pressed', 'false');
    }
  };

  const focusStation = (stationId: string): void => {
    const st = idx.stationMap.get(stationId);
    if (!st) return;
    disableFollow();
    focusedStationId = stationId;
    const targetW = Math.min(view.w, fitViewFor(CORE_BOUNDS).w / 2.6);
    const f = targetW / view.w;
    const h = view.h * f;
    userMoved = true;
    renderPickMarker();
    animateTo({ x: st.mx - targetW / 2, y: st.my - h / 2, w: targetW, h });
  };

  const toggleFrame = (): void => {
    hapticTick();
    disableFollow();
    frameMode = frameMode === 'core' ? 'all' : 'core';
    userToggledFrame = true;
    userMoved = false;
    routeBounds = null;
    syncFrameButton();
    animateTo(activeFit());
  };

  const enabledLines = (store: StoreData): IndexedLine[] =>
    [...idx.lineMap.values()].filter((l) =>
      isLineEnabled(l, {
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
        rideMode: onlyNetwork(store),
      }),
    );

  const buildStatic = (input: MapRenderInput): string => {
    const { store, activeRoute } = input;
    const lines = enabledLines(store);
    const routeLineIds = new Set<string>();
    const routeStationIds = new Set<string>();
    if (activeRoute) {
      for (const leg of activeRoute.legs) {
        if (leg.kind === 'ride') {
          routeLineIds.add(leg.lineId);
          for (const id of leg.path) routeStationIds.add(id);
        } else {
          routeStationIds.add(leg.fromId);
          routeStationIds.add(leg.toId);
        }
      }
    }

    const matchesLayer = (l: IndexedLine): boolean => {
      if (layerFilter === 'local') return l.kind === 'rail';
      if (layerFilter === 'metro') return l.kind !== 'rail';
      return true;
    };

    const lineDim = (l: IndexedLine): boolean =>
      hiddenFamilies.has(l.family) ||
      !matchesLayer(l) ||
      (activeRoute !== null && !routeLineIds.has(l.id));

    const visibleStations = new Map<string, Station>();
    const fastCorridorStations = new Set<string>();
    const fastStopStations = new Set<string>();
    for (const l of lines) {
      const split = hasFastSlowSplit(l);
      if (split && l.fastStops) {
        for (const sid of l.fastStops) fastStopStations.add(sid);
      }
      for (const sid of l.stations) {
        const st = idx.stationMap.get(sid);
        if (st) visibleStations.set(sid, st);
        if (split) fastCorridorStations.add(sid);
      }
    }

    const linePaths = lines
      .map((l) => {
        const pts = l.stations
          .map((sid) => idx.stationMap.get(sid))
          .filter((s): s is Station => s !== undefined)
          .map((s) => ({ x: s.mx, y: s.my }));
        const dash = l.status === 'upcoming' || l.status === 'suspended' ? ' stroke-dasharray="14 10"' : '';
        const dimCls = lineDim(l) ? ' dim' : '';
        if (hasFastSlowSplit(l)) {
          const fastPts = offsetPolyline(pts, -TRACK_OFFSET);
          const slowPts = offsetPolyline(pts, TRACK_OFFSET);
          return (
            `<polyline class="line-casing${dimCls}" points="${pointsAttr(pts)}" fill="none" stroke="var(--geo-land)" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>` +
            `<polyline data-line="${esc(l.id)}" class="track-slow${dimCls}" points="${pointsAttr(slowPts)}" fill="none" stroke="${esc(l.color)}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"${dash}/>` +
            `<polyline data-fast-line="${esc(l.id)}" class="track-fast${dimCls}" points="${pointsAttr(fastPts)}" fill="none" stroke="${esc(l.color)}" stroke-width="2.8" stroke-linejoin="round" stroke-linecap="round"${dash}/>`
          );
        }
        if (l.underground) {
          return (
            `<polyline class="line-casing tunnel-casing${dimCls}" points="${pointsAttr(pts)}" fill="none" stroke="var(--fixed-ink)" stroke-width="8.4" stroke-linejoin="round" stroke-linecap="round"/>` +
            `<polyline class="line-casing${dimCls}" points="${pointsAttr(pts)}" fill="none" stroke="var(--geo-land)" stroke-width="6.4" stroke-linejoin="round" stroke-linecap="round"/>` +
            `<polyline data-line="${esc(l.id)}" class="track-tunnel${dimCls}" points="${pointsAttr(pts)}" fill="none" stroke="${esc(l.color)}" stroke-width="4.4" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="10 4"/>`
          );
        }
        return (
          `<polyline class="line-casing${dimCls}" points="${pointsAttr(pts)}" fill="none" stroke="var(--geo-land)" stroke-width="7.8" stroke-linejoin="round" stroke-linecap="round"/>` +
          `<polyline data-line="${esc(l.id)}" class="${lineDim(l) ? 'dim' : ''}" points="${pointsAttr(pts)}" fill="none" stroke="${esc(l.color)}" stroke-width="4.6" stroke-linejoin="round" stroke-linecap="round"${dash}/>`
        );
      })
      .join('');

    const termBadgesHtml = lines
      .map((l) => {
        if (l.stations.length === 0) return '';
        const dim = lineDim(l);
        const start = idx.stationMap.get(l.stations[0]);
        const end = idx.stationMap.get(l.stations[l.stations.length - 1]);
        return (
          (start ? renderTerminusBadge(l, start, dim) : '') +
          (end && end.id !== start?.id ? renderTerminusBadge(l, end, dim) : '')
        );
      })
      .join('');

    const visibleXfers = idx.data.transfers
      .map((t) => {
        if (!visibleStations.has(t.from) || !visibleStations.has(t.to)) return null;
        const a = idx.stationMap.get(t.from)!;
        const b = idx.stationMap.get(t.to)!;
        if (a.mx === b.mx && a.my === b.my) return null;
        const hasLayerMatch = (sid: string): boolean =>
          layerFilter === 'all' ||
          (idx.byStation.get(sid) ?? []).some((id) => {
            const l = idx.lineMap.get(id);
            return l !== undefined && matchesLayer(l);
          });
        const dim =
          (activeRoute !== null && !(routeStationIds.has(t.from) && routeStationIds.has(t.to))) ||
          !(hasLayerMatch(t.from) && hasLayerMatch(t.to));
        return { a, b, dim, walkMin: Math.max(1, Math.round(t.walkMin)), note: t.note ?? '' };
      })
      .filter(
        (x): x is { a: Station; b: Station; dim: boolean; walkMin: number; note: string } => x !== null,
      );
    const xfers =
      visibleXfers
        .map(
          ({ a, b, dim, walkMin, note }) =>
            `<line class="xfer xfer-pill-casing${dim ? ' dim' : ''}" data-xfer-from="${esc(a.id)}" data-xfer-to="${esc(b.id)}" data-xfer-min="${walkMin}" data-xfer-note="${esc(note)}" x1="${a.mx}" y1="${a.my}" x2="${b.mx}" y2="${b.my}" stroke="var(--fixed-ink)" stroke-width="17.4" stroke-linecap="round"/>`,
        )
        .join('') +
      visibleXfers
        .map(
          ({ a, b, dim, walkMin, note }) =>
            `<line class="xfer xfer-pill-core${dim ? ' dim' : ''}" data-xfer-from="${esc(a.id)}" data-xfer-to="${esc(b.id)}" data-xfer-min="${walkMin}" data-xfer-note="${esc(note)}" x1="${a.mx}" y1="${a.my}" x2="${b.mx}" y2="${b.my}" stroke="var(--map-node-fill)" stroke-width="12.2" stroke-linecap="round"/>`,
        )
        .join('');

    const stationHtml: string[] = [];
    const labelHtml: string[] = [];
    for (const st of visibleStations.values()) {
      const lineIds = idx.byStation.get(st.id) ?? [];
      const families = new Set(
        lineIds.map((id) => idx.lineMap.get(id)?.family).filter((f): f is string => Boolean(f)),
      );
      const major =
        families.size > 1 ||
        lineIds.some((id) => {
          const l = idx.lineMap.get(id);
          return l && (l.stations[0] === st.id || l.stations[l.stations.length - 1] === st.id);
        });
      const dim =
        (activeRoute !== null && !routeStationIds.has(st.id)) ||
        (layerFilter !== 'all' &&
          !lineIds.some((id) => {
            const l = idx.lineMap.get(id);
            return l !== undefined && matchesLayer(l);
          }));
      const slowOnly = !major && fastCorridorStations.has(st.id) && !fastStopStations.has(st.id);
      if (major) {
        stationHtml.push(
          `<circle class="st st-major${dim ? ' dim' : ''}" data-station="${esc(st.id)}" data-major="true" cx="${st.mx}" cy="${st.my}" r="7.4" stroke-width="2.6"/>`,
        );
      } else if (slowOnly) {
        stationHtml.push(
          `<circle class="st st-slow${dim ? ' dim' : ''}" data-station="${esc(st.id)}" data-major="false" cx="${st.mx}" cy="${st.my}" r="3.9" stroke-width="2"/>`,
        );
      } else {
        stationHtml.push(
          `<circle class="st st-all${dim ? ' dim' : ''}" data-station="${esc(st.id)}" data-major="false" cx="${st.mx}" cy="${st.my}" r="4.5" stroke-width="1.8"/>`,
        );
      }
      const la = stationLabelAttrs(st);
      const localSuffix =
        store.showLocalNames && compactLocalName(st.id) ? ` · ${compactLocalName(st.id)}` : '';
      labelHtml.push(
        `<text class="lbl ${major ? 'major' : 'minor'}${dim ? ' dim' : ''}" data-station="${esc(st.id)}" data-prio="${families.size * 10 + (major ? 5 : 0)}" x="${st.mx + la.dx}" y="${st.my + la.dy}" text-anchor="${la.anchor}">${esc(st.name)}${esc(localSuffix)}</text>`,
      );
    }

    let overlay = '';
    if (activeRoute) {
      const parts: string[] = [];
      const markers: string[] = [];
      const markerAt = (id: string, role: 'from' | 'change' | 'to'): void => {
        const st = idx.stationMap.get(id);
        if (!st) return;
        const fill = role === 'to' ? 'var(--ink)' : 'var(--bg)';
        const r = role === 'change' ? 6 : 7.5;
        const pulse =
          role === 'to'
            ? `<circle class="route-marker-pulse to" cx="${st.mx}" cy="${st.my}" r="11" fill="none" stroke="var(--ink)" stroke-width="2.2"/>`
            : '';
        markers.push(
          `${pulse}<circle class="route-marker ${role}" cx="${st.mx}" cy="${st.my}" r="${r}" fill="${fill}" stroke="var(--ink)" stroke-width="2.6"/>`,
        );
      };
      for (const leg of activeRoute.legs) {
        if (leg.kind === 'ride') {
          const pts = leg.path
            .map((id) => idx.stationMap.get(id))
            .filter((s): s is Station => s !== undefined)
            .map((s) => ({ x: s.mx, y: s.my }));
          const color = idx.lineMap.get(leg.lineId)?.color ?? 'var(--ink)';
          const flowInk = lumContrast(color);
          parts.push(
            `<polyline points="${pointsAttr(pts)}" fill="none" stroke="var(--ink)" stroke-width="16" stroke-linejoin="round" stroke-linecap="round"/>`,
            `<polyline class="hi-route" data-route-line="${esc(leg.lineId)}" points="${pointsAttr(pts)}" fill="none" stroke="${esc(color)}" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>`,
            `<polyline class="hi-route-flow" points="${pointsAttr(pts)}" fill="none" stroke="${flowInk}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6 14" opacity="0.65"/>`,
          );
        } else {
          const a = idx.stationMap.get(leg.fromId);
          const b = idx.stationMap.get(leg.toId);
          if (a && b) {
            const mx = (a.mx + b.mx) / 2;
            const my = (a.my + b.my) / 2;
            const wMin = Math.max(1, Math.round(leg.minutes));
            const label = `${wMin}m walk`;
            parts.push(
              `<line class="hi-route" x1="${a.mx}" y1="${a.my}" x2="${b.mx}" y2="${b.my}" stroke="var(--ink)" stroke-width="6" stroke-dasharray="10 8"/>`,
              `<g class="route-walk-badge"><rect x="${mx - 28}" y="${my - 26}" width="56" height="18" rx="9" fill="var(--map-pill-bg)" stroke="var(--map-pill-ink)" stroke-width="1.2"/><text x="${mx}" y="${my - 17}" dy="0.35em" text-anchor="middle" style="fill:var(--map-pill-ink);stroke:none;font-size:11px;font-weight:700">${esc(label)}</text></g>`,
            );
          }
        }
      }
      const rideLegs = activeRoute.legs.filter((l) => l.kind === 'ride');
      markerAt(activeRoute.fromId, 'from');
      rideLegs.slice(1).forEach((l) => markerAt(l.fromId, 'change'));
      markerAt(activeRoute.toId, 'to');
      overlay = `<g class="route-overlay">${parts.join('')}${markers.join('')}</g>`;
    }

    return `${renderGeoBackdropMarkup()}<g class="g-lines">${linePaths}</g><g class="g-xfers">${xfers}</g><g class="g-stations">${stationHtml.join('')}</g><g class="g-badges">${termBadgesHtml}</g>${overlay}<g class="g-labels">${labelHtml.join('')}</g>`;
  };

  const renderKey = (store: StoreData): void => {
    const lines = enabledLines(store);
    const groupsHtml = KEY_GROUPS.map((group) => {
      const seen = new Set<string>();
      const groupLines = lines.filter((l) => {
        if (!group.match(l) || seen.has(l.family)) return false;
        seen.add(l.family);
        return true;
      });
      if (groupLines.length === 0) return '';
      const chips = groupLines
        .map(
          (l) =>
            `<button type="button" data-legend-line="${esc(l.id)}" data-family="${esc(l.family)}" class="${hiddenFamilies.has(l.family) ? 'dim' : ''}" aria-pressed="${!hiddenFamilies.has(l.family)}" style="background:${esc(l.color)};color:${lumContrast(l.color)}">${esc(l.code)}</button>`,
        )
        .join('');
      return `
        <div class="map-key-group" data-key-group="${group.id}">
          <div class="map-key-group-title">${esc(group.label)}</div>
          <div class="map-key-chips">${chips}</div>
        </div>
      `;
    }).join('');

    const now = new Date();
    const crowd = crowdBand(now, null, 0, store.rideMode === 'metro' ? 'metro' : 'rail');
    const sunday = store.rideMode === 'metro' ? null : sundayBlockNote(now);
    const night = nightNote(now, null, store.rideMode);
    const pulseText = sunday
      ? 'Sunday mega block watch — check boards'
      : night
        ? 'Late/first-train window'
        : `${crowd.band} · ${crowd.detail}`;

    const filtersHtml = callbacks.onPatchStore
      ? `<div class="map-key-filters" role="group" aria-label="Map layers">
          <button type="button" data-map-toggle="upcoming" aria-pressed="${store.includeUpcoming}" class="${store.includeUpcoming ? 'on' : ''}">Upcoming</button>
          <button type="button" data-map-toggle="suspended" aria-pressed="${store.includeSuspended}" class="${store.includeSuspended ? 'on' : ''}">Monorail</button>
          <button type="button" data-map-toggle="local" aria-pressed="${store.showLocalNames}" class="${store.showLocalNames ? 'on' : ''}">मराठी/हिंदी</button>
          ${hiddenFamilies.size > 0 ? '<button type="button" data-map-toggle="reset-lines">Show all</button>' : ''}
        </div>`
      : hiddenFamilies.size > 0
        ? `<div class="map-key-filters"><button type="button" data-map-toggle="reset-lines">Show all lines</button></div>`
        : '';

    keyCardEl.dataset.open = String(keyOpen);
    keyToggleEl.setAttribute('aria-expanded', String(keyOpen));
    keyCardEl.innerHTML = `
      <div class="map-key-hd"><span>Map key</span><span class="map-key-pulse">${esc(pulseText)}</span></div>
      ${filtersHtml}
      <div class="map-key-groups">${groupsHtml}</div>
      ${renderKeySymbols()}
    `;
  };

  const renderRouteCard = (input: MapRenderInput): void => {
    const plan = input.activeRoute;
    // One thing at a time: the card steps aside while picking a new trip or looking up a stop.
    const picking = pickFrom !== null && pickTo === null;
    const show = Boolean(plan && supportsRoutePick && !picking && mapMode === 'route');
    nearbyEl.hidden = show;
    boxEl.toggleAttribute('data-route-card', show);
    if (!plan || !show) {
      routeCardEl.hidden = true;
      setHtml(routeCardEl, '');
      return;
    }
    const fromName = idx.stationMap.get(plan.fromId)?.name ?? plan.fromId;
    const toName = idx.stationMap.get(plan.toId)?.name ?? plan.toId;
    const mins = Math.max(1, Math.round(plan.totalMinutes));
    const fare = fareBreakdown(idx, plan);
    const verdict = fastDecision(idx, plan.fromId, plan.toId, new Date(), {
      includeUpcoming: input.store.includeUpcoming,
      includeSuspended: input.store.includeSuspended,
    });
    const trap = shortLoopTrap(plan.fromId);
    routeCardEl.hidden = false;
    routeCardEl.dataset.collapsed = String(routeCardCollapsed);

    const hasRailLeg = plan.legs.some((l) => l.kind === 'ride' && idx.lineMap.get(l.lineId)?.kind === 'rail');
    const bodyHtml = routeCardCollapsed
      ? ''
      : `
        ${verdict ? `<div class="map-route-note"><b>${esc(plainLabel(verdict.verdict))}</b> · ${esc(verdict.detail)}</div>` : ''}
        ${trap ? `<div class="map-route-note">${esc(trap)}</div>` : ''}
        <div class="map-route-note">${esc(fare.summary)}</div>
        <div class="map-route-acts">
          ${callbacks.onOpenRouteTab ? `<button type="button" data-route-act="details">All stops</button>` : ''}
          ${callbacks.onOpenTicket ? `<button type="button" data-route-act="ticket">Ticket</button>` : ''}
          ${callbacks.onShareRoute ? `<button type="button" data-route-act="share">Share</button>` : ''}
          ${callbacks.onSwapRoute ? `<button type="button" data-route-act="swap">${iconSwap(16)} Swap</button>` : ''}
          ${callbacks.onPatchStore && hasRailLeg ? `<button type="button" data-route-act="speed">${plan.trainSpeed === 'fast' ? 'Slow trains only' : 'Use fast trains'}</button>` : ''}
          <button type="button" data-map-mode aria-pressed="true">Station info</button>
        </div>
      `;

    const changed = setHtml(
      routeCardEl,
      `
      <div class="map-route-hd">
        <span class="map-route-title">${esc(fromName)} → ${esc(toName)}</span>
        <button type="button" class="map-route-close" data-map-clear-route aria-label="Clear route">${iconClose(18)}</button>
      </div>
      <div class="map-route-stats">
        <span><b>${mins} min</b></span>
        <span>${plan.totalStops} ${plan.totalStops === 1 ? 'stop' : 'stops'}</span>
        <span>${plan.changes === 0 ? 'No changes' : `${plan.changes} ${plan.changes === 1 ? 'change' : 'changes'}`}</span>
      </div>
      <div class="map-route-main">
        ${callbacks.onStartTrip ? `<button type="button" class="inv" data-route-act="start">Start alarm</button>` : ''}
        <button type="button" class="map-route-fold" data-route-act="fold" aria-expanded="${!routeCardCollapsed}">${routeCardCollapsed ? 'More' : 'Less'}</button>
      </div>
      ${bodyHtml}
    `,
    );
    if (changed) boxEl.style.setProperty('--route-card-h', `${routeCardEl.offsetHeight}px`);
  };

  /** Route card, pick bar and nearest stop share the bottom edge, so they update together. */
  const renderPickPill = (input: MapRenderInput): void => {
    renderRouteCard(input);
    if (!supportsRoutePick) {
      setHtml(pickPillEl, `<span class="map-pick-text">Tap any stop for station info</span>`);
      return;
    }

    const picking = pickFrom !== null && pickTo === null;
    const fromId = picking ? pickFrom : (input.activeRoute?.fromId ?? pickFrom);
    const toId = picking ? null : (input.activeRoute?.toId ?? pickTo);
    const fromName = fromId ? (idx.stationMap.get(fromId)?.name ?? fromId) : null;
    const toName = toId ? (idx.stationMap.get(toId)?.name ?? toId) : null;

    let text = 'Tap any stop for station info';
    if (mapMode === 'route') {
      if (fromName && toName) {
        text = `${fromName} → ${toName}`;
      } else if (fromName) {
        text = `From ${fromName} · Tap destination`;
      } else {
        text = 'Tap on a stop to select source and destination';
      }
    }

    const hasSelection = Boolean(fromId || toId || input.activeRoute);
    if (hasSelection) markMapHintSeen();
    // Once the rider knows the trick, keep the map clear until it is needed.
    pickPillEl.hidden =
      !routeCardEl.hidden || (!hasSelection && mapMode === 'route' && !keyOpen && mapHintSeen());
    const modeLabel = mapMode === 'route' ? 'Inspect' : 'Route';
    const clearBtn = hasSelection
      ? `<button type="button" class="map-pick-clear" data-map-clear-route>Clear</button>`
      : '';

    setHtml(
      pickPillEl,
      `
      <span class="map-pick-text">${esc(text)}</span>
      <button type="button" class="map-pick-mode" data-map-mode aria-pressed="${mapMode === 'route'}">${modeLabel}</button>
      ${clearBtn}
    `,
    );
  };

  const renderPickLabel = (st: Station): string => {
    const name = (st.name ?? '').trim();
    if (!name) return '';
    const w = Math.max(48, Math.round(name.length * 6.4 + 18));
    const h = 20;
    const y = st.my - 18 - h;
    return (
      `<g class="map-pick-label">` +
      `<rect x="${st.mx - w / 2}" y="${y}" width="${w}" height="${h}" rx="10" fill="var(--map-pill-bg)" stroke="var(--map-pill-ink)" stroke-width="1.2"/>` +
      `<text x="${st.mx}" y="${y + h / 2}" dy="0.35em" text-anchor="middle" style="fill:var(--map-pill-ink);stroke:none;font-size:11px;font-weight:700">${esc(name)}</text>` +
      `</g>`
    );
  };

  const renderPickMarker = (): void => {
    const parts: string[] = [];
    let labeledId: string | null = null;
    if (supportsRoutePick && pickFrom && pickTo === null) {
      const st = idx.stationMap.get(pickFrom);
      if (st) {
        parts.push(
          `<circle class="map-pick-pulse" cx="${st.mx}" cy="${st.my}" r="11" fill="none" stroke="var(--hi)" stroke-width="2.4"/>` +
            `<circle class="map-pick-pulse delay" cx="${st.mx}" cy="${st.my}" r="11" fill="none" stroke="var(--hi)" stroke-width="1.8"/>` +
            `<circle class="map-pick-marker" cx="${st.mx}" cy="${st.my}" r="7" fill="var(--hi)" stroke="var(--ink)" stroke-width="2.4"/>` +
            renderPickLabel(st),
        );
        labeledId = st.id;
      }
    }
    if (focusedStationId) {
      const st = idx.stationMap.get(focusedStationId);
      if (st) {
        parts.push(
          `<circle class="map-focus-ring" cx="${st.mx}" cy="${st.my}" r="11" fill="none" stroke="var(--hi)" stroke-width="2.4"/>` +
            `<circle class="map-focus-dot" cx="${st.mx}" cy="${st.my}" r="5.5" fill="var(--hi)" stroke="var(--ink)" stroke-width="2"/>` +
            (st.id !== labeledId ? renderPickLabel(st) : ''),
        );
      }
    }
    setHtml(pickLayerEl, parts.join(''));
  };

  const renderNearby = (input: MapRenderInput): void => {
    const { tracker, store } = input;
    const nearest = tracker.state?.nearby[0];
    const st = nearest ? idx.stationMap.get(nearest.stationId) : undefined;
    if (!nearest || !st) {
      nearbyEl.classList.add('empty');
      nearbyEl.classList.toggle('is-err', Boolean(input.gpsError));
      nearbyEl.removeAttribute('data-nearby-station');
      const hasGpsCb = typeof callbacks.onRequestGps === 'function';
      if (input.gpsError) {
        nearbyEl.disabled = !hasGpsCb;
        const msg =
          input.gpsError === 'Location blocked'
            ? 'Location blocked · Tap to allow'
            : `${esc(input.gpsError)} · Tap to retry`;
        setHtml(nearbyEl, `<span class="map-nearby-empty">${msg}</span>`);
      } else if (tracker.gpsActive) {
        nearbyEl.disabled = true;
        setHtml(nearbyEl, '<span class="map-nearby-empty">Locating nearby stop…</span>');
      } else {
        nearbyEl.disabled = !hasGpsCb;
        setHtml(nearbyEl, '<span class="map-nearby-empty">Start GPS to see your nearest stop</span>');
      }
      return;
    }
    nearbyEl.classList.remove('is-err');

    const line = stationPrimaryLine(idx, st.id, tracker.line, {
      rideMode: store.rideMode,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
    });
    const chipHtml = line
      ? `<span class="chip" style="background:${esc(line.color)};color:${lumContrast(line.color)};border-color:${esc(line.color)}">${esc(line.code)}</span>`
      : '';
    const lineMeta = line ? `${chipHtml}${esc(shortLineName(line.name))}` : 'Nearest station';
    const metaDist =
      nearest.distM <= WALK_MAX_M ? `${lineMeta} · ${walkMinutes(nearest.distM)} min walk` : lineMeta;
    const rightDist = `${fmtDist(nearest.distM)} away`;

    nearbyEl.classList.remove('empty');
    nearbyEl.disabled = false;
    nearbyEl.dataset.nearbyStation = st.id;
    setHtml(
      nearbyEl,
      `
      <span class="map-nearby-main">
        <span class="map-nearby-name">${esc(st.name)}</span>
        <span class="map-nearby-meta">${metaDist}</span>
      </span>
      <span class="map-nearby-dist">${esc(rightDist)}</span>
    `,
    );
  };

  const renderLiveHud = (tracker: TrackerState): void => {
    const active =
      (tracker.gpsActive || tracker.mode === 'demo' || tracker.mode === 'manual') &&
      Boolean(tracker.state && tracker.state.state !== 'off');
    if (!active || !tracker.state) {
      liveHudEl.hidden = true;
      setHtml(liveHudEl, '');
      followMe = false;
      return;
    }

    const isDemo = tracker.mode === 'demo';
    const isEst = Boolean(!isDemo && (tracker.estimating || tracker.state.est));
    const badgeLabel = isDemo ? 'Demo' : isEst ? 'Estimated' : 'Live';
    const badgeMode = isDemo ? 'demo' : isEst ? 'est' : 'live';
    const line = tracker.line ? idx.lineMap.get(tracker.line) : undefined;
    const st = tracker.state;

    let statusPrefix = 'Next';
    let targetName = '';
    let nextDistM: number | null = null;

    if (line && st.state === 'at' && st.stationId) {
      const i = line.stations.indexOf(st.stationId);
      if (tracker.dir !== 0 && i >= 0) {
        const nextIdx = i + tracker.dir;
        if (nextIdx >= 0 && nextIdx < line.stations.length) {
          const nextId = line.stations[nextIdx];
          targetName = idx.stationMap.get(nextId)?.name ?? nextId;
          nextDistM = Math.abs(line.cumDist[nextIdx] - line.cumDist[i]);
        } else {
          statusPrefix = 'At';
          targetName = idx.stationMap.get(st.stationId)?.name ?? st.stationId;
          nextDistM = 0;
        }
      } else {
        statusPrefix = 'At';
        targetName = idx.stationMap.get(st.stationId)?.name ?? st.stationId;
        nextDistM = st.distM;
      }
    } else if (line && st.state === 'between' && st.fromId && st.toId) {
      const fromIdx = line.stations.indexOf(st.fromId);
      const toIdx = line.stations.indexOf(st.toId);
      const segLen =
        fromIdx >= 0 && toIdx >= 0 ? Math.abs(line.cumDist[toIdx] - line.cumDist[fromIdx]) : 0;
      const u = Math.max(0, Math.min(1, st.t));
      const targetId = tracker.dir < 0 ? st.fromId : st.toId;
      targetName = idx.stationMap.get(targetId)?.name ?? targetId;
      nextDistM = segLen > 0 ? (tracker.dir < 0 ? u * segLen : (1 - u) * segLen) : st.distM;
    } else {
      const fallbackId = st.stationId ?? st.toId ?? st.fromId ?? st.nearby[0]?.stationId;
      targetName = fallbackId ? (idx.stationMap.get(fallbackId)?.name ?? fallbackId) : '';
      nextDistM = Number.isFinite(st.distM) ? st.distM : null;
    }

    const speedMps =
      tracker.speedMps != null && Number.isFinite(tracker.speedMps) && tracker.speedMps >= 0
        ? tracker.speedMps
        : null;
    const speedLabel =
      speedMps != null && speedMps >= 0.5
        ? `${Math.round(speedMps * 3.6)} km/h`
        : isEst && line?.avgSpeedKmh
          ? `~${Math.round(line.avgSpeedKmh)} km/h`
          : '';

    let etaLabel = '';
    if (nextDistM != null && nextDistM > 0) {
      if (speedMps != null && speedMps > 1) {
        etaLabel = `~${Math.max(1, Math.round(nextDistM / speedMps / 60))} min`;
      } else if (isEst && line?.avgSpeedKmh && line.avgSpeedKmh > 0) {
        const estMps = (line.avgSpeedKmh / 3.6) * 0.8;
        etaLabel = `~${Math.max(1, Math.round(nextDistM / estMps / 60))} min`;
      }
    }

    const metaParts: string[] = [];
    if (nextDistM != null && Number.isFinite(nextDistM) && nextDistM > 0) {
      metaParts.push(fmtDist(nextDistM));
    }
    if (etaLabel) metaParts.push(etaLabel);
    if (speedLabel) metaParts.push(speedLabel);

    liveHudEl.hidden = false;
    liveHudEl.dataset.mode = badgeMode;
    setHtml(
      liveHudEl,
      `
      <span class="map-live-badge" data-mode="${badgeMode}">${badgeLabel}</span>
      <span class="map-live-info">
        ${targetName ? `<span class="map-live-next">${statusPrefix} <b>${esc(targetName)}</b></span>` : ''}
        ${metaParts.length > 0 ? `<span class="map-live-meta">${esc(metaParts.join(' · '))}</span>` : ''}
      </span>
      <button type="button" class="map-live-follow${followMe ? ' on' : ''}" data-map-follow aria-pressed="${followMe}">Follow</button>
    `,
    );
  };

  let meDrawn: { x: number; y: number; at: number } | null = null;
  let meGlide: Animation | null = null;
  const renderMe = (tracker: TrackerState): void => {
    mePt = meSchematicPoint(idx, tracker);
    if (!mePt) {
      meLayerEl.replaceChildren();
      meDrawn = null;
      return;
    }
    const { x, y } = mePt;
    if (!meLayerEl.firstElementChild) {
      // The pulsing ring stays in place across updates, so its beat never restarts.
      meLayerEl.innerHTML =
        '<g class="me-move"><g class="me-around"></g><circle class="me-pulse" r="11"/><circle class="me-rim" r="11"/><circle class="me" r="7"/></g>';
    }
    const moveEl = meLayerEl.querySelector<SVGGElement>('.me-move')!;
    let halo = '';
    if (tracker.fix?.acc != null && Number.isFinite(tracker.fix.acc)) {
      const r = Math.min(42, Math.max(14, Math.round(tracker.fix.acc * 0.35)));
      halo = `<circle class="me-halo" cx="${mePt.x}" cy="${mePt.y}" r="${r}"/>`;
    }
    let arrow = '';
    if (tracker.line && tracker.t !== null && tracker.dir !== 0) {
      const ahead = schematicPoint(idx, tracker.line, tracker.t + tracker.dir * 250);
      if (ahead && (ahead.x !== mePt.x || ahead.y !== mePt.y)) {
        const deg = (Math.atan2(ahead.y - mePt.y, ahead.x - mePt.x) * 180) / Math.PI;
        arrow = `<g transform="translate(${mePt.x} ${mePt.y}) rotate(${deg.toFixed(1)})"><path class="me-arrow" d="M 21 0 L 11 -8 L 13 0 L 11 8 Z" fill="var(--ink)" stroke="var(--bg)" stroke-width="1.4"/></g>`;
      }
    }
    setHtml(moveEl.querySelector<SVGGElement>('.me-around')!, `${halo}${arrow}`);
    if (meDrawn && meDrawn.x === x && meDrawn.y === y) return;
    for (const el of moveEl.querySelectorAll('.me, .me-rim, .me-pulse')) {
      el.setAttribute('cx', String(x));
      el.setAttribute('cy', String(y));
    }
    const now = performance.now();
    if (meDrawn && typeof moveEl.animate === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Glide from wherever the dot is on screen now. Long jumps (a new line, a new fix) just land.
      const shown = new DOMMatrixReadOnly(getComputedStyle(moveEl).transform);
      const dx = meDrawn.x + shown.e - x;
      const dy = meDrawn.y + shown.f - y;
      meGlide?.cancel();
      if (Math.hypot(dx, dy) < 160) {
        meGlide = moveEl.animate(
          [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }],
          { duration: Math.max(400, Math.min(5200, now - meDrawn.at)), easing: 'linear' },
        );
      }
    }
    meDrawn = { x, y, at: now };
  };

  /** The trip's extent, padded so short hops keep some surroundings and end labels fit. */
  const boundsOf = (plan: RoutePlan): NonNullable<typeof routeBounds> => {
    const pts = plan.legs
      .flatMap((l) => (l.kind === 'ride' ? l.path : [l.fromId, l.toId]))
      .flatMap((id) => idx.stationMap.get(id) ?? []);
    const xs = pts.map((p) => p.mx);
    const ys = pts.map((p) => p.my);
    const pad = (lo: number, hi: number, min: number): [number, number] => {
      const extra = Math.max(min, (280 - (hi - lo)) / 2);
      return [lo - extra, hi + extra];
    };
    const [minX, maxX] = pad(Math.min(...xs), Math.max(...xs), 110);
    const [minY, maxY] = pad(Math.min(...ys), Math.max(...ys), 50);
    return { minX, minY, maxX, maxY };
  };

  let destroyed = false;
  let lastVehicleSig = '';
  let lastVehicleSyncAt = 0;
  const renderVehicles = (input: MapRenderInput): void => {
    const nowMs = Date.now();
    const rideMode = onlyNetwork(input.store);
    const opts = {
      includeUpcoming: input.store.includeUpcoming,
      includeSuspended: input.store.includeSuspended,
      rideMode,
    };
    const activeLines = [...idx.lineMap.values()].filter(
      (l) =>
        l.status === 'live' &&
        isLineEnabled(l, opts) &&
        (layerFilter === 'all' || (layerFilter === 'local' ? l.kind === 'rail' : l.kind !== 'rail')),
    );
    const grouped = new Map<string, { x: number; y: number; color: string; count: number; fast: boolean; ac: boolean; label: string }>();
    for (const line of activeLines) {
      const mode: PingMode = line.kind === 'metro' ? 'metro' : 'rail';
      const pings = getLivePings(mode, line.id, undefined, nowMs);
      for (const p of pings) {
        if (!p.stationId) continue;
        const st = idx.stationMap.get(p.stationId);
        if (!st) continue;
        const k = `${line.id}:${st.id}`;
        const prev = grouped.get(k);
        if (prev) {
          prev.count += 1;
          if (p.service === 'fast') prev.fast = true;
        } else {
          grouped.set(k, {
            x: st.mx,
            y: st.my,
            color: line.color,
            count: 1,
            fast: p.service === 'fast',
            ac: false,
            label: `${line.code} · ${st.name}`,
          });
        }
      }
    }
    const sig = [...grouped.entries()].map(([k, v]) => `${k}:${v.count}:${v.fast ? 1 : 0}`).sort().join('|');
    const timetableLoaded = isRailTimetableLoaded();
    // Scheduled moving Local & Metro trains (honest `scheduled` layer — works with 0 other users!)
    if (!timetableLoaded) {
      void loadRailTimetable().then((ok) => {
        if (!destroyed && ok && last) renderVehicles(last);
      });
    }
    const enabledIds = new Set(activeLines.map((l) => l.id));
    const minuteBucket = Math.floor(nowMs / 15_000);
    const combinedSig = `${sig}#${minuteBucket}#${layerFilter}#${rideMode ?? 'both'}#${enabledIds.size}#${timetableLoaded ? 1 : 0}`;
    if (combinedSig !== lastVehicleSig) {
      lastVehicleSig = combinedSig;
      const schedTrains = getActiveScheduledTrains(idx, nowMs, enabledIds, 95);
      const schedMarkup = schedTrains
        .map(
          (t) =>
            `<g class="sched-pin${t.fast ? ' is-fast' : ''}" transform="translate(${t.x.toFixed(1)} ${t.y.toFixed(1)}) rotate(${t.deg.toFixed(0)})" style="--vc:${esc(t.color)}" aria-label="${esc(t.label)}"><rect x="-4.5" y="-2.4" width="9" height="4.8" rx="2.4"/></g>`,
        )
        .join('');
      const liveMarkup = [...grouped.values()]
        .map(
          (v) =>
            `<g class="veh-pin" transform="translate(${v.x} ${v.y})" style="--vc:${esc(v.color)}" aria-label="${esc(v.label)}"><circle class="veh-pulse" r="10"/><circle class="veh-dot" r="5.5"/>${v.count > 1 ? `<text class="veh-cnt" y="2.6" text-anchor="middle">${v.count}</text>` : ''}</g>`,
        )
        .join('');
      setHtml(vehiclesLayerEl, `${schedMarkup}${liveMarkup}`);
    }
    // Softly refresh live rider beacons every 60s when Map is visible (skip during splash warmup).
    const isVisible = !container.hidden && container.classList.contains('on');
    if (isVisible && nowMs - lastVehicleSyncAt > 60_000 && activeLines.length > 0) {
      lastVehicleSyncAt = nowMs;
      const sample = activeLines.filter((l) => l.id === 'WR' || l.id === 'CR' || l.id === 'HR' || l.id === 'L1' || l.id === 'L2A' || l.id === 'L3' || l.id === 'L7');
      void Promise.allSettled(
        sample.map((l) => syncVehiclePings(l.kind === 'metro' ? 'metro' : 'rail', l.id)),
      ).then(() => {
        if (!destroyed && last) renderVehicles(last);
      });
    }
  };

  const render = (input: MapRenderInput): void => {
    last = input;
    const { store, activeRoute } = input;
    // With one network showing there is nothing left to filter.
    layerPillEl.hidden = store.networks !== 'both';
    if (layerPillEl.hidden && layerFilter !== 'all') setLayer('all');
    const planKey = activeRoute ? `${activeRoute.fromId}|${activeRoute.toId}` : null;
    const planChanged = planKey !== lastPlanKey;
    lastPlanKey = planKey;
    if (activeRoute) {
      // Only on a new route: a GPS update must not undo a half-picked trip.
      if (planChanged) {
        pickFrom = activeRoute.fromId;
        pickTo = activeRoute.toId;
        mapMode = 'route';
      }
    } else if (pickTo !== null && !store.routeFrom && !store.routeTo) {
      pickFrom = null;
      pickTo = null;
    }
      const key = JSON.stringify([
      store.includeUpcoming,
      store.includeSuspended,
      store.showLocalNames,
      store.networks,
      layerFilter,
      activeRoute ? [activeRoute.fromId, activeRoute.toId, activeRoute.trainSpeed, activeRoute.totalMinutes] : null,
      [...hiddenFamilies].sort(),
    ]);
    if (key !== staticKey) {
      staticKey = key;
      staticEl.innerHTML = buildStatic(input);
      renderKey(store);
    }
    renderPickPill(input);
    if (planChanged) {
      routeBounds = activeRoute ? boundsOf(activeRoute) : null;
      userMoved = false;
    }
    renderPickMarker();
    renderNearby(input);
    renderLiveHud(input.tracker);
    renderVehicles(input);
    renderMe(input.tracker);
    if (followMe && mePt) {
      userMoved = true;
      const targetX = mePt.x - view.w / 2;
      const targetY = mePt.y - view.h / 2;
      if (Math.hypot(targetX - view.x, targetY - view.y) > 0.5) {
        animateTo({ x: targetX, y: targetY, w: view.w, h: view.h });
      } else {
        applyView();
      }
      return;
    }
    const frame = [frameMode, nearbyEl.hidden, pickPillEl.hidden, routeCardEl.hidden, planKey, layerFilter, store.networks, box?.w, box?.h].join();
    if (userMoved) fitted = '';
    else if (frame !== fitted) {
      fit = fitViewFor(bounds);
      view = { ...activeFit() };
      fitted = frame;
    }
    applyView();
  };

  // ---- interaction -------------------------------------------------------
  const pointers = new Map<number, { x: number; y: number }>();
  let downTarget: Element | null = null;
  let travel = 0;
  let pinchDist = 0;

  const toUser = (clientX: number, clientY: number): Pt => {
    const r = boxEl.getBoundingClientRect();
    const bw = r.width || boxSize().w;
    const bh = r.height || boxSize().h;
    return {
      x: view.x + ((clientX - r.left) / bw) * view.w,
      y: view.y + ((clientY - r.top) / bh) * view.h,
    };
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if ((ev.target as Element | null)?.closest('.mctl, .map-layer-pill, .map-live-hud, .map-key-wrap, .map-route-card, .map-pick-pill, .map-nearby, .map-nearby-split')) return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) {
      downTarget = ev.target as Element | null;
      travel = 0;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };

  const onPointerMove = (ev: PointerEvent): void => {
    const prev = pointers.get(ev.pointerId);
    if (!prev) return;
    if (ev.pointerType === 'mouse' && ev.buttons === 0) {
      pointers.clear();
      pinchDist = 0;
      return;
    }
    const cur = { x: ev.clientX, y: ev.clientY };
    pointers.set(ev.pointerId, cur);

    if (pointers.size === 1) {
      const r = boxEl.getBoundingClientRect();
      const bw = r.width || boxSize().w;
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      travel += Math.abs(dx) + Math.abs(dy);
      const k = view.w / bw;
      cancelAnim();
      view = { ...view, x: view.x - dx * k, y: view.y - dy * k };
      userMoved = true;
      if (travel >= 4) disableFollow();
      applyViewSoon();
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0 && dist > 0) {
        const mid = toUser((a.x + b.x) / 2, (a.y + b.y) / 2);
        zoomAt(dist / pinchDist, mid.x, mid.y);
      }
      pinchDist = dist;
      travel += 99;
    }
  };

  const nearestStationAt = (clientX: number, clientY: number): string | null => {
    if (!staticEl) return null;
    const r = boxEl.getBoundingClientRect();
    const bw = r.width || boxSize().w;
    const bh = r.height || boxSize().h;
    const kx = view.w / bw;
    const ky = view.h / bh;
    const px = view.x + ((clientX - r.left) / bw) * view.w;
    const py = view.y + ((clientY - r.top) / bh) * view.h;
    let bestId: string | null = null;
    let bestDist = Infinity;
    let bestMajor = false;

    for (const circle of staticEl.querySelectorAll<SVGCircleElement>('.st')) {
      const st = idx.stationMap.get(circle.dataset.station ?? '');
      if (!st) continue;
      const d = Math.hypot((st.mx - px) / kx, (st.my - py) / ky);
      if (d > TAP_RADIUS_PX) continue;
      const major = circle.dataset.major === 'true';
      const tie = Math.abs(d - bestDist) <= 0.25;
      const better =
        (d < bestDist && !(tie && bestMajor && !major)) || (tie && major && !bestMajor);
      if (better) {
        bestId = st.id;
        bestDist = d;
        bestMajor = major;
      }
    }
    return bestId;
  };

  const handleStationTap = (stationId: string): void => {
    hapticTick();
    if (!supportsRoutePick || mapMode === 'inspect') {
      callbacks.onSelectStation(stationId);
      return;
    }
    if (!pickFrom || pickTo !== null) {
      pickFrom = stationId;
      pickTo = null;
      if (last) renderPickPill(last);
      renderPickMarker();
      return;
    }
    if (stationId === pickFrom) return;
    pickTo = stationId;
    if (last) renderPickPill(last);
    renderPickMarker();
    callbacks.onPlanRoute!(pickFrom, pickTo);
  };

  const onPointerUp = (ev: PointerEvent): void => {
    const wasTracked = pointers.delete(ev.pointerId);
    if (!wasTracked) return;
    if (pointers.size === 0 && ev.type !== 'pointercancel' && travel < 8) {
      const xferEl = downTarget?.closest<SVGElement>('[data-xfer-from]');
      if (xferEl && callbacks.onToast) {
        const aName = idx.stationMap.get(xferEl.dataset.xferFrom ?? '')?.name ?? xferEl.dataset.xferFrom;
        const bName = idx.stationMap.get(xferEl.dataset.xferTo ?? '')?.name ?? xferEl.dataset.xferTo;
        const min = xferEl.dataset.xferMin;
        const note = xferEl.dataset.xferNote;
        callbacks.onToast(`${aName} ↔ ${bName} · ~${min} min walk${note ? ` · ${note}` : ''}`);
      } else {
        const directId = downTarget?.closest<SVGElement>('[data-station]')?.dataset.station;
        const stationId = directId ?? nearestStationAt(ev.clientX, ev.clientY);
        if (stationId) handleStationTap(stationId);
      }
    }
    if (pointers.size < 2) pinchDist = 0;
  };

  const onWheel = (ev: WheelEvent): void => {
    ev.preventDefault();
    const p = toUser(ev.clientX, ev.clientY);
    zoomAt(ev.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y);
  };

  const onClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const ctl = target.closest<HTMLElement>('[data-map]')?.dataset.map;
    if (ctl === 'search') callbacks.onOpenSearch?.();
    else if (ctl === 'zoom-in') zoomBy(1.5);
    else if (ctl === 'zoom-out') zoomBy(1 / 1.5);
    else if (ctl === 'me') centerOnMe();
    else if (ctl === 'frame') toggleFrame();
    if (ctl) return;

    const layerBtn = target.closest<HTMLElement>('[data-map-layer]');
    if (layerBtn?.dataset.mapLayer && last) {
      const next = layerBtn.dataset.mapLayer;
      setLayer(next === 'local' || next === 'metro' ? next : 'all');
      return;
    }

    const followBtn = target.closest<HTMLButtonElement>('[data-map-follow]');
    if (followBtn) {
      followMe = !followMe;
      followBtn.classList.toggle('on', followMe);
      followBtn.setAttribute('aria-pressed', String(followMe));
      if (followMe && mePt) {
        userMoved = true;
        animateTo({ x: mePt.x - view.w / 2, y: mePt.y - view.h / 2, w: view.w, h: view.h });
      }
      return;
    }

    const mapToggle = target.closest<HTMLElement>('[data-map-toggle]')?.dataset.mapToggle;
    if (mapToggle && last) {
      if (mapToggle === 'upcoming') {
        callbacks.onPatchStore?.({ includeUpcoming: !last.store.includeUpcoming });
      } else if (mapToggle === 'suspended') {
        callbacks.onPatchStore?.({ includeSuspended: !last.store.includeSuspended });
      } else if (mapToggle === 'local') {
        callbacks.onPatchStore?.({ showLocalNames: !last.store.showLocalNames });
      } else if (mapToggle === 'reset-lines') {
        hiddenFamilies.clear();
        render(last);
      }
      return;
    }

    const routeAct = target.closest<HTMLElement>('[data-route-act]')?.dataset.routeAct;
    if (routeAct && last?.activeRoute) {
      const plan = last.activeRoute;
      if (routeAct === 'fold') {
        routeCardCollapsed = !routeCardCollapsed;
        renderRouteCard(last);
        declutterLabels();
      } else if (routeAct === 'start') {
        callbacks.onStartTrip?.(plan);
      } else if (routeAct === 'ticket') {
        callbacks.onOpenTicket?.(plan);
      } else if (routeAct === 'speed') {
        const nextSpeed = plan.trainSpeed === 'fast' ? 'slow' : 'fast';
        callbacks.onPatchStore?.({ trainSpeed: nextSpeed });
      } else if (routeAct === 'swap') {
        callbacks.onSwapRoute?.(plan.toId, plan.fromId);
      } else if (routeAct === 'details') {
        callbacks.onOpenRouteTab?.(plan);
      } else if (routeAct === 'share') {
        const fromName = idx.stationMap.get(plan.fromId)?.name ?? plan.fromId;
        const toName = idx.stationMap.get(plan.toId)?.name ?? plan.toId;
        const text = `${routeShareText(fromName, toName, plan)} ${routeShareUrl('map', plan.fromId, plan.toId)}`;
        callbacks.onShareRoute?.(text);
      }
      return;
    }

    if (target.closest('[data-map-key-toggle]')) {
      keyOpen = !keyOpen;
      keyCardEl.dataset.open = String(keyOpen);
      keyToggleEl.setAttribute('aria-expanded', String(keyOpen));
      if (last) renderPickPill(last);
      declutterLabels();
      return;
    }

    if (target.closest('[data-map-mode]') && supportsRoutePick) {
      mapMode = mapMode === 'route' ? 'inspect' : 'route';
      if (last) renderPickPill(last);
      return;
    }

    if (target.closest('[data-map-clear-route]')) {
      pickFrom = null;
      pickTo = null;
      if (last) renderPickPill(last);
      renderPickMarker();
      callbacks.onClearRoute?.();
      return;
    }

    const nearbyBtn = target.closest<HTMLElement>('[data-nearby-station]');
    if (nearbyBtn?.dataset.nearbyStation) {
      callbacks.onSelectStation(nearbyBtn.dataset.nearbyStation);
      return;
    }
    if (target.closest('.map-nearby.empty') && callbacks.onRequestGps) {
      callbacks.onRequestGps();
      return;
    }

    const legend = target.closest<HTMLElement>('[data-legend-line]');
    if (legend?.dataset.family && last) {
      const fam = legend.dataset.family;
      if (hiddenFamilies.has(fam)) hiddenFamilies.delete(fam);
      else hiddenFamilies.add(fam);
      render(last);
    }
  };

  // Clean M3 sliding pill with 6px drag threshold (zero jump on tap or hold)
  let layerStartX: number | null = null;
  let layerDrag = false;
  const setLayer = (next: 'all' | 'local' | 'metro'): void => {
    if (next !== layerFilter) hapticTick();
    layerFilter = next;
    layerPillEl.dataset.layerIdx = next === 'local' ? '1' : next === 'metro' ? '2' : '0';
    for (const b of layerPillEl.querySelectorAll<HTMLButtonElement>('[data-map-layer]')) {
      const on = b.dataset.mapLayer === next;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    if (last) render(last);
  };
  const onLayerDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    layerStartX = ev.clientX;
    layerDrag = false;
  };
  const onLayerMove = (ev: PointerEvent): void => {
    if (layerStartX === null) return;
    if (!layerDrag) {
      if (Math.abs(ev.clientX - layerStartX) < 6) return;
      layerDrag = true;
      layerPillEl.classList.add('dragging');
    }
    const r = layerPillEl.getBoundingClientRect();
    if (r.width <= 0) return;
    const frac = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
    const idxVal = Math.min(2, Math.floor(frac * 3));
    layerPillEl.dataset.layerIdx = String(idxVal);
  };
  const onLayerUp = (ev: PointerEvent): void => {
    if (layerStartX === null) return;
    const wasDragging = layerDrag;
    layerStartX = null;
    layerDrag = false;
    layerPillEl.classList.remove('dragging');
    if (!wasDragging) return;
    const r = layerPillEl.getBoundingClientRect();
    if (r.width > 0) {
      const frac = Math.max(0, Math.min(0.999, (ev.clientX - r.left) / r.width));
      const next = frac < 1 / 3 ? 'all' : frac < 2 / 3 ? 'local' : 'metro';
      if (next !== layerFilter) setLayer(next);
    }
  };

  layerPillEl.addEventListener('pointerdown', onLayerDown);
  window.addEventListener('pointermove', onLayerMove);
  window.addEventListener('pointerup', onLayerUp);
  window.addEventListener('pointercancel', onLayerUp);
  svgEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  svgEl.addEventListener('wheel', onWheel, { passive: false });
  container.addEventListener('click', onClick);

  const onResize = (): void => {
    if (!last || boxEl.clientWidth <= 0 || boxEl.clientHeight <= 0) return;
    box = null;
    if (!routeCardEl.hidden) boxEl.style.setProperty('--route-card-h', `${routeCardEl.offsetHeight}px`);
    fit = fitViewFor(bounds);
    if (!userToggledFrame && !userMoved) {
      frameMode = defaultFrameMode();
      syncFrameButton();
    }
    if (!userMoved) {
      view = { ...activeFit() };
    } else {
      const { w: bw, h: bh } = boxSize();
      view = { ...view, h: view.w * (bh / bw) };
    }
    applyView();
  };
  window.addEventListener('resize', onResize);
  const ro =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => onResize()) : null;
  ro?.observe(boxEl);

  applyView();

  return {
    render,
    zoomBy,
    centerOnMe,
    focusStation,
    toggleFrame,
    destroy: () => {
      destroyed = true;
      last = null;
      cancelAnim();
      if (rafId && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(rafId);
      rafId = 0;
      layerPillEl.removeEventListener('pointerdown', onLayerDown);
      window.removeEventListener('pointermove', onLayerMove);
      window.removeEventListener('pointerup', onLayerUp);
      window.removeEventListener('pointercancel', onLayerUp);
      svgEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      svgEl.removeEventListener('wheel', onWheel);
      container.removeEventListener('click', onClick);
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
      container.innerHTML = '';
    },
  };
}
