import { fmtDist, hav } from './geo';
import type { IndexedLine, NetworkIndex } from './networkIndex';
import type { RideLeg } from './router';
import type { TrackerState } from './tracker';
import { getCurrentTripLeg, hasMoreRideLegs, type ActiveTrip } from './trip';

export type AlarmKind = 'interchange' | 'final';

export interface AlarmStatus {
  active: boolean;
  hit: boolean;
  kind: AlarmKind | null;
  targetId: string | null;
  targetName: string | null;
  stopsLeft: number | null;
  distM: number | null;
  message: string;
}

interface StopMatch {
  left: number;
  atStop: boolean;
}

/** How far out to ring when counting stops is not possible. */
export const RING_DISTANCE_M = { 1: 1300, 2: 2200 } as const;

/** Boarding this close to the stop, "one stop before" would ring on the platform. Fast trains can run 12 km to it. */
export const ringsByDistance = (leg: RideLeg, leadStops: 1 | 2): boolean => leg.path.length - 1 <= leadStops;
const CUM_TOLERANCE_M = 1;

function inactiveStatus(): AlarmStatus {
  return {
    active: false,
    hit: false,
    kind: null,
    targetId: null,
    targetName: null,
    stopsLeft: null,
    distM: null,
    message: '',
  };
}

function getTrackerCoord(tracker: TrackerState): { lat: number; lng: number } | null {
  if (tracker.estCoord) return tracker.estCoord;
  if (tracker.fix) return { lat: tracker.fix.lat, lng: tracker.fix.lng };
  return null;
}

function resolveTrackerMeters(tracker: TrackerState, line: IndexedLine): number | null {
  if (tracker.t != null && Number.isFinite(tracker.t)) {
    return tracker.t;
  }
  const st = tracker.state;
  if (!st || st.state === 'off') return null;

  if (st.state === 'at' && st.stationId) {
    const i = line.stations.indexOf(st.stationId);
    return i >= 0 ? line.cumDist[i] : null;
  }

  if (st.state === 'between' && st.fromId && st.toId) {
    const ia = line.stations.indexOf(st.fromId);
    const ib = line.stations.indexOf(st.toId);
    if (ia >= 0 && ib >= 0) {
      const u = Math.max(0, Math.min(1, st.t));
      return line.cumDist[ia] + u * (line.cumDist[ib] - line.cumDist[ia]);
    }
  }

  return null;
}

function resolvePathTravelDir(path: string[], line: IndexedLine): number {
  for (let i = 0; i < path.length - 1; i++) {
    const ia = line.stations.indexOf(path[i]);
    const ib = line.stations.indexOf(path[i + 1]);
    if (ia >= 0 && ib >= 0 && ia !== ib) {
      return Math.sign(ib - ia);
    }
  }
  return 0;
}

function findFamilyBranchDistance(
  idx: NetworkIndex,
  family: string,
  aId: string,
  bId: string,
): number {
  for (const candidate of idx.lineMap.values()) {
    if (candidate.family !== family) continue;
    const ia = candidate.stations.indexOf(aId);
    const ib = candidate.stations.indexOf(bId);
    if (ia >= 0 && ib >= 0) {
      return Math.abs(candidate.cumDist[ib] - candidate.cumDist[ia]);
    }
  }
  const stA = idx.stationMap.get(aId);
  const stB = idx.stationMap.get(bId);
  return stA && stB ? hav(stA.lat, stA.lng, stB.lat, stB.lng) : 0;
}

function buildPathCumDist(
  idx: NetworkIndex,
  path: string[],
  trackerLine: IndexedLine,
  pathDirOnTracker: number,
): number[] | null {
  const cum: number[] = new Array(path.length).fill(NaN);
  let anchorIdx = -1;

  for (let i = 0; i < path.length; i++) {
    const stIdx = trackerLine.stations.indexOf(path[i]);
    if (stIdx >= 0) {
      cum[i] = trackerLine.cumDist[stIdx];
      if (anchorIdx < 0) anchorIdx = i;
    }
  }

  if (anchorIdx < 0) return null;

  for (let i = anchorIdx - 1; i >= 0; i--) {
    if (!Number.isNaN(cum[i])) continue;
    const step = findFamilyBranchDistance(idx, trackerLine.family, path[i], path[i + 1]);
    cum[i] = cum[i + 1] - pathDirOnTracker * step;
  }

  for (let i = anchorIdx + 1; i < path.length; i++) {
    if (!Number.isNaN(cum[i])) continue;
    const step = findFamilyBranchDistance(idx, trackerLine.family, path[i - 1], path[i]);
    cum[i] = cum[i - 1] + pathDirOnTracker * step;
  }

  return cum;
}

