/** BEST bus routes from OpenStreetMap: decoding, search and "what passes here". */

export interface BusDirection {
  from: string;
  to: string;
  /** Road pieces in driving order, 1-based; negative means driven backwards. */
  segs: number[];
}

export interface BusRoute {
  number: string;
  directions: BusDirection[];
}

export interface BusFile {
  asOf: string;
  segs: string[];
  routes: [string, [string, string, number[]][]][];
  /** Missing in files saved by older versions. */
  stops?: [string, string][];
}

export interface BusNetwork {
  asOf: string;
  routes: BusRoute[];
  /** Flat x,y pairs in metres on the map plane, one array per road piece. */
  segs: Float32Array[];
  stops: BusStop[];
}

export interface BusStop extends PlanePoint {
  name: string;
}

export interface PlanePoint {
  x: number;
  y: number;
}

const LAT0 = 19.08;
const LNG0 = 72.88;
const M_LAT = 110_700;
const M_LNG = 111_320 * Math.cos((LAT0 * Math.PI) / 180);

/** Metres east and south of central Mumbai. Accurate enough across the city. */
export function toPlane(lat: number, lng: number): PlanePoint {
  return { x: (lng - LNG0) * M_LNG, y: (LAT0 - lat) * M_LAT };
}

function decode(code: string): Float32Array {
  const out: number[] = [];
  const cur = [0, 0];
  let i = 0;
  while (i < code.length) {
    for (let k = 0; k < 2; k += 1) {
      let shift = 0;
      let value = 0;
      let byte: number;
      do {
        byte = code.charCodeAt(i) - 63;
        i += 1;
        value |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      cur[k] += value & 1 ? ~(value >> 1) : value >> 1;
    }
    const p = toPlane(cur[0] / 1e5, cur[1] / 1e5);
    out.push(p.x, p.y);
  }
  return Float32Array.from(out);
}

export function buildBusNetwork(file: BusFile): BusNetwork {
  return {
    asOf: file.asOf,
    segs: file.segs.map(decode),
    routes: file.routes.map(([number, dirs]) => ({
      number,
      directions: dirs.map(([from, to, segs]) => ({ from, to, segs })),
    })),
    stops: (file.stops ?? []).flatMap(([name, code]) => {
      const at = decode(code);
      return Array.from({ length: at.length / 2 }, (_, i) => ({ name, x: at[i * 2], y: at[i * 2 + 1] }));
    }),
  };
}

let loading: Promise<BusNetwork> | null = null;

/** Loads the bus file once, the first time buses are opened. A failed load can be retried. */
export function loadBusNetwork(): Promise<BusNetwork> {
  loading ??= fetch(`${import.meta.env.BASE_URL}bus.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`bus.json ${res.status}`);
      return res.json() as Promise<BusFile>;
    })
    .then(buildBusNetwork)
    .catch((err: unknown) => {
      loading = null;
      throw err;
    });
  return loading;
}

/** Short holes in the source are bridged; longer ones stay visible instead of inventing a road. */
export const BRIDGE_M = 200;

/** The direction as separate lines, each a run of x,y pairs in driving order. */
export function directionLines(net: BusNetwork, dir: BusDirection): Float32Array[] {
  const lines = dir.segs.map((s) => {
    const seg = net.segs[Math.abs(s) - 1];
    if (s > 0) return seg;
    const back = new Float32Array(seg.length);
    for (let i = 0; i < seg.length; i += 2) {
      back[i] = seg[seg.length - 2 - i];
      back[i + 1] = seg[seg.length - 1 - i];
    }
    return back;
  });
  return lines.map((l, i) => {
    const prev = lines[i - 1];
    if (!prev) return l;
    const [x, y] = [prev[prev.length - 2], prev[prev.length - 1]];
    const gap = Math.hypot(l[0] - x, l[1] - y);
    return gap > 1 && gap <= BRIDGE_M ? Float32Array.from([x, y, ...l]) : l;
  });
}

/** True when the source has holes too long to bridge. */
export function hasHoles(lines: Float32Array[]): boolean {
  return lines.some((l, i) => {
    const prev = lines[i - 1];
    return prev !== undefined && Math.hypot(l[0] - prev[prev.length - 2], l[1] - prev[prev.length - 1]) > BRIDGE_M;
  });
}

type Box = [number, number, number, number];
const boxCache = new WeakMap<Float32Array, Box>();

/** Bounding box of a line, measured once. */
function boundsOf(l: Float32Array): Box {
  const known = boxCache.get(l);
  if (known) return known;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < l.length; i += 2) {
    x0 = Math.min(x0, l[i]);
    x1 = Math.max(x1, l[i]);
    y0 = Math.min(y0, l[i + 1]);
    y1 = Math.max(y1, l[i + 1]);
  }
  const box: Box = [x0, y0, x1, y1];
  boxCache.set(l, box);
  return box;
}

export function linesLengthM(lines: Float32Array[]): number {
  let sum = 0;
  for (const l of lines) {
    for (let i = 2; i < l.length; i += 2) sum += Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]);
  }
  return sum;
}

const inReach = ([x0, y0, x1, y1]: Box, p: PlanePoint, m: number): boolean =>
  p.x >= x0 - m && p.x <= x1 + m && p.y >= y0 - m && p.y <= y1 + m;

/** Distance to a line, and how far along it (in metres) the closest point is. */
function nearestOn(seg: Float32Array, p: PlanePoint): { d: number; along: number } {
  let best = Infinity;
  let along = 0;
  let done = 0;
  for (let i = 2; i < seg.length; i += 2) {
    const ax = seg[i - 2];
    const ay = seg[i - 1];
    const dx = seg[i] - ax;
    const dy = seg[i + 1] - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / len2)) : 0;
    const d = Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy);
    const len = Math.sqrt(len2);
    if (d < best) [best, along] = [d, done + t * len];
    done += len;
  }
  return { d: best, along };
}

/** Buses whose road path comes within `withinM` of a point, closest first. */
export function busesNear(
  net: BusNetwork,
  p: PlanePoint,
  withinM: number,
): { route: BusRoute; distM: number }[] {
  const near = new Map<number, number>();
  net.segs.forEach((seg, i) => {
    if (!inReach(boundsOf(seg), p, withinM)) return;
    const { d } = nearestOn(seg, p);
    if (d <= withinM) near.set(i + 1, d);
  });
  if (near.size === 0) return [];
  return net.routes
    .map((route) => {
      let distM = Infinity;
      for (const dir of route.directions) {
        for (const s of dir.segs) distM = Math.min(distM, near.get(Math.abs(s)) ?? Infinity);
      }
      return { route, distM };
    })
    .filter((r) => r.distM <= withinM)
    .sort((a, b) => a.distM - b.distM);
}

/** Places along a direction, in the order the bus reaches them. */
export function placesAlong<T extends PlanePoint>(
  lines: Float32Array[],
  places: readonly T[],
  withinM: number,
): T[] {
  const hits: { place: T; at: number; along: number }[] = [];
  const boxes = lines.map(boundsOf);
  const all: Box = [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
  for (const place of places) {
    if (!inReach(all, place, withinM)) continue;
    let best = withinM;
    let at = -1;
    let along = 0;
    lines.forEach((l, i) => {
      if (!inReach(boxes[i], place, withinM)) return;
      const hit = nearestOn(l, place);
      if (hit.d < best) [best, at, along] = [hit.d, i, hit.along];
    });
    if (at >= 0) hits.push({ place, at, along });
  }
  return hits.sort((a, b) => a.at - b.at || a.along - b.along).map((h) => h.place);
}

/** A stop stands at most this far from the drawn centre of its road. */
const STOP_M = 32;

const byName = (stops: BusStop[]): BusStop[] => {
  const seen = new Set<string>();
  return stops.filter((s) => !seen.has(s.name) && seen.add(s.name));
};

/** Mapped stops beside a direction in driving order, one per name. Unmapped stops are missing. */
export function stopsAlong(net: BusNetwork, lines: Float32Array[]): BusStop[] {
  return byName(placesAlong(lines, net.stops, STOP_M));
}

/** Buses that drive past a stop, by number. */
export function busesAtStop(net: BusNetwork, stop: BusStop): BusRoute[] {
  const passing = new Set(busesNear(net, stop, STOP_M).map((n) => n.route));
  return net.routes.filter((r) => passing.has(r));
}

/** The closest stops, one per name. */
export function stopsNear(net: BusNetwork, p: PlanePoint, withinM: number, max: number): { stop: BusStop; distM: number }[] {
  const all = net.stops
    .map((stop) => ({ stop, distM: Math.hypot(stop.x - p.x, stop.y - p.y) }))
    .filter((s) => s.distM <= withinM)
    .sort((a, b) => a.distM - b.distM);
  const keep = new Set(byName(all.map((s) => s.stop)));
  return all.filter((s) => keep.has(s.stop)).slice(0, max);
}

const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Finds buses by number ("343", "a219") or by either end ("goregaon"). Numbers come first. */
export function searchBuses(net: BusNetwork, query: string): BusRoute[] {
  const q = squash(query);
  if (!q) return [];
  const rank = (r: BusRoute): number => {
    const n = squash(r.number);
    if (n === q) return 0;
    // "219" should also find A-219 and 219LTD.
    if (n.replace(/^[a-z]+/, '').replace(/[a-z]+$/, '') === q) return 1;
    if (n.startsWith(q)) return 2;
    if (q.length > 1 && r.directions.some((d) => squash(d.from).includes(q) || squash(d.to).includes(q))) return 3;
    return -1;
  };
  return net.routes
    .map((r) => ({ r, k: rank(r) }))
    .filter((x) => x.k >= 0)
    .sort((a, b) => a.k - b.k)
    .map((x) => x.r);
}

/** Finds stops by name. Names that start with the text come first; places over 600 m apart are listed separately. */
export function searchStops(net: BusNetwork, query: string): BusStop[] {
  const q = squash(query);
  if (q.length < 3) return [];
  const found: BusStop[] = [];
  for (const s of net.stops) {
    if (!squash(s.name).includes(q)) continue;
    if (!found.some((o) => o.name === s.name && Math.hypot(o.x - s.x, o.y - s.y) < 600)) found.push(s);
  }
  const starts = (s: BusStop): number => (squash(s.name).startsWith(q) ? 0 : 1);
  return found.sort((a, b) => starts(a) - starts(b));
}
