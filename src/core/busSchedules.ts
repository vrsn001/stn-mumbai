/**
 * Lazy-loaded offline-first bus schedule & headway summary for BEST, TMT, NMMT,
 * KDMT, and VVMT routes.
 *
 * Source: BLRTransit / croyla/mumbai-gtfs (MIT-0), valid 2026-11-20 to 2027-05-19.
 * Precached automatically by Workbox (`**\/*.json`) for offline use.
 */

export interface BusSchedule {
  first: string;
  last: string;
  peakMin: number;
  offPeakMin: number;
  trips: number;
}

/** Tuple: [first, last, peakMin, offPeakMin, trips] */
export type BusScheduleTuple = [string, string, number, number, number];

export interface RawBusSchedulesFile {
  asOf: string;
  validUntil: string;
  source: string;
  agencies: string[];
  routes: Record<string, Record<string, BusScheduleTuple>>;
}

let indexCache: Map<string, Map<string, BusSchedule>> | null = null;
let loadPromise: Promise<boolean> | null = null;

function isValidPayload(value: unknown): value is RawBusSchedulesFile {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<RawBusSchedulesFile>;
  return Array.isArray(obj.agencies) && typeof obj.routes === 'object' && obj.routes !== null;
}

function buildIndex(raw: RawBusSchedulesFile): Map<string, Map<string, BusSchedule>> {
  const byAgency = new Map<string, Map<string, BusSchedule>>();
  for (const [agency, routeMap] of Object.entries(raw.routes)) {
    if (!routeMap || typeof routeMap !== 'object') continue;
    const normAgency = agency.trim().toUpperCase();
    let target = byAgency.get(normAgency);
    if (!target) {
      target = new Map<string, BusSchedule>();
      byAgency.set(normAgency, target);
    }
    for (const [routeNo, tuple] of Object.entries(routeMap)) {
      if (!Array.isArray(tuple) || tuple.length < 5) continue;
      target.set(routeNo.trim().toUpperCase(), {
        first: tuple[0],
        last: tuple[1],
        peakMin: tuple[2],
        offPeakMin: tuple[3],
        trips: tuple[4],
      });
    }
  }
  return byAgency;
}

/** Loads `public/bus-schedules.json` once lazily. Safe offline and in tests. */
export function loadBusSchedules(): Promise<boolean> {
  if (indexCache) return Promise.resolve(true);
  if (loadPromise) return loadPromise;
  if (typeof fetch !== 'function') return Promise.resolve(false);
  const base =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
    '/';
  const url = `${base.endsWith('/') ? base : `${base}/`}bus-schedules.json`;
  loadPromise = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        loadPromise = null;
        return false;
      }
      const json: unknown = await res.json();
      if (!isValidPayload(json)) {
        loadPromise = null;
        return false;
      }
      indexCache = buildIndex(json);
      return true;
    })
    .catch(() => {
      loadPromise = null;
      return false;
    });
  return loadPromise;
}

export function isBusSchedulesLoaded(): boolean {
  return indexCache !== null;
}

/** Looks up a bus route schedule & headway by route number and agency (defaults to BEST). */
export function getBusSchedule(routeNo: string, agency = 'BEST'): BusSchedule | null {
  if (!indexCache) return null;
  const agencyMap = indexCache.get(agency.trim().toUpperCase());
  if (!agencyMap) return null;
  return agencyMap.get(routeNo.trim().toUpperCase()) ?? null;
}

/** Returns route counts per agency when loaded, or an empty object otherwise. */
export function getBusAgencyCounts(): Record<string, number> {
  if (!indexCache) return {};
  const counts: Record<string, number> = {};
  for (const [agency, routeMap] of indexCache) {
    counts[agency] = routeMap.size;
  }
  return counts;
}

/** Test hook to inject or clear a bus schedules payload. */
export function setBusSchedulesForTest(data: RawBusSchedulesFile | null): void {
  indexCache = data ? buildIndex(data) : null;
  loadPromise = null;
}
