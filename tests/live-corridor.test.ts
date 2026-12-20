// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import corridorHandler from '../api/corridor';
import stationCrowdHandler from '../api/station-crowd';
import { loadRecentRoutes, saveRecentRoute } from '../src/core/recentRoutes';
import {
  CORRIDOR_NOTE_TTL_MS,
  corridorTagLabel,
  formatNoteAge,
  getCommunityCorridorReport,
  getCorridorNote,
  resetCommunityCacheForTest,
  setCorridorNote,
  syncCommunityCorridorReports,
} from '../src/core/corridorStatus';
import {
  resetLiveNotificationCacheForTest,
  updateLiveTripNotification,
} from '../src/core/liveNotification';

describe('corridorStatus', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores, returns, formats, clears, and expires local corridor tags', () => {
    const t0 = 1_000_000;
    expect(getCorridorNote('WR', t0)).toBeNull();

    setCorridorNote('WR', 'delayed', t0);
    const note = getCorridorNote('WR', t0 + 5 * 60_000);
    expect(note?.tag).toBe('delayed');
    expect(corridorTagLabel('delayed')).toBe('Delay ~10m');
    expect(formatNoteAge(t0, t0 + 5 * 60_000)).toContain('5m ago');

    // Expires after 60m TTL
    expect(getCorridorNote('WR', t0 + CORRIDOR_NOTE_TTL_MS + 1)).toBeNull();

    // Explicit clear
    setCorridorNote('CR', 'smooth', t0);
    expect(getCorridorNote('CR', t0)?.tag).toBe('smooth');
    setCorridorNote('CR', null, t0);
    expect(getCorridorNote('CR', t0)).toBeNull();

    // Corrupt entries are purged cleanly instead of persisting forever
    localStorage.setItem(
      'stn-corridor-notes',
      JSON.stringify({ WR: { lineId: 'WR', tag: 'delayed', updatedAt: 'bad' }, CR: { lineId: 'CR', tag: 'bogus', updatedAt: t0 } }),
    );
    expect(getCorridorNote('WR', t0)).toBeNull();
    expect(getCorridorNote('CR', t0)).toBeNull();
  });

  it('handles GET/POST/validation in Vercel /api/corridor handler', async () => {
    const invoke = async (method: string, body?: unknown) => {
      let status = 0;
      let payload: unknown = null;
      const res = {
        setHeader: vi.fn(),
        status(code: number) {
          status = code;
          return res;
        },
        json(data: unknown) {
          payload = data;
        },
      };
      await corridorHandler({ method, body }, res);
      return { status, payload: payload as Record<string, unknown> };
    };

    expect((await invoke('POST', { lineId: 'INVALID', tag: 'smooth' })).status).toBe(400);
    expect((await invoke('POST', { lineId: 'WR', tag: 'nope' })).status).toBe(400);
    expect((await invoke('DELETE')).status).toBe(405);

    const p1 = await invoke('POST', { lineId: 'WR', tag: 'delayed' });
    expect(p1.status).toBe(200);
    expect((p1.payload.report as { count: number }).count).toBe(1);

    const g1 = await invoke('GET');
    expect(g1.status).toBe(200);
    expect(((g1.payload.reports as Record<string, { tag: string }>).WR).tag).toBe('delayed');
  });

  it('syncs and throttles anonymous community corridor reports with offline fallback', async () => {
    resetCommunityCacheForTest();
    const now = 5_000_000;
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        reports: {
          WR: { tag: 'delayed', count: 3, updatedAt: now - 1_000 },
          CR: { tag: 'bogus', count: 2, updatedAt: now - 1_000 },
        },
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    try {
      await syncCommunityCorridorReports(now);
      expect(getCommunityCorridorReport('WR', now)).toMatchObject({ tag: 'delayed', count: 3 });
      expect(getCommunityCorridorReport('CR', now)).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      // Throttled inside 60s window
      await syncCommunityCorridorReports(now + 10_000);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('handles station-crowd API validation and deduplicated recentRoutes', async () => {
    const invoke = async (method: string, body?: unknown) => {
      let status = 0;
      let payload: unknown = null;
      const res = {
        setHeader: vi.fn(),
        status(code: number) {
          status = code;
          return res;
        },
        json(data: unknown) {
          payload = data;
        },
      };
      await stationCrowdHandler({ method, body }, res);
      return { status, payload: payload as Record<string, unknown> };
    };

    expect((await invoke('POST', { stationId: 'bad id!', level: 'packed' })).status).toBe(400);
    expect((await invoke('POST', { stationId: 'r_dadar', level: 'invalid' })).status).toBe(400);
    expect((await invoke('POST', { stationId: 'r_dadar', level: 'packed' })).status).toBe(200);
    const getRes = await invoke('GET');
    expect(((getRes.payload.stations as Record<string, { level: string }>).r_dadar).level).toBe('packed');

    localStorage.clear();
    saveRecentRoute('r_dadar', 'r_andheri', 1);
    saveRecentRoute('r_bandra', 'r_csmt', 2);
    saveRecentRoute('r_dadar', 'r_andheri', 3); // deduplicated & promoted
    const list = loadRecentRoutes();
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ fromId: 'r_dadar', toId: 'r_andheri', ts: 3 });
  });
});

describe('liveNotification', () => {
  beforeEach(() => {
    resetLiveNotificationCacheForTest();
  });

  it('deduplicates identical updates via Notification fallback when granted', () => {
    const notifSpy = vi.fn();
    vi.stubGlobal(
      'Notification',
      Object.assign(notifSpy, { permission: 'granted' }),
    );
    try {
      updateLiveTripNotification({ title: 'To Dadar', body: '2 stops away · ~5 min' });
      updateLiveTripNotification({ title: 'To Dadar', body: '2 stops away · ~5 min' });
      updateLiveTripNotification({ title: 'To Dadar', body: '1 stop away · ~2 min' });
      expect(notifSpy).toHaveBeenCalledTimes(2);
      expect(notifSpy.mock.calls[0][1]).toMatchObject({
        tag: 'stn-live-trip',
        silent: true,
        renotify: false,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
