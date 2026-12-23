import { hav, xy } from './geo';
import {
  locate,
  nearestStations,
  type LocateOptions,
  type LocateResult,
} from './locate';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from './networkIndex';

export type TrackerMode = 'gps' | 'manual' | 'demo' | null;
export type TravelDir = -1 | 0 | 1;

export interface GpsFix {
  lat: number;
  lng: number;
  acc: number | null;
  spd?: number | null;
  time: number;
}

export interface TrackerState {
  gpsActive: boolean;
  mode: TrackerMode;
  estimating: boolean;
  line: string | null;
  lockedLine: string | null;
  t: number | null;
  dir: TravelDir;
  lastT: number | null;
  lastFixTime: number;
  fix: { lat: number; lng: number; acc: number | null; time: number } | null;
  speedMps: number | null;
  consecutiveGoodGps: number;
  state: LocateResult | null;
  estCoord: { lat: number; lng: number } | null;
  lastEstTime?: number | null;
  estPaused?: boolean;
}

const GOOD_GPS_ACC_M = 65;
const RECLAIM_GOOD_FIXES = 2;
const DIR_DISPLACEMENT_M = 25;
const GPS_DROPOUT_MS = 20_000;
const EST_STATION_SNAP_M = 180;
const DWELL_SPEED_FACTOR = 0.8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isGoodFix(fix: GpsFix): boolean {
  return fix.acc !== null && Number.isFinite(fix.acc) && fix.acc <= GOOD_GPS_ACC_M;
}

function isManualGuarded(st: TrackerState, idx: NetworkIndex): boolean {
  if (st.lockedLine !== null) return true;
  return Boolean(st.line && idx.lineMap.get(st.line)?.underground);
}

function findSegmentIndex(cumDist: number[], tMeters: number): number {
  for (let i = 0; i < cumDist.length - 1; i++) {
    if (tMeters <= cumDist[i + 1]) {
      return i;
    }
  }
  return Math.max(0, cumDist.length - 2);
}

function lineMetersFromLocate(idx: NetworkIndex, r: LocateResult): number | null {
  if (!r.line) return null;
  const line = idx.lineMap.get(r.line);
  if (!line || line.stations.length === 0) return null;

  if (r.state === 'at' && r.stationId) {
    const i = line.stations.indexOf(r.stationId);
    return i >= 0 ? line.cumDist[i] : null;
  }

  if (r.state === 'between' && r.fromId && r.toId) {
    for (let i = 0; i < line.stations.length - 1; i++) {
      if (line.stations[i] === r.fromId && line.stations[i + 1] === r.toId) {
        const aCum = line.cumDist[i];
        const bCum = line.cumDist[i + 1];
        return aCum + clamp(r.t, 0, 1) * (bCum - aCum);
      }
    }
  }

  return null;
}

function computeAmbiguousLine(
  idx: NetworkIndex,
  line: IndexedLine,
  lat: number,
  lng: number,
  acc: number | null,
  opts?: LocateOptions,
): string | null {
  if (!isLineEnabled(line, opts)) return null;
  return locate(
    idx,
    lat,
    lng,
    acc,
    { lockedLine: line.id, currentLine: line.id },
    opts,
  ).ambiguousLine;
}

