import { describe, expect, it } from 'vitest';
import raw from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { evaluateTripAlarm } from '../src/core/alarm';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute } from '../src/core/router';
import { createTrackerState, setManualPosition } from '../src/core/tracker';
import { createActiveTrip } from '../src/core/trip';
import { tripStops } from '../src/core/tripStops';

const idx = buildIndex(raw as unknown as NetworkData);
const NOW = 1_000_000;
const trip = (from: string, to: string) =>
  createActiveTrip(planRoute(idx, from, to, { trainSpeed: 'slow' })!, NOW);
const at = (id: string) => ({ lat: idx.stationMap.get(id)!.lat, lng: idx.stationMap.get(id)!.lng });

describe('stops sent to the phone alarm', () => {
  it('rings from the station before the stop, or two before', () => {
    const t = trip('m1_versova', 'm1_ghatkopar');
    const leg = t.plan.legs[0];
    if (leg.kind !== 'ride') throw new Error('expected a ride');
    for (const lead of [1, 2] as const) {
      const [stop, ...rest] = tripStops(idx, t, null, lead, NOW)!;
      expect(rest).toEqual([]);
      expect(stop.title).toBe('Get off at Ghatkopar');
      expect(stop.points[0]).toMatchObject(at(leg.path.at(-1 - lead)!));
      expect(stop.points.at(-1)).toMatchObject(at('m1_ghatkopar'));
    }
  });

  it('lists every change in order and drops the ones already rung', () => {
    const t = trip('m1_versova', 'r_borivali');
    const all = tripStops(idx, t, null, 1, NOW)!;
    expect(all.length).toBeGreaterThan(1);
    expect(all[0].title).toMatch(/^Change at/);
    expect(all.at(-1)!.title).toMatch(/^Get off at Borivali/);
    const alertedLegs = [...t.alertedLegs];
    alertedLegs[t.activeLegIndex] = true;
    expect(tripStops(idx, { ...t, alertedLegs }, null, 1, NOW)).toEqual(all.slice(1));
  });

  it('does not ring on the platform when a fast train has only one stop to go', () => {
    const plan = planRoute(idx, 'm1_versova', 'r_borivali', { trainSpeed: 'fast' })!;
    const t = createActiveTrip(plan, NOW);
    const i = plan.legs.length - 1;
    const leg = plan.legs[i];
    if (leg.kind !== 'ride') throw new Error('expected a ride');
    expect(leg.path).toEqual(['r_andheri', 'r_borivali']);
    const last = tripStops(idx, t, null, 1, NOW)!.at(-1)!;
    expect(last.points).toEqual([{ ...at('r_borivali'), radiusM: 1300 }]);

    const riding = { ...t, activeLegIndex: i };
    const from = (id: string) => {
      const line = idx.lineMap.get(leg.lineId)!;
      const dir = line.stations.indexOf('r_borivali') > line.stations.indexOf('r_andheri') ? 1 : -1;
      return setManualPosition(createTrackerState(), idx, id, leg.lineId, dir, NOW, { rideMode: 'local' });
    };
    expect(evaluateTripAlarm(idx, riding, null, false, from('r_andheri')).hit).toBe(false);
    expect(evaluateTripAlarm(idx, riding, null, false, from('r_borivali')).hit).toBe(true);
  });

  it('separates a finished alarm from no alarm', () => {
    const single = { stationId: 'm1_andheri', fired: false };
    expect(tripStops(idx, null, single, 1)).toHaveLength(1);
    expect(tripStops(idx, null, { ...single, fired: true }, 1)).toEqual([]);
    expect(tripStops(idx, null, null, 1)).toBeNull();
  });

  it('does not wake up for a trip left from another day', () => {
    expect(tripStops(idx, trip('m1_versova', 'm1_ghatkopar'), null, 1, NOW + 24 * 3_600_000)).toBeNull();
  });
});
