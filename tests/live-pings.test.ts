// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler, { clearMemoryPingsForTest } from '../api/vehicle-pings';
import {
  PING_TTL_MS,
  formatPingAge,
  getLivePings,
  reportVehiclePing,
  resetLivePingsCacheForTest,
  syncVehiclePings,
} from '../src/core/livePings';

function makeRes() {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let body: unknown;
  const res = {
    setHeader(name: string, value: string) {
      headers[name] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
    },
  };
  return { res, getStatus: () => statusCode, getBody: () => body, getHeaders: () => headers };
}

describe('livePings client', () => {
  const baseNow = 1_797_700_000_000;

  beforeEach(() => {
    localStorage.clear();
    resetLivePingsCacheForTest();
    clearMemoryPingsForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('writes optimistic pings locally and survives offline fetch errors', () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const ping = reportVehiclePing(
      {
        mode: 'rail',
        refId: 'WR',
        dir: 1,
        service: 'fast',
        stationId: 'w_dadar',
        stopName: '  Dadar\nFast  ',
        delayMin: 150,
      },
      baseNow,
    );

    expect(ping).toEqual({
      mode: 'rail',
      refId: 'WR',
      dir: 1,
      service: 'fast',
      stationId: 'w_dadar',
      stopName: 'Dadar Fast',
      delayMin: 120,
      updatedAt: baseNow,
    });
    expect(getLivePings('rail', 'WR', undefined, baseNow)).toEqual([ping]);
  });

  it('filters by direction and expires pings after TTL', () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    reportVehiclePing({ mode: 'metro', refId: 'L1', dir: 1, stopName: 'Andheri' }, baseNow);
    reportVehiclePing({ mode: 'metro', refId: 'L1', dir: -1, stopName: 'Ghatkopar' }, baseNow + 1000);

    expect(getLivePings('metro', 'L1', 1, baseNow + 2000).map((p) => p.stopName)).toEqual(['Andheri']);
    expect(getLivePings('metro', 'L1', -1, baseNow + 2000).map((p) => p.stopName)).toEqual(['Ghatkopar']);
    expect(getLivePings('metro', 'L1', undefined, baseNow + PING_TTL_MS - 1000)).toHaveLength(2);
    expect(getLivePings('metro', 'L1', undefined, baseNow + PING_TTL_MS + 2000)).toEqual([]);
    expect(localStorage.getItem('stn-vehicle-pings')).toBe('{}');
  });

  it('syncs valid pings from /api/vehicle-pings, throttles repeat calls, and ignores invalid items', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        pings: [
          { mode: 'bus', refId: '332', dir: 1, stopName: 'Kurla', updatedAt: baseNow },
          { mode: 'bus', refId: '332', dir: 99, stopName: 'Bad Dir', updatedAt: baseNow },
          { mode: 'bus', refId: '332', dir: -1, stopName: 'Old', updatedAt: baseNow - PING_TTL_MS - 5000 },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await syncVehiclePings('bus', '332', baseNow);
    expect(first).toHaveLength(1);
    expect(first[0].stopName).toBe('Kurla');

    // Throttled within 30s
    await syncVehiclePings('bus', '332', baseNow + 10_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Allowed again after 30s
    await syncVehiclePings('bus', '332', baseNow + 31_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('purges corrupt localStorage payloads safely', () => {
    localStorage.setItem('stn-vehicle-pings', '{not valid json');
    expect(getLivePings('rail', 'WR', undefined, baseNow)).toEqual([]);
    expect(localStorage.getItem('stn-vehicle-pings')).toBeNull();

    localStorage.setItem('stn-vehicle-pings', JSON.stringify(['unexpected', 'array']));
    expect(getLivePings('rail', 'WR', undefined, baseNow)).toEqual([]);
    expect(localStorage.getItem('stn-vehicle-pings')).toBeNull();

    localStorage.setItem(
      'stn-vehicle-pings',
      JSON.stringify({
        '__proto__': [{ mode: 'rail', refId: 'WR', dir: 1, updatedAt: baseNow }],
        'bad:key!': [],
      }),
    );
    expect(getLivePings('rail', 'WR', undefined, baseNow)).toEqual([]);
    expect(localStorage.getItem('stn-vehicle-pings')).toBe('{}');
  });

  it('formats ping ages cleanly', () => {
    expect(formatPingAge(baseNow, baseNow + 15_000)).toBe('just now');
    expect(formatPingAge(baseNow, baseNow + 5 * 60_000)).toBe('5m ago');
    expect(formatPingAge(baseNow + 5_000, baseNow)).toBe('just now');
  });
});

describe('api/vehicle-pings handler (in-memory fallback)', () => {
  beforeEach(() => {
    clearMemoryPingsForTest();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
  });

  it('handles POST and GET newest-first with Cache-Control: no-store and clamps fields', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_797_700_000_000);
      const post1 = makeRes();
      await handler(
        {
          method: 'POST',
          body: {
            mode: 'rail',
            refId: 'WR',
            dir: 1,
            service: 'fast',
            stationId: 'w_dadar',
            stopName: `  ${'A'.repeat(75)}  `,
            delayMin: -12,
          },
        },
        post1.res,
      );
      expect(post1.getStatus()).toBe(200);
      expect(post1.getHeaders()['Cache-Control']).toBe('no-store');
      const post1Body = post1.getBody() as { ok: boolean; ping: { delayMin: number; stopName: string } };
      expect(post1Body.ok).toBe(true);
      expect(post1Body.ping.delayMin).toBe(-5);
      expect(post1Body.ping.stopName.length).toBe(60);

      vi.setSystemTime(1_797_700_005_000);
      const post2 = makeRes();
      await handler(
        {
          method: 'POST',
          body: JSON.stringify({ mode: 'rail', refId: 'WR', dir: -1, stopName: 'Bandra', delayMin: 180 }),
        },
        post2.res,
      );
      expect(post2.getStatus()).toBe(200);
      expect((post2.getBody() as { ping: { delayMin: number } }).ping.delayMin).toBe(120);

      const getRes = makeRes();
      await handler({ method: 'GET', url: '/api/vehicle-pings?mode=rail&refId=WR' }, getRes.res);
      expect(getRes.getStatus()).toBe(200);
      expect(getRes.getHeaders()['Cache-Control']).toBe('no-store');
      const getBody = getRes.getBody() as {
        ttlMs: number;
        persistent: boolean;
        pings: Array<{ dir: number; stopName?: string }>;
      };
      expect(getBody.ttlMs).toBe(PING_TTL_MS);
      expect(getBody.persistent).toBe(false);
      expect(getBody.pings).toHaveLength(2);
      expect(getBody.pings[0].stopName).toBe('Bandra');
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns 400 on invalid inputs and malformed JSON, and 405 on unsupported methods', async () => {
    const badJson = makeRes();
    await handler({ method: 'POST', body: '{bad json' }, badJson.res);
    expect(badJson.getStatus()).toBe(400);

    const badMode = makeRes();
    await handler({ method: 'POST', body: { mode: 'ferry', refId: 'F1' } }, badMode.res);
    expect(badMode.getStatus()).toBe(400);

    const badRef = makeRes();
    await handler({ method: 'GET', query: { mode: 'rail', refId: 'bad ref!' } }, badRef.res);
    expect(badRef.getStatus()).toBe(400);

    const badStation = makeRes();
    await handler(
      { method: 'POST', body: { mode: 'rail', refId: 'CR', stationId: 'BAD-ID!' } },
      badStation.res,
    );
    expect(badStation.getStatus()).toBe(400);

    const badMethod = makeRes();
    await handler({ method: 'DELETE' }, badMethod.res);
    expect(badMethod.getStatus()).toBe(405);
  });
});
