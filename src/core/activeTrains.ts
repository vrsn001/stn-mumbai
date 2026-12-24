/**
 * Computes currently-running SCHEDULED Local & Metro trains across Mumbai so the
 * Map feels genuinely alive on Day 1 with 0 other users — honestly styled as
 * `scheduled` (distinct from bright crowd-pinged `live` rider beacons).
 *
 * - Local (WR, CR, HR, THR, UR): exact 3,255-train GTFS interpolation.
 * - Metro (L1, L2A, L2B, L3, L7, L9, NM1): clockwork headway interpolation from
 *   verified Dec 2026 official schedules (zero trains on suspended MONO / upcoming L4).
 */
import type { NetworkIndex } from './networkIndex';
import { getRawRailTimetable } from './railTimetable';

export interface ActiveTrainDot {
  id: string;
  lineId: string;
  color: string;
  x: number;
  y: number;
  deg: number;
  kind: 'rail' | 'metro';
  fast: boolean;
  ac: boolean;
  label: string;
}

const MINUTE_MS = 60_000;
const ROLLOVER_HOUR = 3;

const tripBoundsCache = new WeakMap<object, Float64Array>();

/** Pre-indexes `[startMin, endMin]` per GTFS trip so inactive trips skip in O(1). */
function getTripBounds(raw: NonNullable<ReturnType<typeof getRawRailTimetable>>): Float64Array {
  const cached = tripBoundsCache.get(raw);
  if (cached) return cached;
  const bounds = new Float64Array(raw.trips.length * 2);
  for (let ti = 0; ti < raw.trips.length; ti++) {
    const flat = raw.trips[ti][6];
    if (flat.length < 4) {
      bounds[ti * 2] = Infinity;
      bounds[ti * 2 + 1] = -Infinity;
      continue;
    }
    const startMin = flat[1];
    let endMin = startMin;
    for (let i = 2; i + 1 < flat.length; i += 2) {
      endMin += flat[i + 1];
    }
    bounds[ti * 2] = startMin;
    bounds[ti * 2 + 1] = endMin;
  }
  tripBoundsCache.set(raw, bounds);
  return bounds;
}

interface MetroScheduleSpec {
  firstMin: number;
  lastMin: number;
  tripMin: number;
  peakMin: number;
  offPeakMin: number;
  sunMin: number;
}

const METRO_SPECS: Record<string, MetroScheduleSpec> = {
  L1: { firstMin: 5 * 60 + 30, lastMin: 23 * 60 + 25, tripMin: 21, peakMin: 4, offPeakMin: 6, sunMin: 7 },
  L2A: { firstMin: 6 * 60, lastMin: 22 * 60 + 35, tripMin: 40, peakMin: 6, offPeakMin: 9, sunMin: 10 },
  L2B: { firstMin: 6 * 60, lastMin: 22 * 60 + 15, tripMin: 15, peakMin: 9, offPeakMin: 10, sunMin: 10 },
  L3: { firstMin: 5 * 60 + 55, lastMin: 22 * 60 + 30, tripMin: 54, peakMin: 5, offPeakMin: 7, sunMin: 9 },
  L7: { firstMin: 6 * 60, lastMin: 22 * 60 + 38, tripMin: 32, peakMin: 6, offPeakMin: 9, sunMin: 10 },
  L9: { firstMin: 5 * 60 + 50, lastMin: 22 * 60 + 30, tripMin: 12, peakMin: 6, offPeakMin: 9, sunMin: 10 },
  NM1: { firstMin: 6 * 60, lastMin: 21 * 60 + 45, tripMin: 22, peakMin: 10, offPeakMin: 15, sunMin: 15 },
};

function jsDowToBit(jsDow: number): number {
  return jsDow === 0 ? 6 : jsDow - 1;
}

function isPeakMin(min: number, jsDow: number): boolean {
  if (jsDow === 0) return false;
  return (min >= 8 * 60 && min <= 11 * 60) || (min >= 17 * 60 && min <= 21 * 60);
}

/** Samples schematic (mx, my) + heading angle along a line's `cumDist` at fraction `frac` (0..1). */
function sampleLineFrac(
  idx: NetworkIndex,
  lineId: string,
  frac: number,
  forward: boolean,
): { x: number; y: number; deg: number } | null {
  const line = idx.lineMap.get(lineId);
  if (!line || line.stations.length < 2) return null;
  const f = Math.max(0, Math.min(1, forward ? frac : 1 - frac));
  const total = line.cumDist[line.cumDist.length - 1] ?? 0;
  const target = f * total;
  let seg = 0;
  for (let i = 0; i < line.cumDist.length - 1; i++) {
    if (line.cumDist[i + 1] >= target) {
      seg = i;
      break;
    }
  }
  const a = idx.stationMap.get(line.stations[seg]);
  const b = idx.stationMap.get(line.stations[seg + 1]);
  if (!a || !b) return null;
  const d0 = line.cumDist[seg] ?? 0;
  const d1 = line.cumDist[seg + 1] ?? d0 + 1;
  const t = d1 > d0 ? (target - d0) / (d1 - d0) : 0;
  const x = a.mx + (b.mx - a.mx) * t;
  const y = a.my + (b.my - a.my) * t;
  const dx = forward ? b.mx - a.mx : a.mx - b.mx;
  const dy = forward ? b.my - a.my : a.my - b.my;
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return { x, y, deg };
}

