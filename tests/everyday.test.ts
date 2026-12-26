import { describe, expect, it } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import {
  crowdBand,
  fareBand,
  fareBreakdown,
  fastDecision,
  leaveByText,
  lineTimetable,
  localLabel,
  missedStop,
  lastTrainBanner,
  nightNote,
  suggestedCommute,
  platformExitGuide,
  routeShareUrl,
  shortLoopTrap,
  stationMatchesQuery,
  sundayBlockNote,
  transferMeta,
} from '../src/core/everyday';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute } from '../src/core/router';
import { patchStore, defaultStore } from '../src/core/store';
import { filterStations } from '../src/ui/route';

const idx = buildIndex(network as NetworkData);
const mondayMorning = new Date(2026, 11, 14, 9, 0, 0);
const sundayNoon = new Date(2026, 11, 13, 12, 0, 0);
const wednesdayNight = new Date(2026, 11, 16, 22, 10, 0);

describe('everyday Mumbai tools', () => {
  it('finds stations by announcer aliases', () => {
    expect(stationMatchesQuery('r_prabhadevi', 'Prabhadevi', 'elphinstone')).toBe(true);
    expect(stationMatchesQuery('r_csmt', 'CSMT', 'vt')).toBe(true);
    const hits = filterStations(idx, 'elphinstone');
    expect(hits.some((entry) => entry.ids.includes('r_prabhadevi'))).toBe(true);
    expect(filterStations(idx, 'oshiwara').some((entry) => entry.ids.includes('r_rammandir'))).toBe(true);
    const churchgate = filterStations(idx, 'churchgate');
    expect(churchgate[0]?.station.name).toBe('Churchgate');
    expect(churchgate.some((entry) => entry.station.name === 'Virar')).toBe(false);
  });

  it('shows a local spelling when one is known', () => {
    expect(localLabel('r_dadar')).toBe('दादर');
    expect(localLabel('r_bandra')).toContain('बांद्रा');
    expect(localLabel('r_not_a_station')).toBeNull();
  });

  it('tells you to wait for a fast into town and to board a slow for a short hop', () => {
    const intoTown = fastDecision(idx, 'r_andheri', 'r_churchgate', mondayMorning, {});
    expect(intoTown?.verdict).toBe('WAIT FOR FAST');

    const hop = fastDecision(idx, 'r_churchgate', 'r_marinelines', mondayMorning, {});
    expect(hop?.verdict).toBe('BOARD THE SLOW');
  });

  it('marks the weekday morning town-side local as a crush', () => {
    expect(crowdBand(mondayMorning, 'WR', -1, 'rail').band).toBe('CRUSH');
    expect(crowdBand(mondayMorning, 'WR', 1, 'rail').band).toBe('OK');
  });

  it('warns on Sunday and late at night without inventing today’s circular', () => {
    expect(sundayBlockNote(sundayNoon)).toMatch(/circular/i);
    expect(sundayBlockNote(mondayMorning)).toBeNull();
    expect(nightNote(wednesdayNight, 'WR')).toMatch(/Churchgate/);
    expect(nightNote(mondayMorning, 'WR')).toBeNull();
  });

  it('counts down to the typical last train across midnight', () => {
    const at = (h: number, m: number) => new Date(2026, 11, 16, h, m, 0);
    expect(lastTrainBanner(at(22, 29), ['WR'])).toBeNull();
    expect(lastTrainBanner(at(22, 30), ['WR'])).toMatch(/Western typically ~12:45 AM, about 2 h 15 min left/);
    expect(lastTrainBanner(at(0, 10), ['WR'])).toMatch(/about 35 min left/);
    expect(lastTrainBanner(at(0, 45), ['WR'])).toMatch(/leaving now/);
    expect(lastTrainBanner(at(1, 0), ['WR'])).toMatch(/likely gone/);
    expect(lastTrainBanner(at(3, 0), ['WR'])).toMatch(/likely gone/);
    expect(lastTrainBanner(at(5, 0), ['WR'])).toBeNull();
    // Early finishers warn before 22:30, and the earliest line on a route wins.
    expect(lastTrainBanner(at(21, 45), ['HR', 'UR'])).toMatch(/Uran line typically ~10:40 PM, about 55 min left/);
    expect(lastTrainBanner(at(23, 0), ['MONO'])).toBeNull();
    // No line yet: list only what may still be running.
    expect(lastTrainBanner(at(23, 0), [])).toMatch(/Harbour ~12:05 AM, Central ~12:40 AM, Western ~12:45 AM/);
    expect(lastTrainBanner(at(0, 20), [])).not.toMatch(/Harbour/);
    expect(lastTrainBanner(at(9, 0), [], 'metro')).toBeNull();
  });

  it('suggests a commute only near the matching saved station on weekdays', () => {
    const wed = (h: number) => new Date(2026, 11, 16, h, 0, 0);
    expect(suggestedCommute(wed(9), true, false)).toBe('work');
    expect(suggestedCommute(wed(9), false, true)).toBeNull();
    expect(suggestedCommute(wed(19), false, true)).toBe('home');
    expect(suggestedCommute(wed(21), false, true)).toBeNull();
    expect(suggestedCommute(new Date(2026, 11, 20, 9, 0, 0), true, false)).toBeNull();
  });

  it('prices a long suburban ride as an estimate and computes leave-by', () => {
    const plan = planRoute(idx, 'r_andheri', 'r_churchgate', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();
    expect(fareBand(idx, plan!).detail).toMatch(/₹/);
    expect(leaveByText(plan!.totalMinutes, '09:10', new Date(2026, 11, 14, 8, 0, 0))).toMatch(/Leave by/);
    expect(leaveByText(30, '07:00', new Date(2026, 11, 14, 8, 0, 0))).toMatch(/already passed/);
    const lateNight = new Date(2026, 11, 14, 23, 45, 0);
    expect(leaveByText(26, '00:30', lateNight)).toMatch(/Leave by 12:00 AM to arrive by 12:30 AM/);
    expect(leaveByText(26, '23:30', lateNight)).toMatch(/already passed/);
  });

  it('reroutes after a missed stop back toward the destination', () => {
    const line = idx.lineMap.get('WR');
    expect(line).toBeTruthy();
    const rec = missedStop(
      idx,
      {
        line: line!,
        dir: 1,
        state: 'between',
        fromId: 'r_andheri',
        toId: 'r_jogeshwari',
        destId: 'r_churchgate',
      },
      { trainSpeed: 'fast' },
    );
    expect(rec?.originId).toBe('r_jogeshwari');
    expect(rec?.plan.toId).toBe('r_churchgate');
  });

  it('keeps named pins on the store', () => {
    const saved = patchStore(idx, defaultStore(), {
      pins: [{ id: 'college', label: 'COLLEGE', stationId: 'r_dadar' }],
    });
    expect(saved.pins).toEqual([{ id: 'college', label: 'COLLEGE', stationId: 'r_dadar' }]);
    const dropped = patchStore(idx, saved, {
      pins: [{ id: 'x', label: 'NOPE', stationId: 'missing' }],
    });
    expect(dropped.pins).toEqual([]);
  });

  it('provides timetables, short-loop warnings, expanded fares, share links, and transfer meta', () => {
    expect(lineTimetable('WR')?.firstTrain).toBe('04:15');
    expect(lineTimetable('L3')?.note).toMatch(/Underground/i);
    expect(shortLoopTrap('r_andheri')).toMatch(/Andheri/i);
    expect(shortLoopTrap('r_not_a_hub')).toBeNull();

    const plan = planRoute(idx, 'r_andheri', 'r_churchgate', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();
    const fares = fareBreakdown(idx, plan!);
    expect(fares.railSecond).toBeGreaterThan(0);
    expect(fares.railReturn).toBe(fares.railSecond! * 2);
    expect(fares.railAc).toBeGreaterThan(fares.railSecond!);
    expect(fares.railPassMonthly).toBeGreaterThan(fares.railSecond!);

    expect(routeShareUrl('map', 'r_dadar', 'r_andheri')).toContain('#map?from=r_dadar&to=r_andheri');
    expect(platformExitGuide('r_dadar')).toMatch(/FOB/i);
    expect(platformExitGuide('m3_marolnaka')).toMatch(/Line 1/i);
    const xfer = transferMeta(idx, 'r_dadar', 'm3_dadar');
    if (xfer) expect(xfer.minutes).toBeGreaterThanOrEqual(1);
  });
});
