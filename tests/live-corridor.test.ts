// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CORRIDOR_NOTE_TTL_MS,
  corridorTagLabel,
  formatNoteAge,
  getCorridorNote,
  setCorridorNote,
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
