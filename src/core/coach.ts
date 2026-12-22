import { gateLabel, myGate } from './gates';
import type { NetworkIndex } from './networkIndex';
import type { RideLeg } from './router';

/** Coaches to choose from. 15 where 15-car trains run. Null when the train length is not known here. */
const METRO_CARS: Record<string, number> = { L1: 4, L2A: 6, L7: 6, L3: 8 };

export function coachCount(idx: NetworkIndex, lineId: string): number | null {
  const line = idx.lineMap.get(lineId);
  if (!line) return null;
  if (line.kind === 'rail') return /^(WR|CR)/.test(lineId) ? 15 : 12;
  return METRO_CARS[lineId] ?? null;
}

const MY_COACH_KEY = 'stn-my-coach';

/** The best coach depends on which way the train arrives, so the direction is part of the key. */
function coachKey(idx: NetworkIndex, leg: RideLeg): string | null {
  const stations = idx.lineMap.get(leg.lineId)?.stations;
  if (!stations) return null;
  const way = Math.sign(stations.indexOf(leg.toId) - stations.indexOf(leg.fromId));
  return way === 0 ? null : `${leg.toId}|${leg.lineId}|${way}`;
}

function readCoaches(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(MY_COACH_KEY) ?? '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((e): e is [string, number] => Number.isInteger(e[1]) && e[1] >= 1 && e[1] <= 15),
    );
  } catch {
    return {};
  }
}

/** The coach the rider saved for getting off here, counted from the front of the train. */
export function myCoach(idx: NetworkIndex, leg: RideLeg): number | null {
  const key = coachKey(idx, leg);
  const saved = key ? readCoaches()[key] : undefined;
  const cars = coachCount(idx, leg.lineId);
  return saved && cars && saved <= cars ? saved : null;
}

export function setMyCoach(idx: NetworkIndex, leg: RideLeg, coach: number | null): void {
  const key = coachKey(idx, leg);
  if (!key) return;
  const all = readCoaches();
  if (coach) all[key] = coach;
  else delete all[key];
  try {
    localStorage.setItem(MY_COACH_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: nothing is saved.
  }
}

/** "Stand near coach 3 from the front for gate B2". Null until the rider has saved a coach. */
export function standTip(idx: NetworkIndex, leg: RideLeg): string | null {
  const coach = myCoach(idx, leg);
  if (!coach) return null;
  const gate = myGate(leg.toId);
  return `Stand near coach ${coach} from the front${gate ? ` for ${gateLabel(gate)}` : ''}`;
}
