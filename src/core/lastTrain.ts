import { lastTrainBanner, lineTimetable } from './everyday';
import { formatHHMM12 } from './time';
import { finalDepartureMin } from './timetable';

export const LAST_TRAIN_WINDOW_MIN = 90;

const DAY_MIN = 24 * 60;
/** Service-day rollover: 00:00–04:59 still belongs to the previous evening. */
const SERVICE_DAY_START_MIN = 5 * 60;

const DEFAULT_METRO_LINES = ['L2A', 'L7', 'L1', 'L3'] as const;
const DEFAULT_LOCAL_LINES = ['WR', 'CR', 'HR'] as const;

interface LineLabel {
  label: string;
  shortLabel: string;
  group?: 'metro';
}

const LINE_LABELS: Record<string, LineLabel> = {
  L1: { label: 'Metro 1', shortLabel: '1', group: 'metro' },
  L2A: { label: 'Metro 2A', shortLabel: '2A', group: 'metro' },
  L2B: { label: 'Metro 2B', shortLabel: '2B', group: 'metro' },
  L3: { label: 'Metro 3', shortLabel: '3', group: 'metro' },
  L7: { label: 'Metro 7', shortLabel: '7', group: 'metro' },
  L9: { label: 'Metro 9', shortLabel: '9', group: 'metro' },
  NM1: { label: 'NM Metro 1', shortLabel: 'NM1' },
  WR: { label: 'Western', shortLabel: 'WR' },
  CR: { label: 'Central', shortLabel: 'CR' },
  CRK: { label: 'Karjat', shortLabel: 'CRK' },
  CRX: { label: 'Kasara', shortLabel: 'CRX' },
  HR: { label: 'Harbour', shortLabel: 'HR' },
  HRW: { label: 'Harbour (W)', shortLabel: 'HRW' },
  THR: { label: 'Trans-Harbour', shortLabel: 'THR' },
  THR2: { label: 'Trans-Harbour', shortLabel: 'THR2' },
  UR: { label: 'Uran', shortLabel: 'UR' },
};

export interface LastTrainCountdownItem {
  lineId: string;
  label: string;
  shortLabel: string;
  lastTrain: string;
  minutesLeft: number;
}

function toServiceMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(mins) || hours < 0 || hours > 23 || mins < 0 || mins > 59) {
    return null;
  }
  const total = hours * 60 + mins;
  return total < SERVICE_DAY_START_MIN ? total + DAY_MIN : total;
}

function nowServiceMinutes(now: Date): number {
  const total = now.getHours() * 60 + now.getMinutes();
  return total < SERVICE_DAY_START_MIN ? total + DAY_MIN : total;
}

/**
 * Returns lines whose typical last train is within `windowMin` minutes (and still upcoming),
 * sorted soonest-first while preserving input order on ties.
 */
export function getLastTrainCountdowns(
  now: Date,
  lineIds: readonly string[] = [],
  mode: 'local' | 'metro' = 'metro',
  windowMin: number = LAST_TRAIN_WINDOW_MIN,
): LastTrainCountdownItem[] {
  const nowMin = nowServiceMinutes(now);
  const ids = lineIds.length > 0
    ? lineIds
    : mode === 'metro'
      ? DEFAULT_METRO_LINES
      : DEFAULT_LOCAL_LINES;

  const items: Array<{ item: LastTrainCountdownItem; order: number }> = [];
  const seen = new Set<string>();

  ids.forEach((lineId, order) => {
    if (seen.has(lineId)) return;
    seen.add(lineId);
    const tt = lineTimetable(lineId);
    const lastTrain = tt?.lastTrain;
    if (!lastTrain) return;
    const lastMin = toServiceMinutes(lastTrain);
    if (lastMin === null) return;
    const minutesLeft = lastMin - nowMin;
    if (minutesLeft <= 0 || minutesLeft > windowMin) return;

    const meta = Object.prototype.hasOwnProperty.call(LINE_LABELS, lineId)
      ? LINE_LABELS[lineId]
      : { label: lineId, shortLabel: lineId };
    items.push({
      item: {
        lineId,
        label: meta.label,
        shortLabel: meta.shortLabel,
        lastTrain,
        minutesLeft,
      },
      order,
    });
  });

  return items
    .sort((a, b) => a.item.minutesLeft - b.item.minutesLeft || a.order - b.order)
    .map((entry) => entry.item);
}

/**
 * Formats a concise 1-line live countdown when at least one line is within `windowMin` minutes
 * of its typical last train (e.g. `"Last Metro · 2A 18m · L7 18m · L1 43m"`).
 * Returns null outside that window or after all listed last trains have departed.
 */
export function lastTrainCountdown(
  now: Date,
  lineIds: readonly string[] = [],
  mode: 'local' | 'metro' = 'metro',
  windowMin: number = LAST_TRAIN_WINDOW_MIN,
): string | null {
  const upcoming = getLastTrainCountdowns(now, lineIds, mode, windowMin);
  if (upcoming.length === 0) return null;

  const allMetro = upcoming.every((entry) => LINE_LABELS[entry.lineId]?.group === 'metro');
  const prefix = allMetro ? 'Last Metro' : 'Last train';
  const parts = upcoming.map((entry) => {
    const name = allMetro ? `L${entry.shortLabel}` : entry.label;
    return `${name} ${entry.minutesLeft}m`;
  });

  return `${prefix} · ${parts.join(' · ')}`;
}

/**
 * One-line last-train warning for a planned trip. The line that finishes first decides, because
 * missing it breaks the trip. Null while there is still plenty of time.
 */
export function lastTrainStrip(now: Date, lineIds: readonly string[]): string | null {
  const banner = lastTrainBanner(now, lineIds);
  if (!banner) return null;
  const nowMin = nowServiceMinutes(now);
  const first = lineIds
    .flatMap((id) => {
      const last = toServiceMinutes(lineTimetable(id)?.lastTrain ?? '');
      return last === null ? [] : [{ id, last }];
    })
    .sort((a, b) => a.last - b.last)[0];
  if (!first) return null;
  const name = lineDisplayLabel(first.id) ?? first.id;
  const at = formatHHMM12(lineTimetable(first.id)!.lastTrain);
  const left = first.last - nowMin;
  if (left <= 0 && (finalDepartureMin(first.id) ?? 0) > nowMin) return `${name} last trains are leaving now`;
  if (left <= 0) return `${name} last train (~${at}) has likely gone`;
  const mins = left < 60 ? `${left}m` : `${Math.floor(left / 60)}h ${left % 60}m`;
  return `Last ${name} ~${at} · ${mins} left`;
}

/** Concise commuter-facing line name for banners and ETA shares (e.g. `L2A` -> `"Metro 2A"`). */
export function lineDisplayLabel(lineId: string): string | null {
  return Object.prototype.hasOwnProperty.call(LINE_LABELS, lineId)
    ? LINE_LABELS[lineId].label
    : null;
}

/**
 * Home night-banner copy: shows the crisp 90-minute live countdown across main lines
 * when not locked to a single tracked line, otherwise falls back cleanly to `lastTrainBanner`.
 */
export function lastTrainBannerWithCountdown(
  now: Date,
  lineIds: readonly string[],
  mode: 'local' | 'metro' = 'local',
): string | null {
  if (lineIds.length === 0) {
    const countdown = lastTrainCountdown(now, [], mode);
    if (countdown) return countdown;
  }
  return lastTrainBanner(now, lineIds, mode);
}
