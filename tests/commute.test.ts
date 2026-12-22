import { beforeEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/network.json';
import { coachCount, myCoach, setMyCoach, standTip } from '../src/core/coach';
import { setMyGate } from '../src/core/gates';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute, type RideLeg } from '../src/core/router';
import { createTrackerState, setManualPosition } from '../src/core/tracker';
import { advanceTripLeg, createActiveTrip, hasBoardedNextLeg, nextChange } from '../src/core/trip';
import type { NetworkData } from '../src/data/types';

const idx = buildIndex(raw as unknown as NetworkData);
const ride = (from: string, to: string): RideLeg =>
  planRoute(idx, from, to, { trainSpeed: 'fast' })!.legs.find((l): l is RideLeg => l.kind === 'ride')!;

describe('my coach', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
  });

  it('keeps one coach per station and direction, and adds the saved gate', () => {
    const south = ride('m1_versova', 'm1_andheri');
    const north = ride('m1_ghatkopar', 'm1_andheri');
    expect(standTip(idx, south)).toBeNull();
    setMyCoach(idx, south, 3);
    expect(myCoach(idx, south)).toBe(3);
    expect(myCoach(idx, north)).toBeNull();
    setMyGate('m1_andheri', '5A');
    expect(standTip(idx, south)).toBe('Stand near coach 3 from the front for gate 5A');
    setMyCoach(idx, south, null);
    expect(myCoach(idx, south)).toBeNull();
  });

  it('knows train lengths only where they are known', () => {
    expect(coachCount(idx, 'L1')).toBe(4);
    expect(coachCount(idx, 'WR')).toBe(15);
    expect(coachCount(idx, 'HR')).toBe(12);
    expect(coachCount(idx, 'L2B')).toBeNull();
    setMyCoach(idx, ride('m1_versova', 'm1_andheri'), 9);
    expect(myCoach(idx, ride('m1_versova', 'm1_andheri'))).toBeNull();
  });
});

describe('changing trains', () => {
  const plan = planRoute(idx, 'm1_versova', 'r_thane', { trainSpeed: 'fast' })!;
  const trip = createActiveTrip(plan, 1);
  const rung = { ...trip, alertedLegs: trip.alertedLegs.map((_, i) => i === trip.activeLegIndex) };
  const next = nextChange(trip)!;
  const line = idx.lineMap.get(next.ride.lineId)!;
  const way = line.stations.indexOf(next.ride.toId) > line.stations.indexOf(next.ride.fromId) ? 1 : -1;
  const at = (stationId: string, dir: 1 | -1 | 0) => setManualPosition(createTrackerState(), idx, stationId, line.id, dir, 1);
  const beyond = line.stations[line.stations.indexOf(next.ride.fromId) + way];

  it('finds the walk and the next train', () => {
    expect(next.walk?.toId).toBe('r_ghatkopar');
    expect(next.ride.toId).toBe('r_thane');
    expect(nextChange(advanceTripLeg(trip)!)).toBeNull();
  });

  it('moves on only when the alarm has rung and the rider is riding the right way', () => {
    expect(hasBoardedNextLeg(idx, rung, at(beyond, way))).toBe(true);
    expect(hasBoardedNextLeg(idx, trip, at(beyond, way))).toBe(false);
    expect(hasBoardedNextLeg(idx, rung, at(next.ride.fromId, way))).toBe(false);
    expect(hasBoardedNextLeg(idx, rung, at(beyond, (way * -1) as 1 | -1))).toBe(false);
    expect(hasBoardedNextLeg(idx, rung, at(beyond, 0))).toBe(false);
  });
});
