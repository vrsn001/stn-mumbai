type CorridorTag = 'smooth' | 'delayed' | 'block';

interface CorridorReport {
  tag: CorridorTag;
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

const TTL_MS = 45 * 60_000;
const TTL_SEC = Math.round(TTL_MS / 1000);
const KV_HASH_KEY = 'stn:corridor:reports';
const ALLOWED_TAGS = new Set<CorridorTag>(['smooth', 'delayed', 'block']);
const ALLOWED_LINES = new Set([
  'WR', 'CR', 'CRK', 'CRX', 'HR', 'HRW', 'THR', 'THR2', 'UR',
  'L1', 'L2A', 'L2B', 'L3', 'L4', 'L7', 'L9', 'NM1', 'MONO',
]);

// Ephemeral fallback when Redis/KV env vars are not configured yet.
const memoryReports = new Map<string, CorridorReport>();

function getKvCreds(): { url: string; token: string } | null {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const env = proc?.env;
  if (!env) return null;
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function kvCommand(creds: { url: string; token: string }, command: (string | number)[]): Promise<unknown> {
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

function isValidReport(raw: unknown, now: number): raw is CorridorReport {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as { tag?: unknown; count?: unknown; updatedAt?: unknown };
  return (
    typeof r.tag === 'string' &&
    ALLOWED_TAGS.has(r.tag as CorridorTag) &&
    typeof r.count === 'number' &&
    Number.isFinite(r.count) &&
    r.count > 0 &&
    typeof r.updatedAt === 'number' &&
    Number.isFinite(r.updatedAt) &&
    now - r.updatedAt <= TTL_MS
  );
}

function pruneMemory(now: number): void {
  for (const [key, val] of memoryReports) {
    if (now - val.updatedAt > TTL_MS) memoryReports.delete(key);
  }
}

async function readAllReports(now: number): Promise<Record<string, CorridorReport>> {
  const creds = getKvCreds();
  if (creds) {
    try {
      const raw = await kvCommand(creds, ['HGETALL', KV_HASH_KEY]);
      const out: Record<string, CorridorReport> = {};
      if (Array.isArray(raw)) {
        for (let i = 0; i + 1 < raw.length; i += 2) {
          const lineId = String(raw[i]);
          if (!ALLOWED_LINES.has(lineId)) continue;
          try {
            const parsed = JSON.parse(String(raw[i + 1])) as unknown;
            if (isValidReport(parsed, now)) out[lineId] = parsed;
          } catch {
            // Skip malformed entry.
          }
        }
      }
      return out;
    } catch {
      // Fall back to memory store on transient KV outage.
    }
  }
  pruneMemory(now);
  const out: Record<string, CorridorReport> = {};
  for (const [lineId, entry] of memoryReports) out[lineId] = entry;
  return out;
}

async function writeReport(lineId: string, tag: CorridorTag, now: number): Promise<CorridorReport> {
  const creds = getKvCreds();
  if (creds) {
    try {
      const prevRaw = await kvCommand(creds, ['HGET', KV_HASH_KEY, lineId]);
      let existing: CorridorReport | null = null;
      if (typeof prevRaw === 'string') {
        try {
          const parsed = JSON.parse(prevRaw) as unknown;
          if (isValidReport(parsed, now)) existing = parsed;
        } catch {
          existing = null;
        }
      }
      const next: CorridorReport =
        existing && existing.tag === tag
          ? { tag, count: existing.count + 1, updatedAt: now }
          : { tag, count: 1, updatedAt: now };
      await kvCommand(creds, ['HSET', KV_HASH_KEY, lineId, JSON.stringify(next)]);
      await kvCommand(creds, ['EXPIRE', KV_HASH_KEY, TTL_SEC]);
      return next;
    } catch {
      // Fall through to in-memory store.
    }
  }
  pruneMemory(now);
  const existing = memoryReports.get(lineId);
  const next: CorridorReport =
    existing && existing.tag === tag
      ? { tag, count: existing.count + 1, updatedAt: now }
      : { tag, count: 1, updatedAt: now };
  memoryReports.set(lineId, next);
  return next;
}

/**
 * Anonymous community corridor status endpoint (45-min TTL, zero PII/cookies).
 * Automatically upgrades to global persistence when UPSTASH_REDIS_REST_URL +
 * UPSTASH_REDIS_REST_TOKEN (or Vercel KV equivalents) are set in env.
 */
export default async function handler(req: ReqLike, res: ResLike): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();

  if (req.method === 'GET') {
    const reports = await readAllReports(now);
    res.status(200).json({ updatedAt: now, ttlMs: TTL_MS, persistent: Boolean(getKvCreds()), reports });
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

    const { lineId, tag } = raw as { lineId?: unknown; tag?: unknown };
    if (typeof lineId !== 'string' || !ALLOWED_LINES.has(lineId)) {
      res.status(400).json({ error: 'Unknown lineId' });
      return;
    }
    if (typeof tag !== 'string' || !ALLOWED_TAGS.has(tag as CorridorTag)) {
      res.status(400).json({ error: 'Invalid tag' });
      return;
    }

    const report = await writeReport(lineId, tag as CorridorTag, now);
    res.status(200).json({ ok: true, lineId, report });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