function matchAlongSequence(
  seq: string[],
  targetId: string,
  dirForSeq: number,
  tracker: TrackerState,
): StopMatch | null {
  const targetIdx = seq.indexOf(targetId);
  if (targetIdx < 0) return null;

  const st = tracker.state;
  if (!st || st.state === 'off') return null;

  if (st.state === 'at') {
    if (!st.stationId) return null;
    const curIdx = seq.indexOf(st.stationId);
    if (curIdx < 0) return null;
    return {
      left: (targetIdx - curIdx) * dirForSeq,
      atStop: true,
    };
  }

  const aheadId = tracker.dir > 0 ? st.toId : st.fromId;
  if (!aheadId) return null;
  const curIdx = seq.indexOf(aheadId);
  if (curIdx < 0) return null;

  return {
    left: (targetIdx - curIdx) * dirForSeq,
    atStop: false,
  };
}

function matchFastLeg(
  idx: NetworkIndex,
  leg: RideLeg,
  trackerLine: IndexedLine,
  tracker: TrackerState,
): StopMatch | null {
  if (leg.path.length < 2) return null;
  const pathDir = resolvePathTravelDir(leg.path, trackerLine);
  if (pathDir === 0) return null;

  const dirForSeq = tracker.dir * pathDir;
  const targetIdx = leg.path.length - 1;
  const st = tracker.state;
  if (!st || st.state === 'off') return null;

  if (st.state === 'at' && st.stationId) {
    const fastIdx = leg.path.indexOf(st.stationId);
    if (fastIdx >= 0) {
      return {
        left: (targetIdx - fastIdx) * dirForSeq,
        atStop: true,
      };
    }
  }

  const tMeters = resolveTrackerMeters(tracker, trackerLine);
  if (tMeters === null) return null;

  const pathCum = buildPathCumDist(idx, leg.path, trackerLine, pathDir);
  if (!pathCum) return null;

  const minC = Math.min(pathCum[0], pathCum[targetIdx]);
  const maxC = Math.max(pathCum[0], pathCum[targetIdx]);
  if (tMeters < minC - CUM_TOLERANCE_M || tMeters > maxC + CUM_TOLERANCE_M) {
    return null;
  }

  const clampedT = Math.max(minC, Math.min(maxC, tMeters));
  for (let j = 0; j < pathCum.length - 1; j++) {
    const a = pathCum[j];
    const b = pathCum[j + 1];
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (clampedT >= lo && clampedT <= hi) {
      if (clampedT === b && dirForSeq > 0 && j + 1 < pathCum.length - 1) {
        continue;
      }
      if (clampedT === a && dirForSeq < 0 && j > 0) {
        continue;
      }
      const curIdx = dirForSeq > 0 ? j + 1 : j;
      return {
        left: (targetIdx - curIdx) * dirForSeq,
        atStop: false,
      };
    }
  }

  return null;
}

function evaluateStopCount(
  idx: NetworkIndex,
  leg: RideLeg | null,
  targetId: string,
  tracker: TrackerState,
): StopMatch | null {
  if (!tracker.line || tracker.dir === 0) return null;
  if (!tracker.state || tracker.state.state === 'off') return null;

  const trackerLine = idx.lineMap.get(tracker.line);
  if (!trackerLine) return null;

  if (leg) {
    const legLine = idx.lineMap.get(leg.lineId);
    if (!legLine) return null;
    const sameFamily = trackerLine.id === legLine.id || trackerLine.family === legLine.family;
    if (!sameFamily) return null;

    if (leg.service === 'fast') {
      const fastMatch = matchFastLeg(idx, leg, trackerLine, tracker);
      if (fastMatch) return fastMatch;
      return matchAlongSequence(trackerLine.stations, targetId, tracker.dir, tracker);
    }

    if (trackerLine.stations.includes(targetId)) {
      return matchAlongSequence(trackerLine.stations, targetId, tracker.dir, tracker);
    }

    const pathDir = resolvePathTravelDir(leg.path, trackerLine);
    if (pathDir === 0) return null;
    return matchAlongSequence(leg.path, targetId, tracker.dir * pathDir, tracker);
  }

  if (!trackerLine.stations.includes(targetId)) return null;
  return matchAlongSequence(trackerLine.stations, targetId, tracker.dir, tracker);
}

