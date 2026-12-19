import { describe, it, expect } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { buildIndex } from '../src/core/networkIndex';
import {
  createTrackerState,
  onGpsFix,
  setManualPosition,
  tickDeadReckoning,
  type TrackerState,
} from '../src/core/tracker';
import { planRoute, type RideLeg, type RoutePlan } from '../src/core/router';
import {
  advanceTripLeg,
  createActiveTrip,
  getCurrentTripLeg,
  hasMoreRideLegs,
} from '../src/core/trip';
import { evaluateTripAlarm } from '../src/core/alarm';

const idx = buildIndex(network as NetworkData);

function makeGpsTrackerAt(
  stationId: string,
  lineId: string,
  dir: -1 | 0 | 1,
): TrackerState {
  const st = idx.stationMap.get(stationId)!;
  const line = idx.lineMap.get(lineId)!;
  const stIdx = line.stations.indexOf(stationId);
  const tMeters = stIdx >= 0 ? line.cumDist[stIdx] : null;
  let tr = createTrackerState();
  tr = onGpsFix(tr, idx, { lat: st.lat, lng: st.lng, acc: 15, time: 1_000 });
  return {
    ...tr,
    gpsActive: true,
    line: lineId,
    t: tMeters,
    lastT: tMeters,
    dir,
    state: {
      state: 'at',
      line: lineId,
      stationId,
      t: 0,
      distM: 0,
      nearby: tr.state?.nearby ?? [],
      ambiguousLine: null,
      est: false,
    },
  };
}

