/**
 * Lazy-loaded offline-first exact Mumbai Suburban Rail timetable (3,255 real trains,
 * 895 Fast, 255 AC Local, real 5-digit EMU numbers, Mon–Sun calendars).
 *
 * Source: TracksideTransport / reclaim.city (ODbL 1.0), valid 2026-11-28 to 2027-05-31.
 * Precached automatically by Workbox (`**\/*.json`) for 100% offline use.
 */
import type { DepartureItem, DepartureService, MissedAndNextResult } from './timetable';
import { formatClock12 } from './time';

interface RawRailTimetable {
  asOf: string;
  validUntil: string;
  source: string;
  lines: string[];
  stations: string[];
  headsigns: string[];
  /** [trainNo, lineIdx, headsignIdx, dayMask(Mon=bit0..Sun=bit6), flags(fast=1,ac=2), dir, flatStops] */
  trips: Array<[string, number, number, number, number, 1 | -1, number[]]>;
}

interface StopEvent {
  depMin: number;
  trainNo: string;
  lineId: string;
  headsign: string;
  dayMask: number;
  fast: boolean;
  ac: boolean;
  dir: 1 | -1;
}

const MINUTE_MS = 60_000;
const ROLLOVER_HOUR = 3;
const RETRY_COOLDOWN_MS = 30_000;

const LINE_ALIAS = new Map<string, string>([
  ['CRK', 'CR'],
  ['CRX', 'CR'],
  ['HRW', 'HR'],
  ['THR2', 'THR'],
]);

let rawCache: RawRailTimetable | null = null;
let indexCache: Map<string, StopEvent[]> | null = null;
let loadPromise: Promise<boolean> | null = null;
let lastFailAt = 0;

function buildIndex(raw: RawRailTimetable): Map<string, StopEvent[]> {
  const byKey = new Map<string, StopEvent[]>();
  for (const [trainNo, lineIdx, hsIdx, dayMask, flags, dir, flat] of raw.trips) {
    const lineId = raw.lines[lineIdx];
    const headsign = raw.headsigns[hsIdx] ?? '';
    if (!lineId) continue;
    const fast = (flags & 1) !== 0;
    const ac = (flags & 2) !== 0;
    let dep = 0;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const sid = raw.stations[flat[i]];
      dep = i === 0 ? flat[i + 1] : dep + flat[i + 1];
      if (!sid) continue;
      const key = `${lineId}:${sid}:${dir}`;
      let list = byKey.get(key);
      if (!list) {
        list = [];
        byKey.set(key, list);
      }
      list.push({ depMin: dep, trainNo, lineId, headsign, dayMask, fast, ac, dir });
    }
  }
  for (const list of byKey.values()) {
    list.sort((a, b) => a.depMin - b.depMin);
  }
  return byKey;
}

/** Loads `public/rail-timetable.json` once lazily. Safe offline and in tests. */
export function loadRailTimetable(): Promise<boolean> {
  if (indexCache) return Promise.resolve(true);
  if (loadPromise) return loadPromise;
  if (lastFailAt > 0 && Date.now() - lastFailAt < RETRY_COOLDOWN_MS) {
    return Promise.resolve(false);
  }
  if (typeof fetch !== 'function') return Promise.resolve(false);
  const base =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
    '/';
  const url = `${base.endsWith('/') ? base : `${base}/`}rail-timetable.json`;
  loadPromise = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        lastFailAt = Date.now();
        return false;
      }
      const json = (await res.json()) as RawRailTimetable;
      if (!json || !Array.isArray(json.trips) || !Array.isArray(json.stations)) {
        lastFailAt = Date.now();
        return false;
      }
      rawCache = json;
      indexCache = buildIndex(json);
      lastFailAt = 0;
      return true;
    })
    .catch(() => {
      lastFailAt = Date.now();
      return false;
    })
    .finally(() => {
      loadPromise = null;
    });
  return loadPromise;
}

export function isRailTimetableLoaded(): boolean {
  return indexCache !== null;
}

