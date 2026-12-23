import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getBusAgencyCounts,
  getBusSchedule,
  isBusSchedulesLoaded,
  setBusSchedulesForTest,
  type RawBusSchedulesFile,
} from '../src/core/busSchedules';

const EXPECTED_AGENCIES = ['BEST', 'TMT', 'NMMT', 'KDMT', 'VVMT'];
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const data = JSON.parse(
  readFileSync('public/bus-schedules.json', 'utf8'),
) as RawBusSchedulesFile;

describe('bus-schedules.json and loader', () => {
  afterEach(() => {
    setBusSchedulesForTest(null);
  });

  it('contains all 5 agencies with BEST having >= 100 routes and valid HH:MM tuples', () => {
    expect(data.agencies).toEqual(EXPECTED_AGENCIES);
    expect(data.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(data.validUntil).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    setBusSchedulesForTest(data);
    expect(isBusSchedulesLoaded()).toBe(true);

    const counts = getBusAgencyCounts();
    for (const agency of EXPECTED_AGENCIES) {
      expect(counts[agency], agency).toBeGreaterThan(0);
    }
    expect(counts.BEST).toBeGreaterThanOrEqual(100);

    for (const agency of EXPECTED_AGENCIES) {
      const routes = data.routes[agency];
      expect(routes, agency).toBeDefined();
      for (const [routeNo, tuple] of Object.entries(routes)) {
        const [first, last, peakMin, offPeakMin, trips] = tuple;
        expect(first, `${agency} ${routeNo} first`).toMatch(HHMM);
        expect(last, `${agency} ${routeNo} last`).toMatch(HHMM);
        expect(peakMin === 0 || (peakMin >= 2 && peakMin <= 120), `${agency} ${routeNo} peakMin`).toBe(true);
        expect(
          offPeakMin === 0 || (offPeakMin >= 2 && offPeakMin <= 180),
          `${agency} ${routeNo} offPeakMin`,
        ).toBe(true);
        expect(trips, `${agency} ${routeNo} trips`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('supports case-insensitive getBusSchedule lookup and null fallback', () => {
    expect(isBusSchedulesLoaded()).toBe(false);
    expect(getBusSchedule('1')).toBeNull();
    expect(getBusAgencyCounts()).toEqual({});

    setBusSchedulesForTest(data);
    const bestSampleKey = Object.keys(data.routes.BEST)[0];
    const fromDefault = getBusSchedule(bestSampleKey.toLowerCase());
    const fromExplicit = getBusSchedule(`  ${bestSampleKey.toLowerCase()} `, 'best');
    expect(fromDefault).not.toBeNull();
    expect(fromExplicit).toEqual(fromDefault);
    expect(fromDefault!.first).toMatch(HHMM);
    expect(fromDefault!.last).toMatch(HHMM);

    const tmtSampleKey = Object.keys(data.routes.TMT)[0];
    expect(getBusSchedule(tmtSampleKey, 'tmt')).not.toBeNull();

    expect(getBusSchedule('__NO_SUCH_ROUTE__')).toBeNull();
    expect(getBusSchedule(bestSampleKey, 'UNKNOWN')).toBeNull();
  });
});
