import { hav } from './geo';

export const EXIT_MAX_ACC_M = 60;
export const EXIT_ARRIVE_M = 250;
export const EXIT_DIST_M = 280;
export const EXIT_CONSEC_FIXES = 2;

export interface ExitWatchState {
  key: string;
  arrived: boolean;
  awayCount: number;
}

export interface ExitStepInput {
  key: string | null;
  isFinalLeg: boolean;
  isLiveGps: boolean;
  freshPosition: boolean;
  atDestStation: boolean;
  fixLat: number;
  fixLng: number;
  fixAcc: number | null;
  destLat: number;
  destLng: number;
}

export interface ExitStepResult {
  next: ExitWatchState | null;
  shouldAutoStop: boolean;
}

/**
 * Two-phase exit latch for auto-stopping GPS & alarms once the rider leaves the destination station.
 *
 * Phase 1: Confirm arrival (`<= 250 m` or snapped `at` destination) so early alarms (1-2 stops ahead)
 *          never cancel an active approach.
 * Phase 2: Require 2 consecutive good fixes (`acc <= 60 m`) strictly `> 280 m` from the destination
 *          before stopping, avoiding false stops on long platforms or underground GPS jitter.
 */
export function stepAutoStopOnExit(
  prev: ExitWatchState | null,
  input: ExitStepInput,
): ExitStepResult {
  if (!input.key || !input.isFinalLeg || !input.isLiveGps || !input.freshPosition) {
    return { next: null, shouldAutoStop: false };
  }

  const cur: ExitWatchState =
    prev && prev.key === input.key ? { ...prev } : { key: input.key, arrived: false, awayCount: 0 };

  // Ignore low-accuracy indoor/underground jitter without advancing or resetting exit progress.
  if (input.fixAcc === null || !Number.isFinite(input.fixAcc) || input.fixAcc > EXIT_MAX_ACC_M) {
    return { next: cur, shouldAutoStop: false };
  }

  const distM = hav(input.fixLat, input.fixLng, input.destLat, input.destLng);

  if (!cur.arrived) {
    if (distM <= EXIT_ARRIVE_M || input.atDestStation) {
      cur.arrived = true;
    }
    return { next: cur, shouldAutoStop: false };
  }

  if (distM > EXIT_DIST_M) {
    cur.awayCount += 1;
    if (cur.awayCount >= EXIT_CONSEC_FIXES) {
      return { next: null, shouldAutoStop: true };
    }
  } else {
    cur.awayCount = 0;
  }

  return { next: cur, shouldAutoStop: false };
}
