type CrowdLevel = 'light' | 'packed' | 'crowded';

interface CrowdEntry {
  level: CrowdLevel;
  count: number;
  updatedAt: number;
}

interface ReqLike {
  method?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const TTL_MS = 30 * 60_000;
const TTL_SEC = Math.round(TTL_MS / 1000);
const KV_HASH_KEY = 'stn:station:crowd';
const ALLOWED_LEVELS = new Set<CrowdLevel>(['light', 'packed', 'crowded']);
const SAFE_ID_RE = /^[a-z0-9_]{2,40}$/;

const memoryCrowd = new Map<string, CrowdEntry>();

function getKvCreds(): { url: string; token: string } | null {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const env = proc?.env;
  if (!env) return null;
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function kvCmd(creds: { url: string; token: string }, command: (string | number)[]): Promise<unknown> {
  const res = await fetch(creds.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) throw new Error(`KV error ${res.status}`);
  const data = (await res.json()) as { result?: unknown };
  return data.result;
}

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
    now - r.updatedAt <= TTL_MS
  );
}

export default async function handler(req: ReqLike, res: ResLike): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  const creds = getKvCreds();

  if (req.method === 'GET') {
    const stations: Record<string, CrowdEntry> = {};
    if (creds) {
      try {
        const raw = await kvCmd(creds, ['HGETALL', KV_HASH_KEY]);
        if (Array.isArray(raw)) {
          for (let i = 0; i + 1 < raw.length; i += 2) {
            const id = String(raw[i]);
            if (!SAFE_ID_RE.test(id)) continue;
            try {
              const parsed = JSON.parse(String(raw[i + 1])) as unknown;
              if (isValidEntry(parsed, now)) stations[id] = parsed;
            } catch {
              // Skip invalid entry.
            }
          }
        }
        res.status(200).json({ updatedAt: now, ttlMs: TTL_MS, persistent: true, stations });
        return;
      } catch {
        // Fall through to memory store.
      }
    }
    for (const [id, entry] of memoryCrowd) {
      if (now - entry.updatedAt <= TTL_MS) stations[id] = entry;
      else memoryCrowd.delete(id);
    }
    res.status(200).json({ updatedAt: now, ttlMs: TTL_MS, persistent: false, stations });
    return;
  }

  if (req.method === 'POST') {
    const raw =
      typeof req.body === 'string'
        ? (() => {
            try {
              return JSON.parse(req.body) as unknown;
            } catch {
              return null;
            }
          })()
        : req.body;
    if (!raw || typeof raw !== 'object') {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }
    const { stationId, level } = raw as { stationId?: unknown; level?: unknown };
    if (typeof stationId !== 'string' || !SAFE_ID_RE.test(stationId)) {
      res.status(400).json({ error: 'Invalid stationId' });
      return;
    }
    if (typeof level !== 'string' || !ALLOWED_LEVELS.has(level as CrowdLevel)) {
      res.status(400).json({ error: 'Invalid crowd level' });
      return;
    }

    if (creds) {
      try {
        const prevRaw = await kvCmd(creds, ['HGET', KV_HASH_KEY, stationId]);
        let existing: CrowdEntry | null = null;
        if (typeof prevRaw === 'string') {
          try {
            const parsed = JSON.parse(prevRaw) as unknown;
            if (isValidEntry(parsed, now)) existing = parsed;
          } catch {
            existing = null;
          }
        }
        const next: CrowdEntry =
          existing && existing.level === level
            ? { level: level as CrowdLevel, count: existing.count + 1, updatedAt: now }
            : { level: level as CrowdLevel, count: 1, updatedAt: now };
        await kvCmd(creds, ['HSET', KV_HASH_KEY, stationId, JSON.stringify(next)]);
        await kvCmd(creds, ['EXPIRE', KV_HASH_KEY, TTL_SEC]);
        res.status(200).json({ ok: true, stationId, entry: next });
        return;
      } catch {
        // Fall through to memory store.
      }
    }

    const existing = memoryCrowd.get(stationId);
    const next: CrowdEntry =
      existing && existing.level === level && now - existing.updatedAt <= TTL_MS
        ? { level: level as CrowdLevel, count: existing.count + 1, updatedAt: now }
        : { level: level as CrowdLevel, count: 1, updatedAt: now };
    memoryCrowd.set(stationId, next);
    res.status(200).json({ ok: true, stationId, entry: next });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
