export interface RecentRouteEntry {
  fromId: string;
  toId: string;
  ts: number;
}

const STORAGE_KEY = 'stn-recent-routes';
const MAX_RECENT = 4;

export function loadRecentRoutes(): RecentRouteEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is RecentRouteEntry =>
          Boolean(e) &&
          typeof e === 'object' &&
          typeof (e as RecentRouteEntry).fromId === 'string' &&
          typeof (e as RecentRouteEntry).toId === 'string' &&
          typeof (e as RecentRouteEntry).ts === 'number',
      )
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentRoute(fromId: string, toId: string, now = Date.now()): RecentRouteEntry[] {
  if (!fromId || !toId || fromId === toId) return loadRecentRoutes();
  const filtered = loadRecentRoutes().filter((e) => !(e.fromId === fromId && e.toId === toId));
  const next = [{ fromId, toId, ts: now }, ...filtered].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  return next;
}
