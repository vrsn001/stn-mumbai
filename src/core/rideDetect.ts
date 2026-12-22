import { hav, xy } from './geo';
import { nearestCorridor, type LocateOptions, type RideMode } from './locate';
import type { NetworkIndex } from './networkIndex';

/** A stretch of travel is judged once the rider has moved this far. */
const SAMPLE_M = 100;
const VOTES_NEEDED = 4;
const MAX_FIX_ACC_M = 65;
/** Faster than walking or a crawling bus, slower than anything on these rails. */
const MIN_SPEED_MPS = 5;
const MAX_SPEED_MPS = 45;
const MAX_SAMPLE_GAP_MS = 90_000;
/** The other network must be this close, and closer than the current one by the margin. */
const ON_TRACK_M = 120;
const MARGIN_M = 200;
/** About 37 degrees: travel must follow the track, not cross it. */
const MIN_HEADING_COS = 0.8;

export interface RideDetectState {
  anchor: { lat: number; lng: number; time: number } | null;
  votes: number;
}

export interface RideDetectFix {
  lat: number;
  lng: number;
  acc: number | null;
  time: number;
}

export function createRideDetectState(): RideDetectState {
  return { anchor: null, votes: 0 };
}

function followsTrack(
  idx: NetworkIndex,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  segment: { fromId: string; toId: string },
): boolean {
  const a = idx.sxy.get(segment.fromId);
  const b = idx.sxy.get(segment.toId);
  if (!a || !b) return false;
  const [x0, y0] = xy(from.lat, from.lng);
  const [x1, y1] = xy(to.lat, to.lng);
  const move = [x1 - x0, y1 - y0];
  const track = [b[0] - a[0], b[1] - a[1]];
  const scale = Math.hypot(move[0], move[1]) * Math.hypot(track[0], track[1]);
  return scale > 0 && Math.abs(move[0] * track[0] + move[1] * track[1]) / scale >= MIN_HEADING_COS;
}

/**
 * Works out from movement alone whether the rider is on the other network.
 * Returns a mode only after about 400 m of travel that hugs the other network's track
 * and is clearly away from the current one. Standing still, walking, crossing under a
 * line, and places where both networks run side by side never count.
 */
export function detectRideMode(
  st: RideDetectState,
  idx: NetworkIndex,
  fix: RideDetectFix,
  current: RideMode,
  opts?: Omit<LocateOptions, 'rideMode'>,
): { state: RideDetectState; detected: RideMode | null } {
  if (fix.acc === null || !Number.isFinite(fix.acc) || fix.acc > MAX_FIX_ACC_M) {
    return { state: st, detected: null };
  }
  const here = { lat: fix.lat, lng: fix.lng, time: fix.time };
  const { anchor } = st;
  if (!anchor) return { state: { ...st, anchor: here }, detected: null };

  const elapsedMs = fix.time - anchor.time;
  if (elapsedMs <= 0) return { state: st, detected: null };
  if (elapsedMs > MAX_SAMPLE_GAP_MS) {
    // Stopped or lost signal. Keep the votes, but start measuring again from here.
    return { state: { ...st, anchor: here }, detected: null };
  }
  const moved = hav(anchor.lat, anchor.lng, fix.lat, fix.lng);
  if (moved < SAMPLE_M) return { state: st, detected: null };

  const speed = moved / (elapsedMs / 1000);
  const next = { ...st, anchor: here };
  if (speed < MIN_SPEED_MPS || speed > MAX_SPEED_MPS) return { state: next, detected: null };

  const other: RideMode = current === 'local' ? 'metro' : 'local';
  const mine = nearestCorridor(idx, fix.lat, fix.lng, { ...opts, rideMode: current });
  const theirs = nearestCorridor(idx, fix.lat, fix.lng, { ...opts, rideMode: other });
  const mineM = mine?.distM ?? Infinity;

  if (
    theirs &&
    theirs.distM <= ON_TRACK_M &&
    mineM >= theirs.distM + MARGIN_M &&
    followsTrack(idx, anchor, fix, theirs)
  ) {
    const votes = st.votes + 1;
    return { state: { ...next, votes }, detected: votes >= VOTES_NEEDED ? other : null };
  }
  // Clearly on the current network: forget earlier doubts.
  if (mineM <= ON_TRACK_M) return { state: { ...next, votes: 0 }, detected: null };
  return { state: next, detected: null };
}
