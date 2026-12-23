import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { exactMissedAndNext, setRailTimetableForTest } from '../src/core/railTimetable';

const JSON_PATH = path.resolve(import.meta.dirname, '..', 'public', 'rail-timetable.json');

describe('compiled Mumbai Suburban Rail GTFS timetable', () => {
  afterEach(() => {
    setRailTimetableForTest(null);
  });

  it('ships 3,000+ real trains with Fast & AC Local flags and 5-digit train numbers', () => {
    const raw = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
    expect(raw.trips.length).toBeGreaterThan(3000);
    expect(raw.stations.length).toBeGreaterThan(115);

    const fastTrips = raw.trips.filter((t: [string, number, number, number, number]) => (t[4] & 1) !== 0);
    const acTrips = raw.trips.filter((t: [string, number, number, number, number]) => (t[4] & 2) !== 0);
    expect(fastTrips.length).toBeGreaterThan(500);
    expect(acTrips.length).toBeGreaterThan(100);

    setRailTimetableForTest(raw);

    // Weekday 08:30 AM at Andheri on Western Railway
    const monMorning = new Date(2026, 11, 28, 8, 30, 0);
    const wrDir1 = exactMissedAndNext('r_andheri', 'WR', 1, monMorning);
    const wrDirNeg1 = exactMissedAndNext('r_andheri', 'WR', -1, monMorning);
    const pick = (wrDir1?.upcoming.length ?? 0) >= (wrDirNeg1?.upcoming.length ?? 0) ? wrDir1 : wrDirNeg1;

    expect(pick).not.toBeNull();
    expect(pick!.status).toBe('live');
    expect(pick!.upcoming.length).toBeGreaterThanOrEqual(3);
    expect(pick!.next!.source).toBe('gtfs');
    expect(pick!.next!.trainNo).toMatch(/^\d{5}$/);
    expect(pick!.next!.towards.length).toBeGreaterThan(0);
    expect(pick!.missed).not.toBeNull();
  });

  it('filters Fast-only locals and returns null cleanly when no GTFS loaded', () => {
    expect(exactMissedAndNext('r_andheri', 'WR', 1, Date.now())).toBeNull();

    const raw = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
    setRailTimetableForTest(raw);

    const monMorning = new Date(2026, 11, 28, 8, 30, 0);
    const fastOnly =
      exactMissedAndNext('r_andheri', 'WR', 1, monMorning, 'fast') ??
      exactMissedAndNext('r_andheri', 'WR', -1, monMorning, 'fast');
    expect(fastOnly).not.toBeNull();
    expect(fastOnly!.upcoming.every((d) => d.service === 'fast')).toBe(true);
  });
});
