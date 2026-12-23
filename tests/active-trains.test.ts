import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import networkJson from '../src/data/network.json';
import { buildIndex } from '../src/core/networkIndex';
import { getActiveScheduledTrains } from '../src/core/activeTrains';
import { setRailTimetableForTest } from '../src/core/railTimetable';

const idx = buildIndex(networkJson as Parameters<typeof buildIndex>[0]);
const RAIL_JSON = path.resolve(import.meta.dirname, '..', 'public', 'rail-timetable.json');

describe('active scheduled Local & Metro train dots', () => {
  afterEach(() => {
    setRailTimetableForTest(null);
  });

  it('shows moving Metro trains during peak hours and zero on suspended MONO / upcoming L4', () => {
    const monMorning = new Date(2026, 11, 28, 9, 0, 0);
    const trains = getActiveScheduledTrains(idx, monMorning);
    const metroIds = new Set(trains.filter((t) => t.kind === 'metro').map((t) => t.lineId));
    expect(metroIds.has('L1')).toBe(true);
    expect(metroIds.has('L2A')).toBe(true);
    expect(metroIds.has('L3')).toBe(true);
    expect(metroIds.has('L7')).toBe(true);
    expect(metroIds.has('MONO')).toBe(false);
    expect(metroIds.has('L4')).toBe(false);
  });

  it('shows zero Metro trains at 02:30 AM and includes exact GTFS Local trains during day', () => {
    const deadNight = new Date(2026, 11, 28, 2, 30, 0);
    expect(getActiveScheduledTrains(idx, deadNight).filter((t) => t.kind === 'metro').length).toBe(0);

    const raw = JSON.parse(fs.readFileSync(RAIL_JSON, 'utf8'));
    setRailTimetableForTest(raw);
    const monMorning = new Date(2026, 11, 28, 8, 45, 0);
    const active = getActiveScheduledTrains(idx, monMorning);
    expect(active.some((t) => t.kind === 'rail')).toBe(true);
    expect(active.some((t) => t.kind === 'metro')).toBe(true);
    expect(active.every((t) => Number.isFinite(t.x) && Number.isFinite(t.y))).toBe(true);
  });
});