function buildLineLocateResult(
  idx: NetworkIndex,
  line: IndexedLine,
  tMeters: number,
  coord: { lat: number; lng: number },
  est: boolean,
  opts?: LocateOptions,
  snapRadiusM = EST_STATION_SNAP_M,
  pinnedStationId?: string,
): LocateResult {
  const nearby = nearestStations(idx, coord.lat, coord.lng, 6, opts);
  const ambiguousLine = computeAmbiguousLine(idx, line, coord.lat, coord.lng, 10, opts);

  if (pinnedStationId && line.stations.includes(pinnedStationId)) {
    return {
      state: 'at',
      line: line.id,
      stationId: pinnedStationId,
      t: 0,
      distM: 0,
      nearby,
      ambiguousLine,
      est,
    };
  }

  if (line.stations.length === 1) {
    return {
      state: 'at',
      line: line.id,
      stationId: line.stations[0],
      t: 0,
      distM: 0,
      nearby,
      ambiguousLine,
      est,
    };
  }

  let bestStationIdx = 0;
  let bestStationDist = Infinity;
  for (let i = 0; i < line.cumDist.length; i++) {
    const dist = Math.abs(line.cumDist[i] - tMeters);
    if (dist < bestStationDist) {
      bestStationDist = dist;
      bestStationIdx = i;
    }
  }

  if (bestStationDist <= snapRadiusM) {
    return {
      state: 'at',
      line: line.id,
      stationId: line.stations[bestStationIdx],
      t: 0,
      distM: bestStationDist,
      nearby,
      ambiguousLine,
      est,
    };
  }

  const segIdx = findSegmentIndex(line.cumDist, tMeters);
  const aCum = line.cumDist[segIdx];
  const bCum = line.cumDist[segIdx + 1];
  const segLen = bCum - aCum;
  const u = segLen > 0 ? clamp((tMeters - aCum) / segLen, 0, 1) : 0;

  return {
    state: 'between',
    line: line.id,
    fromId: line.stations[segIdx],
    toId: line.stations[segIdx + 1],
    t: u,
    distM: 0,
    nearby,
    ambiguousLine,
    est,
  };
}

function computeSpeedMps(
  prevFix: TrackerState['fix'],
  prevSpeed: number | null,
  fix: GpsFix,
  ignorePrevFix: boolean,
): number | null {
  const validSpd = fix.spd != null && Number.isFinite(fix.spd) && fix.spd >= 0 ? fix.spd : null;

  if (ignorePrevFix || !prevFix) {
    return validSpd !== null ? validSpd : ignorePrevFix ? null : prevSpeed;
  }

  const dt = (fix.time - prevFix.time) / 1000;
  if (dt <= 0.5) {
    return prevSpeed;
  }

  const v = validSpd !== null ? validSpd : hav(prevFix.lat, prevFix.lng, fix.lat, fix.lng) / dt;
  return prevSpeed == null ? v : prevSpeed * 0.5 + v * 0.5;
}

function inferDirection(
  idx: NetworkIndex,
  prevLineId: string | null,
  prevLastT: number | null,
  prevDir: TravelDir,
  nextLineId: string | null,
  nextMeters: number | null,
): { dir: TravelDir; lastT: number | null } {
  if (!nextLineId || nextMeters == null) {
    return { dir: prevDir, lastT: prevLastT };
  }

  if (nextLineId === prevLineId && prevLastT != null) {
    const dl = nextMeters - prevLastT;
    if (Math.abs(dl) > DIR_DISPLACEMENT_M) {
      return {
        dir: (Math.sign(dl) as TravelDir),
        lastT: nextMeters,
      };
    }
    return { dir: prevDir, lastT: prevLastT };
  }

  if (prevLineId) {
    const prevFam = idx.lineMap.get(prevLineId)?.family;
    const nextFam = idx.lineMap.get(nextLineId)?.family;
    if (prevFam && nextFam && prevFam === nextFam) {
      return { dir: prevDir, lastT: nextMeters };
    }
  }

  return { dir: 0, lastT: nextMeters };
}

function processAcceptedFix(
  st: TrackerState,
  idx: NetworkIndex,
  fix: GpsFix,
  opts: LocateOptions | undefined,
  src: 'gps' | 'demo',
  ignorePrevFix: boolean,
  precomputed?: LocateResult,
): TrackerState {
  const lockedLine = src === 'demo' ? null : st.lockedLine;
  const r =
    precomputed ??
    locate(
      idx,
      fix.lat,
      fix.lng,
      fix.acc,
      { currentLine: st.line, lockedLine },
      opts,
    );

  const speedMps = computeSpeedMps(st.fix, st.speedMps, fix, ignorePrevFix);
  const isOff = r.state === 'off';
  const rMeters = isOff ? null : lineMetersFromLocate(idx, r);
  const { dir, lastT } = isOff
    ? { dir: 0 as TravelDir, lastT: null }
    : inferDirection(idx, st.line, st.lastT, st.dir, r.line, rMeters);

  return {
    ...st,
    mode: src,
    estimating: false,
    line: isOff ? null : (r.line ?? st.line),
    lockedLine,
    t: isOff ? null : (rMeters ?? st.t),
    dir,
    lastT,
    lastFixTime: fix.time,
    fix: { lat: fix.lat, lng: fix.lng, acc: fix.acc, time: fix.time },
    speedMps,
    consecutiveGoodGps: 0,
    state: { ...r, est: false },
    estCoord: null,
    lastEstTime: null,
    estPaused: false,
  };
}

