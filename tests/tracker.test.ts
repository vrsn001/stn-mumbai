import { describe, it, expect } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { hav } from '../src/core/geo';
import { buildIndex } from '../src/core/networkIndex';
import {
  createTrackerState,
  getInterpolatedCoord,
  setManualPosition,
  onGpsFix,
  tickDeadReckoning,
  switchLine,
  flipDirection,
  toggleEstimating,
  snapToStation,
  stopGps,
  reclaimLiveGps,
} from '../src/core/tracker';

const idx = buildIndex(network as NetworkData);

function midpoint(aId: string, bId: string): { lat: number; lng: number } {
  const a = idx.stationMap.get(aId)!;
  const b = idx.stationMap.get(bId)!;
  return { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 };
}

describe('tracker state machine & underground dead-reckoning', () => {
  it('initializes clean decoupled state via createTrackerState()', () => {
    const st = createTrackerState();
    expect(st.gpsActive).toBe(false);
    expect(st.mode).toBeNull();
    expect(st.estimating).toBe(false);
    expect(st.line).toBeNull();
    expect(st.lockedLine).toBeNull();
    expect(st.t).toBeNull();
    expect(st.dir).toBe(0);
    expect(st.lastT).toBeNull();
    expect(st.lastFixTime).toBe(0);
    expect(st.fix).toBeNull();
    expect(st.speedMps).toBeNull();
    expect(st.consecutiveGoodGps).toBe(0);
    expect(st.state).toBeNull();
    expect(st.estCoord).toBeNull();
  });

  it('interpolates coordinates accurately along a line via getInterpolatedCoord()', () => {
    const l3 = idx.lineMap.get('L3')!;
    const bkcIdx = l3.stations.indexOf('m3_bkc');
    const bkc = idx.stationMap.get('m3_bkc')!;
    const dharavi = idx.stationMap.get('m3_dharavi')!;

    const atBkc = getInterpolatedCoord(idx, 'L3', l3.cumDist[bkcIdx]);
    expect(atBkc).not.toBeNull();
    expect(atBkc!.lat).toBeCloseTo(bkc.lat, 6);
    expect(atBkc!.lng).toBeCloseTo(bkc.lng, 6);

    const midT = (l3.cumDist[bkcIdx] + l3.cumDist[bkcIdx + 1]) / 2;
    const atMid = getInterpolatedCoord(idx, 'L3', midT);
    expect(atMid!.lat).toBeCloseTo((bkc.lat + dharavi.lat) / 2, 6);
    expect(atMid!.lng).toBeCloseTo((bkc.lng + dharavi.lng) / 2, 6);

    // Clamps cleanly at bounds and returns null for unknown line
    const first = idx.stationMap.get(l3.stations[0])!;
    const last = idx.stationMap.get(l3.stations[l3.stations.length - 1])!;
    expect(getInterpolatedCoord(idx, 'L3', -500)).toEqual({ lat: first.lat, lng: first.lng });
    expect(getInterpolatedCoord(idx, 'L3', 1e9)).toEqual({ lat: last.lat, lng: last.lng });
    expect(getInterpolatedCoord(idx, 'NO_SUCH_LINE', 100)).toBeNull();
  });

  it('runs underground manual dead-reckoning on L3 without GPS (Review Focus #1)', () => {
    const l3 = idx.lineMap.get('L3')!;
    const bkcIdx = l3.stations.indexOf('m3_bkc');
    const bkc = idx.stationMap.get('m3_bkc')!;

    let st = createTrackerState();
    expect(st.gpsActive).toBe(false);

    st = setManualPosition(st, idx, 'm3_bkc', 'L3', 1, 1_000);
    expect(st.gpsActive).toBe(false);
    expect(st.mode).toBe('manual');
    expect(st.estimating).toBe(true);
    expect(st.lockedLine).toBe('L3');
    expect(st.line).toBe('L3');
    expect(st.dir).toBe(1);
    expect(st.t).toBeCloseTo(l3.cumDist[bkcIdx], 5);
    expect(st.state?.state).toBe('at');
    expect(st.state?.stationId).toBe('m3_bkc');
    expect(st.state?.est).toBe(true);
    expect(st.state?.nearby).toHaveLength(6);
    expect(st.estCoord).toEqual({ lat: bkc.lat, lng: bkc.lng });

    // Advance 90s along L3: expected delta = (35 / 3.6) * 0.8 * 90 = 700 m
    const after90 = tickDeadReckoning(st, idx, 91_000);
    const expectedT = l3.cumDist[bkcIdx] + (l3.avgSpeedKmh / 3.6) * 0.8 * 90;
    expect(after90.t).toBeCloseTo(expectedT, 3);
    expect(after90.state?.est).toBe(true);
    expect(after90.state?.state).toBe('between');
    expect(after90.state?.fromId).toBe('m3_bkc');
    expect(after90.state?.toId).toBe('m3_dharavi');
    expect(after90.state?.t).toBeGreaterThan(0);
    expect(after90.state?.t).toBeLessThan(1);
    expect(after90.estCoord).not.toBeNull();
    expect(after90.estCoord!.lat).not.toBeCloseTo(bkc.lat, 5);
    expect(after90.state?.nearby).toHaveLength(6);

    // Nearest station from estCoord should match distance from estCoord, not origin station
    const topNearby = after90.state!.nearby[0];
    const topSt = idx.stationMap.get(topNearby.stationId)!;
    expect(topNearby.distM).toBeCloseTo(
      hav(after90.estCoord!.lat, after90.estCoord!.lng, topSt.lat, topSt.lng),
      3,
    );

    // Stepping 18 x 5s ticks reaches the same position as one 90s jump
    let stepped = st;
    for (let ms = 6_000; ms <= 91_000; ms += 5_000) {
      stepped = tickDeadReckoning(stepped, idx, ms);
    }
    expect(stepped.t).toBeCloseTo(after90.t!, 3);
    expect(stepped.estCoord!.lat).toBeCloseTo(after90.estCoord!.lat, 6);
    expect(stepped.estCoord!.lng).toBeCloseTo(after90.estCoord!.lng, 6);

    // Advancing far past the end clamps cleanly to the terminal station
    const clampedEnd = tickDeadReckoning(after90, idx, 10_000_000);
    expect(clampedEnd.t).toBe(l3.cumDist[l3.cumDist.length - 1]);
    expect(clampedEnd.state?.state).toBe('at');
    expect(clampedEnd.state?.stationId).toBe(l3.stations[l3.stations.length - 1]);
  });

  it('keeps PIN STATIC (dir === 0) stationary and makes tickDeadReckoning a no-op', () => {
    const l3 = idx.lineMap.get('L3')!;
    const bkcIdx = l3.stations.indexOf('m3_bkc');

    const st = setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 0, 5_000);
    expect(st.mode).toBe('manual');
    expect(st.lockedLine).toBe('L3');
    expect(st.dir).toBe(0);
    expect(st.estimating).toBe(false);
    expect(st.t).toBeCloseTo(l3.cumDist[bkcIdx], 5);
    expect(st.state?.state).toBe('at');
    expect(st.state?.est).toBe(false);

    const afterTick = tickDeadReckoning(st, idx, 125_000);
    expect(afterTick.t).toBe(st.t);
    expect(afterTick.estimating).toBe(false);
    expect(afterTick.estCoord).toEqual(st.estCoord);
    expect(afterTick.state).toEqual(st.state);
  });

  it('enforces coarse-fix reclaim gate on manual underground / lockedLine (Review Focus #1 & #3)', () => {
    let st = setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 1, 1_000);
    st = { ...st, gpsActive: true };

    // Use a surface WR station (Dadar) that would otherwise snap to WR if not gated
    const dadar = idx.stationMap.get('r_dadar')!;
    const aarey = idx.stationMap.get('m3_aareyjvlr')!;

    // 1. Coarse fix (acc = 250 m) must be ignored
    const afterCoarse = onGpsFix(st, idx, {
      lat: dadar.lat,
      lng: dadar.lng,
      acc: 250,
      time: 5_000,
    });
    expect(afterCoarse.mode).toBe('manual');
    expect(afterCoarse.line).toBe('L3');
    expect(afterCoarse.lockedLine).toBe('L3');
    expect(afterCoarse.dir).toBe(1);
    expect(afterCoarse.estimating).toBe(true);
    expect(afterCoarse.consecutiveGoodGps).toBe(0);

    // Null accuracy fix must also be ignored
    const afterNullAcc = onGpsFix(afterCoarse, idx, {
      lat: dadar.lat,
      lng: dadar.lng,
      acc: null,
      time: 6_000,
    });
    expect(afterNullAcc.mode).toBe('manual');
    expect(afterNullAcc.consecutiveGoodGps).toBe(0);

    // 2. Single good fix (acc = 40 m) increments consecutiveGoodGps = 1 without reclaiming
    const afterGood1 = onGpsFix(afterNullAcc, idx, {
      lat: aarey.lat,
      lng: aarey.lng,
      acc: 40,
      time: 10_000,
    });
    expect(afterGood1.consecutiveGoodGps).toBe(1);
    expect(afterGood1.mode).toBe('manual');
    expect(afterGood1.lockedLine).toBe('L3');
    expect(afterGood1.estimating).toBe(true);

    // Coarse fix between good fixes resets streak back to 0
    const afterReset = onGpsFix(afterGood1, idx, {
      lat: dadar.lat,
      lng: dadar.lng,
      acc: 250,
      time: 12_000,
    });
    expect(afterReset.consecutiveGoodGps).toBe(0);
    expect(afterReset.mode).toBe('manual');
    expect(afterReset.lockedLine).toBe('L3');

    // 3. Two consecutive good fixes (acc = 40 m) reclaim GPS mode cleanly
    const good1 = onGpsFix(afterReset, idx, {
      lat: dadar.lat,
      lng: dadar.lng,
      acc: 40,
      time: 15_000,
    });
    expect(good1.consecutiveGoodGps).toBe(1);
    expect(good1.mode).toBe('manual');

    const good2 = onGpsFix(good1, idx, {
      lat: dadar.lat,
      lng: dadar.lng,
      acc: 40,
      time: 18_000,
    });
    expect(good2.mode).toBe('gps');
    expect(good2.lockedLine).toBeNull();
    expect(good2.estimating).toBe(false);
    expect(good2.consecutiveGoodGps).toBe(0);
    expect(good2.estCoord).toBeNull();
    expect(good2.state?.stationId).toBe('r_dadar');
    expect(good2.state?.est).toBe(false);
  });

  it('reclaims live GPS immediately via reclaimLiveGps() and switches to demo on demo fix', () => {
    const manual = setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 1, 1_000);
    const reclaimed = reclaimLiveGps(manual);
    expect(reclaimed.mode).toBe('gps');
    expect(reclaimed.lockedLine).toBeNull();
    expect(reclaimed.estimating).toBe(false);
    expect(reclaimed.consecutiveGoodGps).toBe(0);

    const versova = idx.stationMap.get('m1_versova')!;
    const demoSt = onGpsFix(
      manual,
      idx,
      { lat: versova.lat, lng: versova.lng, acc: 15, spd: 9, time: 2_000 },
      undefined,
      'demo',
    );
    expect(demoSt.mode).toBe('demo');
    expect(demoSt.lockedLine).toBeNull();
    expect(demoSt.estimating).toBe(false);
    expect(demoSt.line).toBe('L1');
    expect(demoSt.speedMps).toBe(9);
  });

  it('auto-enters dead-reckoning after >=20s GPS dropout and preserves manual estimating on stopGps()', () => {
    const versova = idx.stationMap.get('m1_versova')!;
    const dnagar = idx.stationMap.get('m1_dnnagar')!;
    const mid = midpoint('m1_versova', 'm1_dnnagar');

    let st: ReturnType<typeof createTrackerState> = {
      ...createTrackerState(),
      gpsActive: true,
    };
    st = onGpsFix(st, idx, { lat: versova.lat, lng: versova.lng, acc: 15, time: 0 });
    expect(st.mode).toBe('gps');
    expect(st.line).toBe('L1');
    expect(st.dir).toBe(0);

    // Move > 25m along L1 to infer dir = +1
    st = onGpsFix(st, idx, { lat: mid.lat, lng: mid.lng, acc: 15, time: 10_000 });
    expect(st.dir).toBe(1);
    expect(st.speedMps).not.toBeNull();
    const tAtFix = st.t!;

    // < 20s since lastFixTime: tickDeadReckoning must be a no-op
    const earlyTick = tickDeadReckoning(st, idx, 29_999);
    expect(earlyTick.estimating).toBe(false);
    expect(earlyTick.t).toBe(tAtFix);

    // >= 20s since lastFixTime: enters auto-estimation and advances
    const dropoutTick = tickDeadReckoning(st, idx, 30_000);
    expect(dropoutTick.estimating).toBe(true);
    expect(dropoutTick.state?.est).toBe(true);
    expect(dropoutTick.t!).toBeGreaterThan(tAtFix);
    expect(dropoutTick.estCoord).not.toBeNull();
    expect(dropoutTick.state?.nearby).toHaveLength(6);

    // Pausing and resuming via toggleEstimating does not jump across the pause window
    const paused = toggleEstimating(dropoutTick, 35_000);
    expect(paused.estimating).toBe(false);
    const stayedPaused = tickDeadReckoning(paused, idx, 60_000);
    expect(stayedPaused.estimating).toBe(false);
    expect(stayedPaused.t).toBe(dropoutTick.t);

    const resumed = toggleEstimating(stayedPaused, 60_000);
    expect(resumed.estimating).toBe(true);
    const afterResumeTick = tickDeadReckoning(resumed, idx, 65_000);
    const l1 = idx.lineMap.get('L1')!;
    const expectedResumeAdvance = (l1.avgSpeedKmh / 3.6) * 0.8 * 5;
    expect(afterResumeTick.t! - dropoutTick.t!).toBeCloseTo(expectedResumeAdvance, 3);

    // stopGps() stops GPS-mode auto-estimation, while preserving manual estimation
    const stoppedGps = stopGps(afterResumeTick);
    expect(stoppedGps.gpsActive).toBe(false);
    expect(stoppedGps.estimating).toBe(false);

    let manual = setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 1, 1_000);
    manual = { ...manual, gpsActive: true };
    const manualAfterStop = stopGps(manual);
    expect(manualAfterStop.gpsActive).toBe(false);
    expect(manualAfterStop.mode).toBe('manual');
    expect(manualAfterStop.estimating).toBe(true);

    // Check dnagar variable reference isn't unused
    expect(dnagar.id).toBe('m1_dnnagar');
  });

  it('clamps reverse direction dead-reckoning to 0, handles edge guards on toggle/flip/reclaim', () => {
    const l1 = idx.lineMap.get('L1')!;
    // Reverse direction from m1_dnnagar clamps cleanly to 0 (Versova)
    const rev = setManualPosition(createTrackerState(), idx, 'm1_dnnagar', 'L1', -1, 1_000);
    const clampedStart = tickDeadReckoning(rev, idx, 1_000_000);
    expect(clampedStart.t).toBe(0);
    expect(clampedStart.state?.state).toBe('at');
    expect(clampedStart.state?.stationId).toBe(l1.stations[0]);

    // flipDirection from dir = 0 at end of line sets -1, and toggleEstimating stays false when dir = 0
    const atEndStatic = setManualPosition(
      createTrackerState(),
      idx,
      l1.stations[l1.stations.length - 1],
      'L1',
      0,
      2_000,
    );
    expect(toggleEstimating(atEndStatic, 3_000).estimating).toBe(false);
    expect(flipDirection(atEndStatic, idx).dir).toBe(-1);

    // reclaimLiveGps without prior GPS fix does not immediately trigger 20s GPS dropout
    const manualWithGps = {
      ...setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 1, 1_000),
      gpsActive: true,
    };
    const reclaimed = reclaimLiveGps(manualWithGps);
    expect(reclaimed.lastFixTime).toBe(0);
    const afterTick = tickDeadReckoning(reclaimed, idx, 60_000);
    expect(afterTick.estimating).toBe(false);
  });

  it('handles switchLine(), GPS corridor lock guard, flipDirection(), and snapToStation()', () => {
    const jogWr = idx.stationMap.get('r_jogeshwari')!;
    const jogL7 = idx.stationMap.get('m7_jogeshwarieast')!;

    // Start in GPS mode at Jogeshwari WR, then switchLine to L7
    let st = { ...createTrackerState(), gpsActive: true };
    st = onGpsFix(st, idx, { lat: jogWr.lat, lng: jogWr.lng, acc: 20, time: 1_000 });
    expect(st.line).toBe('WR');

    st = switchLine(st, idx, 'L7', 2_000);
    expect(st.mode).toBe('gps');
    expect(st.lockedLine).toBe('L7');
    expect(st.line).toBe('L7');
    expect(st.state?.line).toBe('L7');

    // Coarse fix pulling toward WR must not overwrite lockedLine L7
    const coarseOff = onGpsFix(st, idx, { lat: jogWr.lat, lng: jogWr.lng, acc: 250, time: 3_000 });
    expect(coarseOff.lockedLine).toBe('L7');
    expect(coarseOff.line).toBe('L7');

    // Coarse fix still matching L7 cleanly updates position along L7
    const coarseOnL7 = onGpsFix(coarseOff, idx, {
      lat: jogL7.lat,
      lng: jogL7.lng,
      acc: 120,
      time: 4_000,
    });
    expect(coarseOnL7.lockedLine).toBe('L7');
    expect(coarseOnL7.line).toBe('L7');
    expect(coarseOnL7.state?.stationId).toBe('m7_jogeshwarieast');

    // 1 good fix off L7 holds lockedLine; 2nd consecutive good fix off L7 unlocks
    const goodOff1 = onGpsFix(coarseOnL7, idx, {
      lat: jogWr.lat,
      lng: jogWr.lng,
      acc: 30,
      time: 5_000,
    });
    expect(goodOff1.lockedLine).toBe('L7');
    expect(goodOff1.consecutiveGoodGps).toBe(1);

    const goodOff2 = onGpsFix(goodOff1, idx, {
      lat: jogWr.lat,
      lng: jogWr.lng,
      acc: 30,
      time: 6_000,
    });
    expect(goodOff2.lockedLine).toBeNull();
    expect(goodOff2.line).toBe('WR');
    expect(goodOff2.consecutiveGoodGps).toBe(0);

    // flipDirection flips 1 <-> -1 and handles 0
    let man = setManualPosition(createTrackerState(), idx, 'm3_bkc', 'L3', 1, 10_000);
    man = flipDirection(man, idx);
    expect(man.dir).toBe(-1);
    man = flipDirection(man, idx);
    expect(man.dir).toBe(1);

    // Advance 90s then snapToStation('m3_dharavi') zeros drift and resets lastFixTime
    const drifted = tickDeadReckoning(man, idx, 100_000);
    expect(drifted.state?.state).toBe('between');

    const l3 = idx.lineMap.get('L3')!;
    const dharaviIdx = l3.stations.indexOf('m3_dharavi');
    const dharavi = idx.stationMap.get('m3_dharavi')!;
    const snapped = snapToStation(drifted, idx, 'm3_dharavi', 105_000);
    expect(snapped.t).toBeCloseTo(l3.cumDist[dharaviIdx], 5);
    expect(snapped.lastT).toBeCloseTo(l3.cumDist[dharaviIdx], 5);
    expect(snapped.lastFixTime).toBe(105_000);
    expect(snapped.state?.state).toBe('at');
    expect(snapped.state?.stationId).toBe('m3_dharavi');
    expect(snapped.state?.distM).toBe(0);
    expect(snapped.estCoord).toEqual({ lat: dharavi.lat, lng: dharavi.lng });

    // Next tick advances smoothly from Dharavi (no drift carryover)
    const afterSnapTick = tickDeadReckoning(snapped, idx, 110_000);
    expect(afterSnapTick.t! - l3.cumDist[dharaviIdx]).toBeCloseTo(
      (l3.avgSpeedKmh / 3.6) * 0.8 * 5,
      3,
    );
  });

  it('clears line/t/dir/lastT when locate() returns state === "off" and prevents phantom dead-reckoning', () => {
    const versova = idx.stationMap.get('m1_versova')!;
    const mid = midpoint('m1_versova', 'm1_dnnagar');

    let st = { ...createTrackerState(), gpsActive: true };
    st = onGpsFix(st, idx, { lat: versova.lat, lng: versova.lng, acc: 15, time: 0 });
    st = onGpsFix(st, idx, { lat: mid.lat, lng: mid.lng, acc: 15, time: 10_000 });
    expect(st.line).toBe('L1');
    expect(st.dir).toBe(1);
    expect(st.t).not.toBeNull();
    expect(st.lastT).not.toBeNull();

    // User exits station and goes off-network (Arabian Sea well outside >600m corridor)
    const offSt = onGpsFix(st, idx, { lat: 19.07, lng: 72.7, acc: 20, time: 20_000 });
    expect(offSt.state?.state).toBe('off');
    expect(offSt.state?.line).toBeNull();
    expect(offSt.line).toBeNull();
    expect(offSt.t).toBeNull();
    expect(offSt.dir).toBe(0);
    expect(offSt.lastT).toBeNull();
    expect(offSt.estCoord).toBeNull();

    // Advancing >=20s without a new fix must NOT resurrect estimating along old line
    const afterDropout = tickDeadReckoning(offSt, idx, 50_000);
    expect(afterDropout.estimating).toBe(false);
    expect(afterDropout.state?.state).toBe('off');
    expect(afterDropout.line).toBeNull();
    expect(afterDropout.estCoord).toBeNull();

    // Defensive guard in tickDeadReckoning even if stale line/dir existed alongside state === 'off'
    const syntheticOff = {
      ...st,
      lastFixTime: 20_000,
      state: offSt.state,
    };
    const afterSyntheticTick = tickDeadReckoning(syntheticOff, idx, 50_000);
    expect(afterSyntheticTick.estimating).toBe(false);
    expect(afterSyntheticTick.state?.state).toBe('off');
    expect(afterSyntheticTick.estCoord).toBeNull();
  });

  it('switchLine() preserves estCoord, state.est, and snapped nearby when switching from GPS-dropout dead-reckoning', () => {
    const andheri = idx.stationMap.get('m1_andheri')!;
    const mid = midpoint('m1_andheri', 'm1_westernexpresshighway');
    const gundavali = idx.stationMap.get('m7_gundavali')!;

    let st = { ...createTrackerState(), gpsActive: true };
    st = onGpsFix(st, idx, { lat: andheri.lat, lng: andheri.lng, acc: 15, time: 0 });
    st = onGpsFix(st, idx, { lat: mid.lat, lng: mid.lng, acc: 15, time: 10_000 });
    expect(st.line).toBe('L1');
    expect(st.dir).toBe(1);
    const staleFix = st.fix!;

    // Drift along L1 via GPS-dropout dead-reckoning toward Western Express Highway / Gundavali
    const drifted = tickDeadReckoning(st, idx, 80_000);
    expect(drifted.mode).toBe('gps');
    expect(drifted.estimating).toBe(true);
    expect(drifted.estCoord).not.toBeNull();
    expect(hav(drifted.estCoord!.lat, drifted.estCoord!.lng, staleFix.lat, staleFix.lng)).toBeGreaterThan(300);

    // Switch to different-family line L7 while estimating from GPS dropout
    const switched = switchLine(drifted, idx, 'L7', 80_000);
    expect(switched.mode).toBe('gps');
    expect(switched.line).toBe('L7');
    expect(switched.lockedLine).toBe('L7');
    expect(switched.dir).toBe(0);
    expect(switched.estimating).toBe(false);
    expect(switched.estCoord).not.toBeNull();
    expect(switched.state?.est).toBe(true);

    // Snapped estCoord should stay near drifted coordinate / Gundavali, not jump back to staleFix
    const expectedSnapped = getInterpolatedCoord(idx, 'L7', switched.t!);
    expect(switched.estCoord).toEqual(expectedSnapped);
    expect(hav(switched.estCoord!.lat, switched.estCoord!.lng, gundavali.lat, gundavali.lng)).toBeLessThan(
      hav(staleFix.lat, staleFix.lng, gundavali.lat, gundavali.lng),
    );

    // nearby distances must be computed from snapped estCoord, not pre-snap refCoord
    const topNearby = switched.state!.nearby[0];
    const topSt = idx.stationMap.get(topNearby.stationId)!;
    expect(topNearby.distM).toBeCloseTo(
      hav(switched.estCoord!.lat, switched.estCoord!.lng, topSt.lat, topSt.lng),
      3,
    );
  });
});
