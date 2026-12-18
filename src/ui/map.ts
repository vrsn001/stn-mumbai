import type { Station } from '../data/types';
import { hav, lumContrast } from '../core/geo';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';
import type { RoutePlan } from '../core/router';
import type { StoreData } from '../core/store';
import type { TrackerState } from '../core/tracker';
import { esc } from './dom';
import { iconLocate } from './icons';

export interface MapRenderInput {
  tracker: TrackerState;
  store: StoreData;
  activeRoute: RoutePlan | null;
}

export interface MapCallbacks {
  onSelectStation: (stationId: string) => void;
}

export interface MapController {
  render: (input: MapRenderInput) => void;
  zoomBy: (factor: number) => void;
  centerOnMe: () => void;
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
const MINOR_LABEL_ZOOM = 3.4;
const TERMINAL_LABEL_ZOOM = 1.7;
const TAP_RADIUS_PX = 24;
const LABEL_EDGE_PX = 6;
const SVG_NS = 'http://www.w3.org/2000/svg';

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

function pointsAttr(pts: Pt[]): string {
  return pts.map((p) => `${p.x},${p.y}`).join(' ');
}

/**
 * Mounts the octilinear schematic SVG map with zoom/pan/pinch, line legend, route overlay and live rider dot.
 */
export function mountMap(
  container: HTMLElement,
  idx: NetworkIndex,
  callbacks: MapCallbacks,
): MapController {
  container.innerHTML = `
    <div id="mapBox">
      <svg id="svg" xmlns="${SVG_NS}" role="img" aria-label="Mumbai network schematic map">
        <g class="layer-static"></g>
        <g class="layer-me"></g>
      </svg>
      <div class="mctl">
        <button type="button" data-map="zoom-in" aria-label="Zoom in">+</button>
        <button type="button" data-map="zoom-out" aria-label="Zoom out">−</button>
        <button type="button" data-map="me" aria-label="Centre on my position">${iconLocate(20)}</button>
      </div>
      <div class="legend"></div>
    </div>
  `;
  const boxEl = container.querySelector<HTMLElement>('#mapBox')!;
  const svgEl = container.querySelector<SVGSVGElement>('#svg')!;
  const staticEl = container.querySelector<SVGGElement>('.layer-static')!;
  const meLayerEl = container.querySelector<SVGGElement>('.layer-me')!;
  const mctlEl = container.querySelector<HTMLElement>('.mctl')!;
  const legendEl = container.querySelector<HTMLElement>('.legend')!;

  const hiddenFamilies = new Set<string>();
  let last: MapRenderInput | null = null;
  let staticKey = '';
  let mePt: Pt | null = null;
  let userMoved = false;

  const boxSize = (): { w: number; h: number } => ({
    w: boxEl.clientWidth || FALLBACK_BOX_W,
    h: boxEl.clientHeight || FALLBACK_BOX_H,
  });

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

  const fitView = (): View => {
    const { w: bw, h: bh } = boxSize();
    // Fit the network inside the usable map area above the bottom legend, centred both ways.
    const legendH = Math.max(46, legendEl.offsetHeight || 46);
    const topPad = 20;
    const bottomPad = legendH + 10 + 16;
    const sidePad = bw < 480 ? 22 : 32;
    const availW = Math.max(120, bw - sidePad * 2);
    const availH = Math.max(120, bh - topPad - bottomPad);
    const contentW = bounds.maxX - bounds.minX;
    const contentH = bounds.maxY - bounds.minY;
    const scale = Math.max(contentW / availW, contentH / availH);
    const w = bw * scale;
    const h = bh * scale;
    const leftPx = sidePad + (availW - contentW / scale) / 2;
    const topPx = topPad + (availH - contentH / scale) / 2;
    return {
      x: bounds.minX - leftPx * scale,
      y: bounds.minY - topPx * scale,
      w,
      h,
    };
  };

  let fit = fitView();
  let view: View = { ...fit };

  /** Greedy label declutter: hubs/terminals first, then minor names when zoomed in. */
  const declutterLabels = (): void => {
    const { w: bw, h: bh } = boxSize();
    const k = view.w / bw;
    // Labels always render at 12 CSS px: their SVG font-size scales with --k.
    const fontPx = 12;
    const zoom = fit.w / Math.max(1, view.w);
    const showMinors = zoom >= MINOR_LABEL_ZOOM;
    const showTerminals = zoom >= TERMINAL_LABEL_ZOOM;
    const br = boxEl.getBoundingClientRect();
    const relRect = (
      el: Element,
      fallback: { left: number; top: number; width: number; height: number },
    ): { x0: number; y0: number; x1: number; y1: number } => {
      const r = el.getBoundingClientRect();
      const width = r.width || fallback.width;
      const height = r.height || fallback.height;
      const left = r.width ? r.left - br.left : fallback.left;
      const top = r.height ? r.top - br.top : fallback.top;
      return { x0: left, y0: top, x1: left + width, y1: top + height };
    };
    const controlBox = relRect(mctlEl, { left: bw - 58, top: 10, width: 48, height: 150 });
    const legendBox = relRect(legendEl, { left: 10, top: bh - 56, width: bw - 20, height: 46 });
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
      const base = labelAttrs(it.st.lp);
      const candidates: { dx: number; dy: number; anchor: string }[] = [base];
      if (base.anchor === 'start') {
        candidates.push({ dx: -10, dy: base.dy, anchor: 'end' });
      } else if (base.anchor === 'end') {
        candidates.push({ dx: 10, dy: base.dy, anchor: 'start' });
      } else {
        candidates.push({ dx: base.dx, dy: base.dy < 0 ? 20 : -11, anchor: 'middle' });
      }
      const widthPx = Math.max(12, it.len * 0.62 * fontPx);
      let chosen: {
        x: number;
        y: number;
        anchor: string;
        box: { x0: number; x1: number; y0: number; y1: number };
      } | null = null;

      for (const cand of candidates) {
        const rawX = it.st.mx + cand.dx;
        const rawY = it.st.my + cand.dy;
        const sx = (rawX - view.x) / k;
        const sy = (rawY - view.y) / k;
        let x0 = cand.anchor === 'end' ? sx - widthPx : cand.anchor === 'middle' ? sx - widthPx / 2 : sx;
        let x1 = x0 + widthPx;
        let y0 = sy - fontPx;
        let y1 = sy + fontPx * 0.25;
        let shiftX = 0;
        if (x0 < LABEL_EDGE_PX) shiftX = LABEL_EDGE_PX - x0;
        else if (x1 > bw - LABEL_EDGE_PX) shiftX = bw - LABEL_EDGE_PX - x1;
        x0 += shiftX;
        x1 += shiftX;
        const maxBottom = legendBox.y0 - LABEL_EDGE_PX;
        let shiftY = 0;
        if (y0 < LABEL_EDGE_PX) shiftY = LABEL_EDGE_PX - y0;
        else if (y1 > maxBottom) shiftY = maxBottom - y1;
        y0 += shiftY;
        y1 += shiftY;
        if (x0 < 0 || x1 > bw || y0 < 0 || y1 > bh) continue;
        const hitsControl =
          x0 < controlBox.x1 + 4 &&
          x1 > controlBox.x0 - 4 &&
          y0 < controlBox.y1 + 4 &&
          y1 > controlBox.y0 - 4;
        if (hitsControl) continue;
        const gapX = showMinors ? 8 : 20;
        const gapY = showMinors ? 6 : 52;
        const clash = placed.some(
          (p) => x0 < p.x1 + gapX && x1 > p.x0 - gapX && y0 < p.y1 + gapY && y1 > p.y0 - gapY,
        );
        if (clash) continue;
        chosen = {
          x: rawX + shiftX * k,
          y: rawY + shiftY * k,
          anchor: cand.anchor,
          box: { x0, x1, y0, y1 },
        };
        break;
      }

      if (!chosen) {
        it.el.classList.add('hid');
        continue;
      }
      it.el.classList.remove('hid');
      it.el.setAttribute('x', String(chosen.x));
      it.el.setAttribute('y', String(chosen.y));
      it.el.setAttribute('text-anchor', chosen.anchor);
      placed.push(chosen.box);
    }
  };

