import { siteUrl } from './platform';
export type CrowdLevel = 'light' | 'packed' | 'crowded';

export interface CrowdEntry {
  level: CrowdLevel;
  count: number;
  updatedAt: number;
}

const STORAGE_KEY = 'stn-station-crowd';
export const CROWD_TTL_MS = 30 * 60_000;
export const STATION_CROWD_API_URL: string | null = siteUrl('/api/station-crowd');

const ALLOWED_LEVELS = new Set<CrowdLevel>(['light', 'packed', 'crowded']);
const SYNC_THROTTLE_MS = 60_000;

let lastSyncAt = 0;
let communityCache: Record<string, CrowdEntry> = {};
let localCache: Record<string, CrowdEntry> | null = null;

function isValidEntry(raw: unknown, now: number): raw is CrowdEntry {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as { level?: unknown; count?: unknown; updatedAt?: unknown };
  return (
    typeof r.level === 'string' &&
    ALLOWED_LEVELS.has(r.level as CrowdLevel) &&
    typeof r.count === 'number' &&
    Number.isFinite(r.count) &&
    r.count > 0 &&
    typeof r.updatedAt === 'number' &&
    Number.isFinite(r.updatedAt) &&
    now - r.updatedAt <= CROWD_TTL_MS
  );
}

function readLocal(): Record<string, CrowdEntry> {
  if (localCache !== null) return localCache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localCache = {};
      return localCache;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      localCache = {};
      return localCache;
    }
    localCache = parsed as Record<string, CrowdEntry>;
    return localCache;
  } catch {
    localCache = {};
    return localCache;
  }
}

function writeLocal(map: Record<string, CrowdEntry>): void {
  localCache = map;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors.
  }
}

/**
 * Fetches live anonymous crowd reports from `/api/station-crowd` (throttled to 1 req/min).
 * Fails silently offline so the Station Sheet opens instantaneously.
 */
export async function syncStationCrowd(now = Date.now()): Promise<Record<string, CrowdEntry>> {
  if (!STATION_CROWD_API_URL || typeof fetch !== 'function') return communityCache;
  if (lastSyncAt > 0 && now - lastSyncAt < SYNC_THROTTLE_MS) return communityCache;
  lastSyncAt = now;
  try {
    const res = await fetch(STATION_CROWD_API_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) return communityCache;
    const data = (await res.json()) as { stations?: unknown };
    if (!data || typeof data !== 'object' || !data.stations || typeof data.stations !== 'object') {
      return communityCache;
    }
    const next: Record<string, CrowdEntry> = {};
    for (const [stationId, raw] of Object.entries(data.stations as Record<string, unknown>)) {
      if (isValidEntry(raw, now)) {
        next[stationId] = {
          level: raw.level,
          count: Math.round(raw.count),
          updatedAt: raw.updatedAt,
        };
      }
    }
    communityCache = next;
  } catch {
    // Stay offline-first on network failures.
  }
  return communityCache;
}

/**
 * Returns the freshest valid crowd entry (community cache or local report) for a station.
 */
export function getStationCrowd(stationId: string, now = Date.now()): CrowdEntry | null {
  const remote = Object.prototype.hasOwnProperty.call(communityCache, stationId)
    ? communityCache[stationId]
    : null;
  if (remote && isValidEntry(remote, now)) return remote;
  if (remote) delete communityCache[stationId];

  const localMap = readLocal();
  const local = Object.prototype.hasOwnProperty.call(localMap, stationId)
    ? localMap[stationId]
    : null;
  if (!local) return null;
  if (!isValidEntry(local, now)) {
    delete localMap[stationId];
    writeLocal(localMap);
    return null;
  }
  return local;
}

/**
 * Records a user's crowd report optimistically and syncs it to `/api/station-crowd`.
 */
export function reportStationCrowd(
  stationId: string,
  level: CrowdLevel,
  now = Date.now(),
  onSynced?: (entry: CrowdEntry) => void,
): CrowdEntry {
  const prev = getStationCrowd(stationId, now);
  const optimistic: CrowdEntry =
    prev && prev.level === level
      ? { level, count: prev.count + 1, updatedAt: now }
      : { level, count: 1, updatedAt: now };

  const localMap = readLocal();
  localMap[stationId] = optimistic;
  writeLocal(localMap);
  communityCache[stationId] = optimistic;

  if (STATION_CROWD_API_URL && typeof fetch === 'function') {
    void fetch(STATION_CROWD_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stationId, level }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { entry?: unknown };
        if (data && isValidEntry(data.entry, Date.now())) {
          const synced: CrowdEntry = {
            level: data.entry.level,
            count: Math.round(data.entry.count),
            updatedAt: data.entry.updatedAt,
          };
          communityCache[stationId] = synced;
          const cur = readLocal();
          cur[stationId] = synced;
          writeLocal(cur);
          onSynced?.(synced);
        }
      })
      .catch(() => {
        // Keep optimistic local report offline.
      });
  }

  return optimistic;
}

export function crowdLabel(level: CrowdLevel): string {
  switch (level) {
    case 'light':
      return 'Light';
    case 'packed':
      return 'Packed';
    case 'crowded':
      return 'Crowded';
  }
}

export function formatCrowdAge(updatedAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  return min < 1 ? 'just now' : `${min}m ago`;
}

export function resetStationCrowdCacheForTest(): void {
  lastSyncAt = 0;
  communityCache = {};
  localCache = null;
}
