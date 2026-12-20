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
export const CORRIDOR_API_URL: string | null = '/api/corridor';

function readAll(): Record<string, CorridorNote> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, CorridorNote>;
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, CorridorNote>): void {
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
