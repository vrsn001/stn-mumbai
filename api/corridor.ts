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
const ALLOWED_TAGS = new Set<CorridorTag>(['smooth', 'delayed', 'block']);
const ALLOWED_LINES = new Set([
  'WR', 'CR', 'CRK', 'CRX', 'HR', 'HRW', 'THR', 'THR2', 'UR',
  'L1', 'L2A', 'L2B', 'L3', 'L4', 'L7', 'L9', 'NM1', 'MONO',
]);

// Ephemeral in-memory store for warm serverless instances (swap for Redis/KV for multi-region persistence).
const reports = new Map<string, CorridorReport>();

function prune(now: number): void {
  for (const [key, val] of reports) {
    if (now - val.updatedAt > TTL_MS) reports.delete(key);
  }
}

export default function handler(req: ReqLike, res: ResLike): void {
  res.setHeader('Cache-Control', 'no-store');
  const now = Date.now();
  prune(now);

  if (req.method === 'GET') {
    const out: Record<string, CorridorReport> = {};
    for (const [lineId, entry] of reports) out[lineId] = entry;
    res.status(200).json({ updatedAt: now, ttlMs: TTL_MS, reports: out });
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

    const existing = reports.get(lineId);
    const next: CorridorReport =
      existing && existing.tag === tag
        ? { tag: tag as CorridorTag, count: existing.count + 1, updatedAt: now }
        : { tag: tag as CorridorTag, count: 1, updatedAt: now };

    reports.set(lineId, next);
    res.status(200).json({ ok: true, lineId, report: next });
    return;
  }

  res.status(405).json({ error: 'Method not allowed' });
}
