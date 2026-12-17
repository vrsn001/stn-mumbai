import { describe, it, expect } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { hav, xy, fmtDist, walkMinutes, lumContrast } from '../src/core/geo';
import { buildIndex, isLineEnabled } from '../src/core/networkIndex';
import { locate, nearestStations } from '../src/core/locate';

const data = network as NetworkData;
const idx = buildIndex(data);

function pointBetweenCorridors(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  biasTowardB: number,
): { lat: number; lng: number } {
  // Linear blend; exact bias verified via hav/xy in tests
  const total = hav(aLat, aLng, bLat, bLng);
  const f = 0.5 + biasTowardB / (2 * total);
  return {
    lat: aLat + f * (bLat - aLat),
    lng: aLng + f * (bLng - aLng),
  };
}

describe('geo helpers', () => {
  it('computes haversine distance and planar xy around Mumbai center', () => {
    expect(hav(19.07, 72.88, 19.07, 72.88)).toBe(0);
    expect(xy(19.07, 72.88)).toEqual([0, 0]);

    const a = idx.stationMap.get('m1_marolnaka')!;
    const b = idx.stationMap.get('m1_sakinaka')!;
    const hDist = hav(a.lat, a.lng, b.lat, b.lng);
    const [ax, ay] = xy(a.lat, a.lng);
    const [bx, by] = xy(b.lat, b.lng);
    const pDist = Math.hypot(bx - ax, by - ay);
    expect(hDist).toBeGreaterThan(1000);
    expect(Math.abs(hDist - pDist)).toBeLessThan(5);
  });

  it('formats distances, walk minutes, and luminance contrast', () => {
    expect(fmtDist(344)).toBe('340 m');
    expect(fmtDist(994)).toBe('990 m');
    expect(fmtDist(2440)).toBe('2.4 km');
    expect(fmtDist(14200)).toBe('14 km');

    expect(walkMinutes(40)).toBe(1);
    expect(walkMinutes(320)).toBe(5);

    expect(lumContrast('#ffd400')).toBe('#0b0b0b');
    expect(lumContrast('#ffffff')).toBe('#0b0b0b');
    expect(lumContrast('#1f5cff')).toBe('#ffffff');
    expect(lumContrast('#000000')).toBe('#ffffff');
  });
});

describe('networkIndex', () => {
  it('builds pure index with cumDist, byStation, sxy, and symmetric transfers', () => {
    const l1 = idx.lineMap.get('L1')!;
    expect(l1.cumDist.length).toBe(l1.stations.length);
    expect(l1.cumDist[0]).toBe(0);
    for (let i = 1; i < l1.cumDist.length; i++) {
      expect(l1.cumDist[i]).toBeGreaterThan(l1.cumDist[i - 1]);
    }

    expect(idx.byStation.get('r_andheri')).toEqual(expect.arrayContaining(['WR', 'HRW']));
    expect(idx.sxy.has('m1_andheri')).toBe(true);

    const m1Transfers = idx.transfersByStation.get('m1_andheri') ?? [];
    const rTransfers = idx.transfersByStation.get('r_andheri') ?? [];
    expect(m1Transfers.some((t) => t.to === 'r_andheri')).toBe(true);
    expect(rTransfers.some((t) => t.to === 'm1_andheri')).toBe(true);
  });

  it('respects upcoming and suspended flags in isLineEnabled', () => {
    const mono = idx.lineMap.get('MONO')!;
    const l4 = idx.lineMap.get('L4')!;
    const l1 = idx.lineMap.get('L1')!;
    const l2b = idx.lineMap.get('L2B')!;

    expect(isLineEnabled(l1)).toBe(true);
    expect(isLineEnabled(l2b)).toBe(true);
    expect(isLineEnabled(mono)).toBe(false);
    expect(isLineEnabled(l4)).toBe(false);

    expect(isLineEnabled(mono, { includeSuspended: true })).toBe(true);
    expect(isLineEnabled(l4, { includeUpcoming: true })).toBe(true);
  });
});

