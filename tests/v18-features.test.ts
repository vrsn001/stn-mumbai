import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { FLOOD_SPOTS, floodAtStation, floodHeadline, floodLevel, getFloodReport, readFloodResponse, setFloodReportForTest, syncFloodReport } from '../src/core/floodRisk';
import { signalBars, summarizeSystems } from '../src/core/gnss';
import { legDir, widgetTrips } from '../src/core/homeWidget';
import { getExactMetroTripFare, setMetroFaresForTest } from '../src/core/metroFares';
import { buildIndex } from '../src/core/networkIndex';
import { comparePasses, tripsPerMonth } from '../src/core/passCalc';
import { setRailTimetableForTest } from '../src/core/railTimetable';
import { planRoute, type RideLeg } from '../src/core/router';
import { runOrChill } from '../src/core/runOrChill';
import { defaultStore } from '../src/core/store';
import type { DepartureItem } from '../src/core/timetable';
import { gnssHtml } from '../src/ui/gnssSheet';
import { mercator } from '../src/ui/satMap';

const idx = buildIndex(network as NetworkData);
const NOW = new Date('2026-12-28T18:00:00+05:30').getTime();
const reply = (rows: number[][]) => rows.map((precipitation) => ({ hourly: { precipitation } }));
const dry = [0, 0, 0, 0, 0, 0];

describe('flood risk', () => {
  afterEach(() => {
    setFloodReportForTest(null);
    vi.unstubAllGlobals();
  });
  it('needs real rain before it warns', () => {
    expect(floodLevel(0, 0)).toBe('none');
    expect(floodLevel(14, 9)).toBe('none');
    expect(floodLevel(15, 0)).toBe('watch');
    expect(floodLevel(20, 10)).toBe('high');
    expect(floodLevel(0, 20)).toBe('high');
  });
  it('names only the spots at risk, worst first', () => {
    const r = readFloodResponse(reply([dry, [10, 10, 5, 12, 0, 0], [6, 6, 6, 0, 0, 0], dry, dry]), NOW)!;
    expect(floodHeadline(r)).toEqual({ level: 'high', text: 'High waterlogging risk: Kurla' });
    setFloodReportForTest(r);
    expect(floodAtStation('r_sion', NOW)?.level).toBe('watch');
    expect(floodAtStation('r_dadar', NOW)).toBeNull();
    expect(getFloodReport(NOW + 61 * 60_000)).toBeNull();
  });
  it('says nothing when dry or when the reply is broken', () => {
    expect(floodHeadline(readFloodResponse(reply(FLOOD_SPOTS.map(() => dry)), NOW))).toBeNull();
    expect(readFloodResponse({ error: true }, NOW)).toBeNull();
    expect(readFloodResponse(reply([dry]), NOW)).toBeNull();
  });
  it('asks once for all spots and survives a failure', async () => {
    const get = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', get);
    expect(await syncFloodReport(NOW)).toBeNull();
    expect(await syncFloodReport(NOW + 1000)).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });
  it('every spot points at real stations', () => {
    for (const s of FLOOD_SPOTS) for (const id of s.stationIds) expect(idx.stationMap.has(id), id).toBe(true);
  });
});

describe('satellites', () => {
  it('always lists the four main systems, with NavIC missing when not heard', () => {
    const rows = summarizeSystems([
      { id: 3, system: 'GPS', cn0: 40, used: true },
      { id: 9, system: 'GPS', cn0: 0, used: false },
      { id: 1, system: 'BeiDou', cn0: 25, used: false },
    ]);
    expect(rows.map((r) => r.system)).toEqual(['GPS', 'NavIC', 'Galileo', 'GLONASS', 'BeiDou']);
    expect(rows[0]).toMatchObject({ seen: 2, used: 1, cn0: 40, bars: 4 });
    expect(rows[1]).toMatchObject({ seen: 0, bars: 0 });
    expect(signalBars(25)).toBe(2);
  });
  it('explains a problem instead of showing empty rows', () => {
    expect(gnssHtml(null, null, 'gps_off')).toContain('Location is off');
    expect(gnssHtml({ satellites: [{ id: 3, system: 'NavIC', cn0: 33, used: true }], firstFixSec: 4.2 }, 6.4, null)).toContain('Using 1 of 1');
  });
});