  const applyView = (): void => {
    svgEl.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    const { w: bw } = boxSize();
    const k = view.w / bw; // user units per CSS px
    svgEl.style.setProperty('--k', String(k));
    svgEl.dataset.zoom = String(Math.round((fit.w / view.w) * 100) / 100);
    svgEl.classList.toggle('zoomed', fit.w / view.w >= MINOR_LABEL_ZOOM);
    declutterLabels();
  };

  const zoomAt = (factor: number, cx: number, cy: number): void => {
    const nextW = Math.min(fit.w * 1.4, Math.max(fit.w / 10, view.w / factor));
    const f = nextW / view.w;
    view = {
      x: cx - (cx - view.x) * f,
      y: cy - (cy - view.y) * f,
      w: nextW,
      h: view.h * f,
    };
    userMoved = true;
    applyView();
  };

  const zoomBy = (factor: number): void => {
    zoomAt(factor, view.x + view.w / 2, view.y + view.h / 2);
  };

  const centerOnMe = (): void => {
    if (!mePt) return;
    const targetW = Math.min(view.w, fit.w / 3);
    const f = targetW / view.w;
    const h = view.h * f;
    view = { x: mePt.x - targetW / 2, y: mePt.y - h / 2, w: targetW, h };
    userMoved = true;
    applyView();
  };

