import { siteUrl } from './platform';

export type PingMode = 'rail' | 'metro' | 'bus';
export type PingService = 'fast' | 'slow' | 'metro' | 'bus';

export interface VehiclePing {
  mode: PingMode;
  refId: string;
  dir: -1 | 1;
  service?: PingService;
  stationId?: string;
  stopName?: string;
  delayMin?: number;
  updatedAt: number;
}

export interface VehiclePingInput {
  mode: PingMode;
  refId: string;
  dir?: -1 | 1;
  service?: PingService;
  stationId?: string;
  stopName?: string;
  delayMin?: number;
}

const STORAGE_KEY = 'stn-vehicle-pings';
export const PING_TTL_MS = 15 * 60_000;
export const VEHICLE_PINGS_API_URL: string | null = siteUrl('/api/vehicle-pings');

const SYNC_THROTTLE_MS = 30_000;
const MAX_PINGS_PER_KEY = 40;
const ALLOWED_MODES = new Set<PingMode>(['rail', 'metro', 'bus']);
const ALLOWED_SERVICES = new Set<PingService>(['fast', 'slow', 'metro', 'bus']);
const REF_ID_RE = /^[A-Za-z0-9_-]{1,20}$/;
const STATION_ID_RE = /^[a-z0-9_]{2,40}$/;
const SAFE_KEY_RE = /^(rail|metro|bus):[A-Za-z0-9_-]{1,20}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]+/g;

const lastSyncByKey = new Map<string, number>();
const remoteCache = new Map<string, VehiclePing[]>();
let localCache: Record<string, VehiclePing[]> | null = null;

function cacheKey(mode: PingMode, refId: string): string {
  return `${mode}:${refId}`;
}

function sanitizeStopName(raw: string): string {
  return raw.replace(CONTROL_CHAR_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

function isValidKey(mode: string, refId: string): mode is PingMode {
  return ALLOWED_MODES.has(mode as PingMode) && REF_ID_RE.test(refId);
}

function isValidPing(raw: unknown, now: number): raw is VehiclePing {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as {
    mode?: unknown;
    refId?: unknown;
    dir?: unknown;
    service?: unknown;
    stationId?: unknown;
    stopName?: unknown;
    delayMin?: unknown;
    updatedAt?: unknown;
  };
  if (typeof r.mode !== 'string' || !ALLOWED_MODES.has(r.mode as PingMode)) return false;
  if (typeof r.refId !== 'string' || !REF_ID_RE.test(r.refId)) return false;
  if (r.dir !== -1 && r.dir !== 1) return false;
  if (r.service !== undefined && (typeof r.service !== 'string' || !ALLOWED_SERVICES.has(r.service as PingService))) {
    return false;
  }
  if (r.stationId !== undefined && (typeof r.stationId !== 'string' || !STATION_ID_RE.test(r.stationId))) {
    return false;
  }
  if (r.stopName !== undefined && (typeof r.stopName !== 'string' || r.stopName.length > 60)) {
    return false;
  }
  if (
    r.delayMin !== undefined &&
    (typeof r.delayMin !== 'number' || !Number.isFinite(r.delayMin) || r.delayMin < -5 || r.delayMin > 120)
  ) {
    return false;
  }
  if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt) || now - r.updatedAt > PING_TTL_MS) {
    return false;
  }
  return true;
}

function normalizePing(raw: VehiclePing): VehiclePing {
  const ping: VehiclePing = {
    mode: raw.mode,
    refId: raw.refId,
    dir: raw.dir,
    updatedAt: raw.updatedAt,
  };
  if (raw.service !== undefined) ping.service = raw.service;
  if (raw.stationId !== undefined) ping.stationId = raw.stationId;
  if (raw.stopName !== undefined) {
    const cleaned = sanitizeStopName(raw.stopName);
    if (cleaned) ping.stopName = cleaned;
  }
  if (raw.delayMin !== undefined) {
    ping.delayMin = Math.max(-5, Math.min(120, raw.delayMin));
  }
  return ping;
}