describe('corridor-aware locate()', () => {
  it('snaps to m1_andheri and r_andheri at exact coordinates with state === "at"', () => {
    const m1Andheri = idx.stationMap.get('m1_andheri')!;
    const res1 = locate(idx, m1Andheri.lat, m1Andheri.lng, 30);
    expect(res1.state).toBe('at');
    expect(res1.line).toBe('L1');
    expect(res1.stationId).toBe('m1_andheri');
    expect(res1.distM).toBeLessThan(1);

    const rAndheri = idx.stationMap.get('r_andheri')!;
    const res2 = locate(idx, rAndheri.lat, rAndheri.lng, 30);
    expect(res2.state).toBe('at');
    expect(res2.stationId).toBe('r_andheri');
    expect(['WR', 'HRW']).toContain(res2.line);
    expect(res2.distM).toBeLessThan(1);
    expect(res2.ambiguousLine).toBeTruthy();
  });

  it('interpolates state === "between" at midpoint between m1_marolnaka and m1_sakinaka', () => {
    const a = idx.stationMap.get('m1_marolnaka')!;
    const b = idx.stationMap.get('m1_sakinaka')!;
    const midLat = (a.lat + b.lat) / 2;
    const midLng = (a.lng + b.lng) / 2;

    const res = locate(idx, midLat, midLng, 20);
    expect(res.state).toBe('between');
    expect(res.line).toBe('L1');
    expect(res.fromId).toBe('m1_marolnaka');
    expect(res.toId).toBe('m1_sakinaka');
    expect(res.t).toBeGreaterThan(0.45);
    expect(res.t).toBeLessThan(0.55);
    expect(res.distM).toBeLessThan(10);
  });

  it('excludes MONO (suspended) and L4 (upcoming) by default, includes when opted in', () => {
    const monoSt = idx.stationMap.get('mo_mysorecolony')!;
    const l4St = idx.stationMap.get('m4_gaimukh')!;

    const monoOff = locate(idx, monoSt.lat, monoSt.lng, 20);
    expect(monoOff.state).toBe('off');
    expect(monoOff.nearby.every((n) => !n.stationId.startsWith('mo_'))).toBe(true);

    const monoOn = locate(idx, monoSt.lat, monoSt.lng, 20, undefined, { includeSuspended: true });
    expect(monoOn.state).toBe('at');
    expect(monoOn.line).toBe('MONO');
    expect(monoOn.stationId).toBe('mo_mysorecolony');

    const l4Off = locate(idx, l4St.lat, l4St.lng, 20);
    expect(l4Off.state).toBe('off');
    expect(l4Off.nearby.every((n) => !n.stationId.startsWith('m4_'))).toBe(true);

    const l4On = locate(idx, l4St.lat, l4St.lng, 20, undefined, { includeUpcoming: true });
    expect(l4On.state).toBe('at');
    expect(l4On.line).toBe('L4');
    expect(l4On.stationId).toBe('m4_gaimukh');
  });

  it('keeps WR sticky via -160m hysteresis and flags L7 as ambiguousLine when noisy fix is 120m closer to L7', () => {
    const jog = idx.stationMap.get('r_jogeshwari')!;
    const ram = idx.stationMap.get('r_rammandir')!;
    const wrMidLat = (jog.lat + ram.lat) / 2;
    const wrMidLng = (jog.lng + ram.lng) / 2;

    const l7Jog = idx.stationMap.get('m7_jogeshwarieast')!;
    const l7Gor = idx.stationMap.get('m7_goregaoneast')!;
    const l7MidLat = (l7Jog.lat + l7Gor.lat) / 2;
    const l7MidLng = (l7Jog.lng + l7Gor.lng) / 2;

    // Place a noisy fix ~120 m closer to L7 corridor than WR corridor
    const fix = pointBetweenCorridors(wrMidLat, wrMidLng, l7MidLat, l7MidLng, 120);

    // Without context, L7 is closer so L7 wins
    const noCtx = locate(idx, fix.lat, fix.lng, 450);
    expect(noCtx.line).toBe('L7');
    expect(noCtx.ambiguousLine).toBe('WR');

    // With currentLine === 'WR', -160m hysteresis keeps WR active and flags L7 as ambiguousLine
    const withCtxNoisy = locate(idx, fix.lat, fix.lng, 450, { currentLine: 'WR' });
    expect(withCtxNoisy.state).toBe('between');
    expect(withCtxNoisy.line).toBe('WR');
    expect(withCtxNoisy.ambiguousLine).toBe('L7');

    // Even with null accuracy (corridorR = 320), hysteresis keeps WR active
    const withCtxNullAcc = locate(idx, fix.lat, fix.lng, null, { currentLine: 'WR' });
    expect(withCtxNullAcc.state).toBe('between');
    expect(withCtxNullAcc.line).toBe('WR');
    expect(withCtxNullAcc.ambiguousLine).toBe('L7');
  });

  it('does not flag same-family lines as ambiguousLine', () => {
    const dadar = idx.stationMap.get('r_dadar')!;
    // r_dadar is on WR, CR, CRK, CRX (CR/CRK/CRX share family, WR is different family)
    const res = locate(idx, dadar.lat, dadar.lng, 20, { currentLine: 'CR' });
    expect(res.state).toBe('at');
    expect(res.line).toBe('CR');
    // Competing line must be from a different family (e.g. WR, not CRK/CRX)
    expect(res.ambiguousLine).toBe('WR');
  });

  it('prefers lockedLine over currentLine and applies -120m same-family hysteresis', () => {
    const kurla = idx.stationMap.get('r_kurla')!;
    // r_kurla is on CR, CRK, CRX, HR, THR2; lockedLine HR overrides currentLine CR
    const lockedRes = locate(idx, kurla.lat, kurla.lng, 20, {
      currentLine: 'CR',
      lockedLine: 'HR',
    });
    expect(lockedRes.state).toBe('at');
    expect(lockedRes.line).toBe('HR');
    expect(lockedRes.ambiguousLine).toBeTruthy();

    // Same-family (-120m) hysteresis: currentLine CRK helps sibling CR stay ahead of WR
    // at r_dadar (on WR, CR, CRK, CRX) when CRK is omitted vs checked via synthetic line
    const jog = idx.stationMap.get('r_jogeshwari')!;
    const ram = idx.stationMap.get('r_rammandir')!;
    const wrMidLat = (jog.lat + ram.lat) / 2;
    const wrMidLng = (jog.lng + ram.lng) / 2;
    const l7Jog = idx.stationMap.get('m7_jogeshwarieast')!;
    const l7Gor = idx.stationMap.get('m7_goregaoneast')!;
    const l7MidLat = (l7Jog.lat + l7Gor.lat) / 2;
    const l7MidLng = (l7Jog.lng + l7Gor.lng) / 2;

    // 80 m closer to L7 than WR: same-family bonus (-120 m) on a synthetic WR-family line keeps WR ahead
    const fix = pointBetweenCorridors(wrMidLat, wrMidLng, l7MidLat, l7MidLng, 80);
    const wrDef = idx.lineMap.get('WR')!;
    const syntheticIdx = buildIndex({
      ...data,
      lines: [
        ...data.lines,
        {
          ...wrDef,
          id: 'WR_SIBLING',
          stations: [wrDef.stations[0], wrDef.stations[1]],
        },
      ],
    });
    const famRes = locate(syntheticIdx, fix.lat, fix.lng, 450, {
      currentLine: 'WR_SIBLING',
    });
    expect(famRes.line).toBe('WR');
    expect(famRes.ambiguousLine).toBe('L7');
  });

  it('leaves Matunga Road once the train is on the way to Mahim', () => {
    const from = idx.stationMap.get('r_matungaroad')!;
    const to = idx.stationMap.get('r_mahim')!;
    const hop = 280 / hav(from.lat, from.lng, to.lat, to.lng);
    const lat = from.lat + (to.lat - from.lat) * hop;
    const lng = from.lng + (to.lng - from.lng) * hop;

    const leaving = locate(idx, lat, lng, 15, { currentLine: 'WR' });
    expect(leaving.state).toBe('between');
    expect(leaving.stationId).toBeUndefined();
    expect([leaving.fromId, leaving.toId]).toEqual(expect.arrayContaining(['r_matungaroad', 'r_mahim']));

    const arrived = locate(idx, to.lat, to.lng, 15, { currentLine: 'WR' });
    expect(arrived.state).toBe('at');
    expect(arrived.stationId).toBe('r_mahim');
  });

  it('returns nearest 6 enabled stations sorted ascending when off network', () => {
    const offLat = 19.06;
    const offLng = 72.75; // Arabian Sea west of Bandra
    const res = locate(idx, offLat, offLng, 25);

    expect(res.state).toBe('off');
    expect(res.line).toBeNull();
    expect(res.ambiguousLine).toBeNull();
    expect(res.nearby).toHaveLength(6);

    for (let i = 1; i < res.nearby.length; i++) {
      expect(res.nearby[i].distM).toBeGreaterThanOrEqual(res.nearby[i - 1].distM);
    }
    expect(res.distM).toBeCloseTo(res.nearby[0].distM, 5);

    const top3 = nearestStations(idx, offLat, offLng, 3);
    expect(top3).toEqual(res.nearby.slice(0, 3));
  });
});
