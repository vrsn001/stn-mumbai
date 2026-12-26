import { getFloodReport } from '../core/floodRisk';
import type { NetworkIndex } from '../core/networkIndex';
import type { NetworkChoice } from '../core/store';
import { msr } from './m3Icon';

export interface SatMapInput {
  coord: { lat: number; lng: number } | null;
  networks: NetworkChoice;
  includeUpcoming: boolean;
}

export interface SatMapController {
  render: (input: SatMapInput) => void;
  /** Back to the drawn map, for screens that need its routes. */
  showSchematic: () => void;
}

const TILE = 256;
const Z_MIN = 9;
const Z_MAX = 18;
const MAX_TILES = 180;
/** Names appear from here. Below it only the big changes are named. */
const NAMES_Z = 12.5;

const KEY = (import.meta.env?.VITE_ARCGIS_KEY as string | undefined) ?? '';
/** With a key, Esri's supported service for apps. Without one, their older open address. */
const tileUrl = (z: number, x: number, y: number): string =>
  KEY
    ? `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${KEY}`
    : `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

/** Web Mercator, as a fraction of the world. */
export function mercator(lat: number, lng: number): { x: number; y: number } {
  const s = Math.sin((lat * Math.PI) / 180);
  return { x: lng / 360 + 0.5, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
}

interface Dot {
  id: string;
  name: string;
  x: number;
  y: number;
  major: boolean;
  kinds: Set<string>;
  live: boolean;
}

/**
 * Satellite photos of the real city under the same lines and stations. Sits over the drawn map and
 * asks for nothing until the rider switches to it.
 */
export function mountSatMap(
  mapBox: HTMLElement,
  idx: NetworkIndex,
  callbacks: { onSelectStation: (id: string) => void; onRequestGps: () => void },
): SatMapController {
  const toggle = document.createElement('div');
  toggle.className = 'sat-toggle';
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', 'Map style');
  toggle.innerHTML =
    '<button type="button" data-sat="off" aria-pressed="true">Map</button><button type="button" data-sat="on" aria-pressed="false">Satellite</button>';
  const box = document.createElement('div');
  box.className = 'sat-box';
  box.hidden = true;
  box.innerHTML = `<canvas role="img" aria-label="Satellite map of Mumbai with stations"></canvas>
    <p class="sat-msg" role="status" hidden>Satellite photos need internet. The drawn map works offline.</p>
    <div class="sat-ctl">
      <button type="button" data-satz="in" aria-label="Zoom in">${msr('add')}</button>
      <button type="button" data-satz="out" aria-label="Zoom out">${msr('remove')}</button>
      <button type="button" data-satz="me" aria-label="Centre on my position">${msr('my_location')}</button>
    </div>
    <span class="sat-credit">Imagery: Esri, Vantor, Earthstar Geographics, and the GIS User Community. Lines are drawn straight between stations.</span>`;
  mapBox.append(box, toggle);
  const canvas = box.querySelector('canvas')!;
  const msg = box.querySelector<HTMLElement>('.sat-msg')!;
  const ctx = typeof Path2D === 'undefined' ? null : canvas.getContext('2d');

  const lines = [...idx.lineMap.values()].filter((l) => l.status !== 'suspended');
  const dots = new Map<string, Dot>();
  const paths = lines.map((l) => ({
    color: l.color,
    kind: l.kind,
    live: l.status !== 'upcoming',
    pts: l.stations.flatMap((id, i) => {
      const s = idx.stationMap.get(id);
      if (!s) return [];
      const p = mercator(s.lat, s.lng);
      const dot = dots.get(id) ?? { id, name: s.name, ...p, major: false, kinds: new Set<string>(), live: false };
      dot.major ||= i === 0 || i === l.stations.length - 1 || (idx.byStation.get(id)?.length ?? 0) > 1;
      dot.kinds.add(l.kind);
      dot.live ||= l.status !== 'upcoming';
      dots.set(id, dot);
      return [p];
    }),
  }));

  let on = false;
  let input: SatMapInput = { coord: null, networks: 'both', includeUpcoming: false };
  const start = mercator(19.075, 72.875);
  const cam = { x: start.x, y: start.y, z: 11.2 };
  let size = { w: 0, h: 0, dpr: 1 };
  let frame = 0;
  let loadedAny = false;
  let failedInRow = 0;
  let wantMe = false;

  const tiles = new Map<string, { img: HTMLImageElement; ok: boolean; bad: boolean }>();
  const worldPx = (z = cam.z): number => TILE * 2 ** z;
  const toScreen = (p: { x: number; y: number }): [number, number] => {
    const w = worldPx();
    return [(p.x - cam.x) * w + size.w / 2, (p.y - cam.y) * w + size.h / 2];
  };
  const shown = (kinds: Iterable<string>, live: boolean): boolean => {
    if (!live && !input.includeUpcoming) return false;
    if (input.networks === 'both') return true;
    for (const k of kinds) if ((k === 'rail') === (input.networks === 'local')) return true;
    return false;
  };

  const invalidate = (): void => {
    if (!frame && on) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  };

  const tile = (z: number, x: number, y: number): { img: HTMLImageElement; ok: boolean; bad: boolean } => {
    const key = `${z}/${x}/${y}`;
    let t = tiles.get(key);
    if (t) {
      // Most recently used last, so the oldest goes first.
      tiles.delete(key);
      tiles.set(key, t);
      return t;
    }
    const img = new Image();
    const fresh = { img, ok: false, bad: false };
    t = fresh;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      fresh.ok = true;
      loadedAny = true;
      failedInRow = 0;
      msg.hidden = true;
      invalidate();
    };
    img.onerror = () => {
      fresh.bad = true;
      failedInRow += 1;
      if (failedInRow >= 4) msg.hidden = false;
    };
    img.src = tileUrl(z, x, y);
    tiles.set(key, t);
    return t;
  };

  /** The tile itself, or the part of a larger loaded one that covers it. */
  const paintTile = (z: number, x: number, y: number, dx: number, dy: number, d: number): void => {
    const own = tile(z, x, y);
    if (own.ok) return void ctx!.drawImage(own.img, dx, dy, d, d);
    for (let up = 1; up <= 5; up += 1) {
      const n = 2 ** up;
      const parent = tiles.get(`${z - up}/${Math.floor(x / n)}/${Math.floor(y / n)}`);
      if (!parent?.ok) continue;
      const s = TILE / n;
      ctx!.drawImage(parent.img, (x % n) * s, (y % n) * s, s, s, dx, dy, d, d);
      return;
    }
  };

  const draw = (): void => {
    if (!ctx || size.w === 0) return;
    const { w, h, dpr } = size;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#1b2430';
    ctx.fillRect(0, 0, w, h);

    const z = Math.max(Z_MIN, Math.min(Z_MAX, Math.floor(cam.z + (dpr > 1.5 ? 1 : 0.4))));
    const n = 2 ** z;
    const d = worldPx() / n;
    const [ox, oy] = [w / 2 - cam.x * n * d, h / 2 - cam.y * n * d];
    for (let ty = Math.floor(-oy / d); ty * d + oy < h; ty += 1) {
      for (let tx = Math.floor(-ox / d); tx * d + ox < w; tx += 1) {
        // Whole pixels, or hairline gaps show between photos.
        const [x0, y0] = [Math.floor(tx * d + ox), Math.floor(ty * d + oy)];
        paintTile(z, tx, ty, x0, y0, Math.ceil(d) + 1);
      }
    }
    for (const key of tiles.keys()) {
      if (tiles.size <= MAX_TILES) break;
      tiles.delete(key);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Close up, the photo shows the real track, so the straight line steps back.
    ctx.globalAlpha = cam.z > 14.5 ? 0.55 : 1;
    for (const pass of ['casing', 'line'] as const) {
      for (const p of paths) {
        if (!shown([p.kind], p.live)) continue;
        ctx.beginPath();
        p.pts.forEach((pt, i) => {
          const [x, y] = toScreen(pt);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.setLineDash(p.live || pass === 'casing' ? [] : [8, 8]);
        ctx.strokeStyle = pass === 'casing' ? 'rgba(255,255,255,.85)' : p.color;
        ctx.lineWidth = pass === 'casing' ? 6 : 3.5;
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    const taken: [number, number, number, number][] = [];
    const label = (text: string, x: number, y: number, weight: number): void => {
      ctx.font = `${weight} 12px "Google Sans Flex Variable", Roboto, sans-serif`;
      const tw = ctx.measureText(text).width;
      const tx = x + 14 + tw > w ? x - 10 - tw : x + 10;
      const r: [number, number, number, number] = [tx - 2, y - 8, tx + tw + 2, y + 8];
      if (taken.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) return;
      taken.push(r);
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(10,14,20,.9)';
      ctx.strokeText(text, tx, y);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, tx, y);
    };
    const visible = [...dots.values()].filter((s) => {
      if (!shown(s.kinds, s.live)) return false;
      const [x, y] = toScreen(s);
      return x > -20 && y > -20 && x < w + 20 && y < h + 20;
    });
    for (const s of visible) {
      const [x, y] = toScreen(s);
      ctx.beginPath();
      ctx.arc(x, y, s.major ? 5 : cam.z > 11 ? 3.5 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0f1012';
      ctx.stroke();
    }
    for (const s of visible) if (s.major && cam.z > 10.4) label(s.name, ...toScreen(s), 700);
    if (cam.z > NAMES_Z) for (const s of visible) if (!s.major) label(s.name, ...toScreen(s), 500);

    for (const r of getFloodReport()?.readings ?? []) {
      if (r.level === 'none') continue;
      const [x, y] = toScreen(mercator(r.spot.lat, r.spot.lng));
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fillStyle = r.level === 'high' ? 'rgba(20,110,255,.6)' : 'rgba(20,110,255,.35)';
      ctx.fill();
    }
    if (input.coord) {
      const [x, y] = toScreen(mercator(input.coord.lat, input.coord.lng));
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#1f7bff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  };

  const measure = (): void => {
    if (!on) return;
    const [w, h] = [box.clientWidth, box.clientHeight];
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (w === 0 || (w === size.w && h === size.h && dpr === size.dpr)) return;
    size = { w, h, dpr };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    // Setting the size clears the canvas; draw now so it never blinks.
    draw();
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(box);

  const zoomAt = (dz: number, sx: number, sy: number): void => {
    const z = Math.max(Z_MIN, Math.min(Z_MAX, cam.z + dz));
    const [dx, dy] = [sx - size.w / 2, sy - size.h / 2];
    cam.x += dx / worldPx() - dx / worldPx(z);
    cam.y += dy / worldPx() - dy / worldPx(z);
    cam.z = z;
    invalidate();
  };
  const goToMe = (): boolean => {
    if (!input.coord) return false;
    Object.assign(cam, mercator(input.coord.lat, input.coord.lng));
    cam.z = Math.max(cam.z, 15);
    invalidate();
    return true;
  };

  const setOn = (next: boolean): void => {
    if (on === next) return;
    on = next;
    box.hidden = !on;
    mapBox.classList.toggle('is-sat', on);
    for (const b of toggle.querySelectorAll<HTMLElement>('[data-sat]')) {
      b.setAttribute('aria-pressed', String((b.dataset.sat === 'on') === on));
    }
    if (on) {
      // Tiles that failed offline get another chance.
      for (const [key, t] of tiles) if (t.bad) tiles.delete(key);
      failedInRow = 0;
      msg.hidden = loadedAny || navigator.onLine !== false;
      measure();
      invalidate();
    }
  };

  toggle.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-sat]');
    if (b) setOn(b.dataset.sat === 'on');
  });
  box.querySelector('.sat-ctl')!.addEventListener('click', (ev) => {
    const act = (ev.target as HTMLElement).closest<HTMLElement>('[data-satz]')?.dataset.satz;
    if (act === 'in' || act === 'out') zoomAt(act === 'in' ? 1 : -1, size.w / 2, size.h / 2);
    else if (act === 'me' && !goToMe()) {
      wantMe = true;
      callbacks.onRequestGps();
    }
  });

  // ---- fingers -------------------------------------------------------------
  const pointers = new Map<number, { x: number; y: number }>();
  let moved = 0;
  const local = (ev: PointerEvent | WheelEvent): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  };
  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    canvas.setPointerCapture?.(ev.pointerId);
    if (pointers.size === 0) moved = 0;
    pointers.set(ev.pointerId, local(ev));
  });
  canvas.addEventListener('pointermove', (ev) => {
    const prev = pointers.get(ev.pointerId);
    if (!prev) return;
    const cur = local(ev);
    const share = pointers.size === 2 ? 2 : 1;
    if (share === 2) {
      const other = [...pointers].find(([id]) => id !== ev.pointerId)![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(cur.x - other.x, cur.y - other.y);
      if (before > 0 && after > 0) zoomAt(Math.log2(after / before), (cur.x + other.x) / 2, (cur.y + other.y) / 2);
      moved = Infinity;
    }
    cam.x -= (cur.x - prev.x) / share / worldPx();
    cam.y -= (cur.y - prev.y) / share / worldPx();
    moved += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    pointers.set(ev.pointerId, cur);
    invalidate();
  });
  const onUp = (ev: PointerEvent): void => {
    if (!pointers.delete(ev.pointerId) || pointers.size > 0 || ev.type === 'pointercancel' || moved >= 8) return;
    const at = local(ev);
    let best: { id: string; d: number } | null = null;
    for (const s of dots.values()) {
      if (!shown(s.kinds, s.live)) continue;
      const [x, y] = toScreen(s);
      const dist = Math.hypot(x - at.x, y - at.y);
      if (dist < 24 && (!best || dist < best.d)) best = { id: s.id, d: dist };
    }
    if (best) callbacks.onSelectStation(best.id);
  };
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const p = local(ev);
      zoomAt(-ev.deltaY * 0.0023, p.x, p.y);
    },
    { passive: false },
  );

  return {
    render: (next) => {
      input = next;
      if (wantMe && input.coord) wantMe = !goToMe();
      invalidate();
    },
    showSchematic: () => setOn(false),
  };
}