describe('run or chill', () => {
  const at = (min: number): DepartureItem => ({ departsAtMs: NOW + min * 60_000, clock: `+${min}`, etaMin: min, service: 'metro', towards: 'X', headwayMin: 4, source: 'scheduled' });
  it('relaxes, walks, runs or skips', () => {
    // 384 m is a 6 minute walk and 3.2 street minutes of running, gate included.
    expect(runOrChill(320, [at(10)], NOW)?.verdict).toBe('chill');
    expect(runOrChill(320, [at(7)], NOW)?.verdict).toBe('walk');
    expect(runOrChill(320, [at(4), at(9)], NOW)).toMatchObject({ verdict: 'run', train: { clock: '+4' } });
    expect(runOrChill(320, [at(4), at(9)], NOW)?.detail).toContain('+9');
    expect(runOrChill(320, [at(2), at(9)], NOW)).toMatchObject({ verdict: 'next', train: { clock: '+9' } });
  });
  it('never asks for a long sprint, and stays quiet with nothing to say', () => {
    expect(runOrChill(1500, [at(14), at(40)], NOW)?.verdict).toBe('next');
    expect(runOrChill(5000, [at(14)], NOW)).toBeNull();
    expect(runOrChill(100, [], NOW)).toBeNull();
  });
});

describe('pass or tickets', () => {
  const plan = (a: string, b: string) => planRoute(idx, a, b, { trainSpeed: 'fast' })!;
  it('matches the published Line 2A and 7 discounts', () => {
    const r = comparePasses(plan('m2a_loweroshiwara', 'm2a_mandapeshwar'), 20, 43)!;
    expect(r.options.map((o) => [o.id, o.cost])).toEqual([['token', 860], ['card', 817], ['pass45', 765], ['pass60', 960]]);
    expect(r.best.id).toBe('pass45');
    expect(r.breakEven).toBe(41);
    expect(comparePasses(plan('m2a_loweroshiwara', 'm2a_mandapeshwar'), 20, 40)!.best.id).toBe('card');
    expect(comparePasses(plan('m2a_loweroshiwara', 'm2a_mandapeshwar'), 20, 41)!.best.id).toBe('pass45');
  });
  it('is silent where no operator publishes a rate, or the fare is a guess', () => {
    expect(comparePasses(plan('m1_versova', 'm1_ghatkopar'), 40, 43)).toBeNull();
    expect(comparePasses(plan('m2a_loweroshiwara', 'm2a_mandapeshwar'), null, 43)).toBeNull();
    expect(tripsPerMonth(5)).toBe(43);
  });
});

describe('home widget', () => {
  beforeAll(() => {
    setRailTimetableForTest(JSON.parse(readFileSync('public/rail-timetable.json', 'utf8')));
    setMetroFaresForTest(JSON.parse(readFileSync('public/metro-fares.json', 'utf8')));
  });
  it('carries both commutes into tomorrow evening, sorted and in the future', () => {
    const trips = widgetTrips(idx, { ...defaultStore(), home: 'm1_ghatkopar', work: 'm1_andheri' }, NOW);
    expect(trips.map((t) => t.target)).toEqual(['home', 'work']);
    expect(trips[0].from).toBe('Andheri');
    for (const t of trips) {
      expect(t.at.length).toBeGreaterThan(100);
      expect(t.at[0] * 1000).toBeGreaterThanOrEqual(NOW);
      expect([...t.at].sort((a, b) => a - b)).toEqual(t.at);
      expect(t.at.at(-1)! * 1000).toBeGreaterThan(NOW + 20 * 3_600_000);
    }
  });
  it('uses the suburban timetable quickly enough for a phone', () => {
    const t0 = performance.now();
    const trips = widgetTrips(idx, { ...defaultStore(), home: 'r_borivali', work: 'r_churchgate' }, NOW);
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(trips[0].at.length).toBeGreaterThan(30);
    expect(trips[0].at.at(-1)! * 1000).toBeGreaterThan(NOW + 12 * 3_600_000);
  });
  it('knows which way a leg runs, and stays empty without both places', () => {
    const leg = planRoute(idx, 'm1_ghatkopar', 'm1_versova', { trainSpeed: 'fast' })!.legs[0] as RideLeg;
    expect(legDir(idx, leg)).toBe(-1);
    expect(getExactMetroTripFare([leg])).toBeGreaterThan(0);
    expect(widgetTrips(idx, defaultStore(), NOW)).toEqual([]);
  });
});

it('projects Mumbai to the right satellite tile', () => {
  // By the OSM tile formula: y = (1 - asinh(tan(lat)) / pi) / 2 * 4096 = 1826.8.
  const p = mercator(19.076, 72.8777);
  expect([Math.floor(p.x * 2 ** 12), Math.floor(p.y * 2 ** 12)]).toEqual([2877, 1826]);
});