function pingFingerprint(p: VehiclePing): string {
  return [
    p.mode,
    p.refId,
    p.dir,
    p.service ?? '',
    p.stationId ?? '',
    p.stopName ?? '',
    p.delayMin ?? '',
    p.updatedAt,
  ].join('|');
}

function mergeAndSort(lists: VehiclePing[][], now: number): VehiclePing[] {
  const seen = new Set<string>();
  const out: VehiclePing[] = [];
  for (const list of lists) {
    for (const item of list) {
      if (!isValidPing(item, now)) continue;
      const fp = pingFingerprint(item);
      if (seen.has(fp)) continue;
      seen.add(fp);
      out.push(normalizePing(item));
    }
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out.slice(0, MAX_PINGS_PER_KEY);
}

function readLocal(): Record<string, VehiclePing[]> {
  if (localCache !== null) return localCache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      localCache = {};
      return localCache;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      localStorage.removeItem(STORAGE_KEY);
      return {};
    }
    const clean: Record<string, VehiclePing[]> = {};
    let dirty = false;
    for (const [k, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!SAFE_KEY_RE.test(k) || !Array.isArray(val)) {
        dirty = true;
        continue;
      }
      clean[k] = val as VehiclePing[];
    }
    if (dirty) writeLocal(clean);
    else localCache = clean;
    return clean;
  } catch {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
    return {};
  }
}

function writeLocal(map: Record<string, VehiclePing[]>): void {
  localCache = map;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors.
  }
}

/**
 * Fetches live anonymous vehicle pings for a corridor/route from `/api/vehicle-pings`
 * (throttled to 1 req / 30s per `mode:refId`). Fails silently offline.
 */
