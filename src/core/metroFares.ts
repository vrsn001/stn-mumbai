/**
 * Lazy-loaded offline-first exact official Mumbai Metro station-pair token fares.
 *
 * Source: reclaim.city / MMOPL / MMMOCL / MMRCL / CIDCO (as of 2026-12-07).
 * Precached automatically by Workbox (`**\/*.json`) for 100% offline use.
 */
import type { RideLeg } from './router';

export interface RawMetroFares {
  asOf: string;
  source: string;
  stations: string[];
  fares: number[];
  /** Sorted `"minIdx:maxIdx"` -> index into `fares` (symmetric single-journey INR token fare). */
  pairs: Record<string, number>;
}

const RETRY_COOLDOWN_MS = 30_000;

let rawCache: RawMetroFares | null = null;
let stationIdxCache: Map<string, number> | null = null;
let loadPromise: Promise<boolean> | null = null;
let failedAt = 0;

function buildStationIndex(data: RawMetroFares): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < data.stations.length; i++) {
    map.set(data.stations[i], i);
  }
  return map;
}

/** Loads `public/metro-fares.json` once lazily. Safe offline and in tests. */
export function loadMetroFares(): Promise<boolean> {
  if (rawCache && stationIdxCache) return Promise.resolve(true);
  if (loadPromise) return loadPromise;
  if (failedAt > 0 && Date.now() - failedAt < RETRY_COOLDOWN_MS) {
    return Promise.resolve(false);
  }
  if (typeof fetch !== 'function') return Promise.resolve(false);
  const base =
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL) ||
    '/';
  const url = `${base.endsWith('/') ? base : `${base}/`}metro-fares.json`;
  loadPromise = fetch(url)
    .then(async (res) => {
      if (!res.ok) {
        failedAt = Date.now();
        return false;
      }
      const json = (await res.json()) as RawMetroFares;
      if (
        !json ||
        !Array.isArray(json.stations) ||
        !Array.isArray(json.fares) ||
        !json.pairs ||
        typeof json.pairs !== 'object'
      ) {
        failedAt = Date.now();
        return false;
      }
      rawCache = json;
      stationIdxCache = buildStationIndex(json);
      failedAt = 0;
      return true;
    })
    .catch(() => {
      failedAt = Date.now();
      return false;
    })
    .finally(() => {
      loadPromise = null;
    });
  return loadPromise;
}

export function isMetroFaresLoaded(): boolean {
  return rawCache !== null && stationIdxCache !== null;
}

/** Test hook to inject or clear a synthetic Metro fare payload. */
export function setMetroFaresForTest(data: RawMetroFares | null): void {
  rawCache = data;
  stationIdxCache = data ? buildStationIndex(data) : null;
  loadPromise = null;
  failedAt = 0;
}

/**
 * Returns the exact official single-journey Metro token fare in INR between two
 * station ids (symmetric lookup), or `null` if unloaded or missing.
 */
export function getExactMetroFare(fromId: string, toId: string): number | null {
  if (!rawCache || !stationIdxCache) return null;
  const ia = stationIdxCache.get(fromId);
  const ib = stationIdxCache.get(toId);
  if (ia === undefined || ib === undefined || ia === ib) return null;
  const directKey = ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`;
  const reverseKey = ia < ib ? `${ib}:${ia}` : `${ia}:${ib}`;
  const fareIdx =
    Object.prototype.hasOwnProperty.call(rawCache.pairs, directKey)
      ? rawCache.pairs[directKey]
      : Object.prototype.hasOwnProperty.call(rawCache.pairs, reverseKey)
        ? rawCache.pairs[reverseKey]
        : undefined;
  if (fareIdx === undefined) return null;
  const fare = rawCache.fares[fareIdx];
  return typeof fare === 'number' && Number.isFinite(fare) ? fare : null;
}

/**
 * Sums exact official token fares across consecutive Metro ride legs.
 * Returns `null` if empty, unloaded, or if any leg is missing a verified station pair.
 */
export function getExactMetroTripFare(
  rideLegs: readonly Pick<RideLeg, 'fromId' | 'toId'>[],
): number | null {
  if (!rawCache || !stationIdxCache || rideLegs.length === 0) return null;
  let total = 0;
  for (const leg of rideLegs) {
    const fare = getExactMetroFare(leg.fromId, leg.toId);
    if (fare === null) return null;
    total += fare;
  }
  return total;
}
