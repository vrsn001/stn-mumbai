import { describe, expect, it } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { buildIndex } from '../src/core/networkIndex';
import { formatClockHHMM, missedAndNext, nextDepartures } from '../src/core/timetable';

const idx = buildIndex(network as NetworkData);

describe('offline timetable & missed/next engine', () => {
  it('formats epoch timestamps as local 12-hour AM/PM clock', () => {
    const t = new Date(2026, 11, 16, 5, 7, 0).getTime();
    expect(formatClockHHMM(t)).toBe('5:07 AM');
    const midnight = new Date(2026, 11, 17, 0, 5, 0).getTime();
    expect(formatClockHHMM(midnight)).toBe('12:05 AM');
  });

  it('models L3 Aqua Line peak (5m) vs weekday off-peak (7m) vs Saturday (7m/8.5m) vs Sunday (9m)', () => {
    // 2026-12-16 is Wednesday, 2026-12-19 is Saturday, 2026-12-20 is Sunday.
    const wedPeak = new Date(2026, 11, 16, 9, 0, 0);
    const wedOffPeak = new Date(2026, 11, 16, 13, 0, 0);
    const satPeak = new Date(2026, 11, 19, 9, 0, 0);
    const satOffPeak = new Date(2026, 11, 19, 13, 0, 0);
    const sunPeak = new Date(2026, 11, 20, 9, 0, 0);

    const pDeps = nextDepartures(idx, 'm3_aareyjvlr', 'L3', 1, wedPeak, 3);
    expect(pDeps).toHaveLength(3);
    expect(pDeps[0].source).toBe('scheduled');
    expect(pDeps[0].service).toBe('metro');
    expect(pDeps[0].headwayMin).toBe(5);
    expect((pDeps[1].departsAtMs - pDeps[0].departsAtMs) / 60_000).toBe(5);

    const oDeps = nextDepartures(idx, 'm3_aareyjvlr', 'L3', 1, wedOffPeak, 2);
    expect(oDeps[0].headwayMin).toBe(7);

    const spDeps = nextDepartures(idx, 'm3_aareyjvlr', 'L3', 1, satPeak, 2);
    expect(spDeps[0].headwayMin).toBe(7);

    const soDeps = nextDepartures(idx, 'm3_aareyjvlr', 'L3', 1, satOffPeak, 2);
    expect(soDeps[0].headwayMin).toBe(8.5);

    const sunDeps = nextDepartures(idx, 'm3_aareyjvlr', 'L3', 1, sunPeak, 2);
    expect(sunDeps[0].headwayMin).toBe(9);

    // First train 5:55 AM both ends; last train 10:30 PM both ends.
    const beforeFirst = missedAndNext(idx, 'm3_cuffeparade', 'L3', -1, new Date(2026, 11, 16, 5, 30, 0));
    expect(beforeFirst.status).toBe('not_started');
    expect(beforeFirst.next?.clock).toBe('5:55 AM');
    expect(beforeFirst.missed).toBeNull();

    const afterLast = missedAndNext(idx, 'm3_aareyjvlr', 'L3', 1, new Date(2026, 11, 16, 22, 45, 0));
    expect(afterLast.status).toBe('ended');
    expect(afterLast.next).toBeNull();
    expect(afterLast.missed?.clock).toBe('10:30 PM');
  });

  it('models L1 Blue Line asymmetric last trains (23:25 Versova / 23:50 Ghatkopar) and peak/weekend headways', () => {
    const wedPeak = new Date(2026, 11, 16, 8, 30, 0);
    const sunNoon = new Date(2026, 11, 20, 12, 0, 0);

    expect(nextDepartures(idx, 'm1_versova', 'L1', 1, wedPeak, 1)[0].headwayMin).toBe(4);
    expect(nextDepartures(idx, 'm1_versova', 'L1', 1, sunNoon, 1)[0].headwayMin).toBe(7);

    // At 23:30: Versova -> Ghatkopar has ended (last 11:25 PM), Ghatkopar -> Versova is still live (last 11:50 PM).
    const late = new Date(2026, 11, 16, 23, 30, 0);
    const fromVersova = missedAndNext(idx, 'm1_versova', 'L1', 1, late);
    expect(fromVersova.status).toBe('ended');
    expect(fromVersova.missed?.clock).toBe('11:25 PM');

    const fromGhatkopar = missedAndNext(idx, 'm1_ghatkopar', 'L1', -1, late);
    expect(fromGhatkopar.status).toBe('live');
    expect(fromGhatkopar.next).not.toBeNull();
    const lastFromGhat = nextDepartures(idx, 'm1_ghatkopar', 'L1', -1, late, 20);
    expect(lastFromGhat[lastFromGhat.length - 1].clock).toBe('11:50 PM');

    // Intermediate station offset: Ghatkopar-bound train leaving Versova at 05:30 reaches Marol Naka later.
    const marolFirst = missedAndNext(idx, 'm1_marolnaka', 'L1', 1, new Date(2026, 11, 16, 5, 0, 0));
    expect(marolFirst.status).toBe('not_started');
    expect(marolFirst.next?.departsAtMs).toBeGreaterThan(new Date(2026, 11, 16, 5, 30, 0).getTime());
  });

  it('returns both Fast and Slow at WR Andheri, and Slow only at non-fast Vile Parle / Jogeshwari', () => {
    const wedPeak = new Date(2026, 11, 16, 9, 0, 0);

    const andheriAll = nextDepartures(idx, 'r_andheri', 'WR', -1, wedPeak, 10);
    expect(andheriAll.some((d) => d.service === 'fast')).toBe(true);
    expect(andheriAll.some((d) => d.service === 'slow')).toBe(true);

    const andheriFast = nextDepartures(idx, 'r_andheri', 'WR', -1, wedPeak, 5, 'fast');
    expect(andheriFast.length).toBeGreaterThan(0);
    expect(andheriFast.every((d) => d.service === 'fast')).toBe(true);
    expect(andheriFast[0].headwayMin).toBe(7);
    expect((andheriFast[1].departsAtMs - andheriFast[0].departsAtMs) / 60_000).toBe(7);

    const vileParleAll = nextDepartures(idx, 'r_vileparle', 'WR', -1, wedPeak, 10);
    expect(vileParleAll.length).toBeGreaterThan(0);
    expect(vileParleAll.every((d) => d.service === 'slow')).toBe(true);

    const jogeshwariFast = nextDepartures(idx, 'r_jogeshwari', 'WR', 1, wedPeak, 5, 'fast');
    expect(jogeshwariFast).toEqual([]);
    const jogRes = missedAndNext(idx, 'r_jogeshwari', 'WR', 1, wedPeak, 'fast');
    expect(jogRes.next).toBeNull();
    expect(jogRes.note).toMatch(/no fast locals/i);
  });

  it('handles overnight wrap for WR/CR last trains past midnight', () => {
    // Thursday 00:35 -> belongs to Wednesday service day; WR Churchgate->Dahanu last is 1:00 AM.
    const lateWR = new Date(2026, 11, 17, 0, 35, 0);
    const wrRes = missedAndNext(idx, 'r_churchgate', 'WR', 1, lateWR, 'slow');
    expect(wrRes.status).toBe('live');
    expect(wrRes.next).not.toBeNull();
    expect(wrRes.next?.clock.startsWith('12:')).toBe(true);
    expect(wrRes.next?.clock.endsWith(' AM')).toBe(true);

    const wrRemaining = nextDepartures(idx, 'r_churchgate', 'WR', 1, lateWR, 20, 'slow');
    expect(wrRemaining[wrRemaining.length - 1].clock).toBe('1:00 AM');

    // CR CSMT->Kalyan last is 1:15 AM.
    const crRes = missedAndNext(idx, 'r_csmt', 'CR', 1, new Date(2026, 11, 17, 1, 5, 0), 'slow');
    expect(crRes.status).toBe('live');
    expect(crRes.next).not.toBeNull();
    const crRemaining = nextDepartures(idx, 'r_csmt', 'CR', 1, new Date(2026, 11, 17, 1, 5, 0), 10, 'slow');
    expect(crRemaining[crRemaining.length - 1].clock).toBe('1:15 AM');

    // After 1:15 AM at CSMT, CR service day has ended.
    const crEnded = missedAndNext(idx, 'r_csmt', 'CR', 1, new Date(2026, 11, 17, 1, 25, 0), 'slow');
    expect(crEnded.status).toBe('ended');
    expect(crEnded.next).toBeNull();
    expect(crEnded.missed?.clock).toBe('1:15 AM');
  });

  it('returns suspended/upcoming status with zero fake countdowns for MONO and L4', () => {
    const morning = new Date(2026, 11, 16, 9, 0, 0);

    const mono = missedAndNext(idx, 'mo_chembur', 'MONO', 1, morning);
    expect(mono.status).toBe('suspended');
    expect(mono.missed).toBeNull();
    expect(mono.next).toBeNull();
    expect(mono.upcoming).toEqual([]);
    expect(nextDepartures(idx, 'mo_chembur', 'MONO', 1, morning)).toEqual([]);

    const l4 = missedAndNext(idx, 'm4_cadburyjunction', 'L4', 1, morning);
    expect(l4.status).toBe('upcoming');
    expect(l4.next).toBeNull();
    expect(l4.upcoming).toEqual([]);
    expect(nextDepartures(idx, 'm4_cadburyjunction', 'L4', 1, morning)).toEqual([]);
  });

  it('computes accurate missedAndNext() ordering, etaMin signs, and terminal/invalid guards', () => {
    // At L1 Versova at 09:02 (weekday peak starts 08:00, headway 4m; exact 09:00? let's verify invariant).
    const now = new Date(2026, 11, 16, 9, 2, 0);
    const res = missedAndNext(idx, 'm1_versova', 'L1', 1, now);
    expect(res.status).toBe('live');
    expect(res.missed).not.toBeNull();
    expect(res.next).not.toBeNull();
    expect(res.following).not.toBeNull();
    expect(res.missed!.departsAtMs).toBeLessThan(now.getTime());
    expect(res.missed!.etaMin).toBeLessThan(0);
    expect(res.next!.departsAtMs).toBeGreaterThanOrEqual(now.getTime());
    expect(res.next!.etaMin).toBeGreaterThanOrEqual(0);
    expect(res.following!.departsAtMs).toBeGreaterThan(res.next!.departsAtMs);
    expect(res.next!.departsAtMs - res.missed!.departsAtMs).toBe(4 * 60_000);
    expect(res.upcoming[0]).toEqual(res.next);
    expect(res.upcoming[1]).toEqual(res.following);
    expect(res.headwayMin).toBe(4);

    // Terminal station has no onward departures in wrong direction.
    expect(nextDepartures(idx, 'm1_ghatkopar', 'L1', 1, now)).toEqual([]);
    expect(missedAndNext(idx, 'm1_ghatkopar', 'L1', 1, now).next).toBeNull();
    expect(nextDepartures(idx, 'm1_versova', 'L1', -1, now)).toEqual([]);

    // Invalid IDs fail safely.
    expect(nextDepartures(idx, 'no_such_station', 'L1', 1, now)).toEqual([]);
    expect(nextDepartures(idx, 'm1_versova', 'NO_LINE', 1, now)).toEqual([]);
    expect(missedAndNext(idx, 'no_such_station', 'NO_LINE', 1, now).status).toBe('ended');
  });

  it('covers remaining Metro lines (L2A, L7, L9, L2B, NM1) first/last bounds', () => {
    const wedMorning = new Date(2026, 11, 16, 5, 0, 0);
    expect(missedAndNext(idx, 'm2a_dahisareast', 'L2A', 1, wedMorning).next?.clock).toBe('6:00 AM');
    expect(missedAndNext(idx, 'm2a_dahisareast', 'L7', -1, wedMorning).next?.clock).toBe('5:58 AM');
    expect(missedAndNext(idx, 'm9_kashigaon', 'L9', -1, wedMorning).next?.clock).toBe('5:50 AM');
    expect(missedAndNext(idx, 'm2a_dahisareast', 'L9', 1, wedMorning).next?.clock).toBe('6:33 AM');
    expect(missedAndNext(idx, 'm2b_chembur', 'L2B', 1, wedMorning).next?.clock).toBe('6:00 AM');
    expect(missedAndNext(idx, 'n1_pendhar', 'NM1', -1, new Date(2026, 11, 16, 21, 50, 0)).status).toBe('ended');
  });
});
