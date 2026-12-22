import { hav, xy } from './geo';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from './networkIndex';

export type RideMode = 'local' | 'metro';

export interface LocateOptions {
  includeUpcoming?: boolean;
  includeSuspended?: boolean;
  /** When set, routing and nearby search stay on that network. */
  rideMode?: RideMode;
}

export interface LocateContext {
  currentLine?: string | null;
  lockedLine?: string | null;
}

export interface NearbyItem {
  stationId: string;
  distM: number;
}

export interface LocateResult {
  state: 'at' | 'between' | 'off';
  line: string | null;
  stationId?: string;
  fromId?: string;
  toId?: string;
  t: number;
  distM: number;
  nearby: NearbyItem[];
  ambiguousLine: string | null;
  est?: boolean;
}

interface LineCandidate {
  line: IndexedLine;
  segDist: number;
  fromId: string;
  toId: string;
  t: number;
  stId: string;
  stDist: number;
  bonus: number;
  score: number;
}

function stationHasEnabledLine(
  idx: NetworkIndex,
  stationId: string,
  opts?: LocateOptions,
): boolean {
  const lineIds = idx.byStation.get(stationId);
  if (!lineIds || lineIds.length === 0) return false;
  return lineIds.some((lid) => {
    const line = idx.lineMap.get(lid);
    return line !== undefined && isLineEnabled(line, opts);
  });
}

/**
 * Returns the nearest stations served by at least one enabled line, sorted ascending by distance.
 */
export function nearestStations(
  idx: NetworkIndex,
  lat: number,
  lng: number,
  limit = 6,
  opts?: LocateOptions,
): NearbyItem[] {
  const items: NearbyItem[] = [];
  for (const station of idx.data.stations) {
    if (!stationHasEnabledLine(idx, station.id, opts)) continue;
    items.push({
      stationId: station.id,
      distM: hav(lat, lng, station.lat, station.lng),
    });
  }
  items.sort((a, b) => a.distM - b.distM);
  return items.slice(0, Math.max(0, limit));
}

function evaluateLine(
  idx: NetworkIndex,
  line: IndexedLine,
  lat: number,
  lng: number,
  px: number,
  py: number,
  activeLineId: string | null,
  activeFamily: string | null,
): LineCandidate | null {
  if (line.stations.length < 2) return null;

  let bestSegDist = Infinity;
  let bestFromId = line.stations[0];
  let bestToId = line.stations[1];
  let bestT = 0;

  for (let i = 0; i < line.stations.length - 1; i++) {
    const aId = line.stations[i];
    const bId = line.stations[i + 1];
    const a = idx.sxy.get(aId);
    const b = idx.sxy.get(bId);
    if (!a || !b) continue;

    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2)) : 0;
    const projX = a[0] + t * dx;
    const projY = a[1] + t * dy;
    const dist = Math.hypot(px - projX, py - projY);

    if (dist < bestSegDist) {
      bestSegDist = dist;
      bestFromId = aId;
      bestToId = bId;
      bestT = t;
    }
  }

  let bestStId = line.stations[0];
  let bestStDist = Infinity;
  for (const sid of line.stations) {
    const st = idx.stationMap.get(sid);
    if (!st) continue;
    const d = hav(lat, lng, st.lat, st.lng);
    if (d < bestStDist) {
      bestStDist = d;
      bestStId = sid;
    }
  }

  let bonus = 0;
  if (line.id === activeLineId) {
    bonus = 160;
  } else if (activeFamily !== null && line.family === activeFamily) {
    bonus = 120;
  }

  return {
    line,
    segDist: bestSegDist,
    fromId: bestFromId,
    toId: bestToId,
    t: bestT,
    stId: bestStId,
    stDist: bestStDist,
    bonus,
    score: bestSegDist - bonus,
  };
}

