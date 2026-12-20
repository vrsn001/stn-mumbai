// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CROWD_TTL_MS,
  crowdLabel,
  formatCrowdAge,
  getStationCrowd,
  reportStationCrowd,
  resetStationCrowdCacheForTest,
  syncStationCrowd,
} from '../src/core/stationCrowd';

describe('stationCrowd', () => {
  const baseNow = 1_797_700_000_000;

  beforeEach(() => {
    localStorage.clear();
    resetStationCrowdCacheForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores optimistic reports and increments count for repeated same level', () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const first = reportStationCrowd('w_dadar', 'packed', baseNow);
    expect(first).toEqual({ level: 'packed', count: 1, updatedAt: baseNow });
    expect(getStationCrowd('w_dadar', baseNow)).toEqual(first);

    const second = reportStationCrowd('w_dadar', 'packed', baseNow + 60_000);
    expect(second).toEqual({ level: 'packed', count: 2, updatedAt: baseNow + 60_000 });

    const changed = reportStationCrowd('w_dadar', 'light', baseNow + 120_000);
    expect(changed).toEqual({ level: 'light', count: 1, updatedAt: baseNow + 120_000 });
  });

  it('expires stale local entries after 30 minutes', () => {
    localStorage.setItem(
      'stn-station-crowd',
      JSON.stringify({
        w_andheri: { level: 'crowded', count: 3, updatedAt: baseNow },
      }),
    );

    expect(getStationCrowd('w_andheri', baseNow + CROWD_TTL_MS - 1000)?.level).toBe('crowded');
    expect(getStationCrowd('w_andheri', baseNow + CROWD_TTL_MS + 1000)).toBeNull();
    expect(localStorage.getItem('stn-station-crowd')).toBe('{}');
  });

  it('syncs valid community entries from /api/station-crowd and skips invalid entries', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          stations: {
            w_dadar: { level: 'crowded', count: 5, updatedAt: baseNow },
            bad_level: { level: 'unknown', count: 2, updatedAt: baseNow },
            stale_one: { level: 'light', count: 2, updatedAt: baseNow - CROWD_TTL_MS - 1000 },
          },
        }),
      }),
    );

    const map = await syncStationCrowd(baseNow);
    expect(Object.keys(map)).toEqual(['w_dadar']);
    expect(getStationCrowd('w_dadar', baseNow)).toEqual({
      level: 'crowded',
      count: 5,
      updatedAt: baseNow,
    });
    expect(getStationCrowd('bad_level', baseNow)).toBeNull();
  });

  it('formats labels and ages cleanly', () => {
    expect(crowdLabel('light')).toBe('Light');
    expect(crowdLabel('packed')).toBe('Packed');
    expect(crowdLabel('crowded')).toBe('Crowded');
    expect(formatCrowdAge(baseNow, baseNow + 20_000)).toBe('just now');
    expect(formatCrowdAge(baseNow, baseNow + 4 * 60_000)).toBe('4m ago');
  });
});
