interface KvCreds {
  url: string;
  token: string;
}

function getKvCreds(): KvCreds | null {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const env = proc?.env;
  if (!env) return null;
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

async function kvCmd(creds: KvCreds, command: (string | number)[]): Promise<unknown> {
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

type PingMode = 'rail' | 'metro' | 'bus';
type PingService = 'fast' | 'slow' | 'metro' | 'bus';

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

interface ReqLike {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
  body?: unknown;
}

interface ResLike {
  status: (code: number) => ResLike;
  json: (payload: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

const TTL_MS = 15 * 60_000;
const EXPIRE_SEC = 1200;
const MAX_PINGS_PER_KEY = 40;
const ALLOWED_MODES = new Set<PingMode>(['rail', 'metro', 'bus']);
const ALLOWED_SERVICES = new Set<PingService>(['fast', 'slow', 'metro', 'bus']);
const REF_ID_RE = /^[A-Za-z0-9_-]{1,20}$/;
const STATION_ID_RE = /^[a-z0-9_]{2,40}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]+/g;

// Ephemeral fallback when Redis/KV env vars are not configured or unreachable.
const memoryPings = new Map<string, VehiclePing[]>();

function kvKey(mode: PingMode, refId: string): string {
  return `stn:pings:${mode}:${refId}`;
}

function sanitizeStopName(raw: string): string {
  return raw.replace(CONTROL_CHAR_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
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
  if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt) || now - r.updatedAt > TTL_MS) {
    return false;
  }
  return true;
}

function readQueryParam(req: ReqLike, name: string): string | null {
  if (req.query && Object.prototype.hasOwnProperty.call(req.query, name)) {
    const val = req.query[name];
    if (typeof val === 'string') return val;
    if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  }
  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get(name);
    } catch {
      return null;
    }
  }
  return null;
}

function getMemoryPings(key: string, now: number): VehiclePing[] {
  const existing = memoryPings.get(key);
  if (!existing) return [];
  const fresh = existing
    .filter((p) => now - p.updatedAt <= TTL_MS)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PINGS_PER_KEY);
  if (fresh.length === 0) memoryPings.delete(key);
  else memoryPings.set(key, fresh);
  return fresh;
}

function addMemoryPing(key: string, ping: VehiclePing, now: number): void {
  const existing = getMemoryPings(key, now);
  const next = [ping, ...existing]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PINGS_PER_KEY);
  memoryPings.set(key, next);
}

/**
 * Clears the in-memory fallback store (for unit tests).
 */
export function clearMemoryPingsForTest(): void {
  memoryPings.clear();
}

/**
 * Zero-PII crowd-powered live vehicle ping endpoint (15-min TTL, Redis Sorted Sets).
 * Automatically upgrades to global persistence when UPSTASH_REDIS_REST_URL +
 * UPSTASH_REDIS_REST_TOKEN (or Vercel KV equivalents) are configured.
 */
export default async function handler(req: ReqLike, res: ResLike): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  const creds = getKvCreds();

  if (req.method === 'GET') {
    const mode = readQueryParam(req, 'mode');
    const refId = readQueryParam(req, 'refId');
    if (typeof mode !== 'string' || !ALLOWED_MODES.has(mode as PingMode)) {
      res.status(400).json({ error: 'Invalid mode' });
      return;
    }
    if (typeof refId !== 'string' || !REF_ID_RE.test(refId)) {
      res.status(400).json({ error: 'Invalid refId' });
      return;
    }

    const key = kvKey(mode as PingMode, refId);
    if (creds) {
      try {
        const raw = await kvCmd(creds, [
          'ZREVRANGEBYSCORE',
          key,
          '+inf',
          now - TTL_MS,
          'LIMIT',
          0,
          MAX_PINGS_PER_KEY,
        ]);
        const pings: VehiclePing[] = [];
        if (Array.isArray(raw)) {
          for (const item of raw) {
            try {
              const parsed = JSON.parse(String(item)) as unknown;
              if (isValidPing(parsed, now) && parsed.mode === mode && parsed.refId === refId) {
                pings.push(parsed);
              }
            } catch {
              // Skip malformed entry.
            }
          }
        }
        pings.sort((a, b) => b.updatedAt - a.updatedAt);
        res.status(200).json({
          updatedAt: now,
          ttlMs: TTL_MS,
          persistent: true,
          pings: pings.slice(0, MAX_PINGS_PER_KEY),
        });
        return;
      } catch {
        // Fall through to memory store.
      }
    }

    const pings = getMemoryPings(key, now);
    res.status(200).json({ updatedAt: now, ttlMs: TTL_MS, persistent: false, pings });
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
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      res.status(400).json({ error: 'Invalid JSON body' });
      return;
    }

    const body = raw as {
      mode?: unknown;
      refId?: unknown;
      dir?: unknown;
      service?: unknown;
      stationId?: unknown;
      stopName?: unknown;
      delayMin?: unknown;
    };

    if (typeof body.mode !== 'string' || !ALLOWED_MODES.has(body.mode as PingMode)) {
      res.status(400).json({ error: 'Invalid mode' });
      return;
    }
    if (typeof body.refId !== 'string' || !REF_ID_RE.test(body.refId)) {
      res.status(400).json({ error: 'Invalid refId' });
      return;
    }

    let dir: -1 | 1 = 1;
    if (body.dir !== undefined && body.dir !== null) {
      if (body.dir !== -1 && body.dir !== 1) {
        res.status(400).json({ error: 'Invalid dir' });
        return;
      }
      dir = body.dir;
    }

    const ping: VehiclePing = {
      mode: body.mode as PingMode,
      refId: body.refId,
      dir,
      updatedAt: now,
    };

    if (body.service !== undefined && body.service !== null) {
      if (typeof body.service !== 'string' || !ALLOWED_SERVICES.has(body.service as PingService)) {
        res.status(400).json({ error: 'Invalid service' });
        return;
      }
      ping.service = body.service as PingService;
    }

    if (body.stationId !== undefined && body.stationId !== null) {
      if (typeof body.stationId !== 'string' || !STATION_ID_RE.test(body.stationId)) {
        res.status(400).json({ error: 'Invalid stationId' });
        return;
      }
      ping.stationId = body.stationId;
    }

    if (body.stopName !== undefined && body.stopName !== null) {
      if (typeof body.stopName !== 'string') {
        res.status(400).json({ error: 'Invalid stopName' });
        return;
      }
      const cleaned = sanitizeStopName(body.stopName);
      if (cleaned) ping.stopName = cleaned;
    }

    if (body.delayMin !== undefined && body.delayMin !== null) {
      if (typeof body.delayMin !== 'number' || !Number.isFinite(body.delayMin)) {
        res.status(400).json({ error: 'Invalid delayMin' });
        return;
      }
      ping.delayMin = Math.max(-5, Math.min(120, body.delayMin));
    }

    const key = kvKey(ping.mode, ping.refId);
    if (creds) {
      try {
        await kvCmd(creds, ['ZADD', key, now, JSON.stringify(ping)]);
        await kvCmd(creds, ['ZREMRANGEBYSCORE', key, '-inf', `(${now - TTL_MS}`]);
        await kvCmd(creds, ['ZREMRANGEBYRANK', key, 0, -(MAX_PINGS_PER_KEY + 1)]);
        await kvCmd(creds, ['EXPIRE', key, EXPIRE_SEC]);
        res.status(200).json({ ok: true, ping });
        return;
      } catch {
        // Fall through to memory store.
      }
    }

    addMemoryPing(key, ping, now);
    res.status(200).json({ ok: true, ping });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