function getReferenceCoord(
  st: TrackerState,
  idx: NetworkIndex,
): { lat: number; lng: number } | null {
  if (st.estCoord) return st.estCoord;
  if (st.fix) return { lat: st.fix.lat, lng: st.fix.lng };
  if (st.line && st.t != null) return getInterpolatedCoord(idx, st.line, st.t);
  if (st.state?.stationId) {
    const station = idx.stationMap.get(st.state.stationId);
    if (station) return { lat: station.lat, lng: station.lng };
  }
  return null;
}

/**
 * Creates a clean initial decoupled tracker state.
 */
export function createTrackerState(): TrackerState {
  return {
    gpsActive: false,
    mode: null,
    estimating: false,
    line: null,
    lockedLine: null,
    t: null,
    dir: 0,
    lastT: null,
    lastFixTime: 0,
    fix: null,
    speedMps: null,
    consecutiveGoodGps: 0,
    state: null,
    estCoord: null,
    lastEstTime: null,
    estPaused: false,
  };
}

/**
 * Linearly interpolates a WGS84 coordinate at cumulative distance `t` (meters) along `lineId`.
 */
export function getInterpolatedCoord(
  idx: NetworkIndex,
  lineId: string,
  t: number,
): { lat: number; lng: number } | null {
  if (!Number.isFinite(t)) return null;
  const line = idx.lineMap.get(lineId);
  if (!line || line.stations.length === 0) return null;

  if (line.stations.length === 1) {
    const only = idx.stationMap.get(line.stations[0]);
    return only ? { lat: only.lat, lng: only.lng } : null;
  }

  const total = line.cumDist[line.cumDist.length - 1] ?? 0;
  const clamped = clamp(t, 0, total);

  if (clamped <= 0) {
    const first = idx.stationMap.get(line.stations[0]);
    return first ? { lat: first.lat, lng: first.lng } : null;
  }
  if (clamped >= total) {
    const last = idx.stationMap.get(line.stations[line.stations.length - 1]);
    return last ? { lat: last.lat, lng: last.lng } : null;
  }

  const i = findSegmentIndex(line.cumDist, clamped);
  const a = idx.stationMap.get(line.stations[i]);
  const b = idx.stationMap.get(line.stations[i + 1]);
  if (!a || !b) return null;

  const segLen = line.cumDist[i + 1] - line.cumDist[i];
  const u = segLen > 0 ? clamp((clamped - line.cumDist[i]) / segLen, 0, 1) : 0;
  return {
    lat: a.lat + (b.lat - a.lat) * u,
    lng: a.lng + (b.lng - a.lng) * u,
  };
}

/**
 * Sets a manual position at `stationId` on `lineId` with direction `dir` (starts dead-reckoning when `dir !== 0`).
 */
export function setManualPosition(
  st: TrackerState,
  idx: NetworkIndex,
  stationId: string,
  lineId: string,
  dir: TravelDir,
  nowMs = Date.now(),
  opts?: LocateOptions,
): TrackerState {
  const line = idx.lineMap.get(lineId);
  const station = idx.stationMap.get(stationId);
  if (!line || !station) return st;

  const stIdx = line.stations.indexOf(stationId);
  if (stIdx < 0) return st;

  const t = line.cumDist[stIdx];
  const coord = { lat: station.lat, lng: station.lng };
  const estimating = dir !== 0;
  const state = buildLineLocateResult(idx, line, t, coord, estimating, opts, EST_STATION_SNAP_M, stationId);

  return {
    ...st,
    mode: 'manual',
    estimating,
    line: lineId,
    lockedLine: lineId,
    t,
    dir,
    lastT: t,
    lastFixTime: nowMs,
    fix: null,
    speedMps: null,
    consecutiveGoodGps: 0,
    state,
    estCoord: coord,
    lastEstTime: estimating ? nowMs : null,
    estPaused: false,
  };
}

/**
 * Processes an incoming GPS or demo fix while enforcing the underground/locked-line reclaim gate.
 */