function formatStopMessage(
  match: StopMatch,
  stopsLeft: number,
  kind: AlarmKind,
  targetName: string,
): string {
  if (match.left < 0) {
    return 'Wrong direction, or already passed';
  }
  if (!match.atStop && match.left === 0) {
    return kind === 'interchange'
      ? `Next stop! Change at ${targetName}`
      : `Next stop! ${targetName}`;
  }
  if (match.atStop && match.left === 0) {
    return kind === 'interchange'
      ? `Change at ${targetName}`
      : `Arrived at ${targetName}`;
  }
  const unit = stopsLeft === 1 ? 'stop' : 'stops';
  return kind === 'interchange'
    ? `${stopsLeft} ${unit} to ${targetName} (interchange)`
    : `${stopsLeft} ${unit} to ${targetName}`;
}

function formatDistanceMessage(
  distM: number | null,
  hit: boolean,
  kind: AlarmKind,
  targetName: string,
): string {
  if (distM === null) {
    return kind === 'interchange'
      ? `Waiting for position · Change at ${targetName}`
      : `Waiting for position · ${targetName}`;
  }
  const distLabel = fmtDist(distM);
  if (hit) {
    return kind === 'interchange'
      ? `${distLabel} away · Change at ${targetName}`
      : `${distLabel} away · Approaching ${targetName}`;
  }
  return kind === 'interchange'
    ? `${distLabel} to ${targetName} (interchange)`
    : `${distLabel} away`;
}

/**
 * Evaluates live stop-count or distance-fallback alarm status for either an ActiveTrip leg
 * or a single destination station.
 */
export function evaluateTripAlarm(
  idx: NetworkIndex,
  trip: ActiveTrip | null,
  singleDestId: string | null,
  singleFired: boolean,
  tracker: TrackerState,
  leadStops: 1 | 2 = 1,
): AlarmStatus {
  let leg: RideLeg | null = null;
  let targetId: string | null = null;
  let kind: AlarmKind | null = null;
  let alreadyAlerted = false;

  if (trip) {
    const curLeg = getCurrentTripLeg(trip);
    if (!curLeg || curLeg.kind !== 'ride') {
      return inactiveStatus();
    }
    leg = curLeg;
    targetId = curLeg.toId;
    kind = hasMoreRideLegs(trip) ? 'interchange' : 'final';
    alreadyAlerted = Boolean(trip.alertedLegs[trip.activeLegIndex]);
  } else if (singleDestId) {
    if (!idx.stationMap.has(singleDestId)) {
      return inactiveStatus();
    }
    targetId = singleDestId;
    kind = 'final';
    alreadyAlerted = singleFired;
  } else {
    return inactiveStatus();
  }

  const targetSt = idx.stationMap.get(targetId);
  const targetName = targetSt?.name ?? targetId;
  const coord = getTrackerCoord(tracker);
  const distM = coord && targetSt ? hav(coord.lat, coord.lng, targetSt.lat, targetSt.lng) : null;

  const thresholdM = RING_DISTANCE_M[leadStops];
  const stopMatch = evaluateStopCount(idx, leg, targetId, tracker);
  if (stopMatch) {
    const stopsLeft =
      stopMatch.left < 0
        ? stopMatch.left
        : stopMatch.atStop
          ? stopMatch.left
          : stopMatch.left + 1;
    const nearEnough =
      !leg || !ringsByDistance(leg, leadStops) || (distM !== null && distM < thresholdM);
    const dueByStops = stopMatch.atStop
      ? stopMatch.left >= 0 && stopMatch.left <= leadStops
      : stopMatch.left >= 0 && stopMatch.left <= leadStops - 1;
    return {
      active: true,
      hit: !alreadyAlerted && dueByStops && nearEnough,
      kind,
      targetId,
      targetName,
      stopsLeft,
      distM,
      message: formatStopMessage(stopMatch, stopsLeft, kind, targetName),
    };
  }

  const rawDistHit = distM !== null && distM < thresholdM && tracker.mode !== 'manual';
  return {
    active: true,
    hit: !alreadyAlerted && rawDistHit,
    kind,
    targetId,
    targetName,
    stopsLeft: null,
    distM,
    message: formatDistanceMessage(distM, !alreadyAlerted && rawDistHit, kind, targetName),
  };
}