describe('fast/slow multimodal router', () => {
  it('routes Virar -> Churchgate faster in fast mode with fast service legs', () => {
    const fast = planRoute(idx, 'r_virar', 'r_churchgate', { trainSpeed: 'fast' });
    const slow = planRoute(idx, 'r_virar', 'r_churchgate', { trainSpeed: 'slow' });

    expect(fast).not.toBeNull();
    expect(slow).not.toBeNull();
    expect(fast!.trainSpeed).toBe('fast');
    expect(slow!.trainSpeed).toBe('slow');
    expect(fast!.totalMinutes).toBeLessThan(slow!.totalMinutes);
    expect(fast!.totalStops).toBeLessThan(slow!.totalStops);

    const fastRides = fast!.legs.filter((l): l is RideLeg => l.kind === 'ride');
    expect(fastRides.length).toBeGreaterThanOrEqual(1);
    expect(fastRides.some((l) => l.service === 'fast')).toBe(true);
    expect(fastRides[0].lineId).toBe('WR');
    expect(fastRides[0].towards).toBe('Churchgate');

    const slowRides = slow!.legs.filter((l): l is RideLeg => l.kind === 'ride');
    expect(slowRides.every((l) => l.service === 'slow')).toBe(true);
  });

  it('handles Fast + Slow handoff on Andheri -> Matunga Road without overshooting or failing (Review Focus #4)', () => {
    const plan = planRoute(idx, 'r_andheri', 'r_matungaroad', { trainSpeed: 'fast' });
    const slowOnly = planRoute(idx, 'r_andheri', 'r_matungaroad', { trainSpeed: 'slow' });

    expect(plan).not.toBeNull();
    expect(slowOnly).not.toBeNull();
    expect(plan!.fromId).toBe('r_andheri');
    expect(plan!.toId).toBe('r_matungaroad');
    expect(plan!.totalMinutes).toBeLessThanOrEqual(slowOnly!.totalMinutes);

    const rides = plan!.legs.filter((l): l is RideLeg => l.kind === 'ride');
    expect(rides.length).toBe(2);
    expect(rides[0].lineId).toBe('WR');
    expect(rides[0].service).toBe('fast');
    expect(rides[0].fromId).toBe('r_andheri');
    expect(rides[1].lineId).toBe('WR');
    expect(rides[1].service).toBe('slow');
    expect(rides[1].toId).toBe('r_matungaroad');
    expect(rides[0].toId).toBe(rides[1].fromId);
    expect(plan!.changes).toBe(1);

    // Every stop in slow leg should move monotonically toward r_matungaroad without overshooting past Dadar
    expect(rides[1].path).not.toContain('r_prabhadevi');
  });

  it('handles Fast + Slow handoff on Andheri -> Lower Parel via Dadar', () => {
    const plan = planRoute(idx, 'r_andheri', 'r_lowerparel', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();
    const rides = plan!.legs.filter((l): l is RideLeg => l.kind === 'ride');
    expect(rides.length).toBe(2);
    expect(rides[0].service).toBe('fast');
    expect(rides[0].path).toEqual(['r_andheri', 'r_bandra', 'r_dadar']);
    expect(rides[1].service).toBe('slow');
    expect(rides[1].path).toEqual(['r_dadar', 'r_prabhadevi', 'r_lowerparel']);
  });

  it('uses the 3-min Parel <-> Prabhadevi walk link for Parel -> Lower Parel', () => {
    const plan = planRoute(idx, 'r_parel', 'r_lowerparel', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();
    expect(plan!.legs[0].kind).toBe('walk');
    if (plan!.legs[0].kind === 'walk') {
      expect(plan!.legs[0].fromId).toBe('r_parel');
      expect(plan!.legs[0].toId).toBe('r_prabhadevi');
      expect(plan!.legs[0].minutes).toBe(3);
    }
    expect(plan!.legs[1].kind).toBe('ride');
    if (plan!.legs[1].kind === 'ride') {
      expect(plan!.legs[1].lineId).toBe('WR');
      expect(plan!.legs[1].fromId).toBe('r_prabhadevi');
      expect(plan!.legs[1].toId).toBe('r_lowerparel');
    }

    // ActiveTrip skips leading walk leg and starts on the first ride leg
    const trip = createActiveTrip(plan!, 10_000);
    expect(trip.activeLegIndex).toBe(1);
    expect(getCurrentTripLeg(trip)?.kind).toBe('ride');
    expect(hasMoreRideLegs(trip)).toBe(false);
  });

  it('excludes suspended (MONO) and upcoming (L4) lines unless explicitly enabled', () => {
    expect(planRoute(idx, 'mo_antophill', 'mo_wadaladepot', { trainSpeed: 'fast' })).toBeNull();
    expect(planRoute(idx, 'm4_majiwada', 'm4_gaimukh', { trainSpeed: 'fast' })).toBeNull();

    const monoPlan = planRoute(idx, 'mo_antophill', 'mo_wadaladepot', {
      trainSpeed: 'fast',
      includeSuspended: true,
    });
    expect(monoPlan).not.toBeNull();
    expect(monoPlan!.legs[0].kind).toBe('ride');
    if (monoPlan!.legs[0].kind === 'ride') {
      expect(monoPlan!.legs[0].service).toBe('mono');
    }

    const l4Plan = planRoute(idx, 'm4_majiwada', 'm4_gaimukh', {
      trainSpeed: 'fast',
      includeUpcoming: true,
    });
    expect(l4Plan).not.toBeNull();
    expect(l4Plan!.legs[0].kind).toBe('ride');
    if (l4Plan!.legs[0].kind === 'ride') {
      expect(l4Plan!.legs[0].service).toBe('metro');
    }
  });

  it('merges same-family fast edges across CR -> CRK cleanly', () => {
    const plan = planRoute(idx, 'r_csmt', 'r_karjat', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();
    const rides = plan!.legs.filter((l): l is RideLeg => l.kind === 'ride');
    expect(rides.length).toBe(1);
    expect(rides[0].service).toBe('fast');
    expect(rides[0].fromId).toBe('r_csmt');
    expect(rides[0].toId).toBe('r_karjat');
    expect(rides[0].towards).toBe('Khopoli');
    expect(rides[0].stops).toBe(rides[0].path.length - 1);
  });

  it('returns null when origin equals destination or station is unknown', () => {
    expect(planRoute(idx, 'r_dadar', 'r_dadar', { trainSpeed: 'fast' })).toBeNull();
    expect(planRoute(idx, 'no_such_station', 'r_dadar', { trainSpeed: 'fast' })).toBeNull();
  });
});

describe('multi-leg ActiveTrip and alarm evaluation engine', () => {
  it('alerts 1 stop early on a 1-stop first leg and advances cleanly to Leg 2 without re-firing Leg 1 (Review Focus #2)', () => {
    const plan = planRoute(idx, 'm1_sakinaka', 'm3_bkc', { trainSpeed: 'fast' });
    expect(plan).not.toBeNull();

    // Verify route structure: L1 Sakinaka -> Marol Naka (1 stop), Walk -> m3_marolnaka, L3 -> m3_bkc
    const rides = plan!.legs.filter((l): l is RideLeg => l.kind === 'ride');
    expect(rides.length).toBe(2);
    expect(rides[0].lineId).toBe('L1');
    expect(rides[0].fromId).toBe('m1_sakinaka');
    expect(rides[0].toId).toBe('m1_marolnaka');
    expect(rides[0].stops).toBe(1);
    expect(rides[1].lineId).toBe('L3');
    expect(rides[1].fromId).toBe('m3_marolnaka');
    expect(rides[1].toId).toBe('m3_bkc');

    const trip1 = createActiveTrip(plan!, 1_000);
    expect(trip1.activeLegIndex).toBe(0);
    expect(trip1.alertedLegs).toEqual([false, false, false]);
    expect(hasMoreRideLegs(trip1)).toBe(true);

    // Note: on L1, Marol Naka (index 7) is West of Sakinaka (index 8), so Sakinaka -> Marol Naka is dir = -1 (towards Versova).
    let tracker = setManualPosition(createTrackerState(), idx, 'm1_sakinaka', 'L1', -1, 1_000);
    const alarm1 = evaluateTripAlarm(idx, trip1, null, false, tracker);
    expect(alarm1.active).toBe(true);
    expect(alarm1.hit).toBe(true);
    expect(alarm1.kind).toBe('interchange');
    expect(alarm1.targetId).toBe('m1_marolnaka');
    expect(alarm1.stopsLeft).toBe(1);
    expect(alarm1.message).toMatch(/Marol Naka/i);

    // Moving the opposite way (dir = 1 towards Ghatkopar) warns wrong direction and does not fire
    const wrongDirTracker = setManualPosition(createTrackerState(), idx, 'm1_sakinaka', 'L1', 1, 1_000);
    const wrongAlarm = evaluateTripAlarm(idx, trip1, null, false, wrongDirTracker);
    expect(wrongAlarm.hit).toBe(false);
    expect(wrongAlarm.stopsLeft).toBeLessThan(0);
    expect(wrongAlarm.message).toMatch(/wrong direction/i);

    // Advancing trip marks Leg 1 alerted, skips walk leg, moves to Leg 2 (m3_marolnaka -> m3_bkc)
    const trip2 = advanceTripLeg(trip1);
    expect(trip2).not.toBeNull();
    expect(trip1.alertedLegs[0]).toBe(false); // immutable
    expect(trip2!.alertedLegs[0]).toBe(true);
    expect(trip2!.activeLegIndex).toBe(2);
    expect(hasMoreRideLegs(trip2!)).toBe(false);
    const leg2 = getCurrentTripLeg(trip2!);
    expect(leg2?.kind).toBe('ride');
    if (leg2?.kind === 'ride') {
      expect(leg2.lineId).toBe('L3');
      expect(leg2.toId).toBe('m3_bkc');
    }

    // While still on L1 at Sakinaka (manual), Leg 2 does not hit and Leg 1 does not re-fire
    const afterAdvanceOnL1 = evaluateTripAlarm(idx, trip2, null, false, tracker);
    expect(afterAdvanceOnL1.hit).toBe(false);
    expect(afterAdvanceOnL1.targetId).toBe('m3_bkc');

    // Also test a 1-stop first leg moving in dir = +1 (m1_airportroad -> m1_marolnaka -> m3_bkc)
    const planPlusDir = planRoute(idx, 'm1_airportroad', 'm3_bkc', { trainSpeed: 'fast' })!;
    const tripPlus = createActiveTrip(planPlusDir, 2_000);
    const trackerPlus = setManualPosition(createTrackerState(), idx, 'm1_airportroad', 'L1', 1, 2_000);
    const alarmPlus = evaluateTripAlarm(idx, tripPlus, null, false, trackerPlus);
    expect(alarmPlus.hit).toBe(true);
    expect(alarmPlus.kind).toBe('interchange');
    expect(alarmPlus.targetId).toBe('m1_marolnaka');
    expect(alarmPlus.stopsLeft).toBe(1);

    // Advancing past the final ride leg returns null
    expect(advanceTripLeg(trip2!)).toBeNull();
  });

  it('fires final stop alarm 1 stop early (at left===1, between left===0) and falls back to <1300m in GPS mode', () => {
    const l3 = idx.lineMap.get('L3')!;
    const bkcIdx = l3.stations.indexOf('m3_bkc');
    const vidyanagariIdx = l3.stations.indexOf('m3_vidyanagari');

    // 1. At m3_vidyanagari moving towards m3_bkc (dir = 1): left === 1 -> hit === true
    let tracker = setManualPosition(createTrackerState(), idx, 'm3_vidyanagari', 'L3', 1, 1_000);
    const atOneStopAway = evaluateTripAlarm(idx, null, 'm3_bkc', false, tracker);
    expect(atOneStopAway.active).toBe(true);
    expect(atOneStopAway.kind).toBe('final');
    expect(atOneStopAway.targetId).toBe('m3_bkc');
    expect(atOneStopAway.stopsLeft).toBe(1);
    expect(atOneStopAway.hit).toBe(true);

    // 2. At m3_csmiat1 (2 stops away from m3_bkc): left === 2 -> hit === false
    tracker = setManualPosition(createTrackerState(), idx, 'm3_csmiat1', 'L3', 1, 1_000);
    const twoStopsAway = evaluateTripAlarm(idx, null, 'm3_bkc', false, tracker);
    expect(twoStopsAway.stopsLeft).toBe(3); // CSMI T1 -> Santacruz -> Vidyanagari -> BKC
    expect(twoStopsAway.hit).toBe(false);

    // 3. Between m3_vidyanagari and m3_bkc: left === 0 -> hit === true
    const mid = (l3.cumDist[vidyanagariIdx] + l3.cumDist[bkcIdx]) / 2;
    const betweenState: TrackerState = {
      ...setManualPosition(createTrackerState(), idx, 'm3_vidyanagari', 'L3', 1, 1_000),
      t: mid,
      state: {
        state: 'between',
        line: 'L3',
        fromId: 'm3_vidyanagari',
        toId: 'm3_bkc',
        t: 0.5,
        distM: 0,
        nearby: [],
        ambiguousLine: null,
        est: true,
      },
    };
    const betweenNext = evaluateTripAlarm(idx, null, 'm3_bkc', false, betweenState);
    expect(betweenNext.hit).toBe(true);
    expect(betweenNext.message).toMatch(/next stop/i);

    // Once singleFired === true, does not re-fire
    const alreadyFired = evaluateTripAlarm(idx, null, 'm3_bkc', true, betweenState);
    expect(alreadyFired.active).toBe(true);
    expect(alreadyFired.hit).toBe(false);

    // 4. Distance fallback: off target line in GPS mode within 1300 m -> hit === true
    // m1_marolnaka and m3_marolnaka are ~100 m apart on different lines
    const gpsOnL1 = makeGpsTrackerAt('m1_marolnaka', 'L1', 0);
    const gpsFallback = evaluateTripAlarm(idx, null, 'm3_marolnaka', false, gpsOnL1);
    expect(gpsFallback.active).toBe(true);
    expect(gpsFallback.stopsLeft).toBeNull();
    expect(gpsFallback.distM).not.toBeNull();
    expect(gpsFallback.distM!).toBeLessThan(1300);
    expect(gpsFallback.hit).toBe(true);

    // Same proximity in manual mode (dir = 0) does NOT fire distance fallback
    const manualOnL1 = setManualPosition(createTrackerState(), idx, 'm1_marolnaka', 'L1', 0, 1_000);
    const manualFallback = evaluateTripAlarm(idx, null, 'm3_marolnaka', false, manualOnL1);
    expect(manualFallback.hit).toBe(false);

    // Off-line GPS far away (> 1300 m) does NOT fire
    const gpsFar = makeGpsTrackerAt('m1_versova', 'L1', 1);
    const farFallback = evaluateTripAlarm(idx, null, 'm3_bkc', false, gpsFar);
    expect(farFallback.distM!).toBeGreaterThan(1300);
    expect(farFallback.hit).toBe(false);
  });

  it('projects fast-leg intermediate stations onto leg.path stops cleanly', () => {
    const plan: RoutePlan = planRoute(idx, 'r_andheri', 'r_dadar', { trainSpeed: 'fast' })!;
    const trip = createActiveTrip(plan, 1_000);
    const leg = getCurrentTripLeg(trip)!;
    expect(leg.kind).toBe('ride');
    if (leg.kind === 'ride') {
      expect(leg.service).toBe('fast');
      expect(leg.path).toEqual(['r_andheri', 'r_bandra', 'r_dadar']);
    }

    // Passing Santacruz (between fast stops Andheri and Bandra) heading South (dir = -1):
    // still 2 fast stops remaining (Bandra, Dadar) -> must NOT fire Dadar alert prematurely!
    const atSantacruz = setManualPosition(createTrackerState(), idx, 'r_santacruz', 'WR', -1, 1_000);
    const alarmAtSantacruz = evaluateTripAlarm(idx, trip, null, false, atSantacruz);
    expect(alarmAtSantacruz.hit).toBe(false);
    expect(alarmAtSantacruz.stopsLeft).toBe(2);

    // At Bandra (fast stop 1 stop before Dadar) -> fires!
    const atBandra = setManualPosition(createTrackerState(), idx, 'r_bandra', 'WR', -1, 1_000);
    const alarmAtBandra = evaluateTripAlarm(idx, trip, null, false, atBandra);
    expect(alarmAtBandra.hit).toBe(true);
    expect(alarmAtBandra.stopsLeft).toBe(1);

    // Passing Matunga Road (between fast stops Bandra and Dadar) -> Next stop is Dadar!
    const atMatungaRoad = setManualPosition(createTrackerState(), idx, 'r_matungaroad', 'WR', -1, 1_000);
    const alarmAtMatungaRoad = evaluateTripAlarm(idx, trip, null, false, atMatungaRoad);
    expect(alarmAtMatungaRoad.hit).toBe(true);
    expect(alarmAtMatungaRoad.stopsLeft).toBe(1);
    expect(alarmAtMatungaRoad.message).toMatch(/next stop/i);

    // Dead-reckoning step from Bandra also keeps alarm consistent
    const afterTick = tickDeadReckoning(atBandra, idx, 60_000);
    const alarmAfterTick = evaluateTripAlarm(idx, trip, null, false, afterTick);
    expect(alarmAfterTick.hit).toBe(true);
  });

  it('handles CR fast/slow savings, walk-only transfer, empty tracker, and already-alerted trip leg', () => {
    const crFast = planRoute(idx, 'r_csmt', 'r_kalyan', { trainSpeed: 'fast' });
    const crSlow = planRoute(idx, 'r_csmt', 'r_kalyan', { trainSpeed: 'slow' });
    expect(crFast).not.toBeNull();
    expect(crSlow).not.toBeNull();
    expect(crFast!.totalMinutes).toBeLessThan(crSlow!.totalMinutes);
    expect(crFast!.legs[0].kind).toBe('ride');
    if (crFast!.legs[0].kind === 'ride') {
      expect(crFast!.legs[0].service).toBe('fast');
    }

    // Direct walk-only route between Parel and Prabhadevi
    const walkOnly = planRoute(idx, 'r_parel', 'r_prabhadevi', { trainSpeed: 'fast' });
    expect(walkOnly).not.toBeNull();
    expect(walkOnly!.legs).toHaveLength(1);
    expect(walkOnly!.legs[0].kind).toBe('walk');
    expect(walkOnly!.totalStops).toBe(0);
    expect(walkOnly!.changes).toBe(0);

    // Inactive alarm when neither trip nor singleDestId is active
    const emptyTracker = createTrackerState();
    const idleAlarm = evaluateTripAlarm(idx, null, null, false, emptyTracker);
    expect(idleAlarm.active).toBe(false);
    expect(idleAlarm.hit).toBe(false);

    // Waiting for position when singleDestId is set before any fix
    const waitingAlarm = evaluateTripAlarm(idx, null, 'm3_bkc', false, emptyTracker);
    expect(waitingAlarm.active).toBe(true);
    expect(waitingAlarm.hit).toBe(false);
    expect(waitingAlarm.distM).toBeNull();
    expect(waitingAlarm.stopsLeft).toBeNull();
    expect(waitingAlarm.message).toMatch(/waiting for position/i);

    // Already alerted leg in trip suppresses hit even while at trigger station
    const plan = planRoute(idx, 'm1_sakinaka', 'm3_bkc', { trainSpeed: 'fast' })!;
    const trip = createActiveTrip(plan, 1_000);
    trip.alertedLegs[0] = true;
    const tracker = setManualPosition(createTrackerState(), idx, 'm1_sakinaka', 'L1', -1, 1_000);
    const suppressed = evaluateTripAlarm(idx, trip, null, false, tracker);
    expect(suppressed.active).toBe(true);
    expect(suppressed.hit).toBe(false);
  });
});
