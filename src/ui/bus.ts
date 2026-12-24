import {
  busesAtStop,
  busesNear,
  directionLines,
  hasHoles,
  linesLengthM,
  loadBusNetwork,
  placesAlong,
  searchBuses,
  searchStops,
  stopsAlong,
  stopsNear,
  toPlane,
  type BusNetwork,
  type BusRoute,
  type BusStop,
  type PlanePoint,
} from '../core/bus';
import { getBusSchedule, loadBusSchedules } from '../core/busSchedules';
import { formatPingAge, getLivePings, reportVehiclePing, syncVehiclePings } from '../core/livePings';
import type { NetworkIndex } from '../core/networkIndex';
import { formatHHMM12 } from '../core/time';
import { esc, morphHtml } from './dom';
import { iconClose, iconSwap } from './icons';
import { msr } from './m3Icon';

export interface BusRenderInput {
  coord: { lat: number; lng: number } | null;
}

export interface BusCallbacks {
  onRequestGps: () => void;
}

export interface BusController {
  render: (input: BusRenderInput) => void;
  destroy: () => void;
}

interface Camera {
  x: number;
  y: number;
  /** Pixels per metre. */
  k: number;
}

interface Place extends PlanePoint {
  name: string;
}

const NEAR_ME_M = 300;
const NEAR_STATION_M = 350;
const MAX_ROWS = 40;
const STOPS_NEAR_M = 600;
/** Zoom (pixels per metre) from which bus stops are drawn. */
const STOPS_K = 0.15;
const STOP_NAMES_K = 0.3;
const K_MIN = 0.006;
const K_MAX = 1.2;
const TILE_M = 4000;

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const easeOut = (t: number): number => 1 - (1 - t) ** 3;

function pathOf(lines: Float32Array[]): Path2D {
  const path = new Path2D();
  for (const l of lines) {
    path.moveTo(l[0], l[1]);
    for (let i = 2; i < l.length; i += 2) path.lineTo(l[i], l[i + 1]);
  }
  return path;
}

/**
 * Mounts the bus page: a real-geography canvas map with search on top and a sheet below.
 * Frames are drawn only when something moves, and only for the part of the city in view.
 */