export function onGpsFix(
  st: TrackerState,
  idx: NetworkIndex,
  fix: GpsFix,
  opts?: LocateOptions,
  src: 'gps' | 'demo' = 'gps',
): TrackerState {
  if (src === 'demo') {
    return processAcceptedFix(
      {
        ...st,
        lockedLine: null,
        consecutiveGoodGps: 0,
        estPaused: false,
      },
      idx,
      fix,
      opts,
      'demo',
      st.mode === 'manual',
    );
  }

  if (st.mode === 'manual' && isManualGuarded(st, idx)) {
    if (!isGoodFix(fix)) {
      return st.consecutiveGoodGps === 0 ? st : { ...st, consecutiveGoodGps: 0 };
    }
    const nextGood = st.consecutiveGoodGps + 1;
    if (nextGood < RECLAIM_GOOD_FIXES) {
      return { ...st, consecutiveGoodGps: nextGood };
    }
    return processAcceptedFix(
      {
        ...st,
        mode: 'gps',
        lockedLine: null,
        estimating: false,
        consecutiveGoodGps: 0,
        estCoord: null,
        lastEstTime: null,
        estPaused: false,
      },
      idx,
      fix,
      opts,
      'gps',
      true,
    );
  }

  if (st.mode === 'gps' && st.lockedLine !== null) {
    const lockedCandidate = locate(
      idx,
      fix.lat,
      fix.lng,
      fix.acc,
      { currentLine: st.line, lockedLine: st.lockedLine },
      opts,
    );

    if (lockedCandidate.line === st.lockedLine) {
      return processAcceptedFix(
        st.consecutiveGoodGps === 0 ? st : { ...st, consecutiveGoodGps: 0 },
        idx,
        fix,
        opts,
        'gps',
        false,
        lockedCandidate,
      );
    }

    if (!isGoodFix(fix)) {
      return st.consecutiveGoodGps === 0 ? st : { ...st, consecutiveGoodGps: 0 };
    }

    const nextGood = st.consecutiveGoodGps + 1;
    if (nextGood < RECLAIM_GOOD_FIXES) {
      return { ...st, consecutiveGoodGps: nextGood };
    }

    return processAcceptedFix(
      {
        ...st,
        lockedLine: null,
        consecutiveGoodGps: 0,
      },
      idx,
      fix,
      opts,
      'gps',
      false,
    );
  }

  return processAcceptedFix(st, idx, fix, opts, 'gps', false);
}

/**
 * Advances estimated position along the active line during manual dead-reckoning or >=20s GPS dropout.
 */
export function tickDeadReckoning(
  st: TrackerState,
  idx: NetworkIndex,
  nowMs: number,
  opts?: LocateOptions,
): TrackerState {
  const notOff = st.state?.state !== 'off';
  const activeEst = Boolean(notOff && st.estimating && st.line && st.dir !== 0);
  const gpsDropoutEst = Boolean(
    notOff &&
      !st.estPaused &&
      st.gpsActive &&
      st.mode === 'gps' &&
      st.line &&
      st.dir !== 0 &&
      st.lastFixTime > 0 &&
      nowMs - st.lastFixTime >= GPS_DROPOUT_MS,
  );

  if (!activeEst && !gpsDropoutEst) {
    return st;
  }

  const line = st.line ? idx.lineMap.get(st.line) : undefined;
  if (!line || line.stations.length === 0) return st;

  const totalLen = line.cumDist[line.cumDist.length - 1] ?? 0;
  const baseT = st.t ?? st.lastT ?? 0;
  const prevTime = st.estimating
    ? (st.lastEstTime ?? (st.lastFixTime > 0 ? st.lastFixTime : nowMs))
    : (st.lastEstTime ?? st.lastFixTime);
  const dt = Math.max(0, (nowMs - prevTime) / 1000);
  const vMps = (line.avgSpeedKmh / 3.6) * DWELL_SPEED_FACTOR;
  const nextT = clamp(baseT + st.dir * vMps * dt, 0, totalLen);

  const coord = getInterpolatedCoord(idx, line.id, nextT);
  if (!coord) return st;

  const state = buildLineLocateResult(idx, line, nextT, coord, true, opts, EST_STATION_SNAP_M);

  return {
    ...st,
    estimating: true,
    t: nextT,
    lastEstTime: Math.max(prevTime, nowMs),
    estPaused: false,
    state,
    estCoord: coord,
  };
}