/**
 * Returns currently-moving scheduled Local (GTFS) + Metro (official headway) train dots.
 * Pure, fast (~1ms), 100% offline-first.
 */
export function getActiveScheduledTrains(
  idx: NetworkIndex,
  now?: Date | number,
  enabledLineIds?: Set<string>,
  maxTotal = 110,
): ActiveTrainDot[] {
  const nowDate = now instanceof Date ? now : new Date(now ?? Date.now());
  const nowMs = nowDate.getTime();
  const serviceDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  if (nowDate.getHours() < ROLLOVER_HOUR) {
    serviceDate.setDate(serviceDate.getDate() - 1);
  }
  const nowMin = (nowMs - serviceDate.getTime()) / MINUTE_MS;
  const jsDow = serviceDate.getDay();
  const dayBit = 1 << jsDowToBit(jsDow);

  const out: ActiveTrainDot[] = [];

  // 1) Exact GTFS Suburban Rail trains
  const raw = getRawRailTimetable();
  if (raw) {
    const bounds = getTripBounds(raw);
    for (let ti = 0; ti < raw.trips.length; ti++) {
      const startMin = bounds[ti * 2];
      const endMin = bounds[ti * 2 + 1];
      if (nowMin < startMin || nowMin > endMin) continue;
      const [trainNo, lineIdx, hsIdx, dayMask, flags, , flat] = raw.trips[ti];
      if ((dayMask & dayBit) === 0) continue;
      const lineId = raw.lines[lineIdx];
      if (!lineId || (enabledLineIds && !enabledLineIds.has(lineId))) continue;

      // Walk delta times to find current segment without allocating arrays
      let prevMin = startMin;
      let prevSid = raw.stations[flat[0]];
      for (let i = 2; i + 1 < flat.length; i += 2) {
        const curMin = prevMin + flat[i + 1];
        const curSid = raw.stations[flat[i]];
        if (nowMin >= prevMin && nowMin <= curMin) {
          const a = idx.stationMap.get(prevSid);
          const b = idx.stationMap.get(curSid);
          const line = idx.lineMap.get(lineId);
          if (a && b && line && line.status === 'live') {
            const span = Math.max(0.01, curMin - prevMin);
            const t = Math.max(0, Math.min(1, (nowMin - prevMin) / span));
            const fast = (flags & 1) !== 0;
            const ac = (flags & 2) !== 0;
            const hs = raw.headsigns[hsIdx] ?? '';
            out.push({
              id: `r:${trainNo}`,
              lineId,
              color: line.color,
              x: a.mx + (b.mx - a.mx) * t,
              y: a.my + (b.my - a.my) * t,
              deg: (Math.atan2(b.my - a.my, b.mx - a.mx) * 180) / Math.PI,
              kind: 'rail',
              fast,
              ac,
              label: `${line.code} #${trainNo}${ac ? ' AC' : ''}${fast ? ' Fast' : ''} → ${hs} (sched.)`,
            });
          }
          break;
        }
        prevMin = curMin;
        prevSid = curSid;
      }
      if (out.length >= maxTotal) break;
    }
  }

  // 2) Clockwork Metro trains (official headways; never on suspended MONO / upcoming L4)
  for (const [lineId, spec] of Object.entries(METRO_SPECS)) {
    if (enabledLineIds && !enabledLineIds.has(lineId)) continue;
    const line = idx.lineMap.get(lineId);
    if (!line || line.status === 'suspended' || line.status === 'upcoming') continue;
    if (nowMin < spec.firstMin || nowMin > spec.lastMin + spec.tripMin) continue;

    const hw = jsDow === 0 ? spec.sunMin : isPeakMin(nowMin, jsDow) ? spec.peakMin : spec.offPeakMin;
    // Both directions (forward = true, reverse = false) staggered cleanly by half a headway
    for (const forward of [true, false]) {
      const phaseOffset = forward ? 0 : hw * 0.5;
      const elapsed = nowMin - spec.firstMin - phaseOffset;
      if (elapsed < 0) continue;
      const firstInTransit = Math.max(0, Math.floor((elapsed - spec.tripMin) / hw) + 1);
      const lastInTransit = Math.floor(elapsed / hw);
      const terminusId = forward ? line.stations[line.stations.length - 1] : line.stations[0];
      const towards = idx.stationMap.get(terminusId)?.name ?? '';

      for (let k = firstInTransit; k <= lastInTransit; k++) {
        const dep = spec.firstMin + phaseOffset + k * hw;
        if (dep > spec.lastMin) continue;
        const frac = (nowMin - dep) / spec.tripMin;
        if (frac < 0 || frac > 1) continue;
        const pt = sampleLineFrac(idx, lineId, frac, forward);
        if (!pt) continue;
        out.push({
          id: `m:${lineId}:${forward ? 1 : -1}:${k}`,
          lineId,
          color: line.color,
          x: pt.x,
          y: pt.y,
          deg: pt.deg,
          kind: 'metro',
          fast: false,
          ac: true,
          label: `${line.code} → ${towards} (sched.)`,
        });
      }
    }
  }

  return out;
}