export function getRailTimetableMeta(): { asOf: string; validUntil: string; source: string } | null {
  return rawCache
    ? { asOf: rawCache.asOf, validUntil: rawCache.validUntil, source: rawCache.source }
    : null;
}

/** Exposes loaded raw GTFS table for active-train map interpolation (read-only). */
export function getRawRailTimetable(): RawRailTimetable | null {
  return rawCache;
}

/** Test hook to inject or clear a synthetic GTFS payload. */
export function setRailTimetableForTest(data: RawRailTimetable | null): void {
  rawCache = data;
  indexCache = data ? buildIndex(data) : null;
  loadPromise = null;
  lastFailAt = 0;
}

/** Mon=bit0 .. Sun=bit6 matching GTFS calendar.txt */
function jsDowToBit(jsDow: number): number {
  return jsDow === 0 ? 6 : jsDow - 1;
}

/**
 * Returns exact minute-by-minute missed/next Mumbai Local departures from the bundled
 * TracksideTransport GTFS dataset when loaded; returns `null` otherwise so callers
 * cleanly fall back to the headway model.
 */
export function exactMissedAndNext(
  stationId: string,
  lineId: string,
  dir: 1 | -1,
  now?: Date | number,
  serviceFilter?: DepartureService,
): MissedAndNextResult | null {
  if (!indexCache) return null;
  const canonicalLine = LINE_ALIAS.get(lineId) ?? lineId;
  const events = indexCache.get(`${canonicalLine}:${stationId}:${dir}`);
  if (!events || events.length === 0) return null;

  const nowDate = now instanceof Date ? now : new Date(now ?? Date.now());
  const nowMs = nowDate.getTime();
  const serviceDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  if (nowDate.getHours() < ROLLOVER_HOUR) {
    serviceDate.setDate(serviceDate.getDate() - 1);
  }
  const midnightMs = serviceDate.getTime();
  const dayBit = 1 << jsDowToBit(serviceDate.getDay());
  const nowMin = (nowMs - midnightMs) / MINUTE_MS;

  const filtered = events.filter((ev) => {
    if ((ev.dayMask & dayBit) === 0) return false;
    if (serviceFilter === 'fast' && !ev.fast) return false;
    if (serviceFilter === 'slow' && ev.fast) return false;
    return true;
  });

  if (filtered.length === 0) {
    return null;
  }

  let nextIdx = -1;
  for (let i = 0; i < filtered.length; i++) {
    if (filtered[i].depMin >= nowMin) {
      nextIdx = i;
      break;
    }
  }

  const toItem = (ev: StopEvent, hw: number): DepartureItem => {
    const ms = midnightMs + ev.depMin * MINUTE_MS;
    return {
      departsAtMs: ms,
      clock: formatClock12(ms),
      etaMin: Math.round((ms - nowMs) / MINUTE_MS),
      service: ev.fast ? 'fast' : 'slow',
      towards: ev.headsign,
      headwayMin: hw,
      source: 'gtfs',
      trainNo: ev.trainNo,
      isAc: ev.ac,
    };
  };

  if (nextIdx === -1) {
    const last = filtered[filtered.length - 1];
    const lastItem = toItem(last, 0);
    return {
      status: 'ended',
      missed: lastItem,
      next: null,
      following: null,
      upcoming: [],
      headwayMin: 0,
      note: `Last local (${lastItem.clock} #${last.trainNo}) departed.`,
    };
  }

  const slice = filtered.slice(nextIdx, nextIdx + 5);
  const hw =
    slice.length >= 2 ? Math.max(1, Math.round(slice[1].depMin - slice[0].depMin)) : 0;
  const upcoming = slice.map((ev) => toItem(ev, hw));
  const missed = nextIdx > 0 ? toItem(filtered[nextIdx - 1], hw) : null;
  const next = upcoming[0] ?? null;

  return {
    status: nextIdx === 0 && upcoming[0].etaMin > 30 ? 'not_started' : 'live',
    missed,
    next,
    following: upcoming[1] ?? null,
    upcoming,
    headwayMin: hw,
    note: rawCache
      ? `Timetable ${rawCache.asOf} (${rawCache.source})`
      : 'Official public timetable',
  };
}
