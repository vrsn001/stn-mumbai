import { describe, expect, it } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import type { RideMode } from '../src/core/locate';
import { buildIndex, isLineEnabled } from '../src/core/networkIndex';
import { createRideDetectState, detectRideMode, type RideDetectFix } from '../src/core/rideDetect';
import { getInterpolatedCoord } from '../src/core/tracker';

const idx = buildIndex(network as NetworkData);

/** Metres travelled before a switch is suggested, or null if it never is. */
function detectAfter(fixes: Iterable<RideDetectFix>, mode: RideMode): number | null {
  let st = createRideDetectState();
  let n = 0;
  for (const fix of fixes) {
    const res = detectRideMode(st, idx, fix, mode);
    st = res.state;
    if (res.detected) return n;
    n += 1;
  }
  return null;
}

function* ride(
  lineId: string,
  { from = 0, to = Infinity, mps = 14, everySec = 3, offsetM = 0, acc = 15 } = {},
): Generator<RideDetectFix> {
  const line = idx.lineMap.get(lineId)!;
  const end = Math.min(to, line.cumDist.at(-1)!);
  let step = 0;
  for (let m = from; m <= end; m += mps * everySec) {
    const c = getInterpolatedCoord(idx, lineId, m)!;
    // Weave side to side to imitate GPS drift.
    const drift = ((step % 3) - 1) * (offsetM / 111_000);
    yield { lat: c.lat + drift, lng: c.lng, acc, time: step * everySec * 1000 };
    step += 1;
  }
}

const enabled = [...idx.lineMap.values()].filter((l) => isLineEnabled(l, {}));

describe('Local / Metro auto-detect', () => {
  it('never switches away on any line when the mode is already right', () => {
    for (const line of enabled) {
      const mode: RideMode = line.kind === 'rail' ? 'local' : 'metro';
      expect(detectAfter(ride(line.id, { offsetM: 40 }), mode), line.id).toBeNull();
    }
  });

  it('spots a metro ride while set to Local, and a local ride while set to Metro', () => {
    for (const line of enabled.filter((l) => !l.underground)) {
      const wrong: RideMode = line.kind === 'rail' ? 'metro' : 'local';
      expect(detectAfter(ride(line.id), wrong), line.id).not.toBeNull();
    }
  });

  it('needs a real stretch of travel, not a station stop, a walk or poor GPS', () => {
    const mid = 3_000;
    expect(detectAfter(ride('L7', { from: mid, to: mid + 300 }), 'local')).toBeNull();
    expect(detectAfter(ride('L7', { from: mid, to: mid + 3_000, mps: 1.4 }), 'local')).toBeNull();
    expect(detectAfter(ride('L7', { from: mid, to: mid + 3_000, acc: 300 }), 'local')).toBeNull();
  });
});
