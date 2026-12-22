import { hav } from './geo';
import type { NetworkIndex } from './networkIndex';
import type { RideLeg, RouteLeg, RoutePlan, WalkLeg } from './router';
import type { TrackerState } from './tracker';

export interface ActiveTrip {
  id: string;
  plan: RoutePlan;
  activeLegIndex: number;
  alertedLegs: boolean[];
  createdAt: number;
}

function findNextRideLegIndex(legs: RouteLeg[], afterIndex: number): number {
  for (let i = afterIndex + 1; i < legs.length; i++) {
    if (legs[i].kind === 'ride') {
      return i;
    }
  }
  return -1;
}

/**
 * Creates an active multi-leg trip starting on the first ride leg (or index 0 if none).
 */
export function createActiveTrip(plan: RoutePlan, nowMs = Date.now()): ActiveTrip {
  const firstRideIdx = findNextRideLegIndex(plan.legs, -1);
  return {
    id: `trip_${nowMs}_${plan.fromId}_${plan.toId}`,
    plan,
    activeLegIndex: firstRideIdx >= 0 ? firstRideIdx : 0,
    alertedLegs: plan.legs.map(() => false),
    createdAt: nowMs,
  };
}

/**
 * Returns the currently active leg of the trip, or null if out of bounds.
 */
export function getCurrentTripLeg(trip: ActiveTrip): RouteLeg | null {
  return trip.plan.legs[trip.activeLegIndex] ?? null;
}

/**
 * Returns whether at least one further ride leg remains after the active leg.
 */
export function hasMoreRideLegs(trip: ActiveTrip): boolean {
  return findNextRideLegIndex(trip.plan.legs, trip.activeLegIndex) >= 0;
}

/**
 * Marks the current leg alerted and advances immutably to the next ride leg,
 * or returns null when no further ride legs remain.
 */
export function advanceTripLeg(trip: ActiveTrip): ActiveTrip | null {
  const nextRideIndex = findNextRideLegIndex(trip.plan.legs, trip.activeLegIndex);
  if (nextRideIndex < 0) return null;

  const alertedLegs = [...trip.alertedLegs];
  if (trip.activeLegIndex >= 0 && trip.activeLegIndex < alertedLegs.length) {
    alertedLegs[trip.activeLegIndex] = true;
  }

  return {
    ...trip,
    activeLegIndex: nextRideIndex,
    alertedLegs,
  };
}

/** Close enough to a saved station to start the commute from it. */
export const NEAR_SAVED_M = 2_000;

/** Straight-line check on the position itself: lists of nearby stops skip the network not in use. */
export function isNearStation(idx: NetworkIndex, tracker: TrackerState, stationId: string | null): boolean {
  const station = stationId ? idx.stationMap.get(stationId) : undefined;
  if (!station) return false;
  if (tracker.state?.state === 'at' && tracker.state.stationId === stationId) return true;
  const pos = tracker.estCoord ?? tracker.fix;
  return Boolean(pos) && hav(pos!.lat, pos!.lng, station.lat, station.lng) <= NEAR_SAVED_M;
}

/** The change after the leg being ridden: the walk, if any, and the next train. */
export function nextChange(trip: ActiveTrip): { walk: WalkLeg | null; ride: RideLeg } | null {
  const i = findNextRideLegIndex(trip.plan.legs, trip.activeLegIndex);
  const ride = trip.plan.legs[i];
  if (!ride || ride.kind !== 'ride') return null;
  const walk = trip.plan.legs.slice(trip.activeLegIndex + 1, i).find((leg): leg is WalkLeg => leg.kind === 'walk');
  return { walk: walk ?? null, ride };
}

/** Far enough along the next line that a train, not a walk, must have carried the rider there. */
const BOARDED_M = 400;

/**
 * True once the rider is clearly on the next train, so the trip can move on without a tap.
 * Needs the change alarm to have rung first, so a parallel line cannot trigger it early.
 */
export function hasBoardedNextLeg(idx: NetworkIndex, trip: ActiveTrip, tracker: TrackerState): boolean {
  if (!trip.alertedLegs[trip.activeLegIndex]) return false;
  const next = nextChange(trip)?.ride;
  const here = tracker.state;
  if (!next || !here || here.state === 'off' || tracker.t === null || tracker.line !== next.lineId) return false;
  const line = idx.lineMap.get(next.lineId);
  if (!line) return false;
  const from = line.stations.indexOf(next.fromId);
  const to = line.stations.indexOf(next.toId);
  if (from < 0 || to < 0 || from === to) return false;
  const way = to > from ? 1 : -1;
  const ridden = (tracker.t - line.cumDist[from]) * way;
  const length = (line.cumDist[to] - line.cumDist[from]) * way;
  return tracker.dir === way && ridden >= BOARDED_M && ridden <= length;
}