export async function syncVehiclePings(
  mode: PingMode,
  refId: string,
  now = Date.now(),
): Promise<VehiclePing[]> {
  if (!isValidKey(mode, refId)) return [];
  const key = cacheKey(mode, refId);
  if (!VEHICLE_PINGS_API_URL || typeof fetch !== 'function') {
    return getLivePings(mode, refId, undefined, now);
  }
  const prevSync = lastSyncByKey.get(key) ?? 0;
  if (prevSync > 0 && now - prevSync < SYNC_THROTTLE_MS) {
    return getLivePings(mode, refId, undefined, now);
  }
  lastSyncByKey.set(key, now);

  try {
    const url = `${VEHICLE_PINGS_API_URL}?mode=${encodeURIComponent(mode)}&refId=${encodeURIComponent(refId)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return getLivePings(mode, refId, undefined, now);
    const data = (await res.json()) as { pings?: unknown };
    if (!data || typeof data !== 'object' || !Array.isArray(data.pings)) {
      return getLivePings(mode, refId, undefined, now);
    }
    const valid = mergeAndSort(
      [
        data.pings.filter(
          (item): item is VehiclePing =>
            isValidPing(item, now) && item.mode === mode && item.refId === refId,
        ),
      ],
      now,
    );
    if (valid.length === 0) remoteCache.delete(key);
    else remoteCache.set(key, valid);
  } catch {
    // Stay offline-first on network failures.
  }
  return getLivePings(mode, refId, undefined, now);
}

/**
 * Returns valid, newest-first vehicle pings for a corridor/route, optionally filtered by direction.
 * Automatically purges expired or malformed entries from cache and localStorage.
 */
export function getLivePings(
  mode: PingMode,
  refId: string,
  dir?: -1 | 1,
  now = Date.now(),
): VehiclePing[] {
  if (!isValidKey(mode, refId)) return [];
  const key = cacheKey(mode, refId);

  const rawRemote = remoteCache.get(key) ?? [];
  const validRemote = rawRemote.filter(
    (p) => isValidPing(p, now) && p.mode === mode && p.refId === refId,
  );
  if (validRemote.length !== rawRemote.length) {
    if (validRemote.length === 0) remoteCache.delete(key);
    else remoteCache.set(key, validRemote);
  }

  const localMap = readLocal();
  const hasLocal = Object.prototype.hasOwnProperty.call(localMap, key);
  const rawLocal = hasLocal ? localMap[key] : [];
  const validLocal = rawLocal.filter(
    (p) => isValidPing(p, now) && p.mode === mode && p.refId === refId,
  );
  if (hasLocal && validLocal.length !== rawLocal.length) {
    if (validLocal.length === 0) delete localMap[key];
    else localMap[key] = validLocal;
    writeLocal(localMap);
  }

  const merged = mergeAndSort([validRemote, validLocal], now);
  if (dir === -1 || dir === 1) {
    return merged.filter((p) => p.dir === dir);
  }
  return merged;
}

/**
 * Records a crowd vehicle ping optimistically in localStorage/cache and syncs it to `/api/vehicle-pings`.
 * Fails silently offline so the UI never blocks or throws.
 */
export function reportVehiclePing(
  input: VehiclePingInput,
  now = Date.now(),
  onSynced?: (ping: VehiclePing) => void,
): VehiclePing {
  const dir: -1 | 1 = input.dir === -1 ? -1 : 1;
  const optimistic: VehiclePing = {
    mode: input.mode,
    refId: input.refId,
    dir,
    updatedAt: now,
  };

  if (input.service !== undefined && ALLOWED_SERVICES.has(input.service)) {
    optimistic.service = input.service;
  }
  if (input.stationId !== undefined && STATION_ID_RE.test(input.stationId)) {
    optimistic.stationId = input.stationId;
  }
  if (input.stopName !== undefined) {
    const cleaned = sanitizeStopName(input.stopName);
    if (cleaned) optimistic.stopName = cleaned;
  }
  if (input.delayMin !== undefined && Number.isFinite(input.delayMin)) {
    optimistic.delayMin = Math.max(-5, Math.min(120, input.delayMin));
  }

  if (!isValidKey(optimistic.mode, optimistic.refId)) {
    return optimistic;
  }

  const key = cacheKey(optimistic.mode, optimistic.refId);
  const localMap = readLocal();
  const prevLocal = Object.prototype.hasOwnProperty.call(localMap, key) ? localMap[key] : [];
  localMap[key] = mergeAndSort([[optimistic], prevLocal], now);
  writeLocal(localMap);

  const prevRemote = remoteCache.get(key) ?? [];
  remoteCache.set(key, mergeAndSort([[optimistic], prevRemote], now));

  if (VEHICLE_PINGS_API_URL && typeof fetch === 'function') {
    const payload: VehiclePingInput = {
      mode: optimistic.mode,
      refId: optimistic.refId,
      dir: optimistic.dir,
    };
    if (optimistic.service !== undefined) payload.service = optimistic.service;
    if (optimistic.stationId !== undefined) payload.stationId = optimistic.stationId;
    if (optimistic.stopName !== undefined) payload.stopName = optimistic.stopName;
    if (optimistic.delayMin !== undefined) payload.delayMin = optimistic.delayMin;

    void fetch(VEHICLE_PINGS_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { ping?: unknown };
        const syncedNow = Date.now();
        if (
          data &&
          isValidPing(data.ping, syncedNow) &&
          data.ping.mode === optimistic.mode &&
          data.ping.refId === optimistic.refId
        ) {
          const synced = normalizePing(data.ping);
          const curRemote = (remoteCache.get(key) ?? []).filter((p) => p !== optimistic && pingFingerprint(p) !== pingFingerprint(optimistic));
          remoteCache.set(key, mergeAndSort([[synced], curRemote], syncedNow));

          const curLocalMap = readLocal();
          const curLocal = (Object.prototype.hasOwnProperty.call(curLocalMap, key) ? curLocalMap[key] : []).filter(
            (p) => pingFingerprint(p) !== pingFingerprint(optimistic),
          );
          curLocalMap[key] = mergeAndSort([[synced], curLocal], syncedNow);
          writeLocal(curLocalMap);
          onSynced?.(synced);
        }
      })
      .catch(() => {
        // Keep optimistic local ping offline.
      });
  }

  return optimistic;
}

export function formatPingAge(updatedAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  return min < 1 ? 'just now' : `${min}m ago`;
}

export function resetLivePingsCacheForTest(): void {
  lastSyncByKey.clear();
  remoteCache.clear();
  localCache = null;
}
