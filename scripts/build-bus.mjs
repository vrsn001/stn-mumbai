/**
 * Builds public/bus.json from an OpenStreetMap (ODbL) extract.
 *
 *   node scripts/build-bus.mjs <overpass.json>
 *
 * Overpass query for the input:
 *   [out:json][timeout:90];
 *   relation["type"="route"]["route"="bus"]["network"~"BEST"](18.85,72.75,19.50,73.25)->.r;
 *   .r out body; way(r.r); out geom qt;
 *   node["highway"="bus_stop"](18.85,72.75,19.50,73.25); out;
 *
 * Output: `segs` are road pieces (encoded polylines, 5 decimals) shared by all routes. A route
 * direction is [from, to, [signed 1-based segment numbers]], negative meaning driven backwards.
 * `stops` are [name, encoded positions] for the named stops that stand on a BEST road.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const input = process.argv[2];
if (!input) throw new Error('Usage: node scripts/build-bus.mjs <overpass.json>');
const osm = JSON.parse(readFileSync(input, 'utf8'));
const TOLERANCE_M = 6;

const metres = ([aLat, aLng], [bLat, bLng]) =>
  Math.hypot((bLng - aLng) * Math.cos((19.1 * Math.PI) / 180), bLat - aLat) * 111_320;

function simplify(pts) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const kx = Math.cos((19.1 * Math.PI) / 180) * 111_320;
  const ky = 111_320;
  const [bx, by] = [(b[1] - a[1]) * kx, (b[0] - a[0]) * ky];
  const len2 = bx * bx + by * by;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const [px, py] = [(pts[i][1] - a[1]) * kx, (pts[i][0] - a[0]) * ky];
    const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const dist = Math.hypot(px - t * bx, py - t * by);
    if (dist > worst) [worst, at] = [dist, i];
  }
  if (worst <= TOLERANCE_M) return [a, b];
  return [...simplify(pts.slice(0, at + 1)).slice(0, -1), ...simplify(pts.slice(at))];
}

function encode(pts) {
  let out = '';
  let prev = [0, 0];
  for (const p of pts) {
    const cur = p.map((v) => Math.round(v * 1e5));
    for (let i = 0; i < 2; i += 1) {
      const d = cur[i] - prev[i];
      let v = d < 0 ? ~(d << 1) : d << 1;
      while (v >= 0x20) {
        out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
        v >>= 5;
      }
      out += String.fromCharCode(v + 63);
    }
    prev = cur;
  }
  return out;
}

const ways = new Map();
for (const e of osm.elements) {
  if (e.type === 'way') ways.set(e.id, e.geometry.map((p) => [p.lat, p.lon]));
}
const wayPts = (s) => {
  const pts = ways.get(Math.abs(s));
  return s < 0 ? [...pts].reverse() : pts;
};

// 1. Each direction as signed way ids in driving order.
const trips = [];
for (const rel of osm.elements) {
  if (rel.type !== 'relation') continue;
  const ids = rel.members
    .filter((m) => m.type === 'way' && !/^(platform|stop)/.test(m.role) && ways.has(m.ref))
    .map((m) => m.ref);
  const number = String(rel.tags?.ref ?? '').trim().replace(/-+$/, '');
  if (!number || ids.length === 0) continue;
  let end = null;
  const seq = ids.map((id, i) => {
    const w = ways.get(id);
    const [a, b] = [w[0], w[w.length - 1]];
    let flip;
    if (end) flip = metres(end, b) < metres(end, a);
    else {
      const next = ids[i + 1] ? ways.get(ids[i + 1]) : null;
      const toNext = (p) => (next ? Math.min(metres(p, next[0]), metres(p, next[next.length - 1])) : 0);
      flip = toNext(a) < toNext(b);
    }
    end = flip ? a : b;
    return flip ? -id : id;
  });
  trips.push({ number, from: rel.tags.from ?? '', to: rel.tags.to ?? '', seq });
}

// 2. Join ways that every route drives one after the other, so routes list far fewer pieces.
const succ = new Map();
const follow = (a, b) => (succ.get(a) ?? succ.set(a, new Set()).get(a)).add(b);
for (const { seq } of trips) {
  seq.forEach((s, i) => {
    follow(s, seq[i + 1] ?? null);
    follow(-s, i > 0 ? -seq[i - 1] : null);
  });
}
const only = (s) => (succ.get(s)?.size === 1 ? [...succ.get(s)][0] : null);
const joined = (a) => {
  const b = only(a);
  if (b === null || Math.abs(a) === Math.abs(b) || only(-b) !== -a) return null;
  const pa = wayPts(a);
  return metres(pa[pa.length - 1], wayPts(b)[0]) < 1 ? b : null;
};
const segOf = new Map();
const segs = [];
const used = new Set(trips.flatMap((t) => t.seq.map(Math.abs)));
for (const id of used) {
  if (segOf.has(id)) continue;
  let head = id;
  for (const seen = new Set([id]); ; ) {
    const back = joined(-head);
    if (back === null || seen.has(Math.abs(back))) break;
    head = -back;
    seen.add(Math.abs(head));
  }
  const chain = [];
  for (let cur = head; cur !== null && !segOf.has(Math.abs(cur)); cur = joined(cur)) {
    segOf.set(Math.abs(cur), { n: segs.length + 1, sign: Math.sign(cur), first: cur === head });
    chain.push(cur);
  }
  const pts = chain.flatMap((s, i) => (i ? wayPts(s).slice(1) : wayPts(s)));
  segs.push({ code: encode(simplify(pts)), size: chain.length });
}

// 3. Group directions under their bus number.
const routes = new Map();
for (const t of trips) {
  const list = [];
  for (const s of t.seq) {
    const seg = segOf.get(Math.abs(s));
    const signed = seg.n * seg.sign * Math.sign(s);
    if (list[list.length - 1] !== signed) list.push(signed);
  }
  if (!routes.has(t.number)) routes.set(t.number, []);
  const dirs = routes.get(t.number);
  const dup = dirs.some((d) => d[0] === t.from && d[1] === t.to && d[2].join() === list.join());
  if (!dup) dirs.push([t.from, t.to, list]);
}
// 4. Named stops beside a BEST road. Stops signed for another city's buses are left out.
const STOP_M = 25;
const CELL = 0.002;
const cells = new Map();
for (const id of used) {
  const w = ways.get(id);
  for (let i = 1; i < w.length; i += 1) {
    const [a, b] = [w[i - 1], w[i]];
    for (let y = Math.floor((Math.min(a[0], b[0]) - 3e-4) / CELL); y <= Math.floor((Math.max(a[0], b[0]) + 3e-4) / CELL); y += 1) {
      for (let x = Math.floor((Math.min(a[1], b[1]) - 3e-4) / CELL); x <= Math.floor((Math.max(a[1], b[1]) + 3e-4) / CELL); x += 1) {
        const key = `${y},${x}`;
        (cells.get(key) ?? cells.set(key, []).get(key)).push([a, b]);
      }
    }
  }
}
const toRoad = (p) => {
  const kx = Math.cos((19.1 * Math.PI) / 180) * 111_320;
  const ky = 111_320;
  let best = Infinity;
  for (const [a, b] of cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []) {
    const [bx, by, px, py] = [(b[1] - a[1]) * kx, (b[0] - a[0]) * ky, (p[1] - a[1]) * kx, (p[0] - a[0]) * ky];
    const len2 = bx * bx + by * by;
    const t = len2 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    best = Math.min(best, Math.hypot(px - t * bx, py - t * by));
  }
  return best;
};
const stopsByName = new Map();
for (const e of osm.elements) {
  if (e.type !== 'node' || e.tags?.highway !== 'bus_stop') continue;
  const run = `${e.tags.operator ?? ''} ${e.tags.network ?? ''}`.trim();
  if (run && !/best|brihan/i.test(run)) continue;
  const name = (e.tags['name:en'] ?? e.tags.name ?? '').replace(/\s+/g, ' ').trim();
  const at = [e.lat, e.lon];
  if (!name || /^(best\s*)?bus\s*(stop|stand)$/i.test(name) || toRoad(at) > STOP_M) continue;
  const same = stopsByName.get(name) ?? stopsByName.set(name, []).get(name);
  if (!same.some((o) => metres(o, at) < 10)) same.push(at);
}

const byNumber = new Intl.Collator('en', { numeric: true });
const out = {
  asOf: osm.osm3s.timestamp_osm_base.slice(0, 10),
  segs: segs.map((s) => s.code),
  routes: [...routes].sort((a, b) => byNumber.compare(a[0], b[0])),
  stops: [...stopsByName].map(([name, at]) => [name, encode(at)]).sort((a, b) => byNumber.compare(a[0], b[0])),
};
writeFileSync(new URL('../public/bus.json', import.meta.url), JSON.stringify(out));
console.log(`${out.routes.length} buses, ${trips.length} directions, ${segs.length} road pieces, ${[...stopsByName.values()].flat().length} stops, data ${out.asOf}`);
