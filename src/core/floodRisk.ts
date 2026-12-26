/**
 * Rain-based waterlogging watch for the city's known low spots.
 *
 * This is our own estimate from Open-Meteo rainfall, not a BMC or railway alert. It knows nothing
 * about tides, pumps or what the road looks like, so every message says "risk", never "flooded".
 */
export type FloodLevel = 'none' | 'watch' | 'high';

export interface FloodSpot {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Stations a rider would use here. */
  stationIds: string[];
}

export interface FloodReading {
  spot: FloodSpot;
  level: FloodLevel;
  /** Rain over the last 3 hours, in mm. */
  past3hMm: number;
  /** Wettest of the next 3 hours, in mm. */
  nextHourMm: number;
}

export interface FloodReport {
  readings: FloodReading[];
  fetchedAt: number;
}

export const FLOOD_SPOTS: readonly FloodSpot[] = [
  { id: 'dadar', name: 'Dadar', lat: 19.0174, lng: 72.843, stationIds: ['r_dadar', 'm3_dadar'] },
  { id: 'kurla', name: 'Kurla', lat: 19.0653, lng: 72.8794, stationIds: ['r_kurla'] },
  { id: 'sion', name: 'Sion', lat: 19.0465, lng: 72.8633, stationIds: ['r_sion'] },
  { id: 'andheri-subway', name: 'Andheri Subway', lat: 19.1154, lng: 72.8465, stationIds: ['r_andheri', 'm1_andheri'] },
  { id: 'milan-subway', name: 'Milan Subway', lat: 19.0905, lng: 72.8432, stationIds: ['r_santacruz', 'r_vileparle'] },
];

const TTL_MS = 10 * 60_000;
const RETRY_MS = 60_000;
const TIMEOUT_MS = 6_000;
/** Older than this and the report says nothing about now. */
export const FLOOD_STALE_MS = 60 * 60_000;

let report: FloodReport | null = null;
let pending: Promise<FloodReport | null> | null = null;
let failedAt = 0;

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** IMD calls 15.6 mm in an hour heavy rain. Low spots fill sooner when the ground is already wet. */
export function floodLevel(past3hMm: number, nextHourMm: number): FloodLevel {
  if (past3hMm >= 40 || nextHourMm >= 20 || (past3hMm >= 20 && nextHourMm >= 10)) return 'high';
  if (past3hMm >= 15 || nextHourMm >= 10) return 'watch';
  return 'none';
}

/** Turns the weather service's reply (one entry per spot, in order) into readings. */
export function readFloodResponse(data: unknown, now: number): FloodReport | null {
  if (!Array.isArray(data) || data.length !== FLOOD_SPOTS.length) return null;
  const readings: FloodReading[] = [];
  for (const [i, spot] of FLOOD_SPOTS.entries()) {
    const hours = (data[i] as { hourly?: { precipitation?: unknown } } | null)?.hourly?.precipitation;
    if (!Array.isArray(hours) || hours.length < 6) return null;
    const past3hMm = Math.round(hours.slice(0, 3).reduce<number>((sum, v) => sum + num(v), 0) * 10) / 10;
    const nextHourMm = Math.max(...hours.slice(3, 6).map(num));
    readings.push({ spot, level: floodLevel(past3hMm, nextHourMm), past3hMm, nextHourMm });
  }
  return { readings, fetchedAt: now };
}

export function getFloodReport(now: number = Date.now()): FloodReport | null {
  return report && now - report.fetchedAt < FLOOD_STALE_MS ? report : null;
}

/** Checks all five spots in one request. Silent offline; answers from memory for ten minutes. */
export function syncFloodReport(now: number = Date.now()): Promise<FloodReport | null> {
  if (report && now - report.fetchedAt < TTL_MS) return Promise.resolve(report);
  if (pending) return pending;
  if (typeof fetch !== 'function' || now - failedAt < RETRY_MS) return Promise.resolve(getFloodReport(now));
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve(getFloodReport(now));
  const list = (key: 'lat' | 'lng'): string => FLOOD_SPOTS.map((s) => s[key]).join(',');
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${list('lat')}&longitude=${list('lng')}` +
    '&hourly=precipitation&past_hours=3&forecast_hours=3&timezone=Asia%2FKolkata';
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  pending = fetch(url, { signal: abort.signal })
    .then(async (res) => (res.ok ? readFloodResponse(await res.json(), now) : null))
    .catch(() => null)
    .then((next) => {
      if (next) report = next;
      else failedAt = now;
      return getFloodReport(now);
    })
    .finally(() => {
      clearTimeout(timer);
      pending = null;
    });
  return pending;
}

/** The reading for a station next to a low spot, only when there is a risk to mention. */
export function floodAtStation(stationId: string, now: number = Date.now()): FloodReading | null {
  const hit = getFloodReport(now)?.readings.find((r) => r.spot.stationIds.includes(stationId));
  return hit && hit.level !== 'none' ? hit : null;
}

const listNames = (names: string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** One line for the home screen: "Waterlogging risk: Sion and Kurla". Null when all spots are fine. */
export function floodHeadline(r: FloodReport | null): { level: FloodLevel; text: string } | null {
  if (!r) return null;
  const high = r.readings.filter((x) => x.level === 'high');
  const at = high.length > 0 ? high : r.readings.filter((x) => x.level === 'watch');
  if (at.length === 0) return null;
  return {
    level: high.length > 0 ? 'high' : 'watch',
    text: `${high.length > 0 ? 'High waterlogging risk' : 'Waterlogging risk'}: ${listNames(at.map((x) => x.spot.name))}`,
  };
}

/** Test hook. */
export function setFloodReportForTest(next: FloodReport | null): void {
  report = next;
  pending = null;
  failedAt = 0;
}