  const enabledLines = (store: StoreData): IndexedLine[] =>
    [...idx.lineMap.values()].filter((l) =>
      isLineEnabled(l, {
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
        rideMode: store.rideMode,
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

    const lineDim = (l: IndexedLine): boolean =>
      hiddenFamilies.has(l.family) || (activeRoute !== null && !routeLineIds.has(l.id));

    const visibleStations = new Map<string, Station>();
    for (const l of lines) {
      for (const sid of l.stations) {
        const st = idx.stationMap.get(sid);
        if (st) visibleStations.set(sid, st);
      }
    }

    const linePaths = lines
      .map((l) => {
        const pts = l.stations
          .map((sid) => idx.stationMap.get(sid))
          .filter((s): s is Station => s !== undefined)
          .map((s) => ({ x: s.mx, y: s.my }));
        const dash = l.status === 'upcoming' || l.status === 'suspended' ? ' stroke-dasharray="14 10"' : '';
        return `<polyline data-line="${esc(l.id)}" class="${lineDim(l) ? 'dim' : ''}" points="${pointsAttr(pts)}" fill="none" stroke="${esc(l.color)}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"${dash}/>`;
      })
      .join('');

    const xfers = idx.data.transfers
      .filter((t) => visibleStations.has(t.from) && visibleStations.has(t.to))
      .map((t) => {
        const a = idx.stationMap.get(t.from)!;
        const b = idx.stationMap.get(t.to)!;
        if (a.mx === b.mx && a.my === b.my) return '';
        const dim = activeRoute !== null && !(routeStationIds.has(t.from) && routeStationIds.has(t.to));
        return `<line class="xfer${dim ? ' dim' : ''}" x1="${a.mx}" y1="${a.my}" x2="${b.mx}" y2="${b.my}" stroke="var(--ink)" stroke-width="3" stroke-dasharray="4 4"/>`;
      })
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
      const dim = activeRoute !== null && !routeStationIds.has(st.id);
      stationHtml.push(
        `<circle class="st${dim ? ' dim' : ''}" data-station="${esc(st.id)}" data-major="${major}" cx="${st.mx}" cy="${st.my}" r="${major ? 8 : 4.5}" stroke-width="${major ? 3 : 2}"/>`,
      );
      const la = labelAttrs(st.lp);
      labelHtml.push(
        `<text class="lbl ${major ? 'major' : 'minor'}${dim ? ' dim' : ''}" data-station="${esc(st.id)}" data-prio="${families.size * 10 + (major ? 5 : 0)}" x="${st.mx + la.dx}" y="${st.my + la.dy}" text-anchor="${la.anchor}">${esc(st.name)}</text>`,
      );
    }

    let overlay = '';
    if (activeRoute) {
      const parts: string[] = [];
      const markers: string[] = [];
      const markerAt = (id: string, role: 'from' | 'change' | 'to'): void => {
        const st = idx.stationMap.get(id);
        if (!st) return;
        const fill = role === 'to' ? 'var(--ink)' : role === 'from' ? 'var(--hi)' : 'var(--bg)';
        markers.push(
          `<circle class="route-marker ${role}" cx="${st.mx}" cy="${st.my}" r="${role === 'change' ? 11 : 14}" fill="${fill}" stroke="var(--ink)" stroke-width="5"/>`,
        );
      };
      for (const leg of activeRoute.legs) {
        if (leg.kind === 'ride') {
          const pts = leg.path
            .map((id) => idx.stationMap.get(id))
            .filter((s): s is Station => s !== undefined)
            .map((s) => ({ x: s.mx, y: s.my }));
          const color = idx.lineMap.get(leg.lineId)?.color ?? 'var(--ink)';
          parts.push(
            `<polyline points="${pointsAttr(pts)}" fill="none" stroke="var(--ink)" stroke-width="16" stroke-linejoin="round" stroke-linecap="round"/>`,
            `<polyline class="hi-route" data-route-line="${esc(leg.lineId)}" points="${pointsAttr(pts)}" fill="none" stroke="${esc(color)}" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>`,
          );
        } else {
          const a = idx.stationMap.get(leg.fromId);
          const b = idx.stationMap.get(leg.toId);
          if (a && b) {
            parts.push(
              `<line class="hi-route" x1="${a.mx}" y1="${a.my}" x2="${b.mx}" y2="${b.my}" stroke="var(--ink)" stroke-width="6" stroke-dasharray="10 8"/>`,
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

    return `<g class="g-lines">${linePaths}</g><g class="g-xfers">${xfers}</g><g class="g-stations">${stationHtml.join('')}</g>${overlay}<g class="g-labels">${labelHtml.join('')}</g>`;
  };

  const renderLegend = (store: StoreData): void => {
    const seen = new Set<string>();
    legendEl.innerHTML = enabledLines(store)
      .filter((l) => (seen.has(l.family) ? false : (seen.add(l.family), true)))
      .map(
        (l) =>
          `<button type="button" data-legend-line="${esc(l.id)}" data-family="${esc(l.family)}" class="${hiddenFamilies.has(l.family) ? 'dim' : ''}" aria-pressed="${!hiddenFamilies.has(l.family)}" style="background:${esc(l.color)};color:${lumContrast(l.color)}">${esc(l.code)}</button>`,
      )
      .join('');
  };

  const renderMe = (tracker: TrackerState): void => {
    mePt = meSchematicPoint(idx, tracker);
    meLayerEl.innerHTML = mePt
      ? `<circle class="me" cx="${mePt.x}" cy="${mePt.y}" r="11" stroke-width="5"/>`
      : '';
  };

  const render = (input: MapRenderInput): void => {
    last = input;
    const { store, activeRoute } = input;
    const key = JSON.stringify([
      store.rideMode,
      store.includeUpcoming,
      store.includeSuspended,
      activeRoute ? [activeRoute.fromId, activeRoute.toId, activeRoute.trainSpeed, activeRoute.totalMinutes] : null,
      [...hiddenFamilies].sort(),
    ]);
    if (key !== staticKey) {
      staticKey = key;
      staticEl.innerHTML = buildStatic(input);
      renderLegend(store);
    }
    renderMe(input.tracker);
    if (!userMoved) {
      fit = fitView();
      view = { ...fit };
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
    if ((ev.target as Element | null)?.closest('.mctl, .legend')) return;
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
      view = { ...view, x: view.x - dx * k, y: view.y - dy * k };
      userMoved = true;
      applyView();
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

  const onPointerUp = (ev: PointerEvent): void => {
    const wasTracked = pointers.delete(ev.pointerId);
    if (!wasTracked) return;
    if (pointers.size === 0 && ev.type !== 'pointercancel' && travel < 8) {
      const directId = downTarget?.closest<SVGElement>('[data-station]')?.dataset.station;
      const stationId = directId ?? nearestStationAt(ev.clientX, ev.clientY);
      if (stationId) callbacks.onSelectStation(stationId);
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
    if (ctl === 'zoom-in') zoomBy(1.5);
    else if (ctl === 'zoom-out') zoomBy(1 / 1.5);
    else if (ctl === 'me') centerOnMe();

    const legend = target.closest<HTMLElement>('[data-legend-line]');
    if (legend?.dataset.family && last) {
      const fam = legend.dataset.family;
      if (hiddenFamilies.has(fam)) hiddenFamilies.delete(fam);
      else hiddenFamilies.add(fam);
      render(last);
    }
  };

  svgEl.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);
  svgEl.addEventListener('wheel', onWheel, { passive: false });
  container.addEventListener('click', onClick);

  const onResize = (): void => {
    if (!last || boxEl.clientWidth <= 0 || boxEl.clientHeight <= 0) return;
    fit = fitView();
    if (!userMoved) {
      view = { ...fit };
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
    destroy: () => {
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