/**
 * Locks and snaps position onto `lineId` while preserving active mode cleanly.
 */
export function switchLine(
  st: TrackerState,
  idx: NetworkIndex,
  lineId: string,
  nowMs = Date.now(),
  opts?: LocateOptions,
): TrackerState {
  const line = idx.lineMap.get(lineId);
  if (!line || line.stations.length === 0) return st;

  const refCoord = getReferenceCoord(st, idx);
  const refFromEstCoord = Boolean(st.estCoord);
  const sameLine = st.line === lineId;
  const sameFamily =
    st.line !== null &&
    idx.lineMap.get(st.line)?.family !== undefined &&
    idx.lineMap.get(st.line)?.family === line.family;

  const nextDir: TravelDir = sameLine || sameFamily ? st.dir : 0;
  const nextEstimating = nextDir === 0 ? false : st.estimating;
  const useEstCoord =
    st.mode === 'manual' || nextEstimating || st.fix === null || refFromEstCoord;
  const resultEst =
    nextEstimating ||
    (refFromEstCoord && (st.mode !== 'manual' || st.estimating || Boolean(st.state?.est)));

  let tMeters = 0;
  let snappedCoord: { lat: number; lng: number } | null = null;
  let result: LocateResult;

  if (!refCoord) {
    const firstId = line.stations[0];
    const firstSt = idx.stationMap.get(firstId);
    if (!firstSt) return st;
    const coord = { lat: firstSt.lat, lng: firstSt.lng };
    snappedCoord = coord;
    result = buildLineLocateResult(idx, line, 0, coord, resultEst, opts, EST_STATION_SNAP_M, firstId);
  } else {
    const [px, py] = xy(refCoord.lat, refCoord.lng);
    let bestStIdx = 0;
    let bestStDist = Infinity;
    for (let i = 0; i < line.stations.length; i++) {
      const station = idx.stationMap.get(line.stations[i]);
      if (!station) continue;
      const d = hav(refCoord.lat, refCoord.lng, station.lat, station.lng);
      if (d < bestStDist) {
        bestStDist = d;
        bestStIdx = i;
      }
    }

    const atR =
      st.mode === 'manual' || resultEst
        ? EST_STATION_SNAP_M
        : Math.max(220, Math.min(st.fix?.acc ?? 0, 320));

    const ambiguousLine = computeAmbiguousLine(
      idx,
      line,
      refCoord.lat,
      refCoord.lng,
      st.fix?.acc ?? 10,
      opts,
    );

    let match:
      | { state: 'at'; stationId: string; distM: number }
      | { state: 'between'; fromId: string; toId: string; t: number; distM: number };

    if (bestStDist <= atR || line.stations.length < 2) {
      tMeters = line.cumDist[bestStIdx];
      match = {
        state: 'at',
        stationId: line.stations[bestStIdx],
        distM: bestStDist,
      };
    } else {
      let bestSegIdx = 0;
      let bestU = 0;
      let bestSegDist = Infinity;
      for (let i = 0; i < line.stations.length - 1; i++) {
        const a = idx.sxy.get(line.stations[i]);
        const b = idx.sxy.get(line.stations[i + 1]);
        if (!a || !b) continue;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        const u = len2 > 0 ? clamp(((px - a[0]) * dx + (py - a[1]) * dy) / len2, 0, 1) : 0;
        const dist = Math.hypot(px - (a[0] + u * dx), py - (a[1] + u * dy));
        if (dist < bestSegDist) {
          bestSegDist = dist;
          bestSegIdx = i;
          bestU = u;
        }
      }

      tMeters =
        line.cumDist[bestSegIdx] +
        bestU * (line.cumDist[bestSegIdx + 1] - line.cumDist[bestSegIdx]);
      match = {
        state: 'between',
        fromId: line.stations[bestSegIdx],
        toId: line.stations[bestSegIdx + 1],
        t: bestU,
        distM: bestSegDist,
      };
    }

    snappedCoord = getInterpolatedCoord(idx, lineId, tMeters);
    const nearbyCoord = useEstCoord && snappedCoord ? snappedCoord : refCoord;
    const nearby = nearestStations(idx, nearbyCoord.lat, nearbyCoord.lng, 6, opts);
    result =
      match.state === 'at'
        ? {
            state: 'at',
            line: lineId,
            stationId: match.stationId,
            t: 0,
            distM: match.distM,
            nearby,
            ambiguousLine,
            est: resultEst,
          }
        : {
            state: 'between',
            line: lineId,
            fromId: match.fromId,
            toId: match.toId,
            t: match.t,
            distM: match.distM,
            nearby,
            ambiguousLine,
            est: resultEst,
          };
  }

  return {
    ...st,
    line: lineId,
    lockedLine: lineId,
    t: tMeters,
    lastT: tMeters,
    dir: nextDir,
    estimating: nextEstimating,
    consecutiveGoodGps: 0,
    state: result,
    estCoord: useEstCoord ? snappedCoord : null,
    lastEstTime: nextEstimating ? nowMs : null,
    estPaused: false,
  };
}

