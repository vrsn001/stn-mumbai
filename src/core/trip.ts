import type { RouteLeg, RoutePlan } from './router';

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
