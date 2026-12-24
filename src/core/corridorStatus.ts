import { siteUrl } from './platform';
export type CorridorTag = 'smooth' | 'delayed' | 'block';

export interface CorridorNote {
  lineId: string;
  tag: CorridorTag;
  updatedAt: number;
}

const STORAGE_KEY = 'stn-corridor-notes';
export const CORRIDOR_NOTE_TTL_MS = 60 * 60_000;

/**
 * Lightweight Vercel serverless endpoint for anonymous community corridor tags (45-min TTL).
 * All requests fail silently so the app stays 100% offline-first.
 */
export const CORRIDOR_API_URL: string | null = siteUrl('/api/corridor');

let localCache: Record<string, CorridorNote> | null = null;

function readAll(): Record<string, CorridorNote> {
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
    localCache = parsed as Record<string, CorridorNote>;
    return localCache;
  } catch {
    localCache = {};
    return localCache;
  }
}

function writeAll(map: Record<string, CorridorNote>): void {
  localCache = map;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors.
  }
}

function isValidTag(value: unknown): value is CorridorTag {
  return value === 'smooth' || value === 'delayed' || value === 'block';
}

export function getCorridorNote(lineId: string, now = Date.now()): CorridorNote | null {
  const all = readAll();
  const note = all[lineId];
  if (!note) return null;
  if (
    !isValidTag(note.tag) ||
    typeof note.updatedAt !== 'number' ||
    !Number.isFinite(note.updatedAt) ||
    now - note.updatedAt > CORRIDOR_NOTE_TTL_MS
  ) {
    delete all[lineId];
    writeAll(all);
    return null;
  }
  return note;
}

export function setCorridorNote(lineId: string, tag: CorridorTag | null, now = Date.now()): void {
  const all = readAll();
  if (tag === null) {
    delete all[lineId];
  } else {
    all[lineId] = { lineId, tag, updatedAt: now };
    if (CORRIDOR_API_URL && typeof fetch === 'function') {
      void fetch(CORRIDOR_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lineId, tag, updatedAt: now }),
      }).catch(() => {});
    }
  }
  writeAll(all);
}

export interface CommunityReport {
  tag: CorridorTag;
  count: number;
  updatedAt: number;
}

const SYNC_THROTTLE_MS = 60_000;
let lastSyncAt = 0;
let communityCache: Record<string, CommunityReport> = {};

/**
 * Fetches anonymous community corridor reports from `/api/corridor` (throttled to 1 req/min).
 * Fails silently offline so the app never stalls or throws.
 */
export async function syncCommunityCorridorReports(now = Date.now()): Promise<Record<string, CommunityReport>> {
  if (!CORRIDOR_API_URL || typeof fetch !== 'function') return communityCache;
  if (lastSyncAt > 0 && now - lastSyncAt < SYNC_THROTTLE_MS) return communityCache;
  lastSyncAt = now;
  try {
    const res = await fetch(CORRIDOR_API_URL, { headers: { Accept: 'application/json' } });
    if (!res.ok) return communityCache;
    const data = (await res.json()) as { reports?: unknown };
    if (!data || typeof data !== 'object' || !data.reports || typeof data.reports !== 'object') {
      return communityCache;
    }
    const next: Record<string, CommunityReport> = {};
    for (const [lineId, raw] of Object.entries(data.reports as Record<string, unknown>)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as { tag?: unknown; count?: unknown; updatedAt?: unknown };
      if (
        isValidTag(r.tag) &&
        typeof r.count === 'number' &&
        Number.isFinite(r.count) &&
        r.count > 0 &&
        typeof r.updatedAt === 'number' &&
        Number.isFinite(r.updatedAt) &&
        now - r.updatedAt <= CORRIDOR_NOTE_TTL_MS
      ) {
        next[lineId] = { tag: r.tag, count: Math.round(r.count), updatedAt: r.updatedAt };
      }
    }
    communityCache = next;
  } catch {
    // Stay 100% offline-first on network failures.
  }
  return communityCache;
}

export function getCommunityCorridorReport(lineId: string, now = Date.now()): CommunityReport | null {
  const report = Object.prototype.hasOwnProperty.call(communityCache, lineId) ? communityCache[lineId] : null;
  if (!report) return null;
  if (now - report.updatedAt > CORRIDOR_NOTE_TTL_MS) {
    delete communityCache[lineId];
    return null;
  }
  return report;
}

export function resetCommunityCacheForTest(): void {
  lastSyncAt = 0;
  communityCache = {};
  localCache = null;
}

export function corridorTagLabel(tag: CorridorTag): string {
  switch (tag) {
    case 'smooth':
      return 'Smooth';
    case 'delayed':
      return 'Delay ~10m';
    case 'block':
      return 'Block';
  }
}

export function formatNoteAge(updatedAt: number, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - updatedAt) / 60_000));
  if (min < 1) return 'just now';
  const left = Math.max(1, Math.ceil((CORRIDOR_NOTE_TTL_MS - (now - updatedAt)) / 60_000));
  return `${min}m ago · clears in ${left}m`;
}
