import type { DepartureItem } from './timetable';

export type Pace = 'chill' | 'walk' | 'run' | 'next';

export interface PaceRead {
  verdict: Pace;
  /** The train to aim for. */
  train: DepartureItem;
  /** Whole minutes on foot, door to platform. */
  walkMin: number;
  title: string;
  detail: string;
}

/** Streets are longer than the straight line. Same factor as the app's walking times. */
const DETOUR = 1.25;
const WALK_M_PER_MIN = 80;
const RUN_M_PER_MIN = 150;
/** Ticket gate and stairs. */
const GATE_MIN = 1;
/** Nobody should sprint further than this for a train. */
const RUN_MAX_M = 700;
export const PACE_MAX_M = 2_000;
const CHILL_SPARE_MIN = 3;

/**
 * Compares the walk to the platform with the next scheduled trains: relax, walk now, run, or let
 * this one go. Only as good as the timetable, so callers must label it "sched.".
 */
export function runOrChill(distM: number, departures: readonly DepartureItem[], nowMs: number): PaceRead | null {
  if (!Number.isFinite(distM) || distM < 0 || distM > PACE_MAX_M) return null;
  const ahead = departures.filter((d) => d.departsAtMs >= nowMs);
  if (ahead.length === 0) return null;
  const path = distM * DETOUR;
  const walk = path / WALK_M_PER_MIN + GATE_MIN;
  const run = path / RUN_M_PER_MIN + GATE_MIN;
  const walkMin = Math.ceil(walk);
  const minutesTo = (d: DepartureItem): number => (d.departsAtMs - nowMs) / 60_000;

  const first = ahead[0];
  const walkable = ahead.find((d) => minutesTo(d) >= walk) ?? null;
  const away = `${walkMin} min walk`;
  if (walkable === first) {
    const spare = Math.floor(minutesTo(first) - walk);
    return spare >= CHILL_SPARE_MIN
      ? { verdict: 'chill', train: first, walkMin, title: 'Chill', detail: `${first.clock} train · ${away} · ${spare} min to spare` }
      : { verdict: 'walk', train: first, walkMin, title: 'Walk now', detail: `${first.clock} train · ${away}` };
  }
  const then = walkable ? ` · or take the ${walkable.clock}` : '';
  const runnable = distM <= RUN_MAX_M ? ahead.find((d) => minutesTo(d) >= run) : undefined;
  if (runnable && (!walkable || runnable.departsAtMs < walkable.departsAtMs)) {
    return { verdict: 'run', train: runnable, walkMin, title: 'Run', detail: `${runnable.clock} train leaves in ${Math.max(1, Math.floor(minutesTo(runnable)))} min${then}` };
  }
  if (!walkable) return null;
  return { verdict: 'next', train: walkable, walkMin, title: `Skip the ${first.clock}`, detail: `${minutesTo(walkable) - walk >= CHILL_SPARE_MIN ? 'Take it easy, catch' : 'Walk now for'} the ${walkable.clock} · ${away}` };
}