/**
 * Reverses travel direction along the current line.
 */
export function flipDirection(st: TrackerState, idx: NetworkIndex): TrackerState {
  if (!st.line) return st;
  const line = idx.lineMap.get(st.line);
  if (!line || line.stations.length === 0) return st;

  const totalLen = line.cumDist[line.cumDist.length - 1] ?? 0;
  let nextDir: TravelDir;
  if (st.dir !== 0) {
    nextDir = (st.dir * -1) as TravelDir;
  } else {
    const atEnd = st.t != null && totalLen > 0 && st.t >= totalLen - 1;
    nextDir = atEnd ? -1 : 1;
  }

  return {
    ...st,
    dir: nextDir,
    lastT: st.t ?? st.lastT,
  };
}

/**
 * Pauses or resumes dead-reckoning estimation without introducing time-gap jumps.
 */
export function toggleEstimating(st: TrackerState, nowMs = Date.now()): TrackerState {
  if (st.estimating) {
    return {
      ...st,
      estimating: false,
      lastEstTime: null,
      estPaused: true,
    };
  }

  if (!st.line || st.dir === 0) {
    return st;
  }

  return {
    ...st,
    estimating: true,
    lastEstTime: nowMs,
    estPaused: false,
  };
}

/**
 * Recalibrates tracker position directly onto `stationId` on the active line with zero drift.
 */
export function snapToStation(
  st: TrackerState,
  idx: NetworkIndex,
  stationId: string,
  nowMs = Date.now(),
  opts?: LocateOptions,
): TrackerState {
  if (!st.line) return st;
  const line = idx.lineMap.get(st.line);
  const station = idx.stationMap.get(stationId);
  if (!line || !station) return st;

  const stIdx = line.stations.indexOf(stationId);
  if (stIdx < 0) return st;

  const exactT = line.cumDist[stIdx];
  const coord = { lat: station.lat, lng: station.lng };
  const state = buildLineLocateResult(
    idx,
    line,
    exactT,
    coord,
    st.estimating,
    opts,
    EST_STATION_SNAP_M,
    stationId,
  );
  const useEstCoord = st.estimating || st.mode === 'manual';

  return {
    ...st,
    t: exactT,
    lastT: exactT,
    lastFixTime: nowMs,
    lastEstTime: st.estimating ? nowMs : null,
    estPaused: false,
    state,
    estCoord: useEstCoord ? coord : st.estCoord,
  };
}

/**
 * Marks GPS watch inactive. Resets GPS-mode state back to clean idle standby
 * so switching Local/Metro never shows a stale fix, while keeping manual mode intact.
 */
export function stopGps(st: TrackerState): TrackerState {
  if (st.mode === 'manual') {
    return {
      ...st,
      gpsActive: false,
      consecutiveGoodGps: 0,
    };
  }
  return createTrackerState();
}

/**
 * Immediately clears manual/corridor lock and returns control to live GPS mode.
 */
export function reclaimLiveGps(st: TrackerState): TrackerState {
  return {
    ...st,
    mode: 'gps',
    lockedLine: null,
    estimating: false,
    consecutiveGoodGps: 0,
    lastFixTime: st.fix ? st.fix.time : 0,
    lastEstTime: null,
    estPaused: false,
  };
}