export function mountBus(container: HTMLElement, idx: NetworkIndex, callbacks: BusCallbacks): BusController {
  container.innerHTML = `
    <div class="bus-box">
      <canvas class="bus-canvas" role="img" aria-label="Map of BEST bus roads in Mumbai"></canvas>
      <div class="bus-search">
        ${msr('search')}
        <input type="search" class="bus-input" placeholder="Bus number or place" aria-label="Search a bus number or place" autocomplete="off" enterkeyhint="search">
      </div>
      <div class="bus-ctl">
        <button type="button" data-bus="in" aria-label="Zoom in">${msr('add')}</button>
        <button type="button" data-bus="out" aria-label="Zoom out">${msr('remove')}</button>
        <button type="button" data-bus="me" aria-label="Centre on my position">${msr('my_location')}</button>
      </div>
      <a class="bus-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
      <section class="bus-sheet" aria-label="Buses" aria-live="polite"></section>
    </div>
  `;
  const box = container.querySelector<HTMLElement>('.bus-box')!;
  const canvas = container.querySelector<HTMLCanvasElement>('.bus-canvas')!;
  const input = container.querySelector<HTMLInputElement>('.bus-input')!;
  const sheet = container.querySelector<HTMLElement>('.bus-sheet')!;
  // jsdom has no canvas; search and the sheet still work without the drawing.
  const ctx = typeof Path2D === 'undefined' ? null : canvas.getContext('2d');

  let net: BusNetwork | null = null;
  let failed = false;
  let me: PlanePoint | null = null;
  let nearFor: PlanePoint | null = null;
  let near: BusRoute[] = [];
  let nearStops: { stop: BusStop; distM: number }[] = [];
  /** The stop whose card is open. It sits on top of a picked bus, if there is one. */
  let stop: { at: BusStop; buses: BusRoute[] } | null = null;
  let picked: { route: BusRoute; dir: number; lines: Float32Array[]; path: Path2D | null; lengthM: number; stations: Place[]; stops: BusStop[] } | null = null;

  const railLines: { color: string; line: Float32Array }[] = [];
  const stations: Place[] = [];
  const dotted = new Set<string>();
  for (const line of idx.lineMap.values()) {
    if (line.status === 'upcoming') continue;
    const pts = line.stations.flatMap((id) => {
      const s = idx.stationMap.get(id);
      if (!s) return [];
      const p = toPlane(s.lat, s.lng);
      return [p.x, p.y];
    });
    railLines.push({ color: line.color, line: Float32Array.from(pts) });
    for (const id of line.stations) {
      const s = idx.stationMap.get(id);
      if (!s || dotted.has(id)) continue;
      dotted.add(id);
      stations.push({ ...toPlane(s.lat, s.lng), name: s.name });
    }
  }

  // ---- drawing -----------------------------------------------------------
  const cam: Camera = { x: 0, y: 0, k: 0.03 };
  let size = { w: 0, h: 0 };
  let placed = false;
  /** Go to the rider as soon as GPS answers, unless they started exploring. */
  let wantMe = true;
  let frame = 0;
  let step: ((now: number) => boolean) | null = null;
  let reveal = 1;
  let colors = { road: '', route: '', casing: '', ink: '', halo: '', mute: '', me: '' };
  let colorKey = '';
  const tiles = new Map<string, { x: number; y: number; path: Path2D }>();
  const railPaths = ctx ? railLines.map((r) => ({ color: r.color, path: pathOf([r.line]) })) : [];

  const buildTiles = (n: BusNetwork): void => {
    const groups = new Map<string, Float32Array[]>();
    for (const seg of n.segs) {
      // Filed under every tile it touches, so nothing pops in at the edges.
      const keys = new Set<string>();
      for (let i = 0; i < seg.length; i += 2) keys.add(`${Math.floor(seg[i] / TILE_M)},${Math.floor(seg[i + 1] / TILE_M)}`);
      for (const key of keys) (groups.get(key) ?? groups.set(key, []).get(key)!).push(seg);
    }
    for (const [key, segs] of groups) {
      const [x, y] = key.split(',').map(Number);
      tiles.set(key, { x: x * TILE_M, y: y * TILE_M, path: pathOf(segs) });
    }
  };

  const readColors = (): void => {
    const root = document.documentElement;
    const key = `${root.dataset.theme}|${root.dataset.accent}|${matchMedia('(prefers-color-scheme: dark)').matches}`;
    if (key === colorKey) return;
    colorKey = key;
    const css = getComputedStyle(root);
    const v = (name: string): string => css.getPropertyValue(name).trim();
    colors = {
      road: v('--bus-road'),
      route: v('--bus-line'),
      casing: v('--bus-casing'),
      ink: v('--ink'),
      halo: v('--bg'),
      mute: v('--mut'),
      me: v('--ok'),
    };
  };

  /** Stops on the map right now: those of the picked bus, or all of them once zoomed in. */
  const shownStops = (): readonly BusStop[] => {
    if (picked) return cam.k > STOPS_K / 3 ? picked.stops : [];
    return net && cam.k > STOPS_K ? net.stops : [];
  };

  const draw = (): void => {
    if (!ctx || size.w === 0) return;
    readColors();
    const dpr = canvas.width / size.w;
    const { w, h } = size;
    const px = (p: PlanePoint): [number, number] => [(p.x - cam.x) * cam.k + w / 2, (p.y - cam.y) * cam.k + h / 2];
    const world = (): void => ctx.setTransform(dpr * cam.k, 0, 0, dpr * cam.k, dpr * (w / 2 - cam.x * cam.k), dpr * (h / 2 - cam.y * cam.k));
    const screen = (): void => ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const [left, top] = [cam.x - w / 2 / cam.k, cam.y - h / 2 / cam.k];
    const [right, bottom] = [cam.x + w / 2 / cam.k, cam.y + h / 2 / cam.k];

    screen();
    ctx.clearRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    world();
    ctx.strokeStyle = colors.road;
    ctx.lineWidth = Math.max(1, Math.min(7, cam.k * 16)) / cam.k;
    for (const t of tiles.values()) {
      if (t.x > right || t.x + TILE_M < left || t.y > bottom || t.y + TILE_M < top) continue;
      ctx.stroke(t.path);
    }
    ctx.globalAlpha = picked ? 0.35 : 0.8;
    ctx.lineWidth = 2 / cam.k;
    for (const r of railPaths) {
      ctx.strokeStyle = r.color;
      ctx.stroke(r.path);
    }
    ctx.globalAlpha = 1;

    if (picked?.path) {
      if (reveal < 1) {
        // Each road piece draws in from its start, all together.
        ctx.globalAlpha = reveal;
      }
      ctx.strokeStyle = colors.casing;
      ctx.lineWidth = 9 / cam.k;
      ctx.stroke(picked.path);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colors.route;
      ctx.lineWidth = 5 / cam.k;
      if (reveal < 1) {
        let budget = picked.lengthM * reveal;
        ctx.beginPath();
        for (const l of picked.lines) {
          if (budget <= 0) break;
          ctx.moveTo(l[0], l[1]);
          for (let i = 2; i < l.length && budget > 0; i += 2) {
            const len = Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]);
            const t = len > budget ? budget / len : 1;
            ctx.lineTo(l[i - 2] + (l[i] - l[i - 2]) * t, l[i - 1] + (l[i + 1] - l[i - 1]) * t);
            budget -= len;
          }
        }
        ctx.stroke();
      } else ctx.stroke(picked.path);
    }

    screen();
    const taken: [number, number, number, number][] = [];
    const label = (text: string, x: number, y: number, weight: number, color: string): void => {
      ctx.font = `${weight} 12px "Google Sans Flex Variable", "Noto Sans Devanagari", Roboto, sans-serif`;
      const tw = ctx.measureText(text).width;
      // Names near the right edge go on the other side of their dot.
      const tx = x + 14 + tw > size.w ? x - 9 - tw : x + 9;
      const r: [number, number, number, number] = [tx - 1, y - 8, tx + tw + 3, y + 8];
      if (taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) return;
      taken.push(r);
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.halo;
      ctx.strokeText(text, tx, y);
      ctx.fillStyle = color;
      ctx.fillText(text, tx, y);
    };
    const dot = (x: number, y: number, r: number, fill: string, ring: string): void => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = ring;
      ctx.stroke();
    };

    if (picked) {
      const first = picked.lines[0];
      const last = picked.lines[picked.lines.length - 1];
      const d = picked.route.directions[picked.dir];
      const [ax, ay] = px({ x: first[0], y: first[1] });
      dot(ax, ay, 6, colors.halo, colors.route);
      label(d.from, ax, ay, 700, colors.ink);
      if (reveal === 1) {
        const [bx, by] = px({ x: last[last.length - 2], y: last[last.length - 1] });
        dot(bx, by, 7, colors.route, colors.halo);
        label(d.to, bx, by, 700, colors.ink);
      }
    }
    const named = new Set<string>();
    if (stop) {
      const [x, y] = px(stop.at);
      label(stop.at.name, x, y, 700, colors.ink);
      named.add(stop.at.name);
    }
    const names = picked ? picked.stations : cam.k > 0.022 ? stations : [];
    for (const s of names) {
      const [x, y] = px(s);
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      dot(x, y, 3, colors.halo, colors.mute);
      label(s.name, x, y, 500, colors.mute);
    }
    for (const s of shownStops()) {
      const [x, y] = px(s);
      if (x < -20 || y < -20 || x > w + 20 || y > h + 20) continue;
      dot(x, y, 4, colors.halo, colors.route);
      // Both sides of a road share a name; writing it once is enough.
      if (cam.k > STOP_NAMES_K && !named.has(s.name)) label(s.name, x, y, 500, colors.ink);
      named.add(s.name);
    }
    if (stop) {
      const [x, y] = px(stop.at);
      dot(x, y, 8, colors.route, colors.halo);
    }
    if (me) {
      const [x, y] = px(me);
      ctx.globalAlpha = 0.2;
      ctx.beginPath();
      ctx.arc(x, y, 18, 0, Math.PI * 2);
      ctx.fillStyle = colors.me;
      ctx.fill();
      ctx.globalAlpha = 1;
      dot(x, y, 7, colors.me, colors.halo);
    }
  };

  const invalidate = (): void => {
    if (frame || !ctx) return;
    frame = requestAnimationFrame((now) => {
      frame = 0;
      const more = step?.(now) ?? false;
      if (!more) step = null;
      draw();
      if (more) invalidate();
    });
  };

  /** Runs one animation at a time; a new one, or a finger on the map, replaces it. */
  const animate = (ms: number, tick: (t: number) => void): void => {
    if (reducedMotion()) {
      step = null;
      tick(1);
      invalidate();
      return;
    }
    // Timed from the first frame, so a busy moment delays the motion instead of skipping it.
    let start = -1;
    step = (now) => {
      if (start < 0) start = now;
      const t = Math.max(0, Math.min(1, (now - start) / ms));
      tick(t);
      return t < 1;
    };
    invalidate();
  };

  const clampK = (k: number): number => Math.max(K_MIN, Math.min(K_MAX, k));

  const flyTo = (to: Camera, ms = 520, withReveal = false): void => {
    const from = { ...cam };
    animate(withReveal ? 1000 : ms, (t) => {
      const e = easeOut(Math.min(1, withReveal ? t / 0.6 : t));
      cam.k = from.k * (to.k / from.k) ** e;
      cam.x = from.x + (to.x - from.x) * e;
      cam.y = from.y + (to.y - from.y) * e;
      if (withReveal) reveal = t;
    });
  };

  const zoomAt = (factor: number, sx: number, sy: number): void => {
    const k = clampK(cam.k * factor);
    const [dx, dy] = [sx - size.w / 2, sy - size.h / 2];
    cam.x += dx / cam.k - dx / k;
    cam.y += dy / cam.k - dy / k;
    cam.k = k;
  };

  /** Camera that shows these lines in the space left between the search box and the sheet. */
  const fit = (lines: Float32Array[]): Camera => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const l of lines) {
      for (let i = 0; i < l.length; i += 2) {
        x0 = Math.min(x0, l[i]);
        x1 = Math.max(x1, l[i]);
        y0 = Math.min(y0, l[i + 1]);
        y1 = Math.max(y1, l[i + 1]);
      }
    }
    const wide = size.w >= 1024;
    const topPad = 90;
    const bottomPad = wide ? 40 : sheet.offsetHeight + 36;
    const leftPad = wide ? 420 : 48;
    const rightPad = 72;
    const availW = Math.max(80, size.w - leftPad - rightPad);
    const availH = Math.max(80, size.h - topPad - bottomPad);
    const k = clampK(Math.min(availW / Math.max(400, x1 - x0), availH / Math.max(400, y1 - y0)));
    return {
      k,
      x: (x0 + x1) / 2 - (leftPad - rightPad) / 2 / k,
      y: (y0 + y1) / 2 - (topPad - bottomPad) / 2 / k,
    };
  };

  /** The rider sits above the sheet, not behind it. */
  const aroundMe = (p: PlanePoint): Camera => {
    const k = Math.max(cam.k, 0.22);
    return { x: p.x, y: p.y + (size.w >= 1024 ? 0 : size.h * 0.14) / k, k };
  };

  // ---- sheet -------------------------------------------------------------
  const ends = (d: { from: string; to: string }): string =>
    d.from === d.to ? `<span>${esc(d.from)}</span><span class="loop">Circular route</span>` : `<span>${esc(d.from)}</span><span>${esc(d.to)}</span>`;
  const asOf = (n: BusNetwork): string =>
    new Date(`${n.asOf}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const row = (r: BusRoute): string => {
    const d = r.directions[0];
    return `<button type="button" class="bus-row" data-bus-number="${esc(r.number)}"><span class="bus-no">${esc(r.number)}</span><span class="bus-ends">${ends(d)}</span></button>`;
  };
  const list = (title: string, routes: BusRoute[]): string =>
    `<h2 class="bus-title">${esc(title)}</h2><div class="bus-list">${routes.slice(0, MAX_ROWS).map(row).join('')}</div>`;
  const stopList = (title: string, rows: string[]): string =>
    `<h2 class="bus-title">${esc(title)}</h2><div class="bus-list">${rows.join('')}</div>`;
  const message = (title: string, copy: string, action = ''): string =>
    `<h2 class="bus-title">${esc(title)}</h2><p class="bus-copy">${esc(copy)}</p>${action}`;

  const stopRow = (s: BusStop, distM?: number): string =>
    `<button type="button" class="bus-row" data-bus-stop="${net!.stops.indexOf(s)}"><span class="bus-pin">${msr('location_on')}</span><span class="bus-ends"><span>${esc(s.name)}</span></span>${
      distM === undefined ? '' : `<span class="bus-dist">${Math.max(10, Math.round(distM / 10) * 10)} m</span>`
    }</button>`;

  const sheetHtml = (): string => {
    if (failed) {
      return message('Buses did not load', 'Check your connection. After the first time, buses work offline.', '<button type="button" class="bus-main" data-bus="retry">Try again</button>');
    }
    if (!net) return '<div class="bus-loading" role="status">Loading buses…</div>';
    if (stop) {
      const { at, buses } = stop;
      return `<div class="bus-card" data-key="stop-${net.stops.indexOf(at)}">
        <div class="bus-hd"><span class="bus-pin">${msr('location_on')}</span>
          <h2 class="bus-stop-name">${esc(at.name)}</h2>
          <button type="button" class="bus-close" data-bus="stop-close" aria-label="Close stop ${esc(at.name)}">${iconClose(18)}</button></div>
        <p class="bus-copy">${buses.length === 1 ? '1 bus drives' : `${buses.length} buses drive`} past this stop. Limited buses may not halt, so check the board.</p>
        <div class="bus-list">${buses.map(row).join('')}</div>
      </div>`;
    }
    if (picked) {
      const { route, dir, lengthM, stations: along, stops: halts } = picked;
      const d = route.directions[dir];
      const names = [...new Set(along.map((s) => s.name))];
      const pings = getLivePings('bus', String(route.number));
      const sched = getBusSchedule(String(route.number), 'BEST');
      return `<div class="bus-card" data-key="${esc(route.number)}">
        <div class="bus-hd"><span class="bus-no big">${esc(route.number)}</span>
          <div class="bus-ends big" data-key="${dir}">${ends(d)}</div>
          <button type="button" class="bus-close" data-bus="clear" aria-label="Close bus ${esc(route.number)}">${iconClose(18)}</button></div>
        ${route.directions.length > 1 ? `<button type="button" class="bus-main" data-bus="flip">${iconSwap(16)} Other direction</button>` : ''}
        <div class="bus-live-row">${
          pings.length > 0
            ? `<span class="bus-live-badge">Spotted ${esc(formatPingAge(pings[0].updatedAt))}${pings[0].stopName ? ` · ${esc(pings[0].stopName)}` : ''}</span>`
            : ''
        }<button type="button" class="bus-spot-btn" data-bus="spot">Just saw Bus ${esc(String(route.number))}</button></div>
        ${sched ? `<div class="bus-sched"><span>First ${esc(formatHHMM12(sched.first))}</span><span>Last ${esc(formatHHMM12(sched.last))}</span>${sched.peakMin > 0 ? `<span>Peak ~${sched.peakMin}m</span>` : ''}${sched.offPeakMin > 0 ? `<span>Off-peak ~${sched.offPeakMin}m</span>` : ''}</div>` : ''}
        ${hasHoles(picked.lines) ? '<p class="bus-copy">Part of this path is missing from the map data.</p>' : ''}
        ${halts.length > 0 ? `<details class="info-fold" data-key="stops-${dir}"><summary><span class="info-answer">${halts.length} ${halts.length === 1 ? 'stop' : 'stops'} on the way</span></summary>
          <div class="info-body"><ol class="bus-stops">${halts.map((s) => `<li><button type="button" data-bus-stop="${net!.stops.indexOf(s)}">${esc(s.name)}</button></li>`).join('')}</ol>
          <p>Only stops marked on OpenStreetMap. Some are missing, and limited buses skip some.</p></div></details>` : ''}
        <details class="info-fold" data-key="about"><summary><span class="info-answer">${names.length > 0 ? `Passes near ${names.length} ${names.length === 1 ? 'station' : 'stations'}` : 'About this route'}</span></summary>
          <div class="info-body">${names.length > 0 ? `<p>${names.map(esc).join(' → ')}</p>` : ''}
          <p>About ${(lengthM / 1000).toFixed(1)} km. Path from OpenStreetMap, ${esc(asOf(net))}. BEST changes routes often, so check the board on the bus. <a class="bus-chalo-link" href="https://chalo.com/" target="_blank" rel="noopener noreferrer">Official GPS in Chalo ↗</a></p></div></details>
      </div>`;
    }
    const q = input.value.trim();
    if (q) {
      const found = searchBuses(net, q);
      const lower = q.toLowerCase();
      const station = q.length > 2 ? stations.find((s) => s.name.toLowerCase().startsWith(lower)) : undefined;
      const passing = station
        ? busesNear(net, station, NEAR_STATION_M).map((n) => n.route).filter((r) => !found.includes(r))
        : [];
      const halts = searchStops(net, q);
      if (found.length === 0 && passing.length === 0 && halts.length === 0) {
        return message('No bus found', 'Newer routes may be missing. Try the number without letters, or a place name.');
      }
      return `${found.length > 0 ? list(found.length === 1 ? '1 bus' : `${found.length} buses`, found) : ''}${
        station && passing.length > 0 ? list(`Pass near ${station.name}`, passing) : ''
      }${halts.length > 0 ? stopList(halts.length === 1 ? '1 stop' : `${halts.length} stops`, halts.slice(0, MAX_ROWS).map((s) => stopRow(s))) : ''}`;
    }
    if (!me) {
      return message('Find your bus', 'Search a number like 343, or see the buses near you.', '<button type="button" class="bus-main" data-bus="gps">Show buses near me</button>');
    }
    const halts = nearStops.length > 0 ? stopList('Stops near you', nearStops.map((s) => stopRow(s.stop, s.distM))) : '';
    if (near.length > 0) return `${halts}${list('Buses near you', near)}`;
    return halts || message('No buses near you', 'No mapped bus road within 300 m. Search a number or place.');
  };

  const renderSheet = (): void => {
    box.dataset.state = picked || stop ? 'route' : input.value.trim() ? 'search' : 'idle';
    morphHtml(sheet, sheetHtml());
  };

  const trace = (n: BusNetwork, route: BusRoute, dir: number): NonNullable<typeof picked> => {
    const lines = directionLines(n, route.directions[dir]);
    return {
      route,
      dir,
      lines,
      path: ctx ? pathOf(lines) : null,
      lengthM: linesLengthM(lines),
      stations: placesAlong(lines, stations, 250),
      stops: stopsAlong(n, lines),
    };
  };

  const pick = (route: BusRoute, dir: number): void => {
    if (!net) return;
    picked = trace(net, route, dir);
    stop = null;
    reveal = 0;
    input.blur();
    renderSheet();
    sheet.scrollTop = 0;
    flyTo(fit(picked.lines), 520, true);
    void syncVehiclePings('bus', String(route.number)).then(() => {
      if (picked?.route.number === route.number) renderSheet();
    });
    void loadBusSchedules().then((ok) => {
      if (ok && picked?.route.number === route.number) renderSheet();
    });
  };

  const openStop = (at: BusStop): void => {
    if (!net) return;
    stop = { at, buses: busesAtStop(net, at) };
    wantMe = false;
    input.blur();
    renderSheet();
    sheet.scrollTop = 0;
    const k = Math.max(cam.k, 0.35);
    // Above the sheet on a phone, beside it on a wide screen.
    flyTo({ x: at.x - (size.w >= 1024 ? 180 : 0) / k, y: at.y + (size.w >= 1024 ? 0 : size.h * 0.18) / k, k });
  };

  /** The drawn stop under a finger, if any. */
  const stopAt = (x: number, y: number): BusStop | null => {
    let best: BusStop | null = null;
    let reach = 22;
    for (const s of shownStops()) {
      const d = Math.hypot((s.x - cam.x) * cam.k + size.w / 2 - x, (s.y - cam.y) * cam.k + size.h / 2 - y);
      if (d < reach) [best, reach] = [s, d];
    }
    return best;
  };

  // ---- input -------------------------------------------------------------
  const pointers = new Map<number, { x: number; y: number }>();
  let velocity = { x: 0, y: 0, at: 0 };
  let lastTap = 0;
  let moved = 0;
  const local = (ev: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };
  const stopMotion = (): void => {
    step = null;
    reveal = 1;
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    canvas.setPointerCapture?.(ev.pointerId);
    pointers.set(ev.pointerId, local(ev));
    wantMe = false;
    stopMotion();
    invalidate();
    moved = 0;
    velocity = { x: 0, y: 0, at: ev.timeStamp };
    input.blur();
  });
  canvas.addEventListener('pointermove', (ev) => {
    const prev = pointers.get(ev.pointerId);
    if (!prev) return;
    const cur = local(ev);
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== ev.pointerId)![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(cur.x - other.x, cur.y - other.y);
      if (before > 0) zoomAt(after / before, (cur.x + other.x) / 2, (cur.y + other.y) / 2);
      cam.x -= (cur.x - prev.x) / 2 / cam.k;
      cam.y -= (cur.y - prev.y) / 2 / cam.k;
      moved = Infinity;
    } else {
      const [dx, dy] = [cur.x - prev.x, cur.y - prev.y];
      cam.x -= dx / cam.k;
      cam.y -= dy / cam.k;
      moved += Math.hypot(dx, dy);
      const dt = Math.max(1, ev.timeStamp - velocity.at);
      velocity = { x: velocity.x * 0.6 + (dx / dt) * 0.4, y: velocity.y * 0.6 + (dy / dt) * 0.4, at: ev.timeStamp };
    }
    pointers.set(ev.pointerId, cur);
    invalidate();
  });
  const onUp = (ev: PointerEvent): void => {
    if (!pointers.delete(ev.pointerId) || pointers.size > 0) return;
    if (ev.type === 'pointercancel') return;
    if (moved < 8) {
      const at = local(ev);
      const hit = stopAt(at.x, at.y);
      if (hit) {
        lastTap = 0;
        openStop(hit);
        return;
      }
      if (ev.timeStamp - lastTap < 300) {
        const p = local(ev);
        const from = cam.k;
        let done = 0;
        animate(260, (t) => {
          const want = from * 2 ** easeOut(t);
          zoomAt(want / (from * 2 ** done), p.x, p.y);
          done = easeOut(t);
        });
        lastTap = 0;
      } else lastTap = ev.timeStamp;
      return;
    }
    // Let a flick glide to a stop, unless the finger rested first.
    const speed = Math.hypot(velocity.x, velocity.y);
    if (speed < 0.15 || ev.timeStamp - velocity.at > 60 || moved === Infinity || reducedMotion()) return;
    const start = { x: cam.x, y: cam.y };
    const glide = 260;
    const { x: vx, y: vy } = velocity;
    animate(900, (t) => {
      const e = 1 - Math.exp((-t * 900) / glide);
      cam.x = start.x - (vx * glide * e) / cam.k;
      cam.y = start.y - (vy * glide * e) / cam.k;
    });
  };
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      stopMotion();
      const p = local(ev);
      zoomAt(Math.exp(-ev.deltaY * 0.0016), p.x, p.y);
      invalidate();
    },
    { passive: false },
  );

  const load = (): void => {
    failed = false;
    renderSheet();
    loadBusNetwork().then(
      (n) => {
        net = n;
        if (ctx) buildTiles(n);
        nearFor = null;
        updateNear();
        renderSheet();
        invalidate();
        // The first trace is slow on a cold engine; run it while idle so the first tap is quick.
        if (ctx && typeof requestIdleCallback === 'function') {
          for (const r of n.routes.slice(0, 6)) requestIdleCallback(() => trace(n, r, 0));
        }
      },
      () => {
        failed = true;
        renderSheet();
      },
    );
  };

  const updateNear = (): void => {
    if (!net || !me) return;
    // GPS jitter should not reshuffle the list.
    if (nearFor && Math.hypot(nearFor.x - me.x, nearFor.y - me.y) < 60) return;
    nearFor = me;
    near = busesNear(net, me, NEAR_ME_M).map((n) => n.route);
    nearStops = stopsNear(net, me, STOPS_NEAR_M, 3);
  };

  container.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement;
    const number = target.closest<HTMLElement>('[data-bus-number]')?.dataset.busNumber;
    if (number) {
      const route = net?.routes.find((r) => r.number === number);
      if (route) pick(route, 0);
      return;
    }
    const halt = target.closest<HTMLElement>('[data-bus-stop]')?.dataset.busStop;
    if (halt !== undefined) {
      const at = net?.stops[Number(halt)];
      if (at) openStop(at);
      return;
    }
    const action = target.closest<HTMLElement>('[data-bus]')?.dataset.bus;
    if (action === 'in' || action === 'out') {
      stopMotion();
      flyTo({ ...cam, k: clampK(cam.k * (action === 'in' ? 1.8 : 1 / 1.8)) }, 240);
    } else if (action === 'me' || action === 'gps') {
      if (me) {
        stopMotion();
        flyTo(aroundMe(me));
      } else {
        wantMe = true;
        callbacks.onRequestGps();
      }
    } else if (action === 'flip' && picked) {
      pick(picked.route, (picked.dir + 1) % picked.route.directions.length);
    } else if (action === 'spot' && picked) {
      reportVehiclePing({
        mode: 'bus',
        refId: String(picked.route.number),
        dir: picked.dir === 1 ? -1 : 1,
        service: 'bus',
        stopName: picked.route.directions[picked.dir]?.from ?? '',
      });
      renderSheet();
    } else if (action === 'stop-close') {
      // Back to the bus, the search or the list the stop was opened from.
      stopMotion();
      stop = null;
      renderSheet();
      sheet.scrollTop = 0;
      if (picked) flyTo(fit(picked.lines));
      else invalidate();
    } else if (action === 'clear') {
      stopMotion();
      picked = null;
      input.value = '';
      renderSheet();
      invalidate();
    } else if (action === 'retry') load();
  });
  input.addEventListener('input', () => {
    if (picked || stop) {
      stopMotion();
      picked = null;
      stop = null;
      invalidate();
    }
    renderSheet();
    sheet.scrollTop = 0;
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || !net) return;
    const first = searchBuses(net, input.value)[0];
    if (first) pick(first, 0);
  });

  const resize = (): void => {
    const { clientWidth: w, clientHeight: h } = box;
    if (w === 0 || h === 0 || (w === size.w && h === size.h)) return;
    size = { w, h };
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    draw();
  };
  const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  ro?.observe(box);

  let started = false;
  const render = ({ coord }: BusRenderInput): void => {
    me = coord ? toPlane(coord.lat, coord.lng) : null;
    resize();
    if (!placed && size.w > 0) {
      // Start on the rider, or on the city.
      Object.assign(cam, { x: 0, y: 1500, k: Math.max(0.014, size.w / 26_000) });
      if (me) Object.assign(cam, aroundMe(me));
      placed = true;
      if (me) wantMe = false;
    }
    if (me && wantMe && !picked) {
      wantMe = false;
      flyTo(aroundMe(me), 700);
    }
    if (!started) {
      started = true;
      load();
    }
    updateNear();
    renderSheet();
    invalidate();
  };

  return {
    render,
    destroy: () => {
      ro?.disconnect();
      cancelAnimationFrame(frame);
      container.innerHTML = '';
    },
  };
}