/** Closest enabled track to a point, with the station pair it runs between. */
export function nearestCorridor(
  idx: NetworkIndex,
  lat: number,
  lng: number,
  opts?: LocateOptions,
): { lineId: string; distM: number; fromId: string; toId: string } | null {
  const [px, py] = xy(lat, lng);
  let best: LineCandidate | null = null;
  for (const line of idx.lineMap.values()) {
    if (!isLineEnabled(line, opts)) continue;
    const c = evaluateLine(idx, line, lat, lng, px, py, null, null);
    if (c && (!best || c.segDist < best.segDist)) best = c;
  }
  return best && { lineId: best.line.id, distM: best.segDist, fromId: best.fromId, toId: best.toId };
}

/**
 * Snaps a GPS coordinate onto the Mumbai transit network (`at`, `between`, or `off`)
 * using corridor projection, sticky hysteresis, and cross-family ambiguity detection.
 */
export function locate(
  idx: NetworkIndex,
  lat: number,
  lng: number,
  acc: number | null,
  ctx?: LocateContext,
  opts?: LocateOptions,
): LocateResult {
  const clampedAcc = acc ?? 0;
  const atR = Math.max(220, Math.min(clampedAcc, 320));
  const corridorR = Math.max(320, Math.min(clampedAcc, 600));
  const nearby = nearestStations(idx, lat, lng, 6, opts);

  const activeLineId = ctx?.lockedLine || ctx?.currentLine || null;
  const activeLine = activeLineId ? idx.lineMap.get(activeLineId) : undefined;
  const activeFamily =
    activeLine && isLineEnabled(activeLine, opts) ? activeLine.family : null;

  const [px, py] = xy(lat, lng);
  const candidates: LineCandidate[] = [];

  for (const line of idx.lineMap.values()) {
    if (!isLineEnabled(line, opts)) continue;
    const candidate = evaluateLine(idx, line, lat, lng, px, py, activeLineId, activeFamily);
    if (candidate) {
      candidates.push(candidate);
    }
  }

  const eligible = candidates.filter((c) => c.score <= corridorR);
  if (eligible.length === 0) {
    return {
      state: 'off',
      line: null,
      t: 0,
      distM: nearby[0]?.distM ?? Infinity,
      nearby,
      ambiguousLine: null,
    };
  }

  eligible.sort((a, b) => a.score - b.score || a.segDist - b.segDist);
  const win = eligible[0];

  const competitors = candidates
    .filter((c) => {
      if (c.line.family === win.line.family) return false;
      const withinScore = c.segDist <= win.score + 150 || c.score <= win.score + 150;
      const hysteresisKept = win.bonus > 0 && c.segDist <= win.segDist + 150;
      return withinScore || hysteresisKept;
    })
    .sort((a, b) => a.score - b.score || a.segDist - b.segDist);

  const ambiguousLine = competitors[0]?.line.id ?? null;

  const fromXY = idx.sxy.get(win.fromId);
  const toXY = idx.sxy.get(win.toId);
  const segLen =
    fromXY && toXY ? Math.hypot(toXY[0] - fromXY[0], toXY[1] - fromXY[1]) : 0;
  const fromAlong = win.t * segLen;
  const toAlong = (1 - win.t) * segLen;
  const alongToNearest =
    win.stId === win.fromId ? fromAlong : win.stId === win.toId ? toAlong : Infinity;
  // A radial "at" bubble of 220–320 m kept the previous station lit well after the train
  // had left. Call it "at" only on the platform: within 80 m, or within 160 m along the track.
  const atStation = win.stDist <= 80 || (win.stDist <= atR && alongToNearest <= 160);

  if (atStation) {
    return {
      state: 'at',
      line: win.line.id,
      stationId: win.stId,
      t: 0,
      distM: win.stDist,
      nearby,
      ambiguousLine,
    };
  }

  return {
    state: 'between',
    line: win.line.id,
    fromId: win.fromId,
    toId: win.toId,
    t: win.t,
    distM: win.segDist,
    nearby,
    ambiguousLine,
  };
}
