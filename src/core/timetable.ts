import type { IndexedLine, NetworkIndex } from './networkIndex';
import { exactMissedAndNext } from './railTimetable';
import { formatClock12 } from './time';

export type DepartureService = 'fast' | 'slow' | 'metro';

export interface DepartureItem {
  departsAtMs: number;
  clock: string;
  etaMin: number;
  service: DepartureService;
  towards: string;
  headwayMin: number;
  source: 'scheduled' | 'gtfs';
  /** Real 5-digit EMU train number when backed by exact GTFS timetable. */
  trainNo?: string;
  /** True for AC local services when backed by exact GTFS timetable. */
  isAc?: boolean;
}

export interface MissedAndNextResult {
  status: 'live' | 'suspended' | 'upcoming' | 'ended' | 'not_started';
  missed: DepartureItem | null;
  next: DepartureItem | null;
  following: DepartureItem | null;
  upcoming: DepartureItem[];
  headwayMin: number;
  note: string;
}

interface PeakWindow {
  startMin: number;
  endMin: number;
}

interface HeadwayBands {
  peak: number;
  midday: number;
  offPeak: number;
  satPeak?: number;
  satOffPeak?: number;
  sun: number;
}

interface DirBounds {
  first: string;
  last: string;
}

interface LineSchedule {
  /** dir +1 = stations[0] -> stations[last]; dir -1 = stations[last] -> stations[0] */
  dir1: DirBounds;
  dirNeg1: DirBounds;
  peakWindows: PeakWindow[];
  slowOrMetro: HeadwayBands;
  fast?: HeadwayBands;
  /** Offset from slow first train so fast & slow do not collide on the same minute. */
  fastStartShiftMin?: number;
  note: string;
}

const DAY_MIN = 24 * 60;
const MINUTE_MS = 60_000;
/** Service-day rollover: 00:00–02:59 still belongs to the previous day's schedule. */
const SERVICE_DAY_START_MIN = 3 * 60;
/** Average station dwell added per intermediate stop (~25s). */
const DWELL_SEC = 25;
const MIDDAY_START_MIN = 11 * 60;
const MIDDAY_END_MIN = 17 * 60;

const DEFAULT_PEAK: PeakWindow[] = [
  { startMin: 8 * 60, endMin: 11 * 60 },
  { startMin: 17 * 60, endMin: 21 * 60 },
];

const L3_PEAK: PeakWindow[] = [
  { startMin: 8 * 60, endMin: 10 * 60 },
  { startMin: 17 * 60, endMin: 19 * 60 },
];

/**
 * Verified Dec 2026 official scheduled corridors (offline, no live GPS/signal feed).
 * Suburban rail fast tiers are only emitted on corridors where fastStops is a strict
 * subset of stations and the queried station is in fastStops.
 */
const SCHEDULES: Record<string, LineSchedule> = {
  // --- Mumbai Metro & Navi Mumbai Metro ---
  L1: {
    dir1: { first: '05:30', last: '23:25' }, // Versova -> Ghatkopar
    dirNeg1: { first: '05:30', last: '23:50' }, // Ghatkopar -> Versova
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 4, midday: 6, offPeak: 6, satPeak: 7, satOffPeak: 7, sun: 7 },
    note: 'Scheduled Blue Line 1 timetable (Versova–Ghatkopar).',
  },
  L2A: {
    dir1: { first: '06:00', last: '22:35' }, // Dahisar E -> Andheri W
    dirNeg1: { first: '06:00', last: '23:00' }, // Andheri W -> Dahisar E
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 6, midday: 9, offPeak: 9, satPeak: 10, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Yellow Line 2A timetable (Dahisar E–Andheri W).',
  },
  L7: {
    dir1: { first: '06:00', last: '23:00' }, // Gundavali -> Dahisar E
    dirNeg1: { first: '05:58', last: '22:38' }, // Dahisar E -> Gundavali
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 6, midday: 9, offPeak: 9, satPeak: 10, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Red Line 7 timetable (Gundavali–Dahisar E).',
  },
  L9: {
    dir1: { first: '06:33', last: '23:33' }, // Dahisar E -> Kashigaon
    dirNeg1: { first: '05:50', last: '22:30' }, // Kashigaon -> Dahisar E
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 6, midday: 9, offPeak: 9, satPeak: 10, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Red Line 9 ext. timetable (Dahisar E–Kashigaon).',
  },
  L2B: {
    dir1: { first: '06:00', last: '22:15' }, // Chembur -> Mandale
    dirNeg1: { first: '06:00', last: '22:15' }, // Mandale -> Chembur
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 9, midday: 10, offPeak: 10, satPeak: 10, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Yellow Line 2B Phase 1 timetable (Chembur–Mandale).',
  },
  L3: {
    dir1: { first: '05:55', last: '22:30' }, // Aarey JVLR -> Cuffe Parade
    dirNeg1: { first: '05:55', last: '22:30' }, // Cuffe Parade -> Aarey JVLR
    peakWindows: L3_PEAK,
    slowOrMetro: { peak: 5, midday: 7, offPeak: 7, satPeak: 7, satOffPeak: 8.5, sun: 9 },
    note: 'Scheduled Aqua Line 3 timetable (mmrcl.com, Aarey JVLR–Cuffe Parade).',
  },
  NM1: {
    dir1: { first: '06:00', last: '22:00' }, // Belapur Terminal -> Pendhar
    dirNeg1: { first: '06:00', last: '21:45' }, // Pendhar -> Belapur Terminal
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 10, midday: 15, offPeak: 15, satPeak: 15, satOffPeak: 15, sun: 15 },
    note: 'Scheduled Navi Mumbai Metro Line 1 timetable (Belapur–Pendhar).',
  },

  // --- Suburban Rail (Western, Central, Harbour, Trans-Harbour, Uran) ---
  WR: {
    dir1: { first: '04:15', last: '01:00' }, // Churchgate -> Dahanu Road
    dirNeg1: { first: '04:15', last: '00:45' }, // Dahanu Road -> Churchgate
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 4, midday: 7, offPeak: 9, satPeak: 7, satOffPeak: 9, sun: 10 },
    fast: { peak: 7, midday: 12, offPeak: 16, satPeak: 12, satOffPeak: 16, sun: 18 },
    fastStartShiftMin: 2,
    note: 'Scheduled Western Railway timetable. Confirm short-loop terminator on platform board.',
  },
  CR: {
    dir1: { first: '04:00', last: '01:15' }, // CSMT -> Kalyan
    dirNeg1: { first: '04:00', last: '00:50' }, // Kalyan -> CSMT
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 4, midday: 8, offPeak: 10, satPeak: 8, satOffPeak: 10, sun: 10 },
    fast: { peak: 7, midday: 13, offPeak: 18, satPeak: 13, satOffPeak: 18, sun: 18 },
    fastStartShiftMin: 2,
    note: 'Scheduled Central Railway main-line timetable. Confirm Thane/Kalyan board.',
  },
  CRK: {
    dir1: { first: '04:20', last: '00:45' },
    dirNeg1: { first: '04:20', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 20, midday: 25, offPeak: 30, satPeak: 25, satOffPeak: 30, sun: 30 },
    note: 'Scheduled Central Karjat/Khopoli branch timetable.',
  },
  CRX: {
    dir1: { first: '04:25', last: '00:45' },
    dirNeg1: { first: '04:25', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 20, midday: 25, offPeak: 30, satPeak: 25, satOffPeak: 30, sun: 30 },
    note: 'Scheduled Central Kasara branch timetable.',
  },
  HR: {
    dir1: { first: '04:10', last: '00:50' },
    dirNeg1: { first: '04:10', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 5, midday: 8, offPeak: 10, satPeak: 8, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Harbour Line timetable (CSMT–Panvel).',
  },
  HRW: {
    dir1: { first: '04:20', last: '00:45' },
    dirNeg1: { first: '04:20', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 7, midday: 8, offPeak: 10, satPeak: 8, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Harbour Line Goregaon branch timetable.',
  },
  THR: {
    dir1: { first: '04:25', last: '00:45' },
    dirNeg1: { first: '04:25', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 6, midday: 8, offPeak: 10, satPeak: 8, satOffPeak: 10, sun: 10 },
    note: 'Scheduled Trans-Harbour Line timetable (Thane–Vashi).',
  },
  THR2: {
    dir1: { first: '04:30', last: '00:45' },
    dirNeg1: { first: '04:30', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 8, midday: 10, offPeak: 12, satPeak: 10, satOffPeak: 12, sun: 12 },
    note: 'Scheduled Trans-Harbour spur timetable (Turbhe–Juinagar).',
  },
  UR: {
    dir1: { first: '04:30', last: '00:45' },
    dirNeg1: { first: '04:30', last: '00:45' },
    peakWindows: DEFAULT_PEAK,
    slowOrMetro: { peak: 20, midday: 25, offPeak: 30, satPeak: 25, satOffPeak: 30, sun: 30 },
    note: 'Scheduled Uran Line timetable (Seawoods–Uran).',
  },
};

/** Parses "HH:MM" into minutes since service-day 00:00 (wrapping < 03:00 to next-day minutes). */
function parseServiceMin(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const mins = Number(hStr) * 60 + Number(mStr);
  return mins < SERVICE_DAY_START_MIN ? mins + DAY_MIN : mins;
}

/** Minute of the service day when the line's final train leaves, whichever direction runs later. */
export function finalDepartureMin(lineId: string): number | null {
  if (!Object.prototype.hasOwnProperty.call(SCHEDULES, lineId)) return null;
  const s = SCHEDULES[lineId];
  return Math.max(parseServiceMin(s.dir1.last), parseServiceMin(s.dirNeg1.last));
}

/** Formats epoch milliseconds as 12-hour AM/PM local clock string (e.g. "5:07 AM"). */
export function formatClockHHMM(ms: number): string {
  return formatClock12(ms);
}

function toNowMs(now?: Date | number): number {
  if (typeof now === 'number') return Number.isFinite(now) ? now : Date.now();
  if (now instanceof Date) return Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  return Date.now();
}

function getServiceDayContext(nowMs: number): {
  serviceMidnightMs: number;
  serviceDow: number;
  nowServiceMin: number;
} {
  const d = new Date(nowMs);
  const clockMin = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  const serviceDate = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  if (clockMin < SERVICE_DAY_START_MIN) {
    serviceDate.setDate(serviceDate.getDate() - 1);
  }
  const serviceMidnightMs = serviceDate.getTime();
  const serviceDow = serviceDate.getDay();
  const nowServiceMin = (nowMs - serviceMidnightMs) / MINUTE_MS;
  return { serviceMidnightMs, serviceDow, nowServiceMin };
}

function isInPeak(serviceMin: number, windows: PeakWindow[]): boolean {
  const clockMin = ((serviceMin % DAY_MIN) + DAY_MIN) % DAY_MIN;
  return windows.some((w) => clockMin >= w.startMin && clockMin < w.endMin);
}

function headwayAt(
  serviceMin: number,
  serviceDow: number,
  peakWindows: PeakWindow[],
  bands: HeadwayBands,
): number {
  if (serviceDow === 0) return bands.sun;
  const inPeak = isInPeak(serviceMin, peakWindows);
  if (serviceDow === 6) {
    if (inPeak && bands.satPeak !== undefined) return bands.satPeak;
    if (!inPeak && bands.satOffPeak !== undefined) return bands.satOffPeak;
    return inPeak ? bands.midday : bands.offPeak;
  }
  if (inPeak) return bands.peak;
  const clockMin = ((serviceMin % DAY_MIN) + DAY_MIN) % DAY_MIN;
  if (clockMin >= MIDDAY_START_MIN && clockMin < MIDDAY_END_MIN) return bands.midday;
  return bands.offPeak;
}

function hasExpressFast(line: IndexedLine): boolean {
  return (
    line.kind === 'rail' &&
    Boolean(line.fastSpeedKmh) &&
    Array.isArray(line.fastStops) &&
    line.fastStops.length > 0 &&
    line.fastStops.length < line.stations.length
  );
}

function computeStationOffsetMin(
  line: IndexedLine,
  stationIdx: number,
  dir: 1 | -1,
  service: DepartureService,
): number {
  if (service === 'fast' && hasExpressFast(line) && line.fastStops) {
    const fastIdx = line.fastStops.indexOf(line.stations[stationIdx]);
    if (fastIdx < 0) return 0;
    const originStationId = dir === 1 ? line.fastStops[0] : line.fastStops[line.fastStops.length - 1];
    const originIdx = line.stations.indexOf(originStationId);
    if (originIdx < 0 || originIdx === stationIdx) return 0;
    const distKm = Math.abs(line.cumDist[stationIdx] - line.cumDist[originIdx]) / 1000;
    const speed = line.fastSpeedKmh ?? line.avgSpeedKmh;
    const stopCount = dir === 1 ? fastIdx : line.fastStops.length - 1 - fastIdx;
    const dwellMin = Math.max(0, stopCount - 1) * (DWELL_SEC / 60);
    return Math.round((distKm / speed) * 60 + dwellMin);
  }

  const originIdx = dir === 1 ? 0 : line.stations.length - 1;
  if (originIdx === stationIdx) return 0;
  const distKm = Math.abs(line.cumDist[stationIdx] - line.cumDist[originIdx]) / 1000;
  const stopCount = Math.abs(stationIdx - originIdx);
  const dwellMin = Math.max(0, stopCount - 1) * (DWELL_SEC / 60);
  return Math.round((distKm / line.avgSpeedKmh) * 60 + dwellMin);
}

function buildServiceDepartures(
  params: {
    firstMin: number;
    lastMin: number;
    offsetMin: number;
    serviceMidnightMs: number;
    serviceDow: number;
    nowMs: number;
    peakWindows: PeakWindow[];
    bands: HeadwayBands;
    service: DepartureService;
    towards: string;
  },
): DepartureItem[] {
  const {
    firstMin,
    lastMin,
    offsetMin,
    serviceMidnightMs,
    serviceDow,
    nowMs,
    peakWindows,
    bands,
    service,
    towards,
  } = params;

  const startMin = firstMin + offsetMin;
  const endMin = lastMin + offsetMin;
  if (endMin < startMin) return [];

  const items: DepartureItem[] = [];
  let stationMin = startMin;
  while (stationMin < endMin) {
    const hw = headwayAt(stationMin, serviceDow, peakWindows, bands);
    const departsAtMs = serviceMidnightMs + Math.round(stationMin * MINUTE_MS);
    items.push({
      departsAtMs,
      clock: formatClockHHMM(departsAtMs),
      etaMin: Math.round((departsAtMs - nowMs) / MINUTE_MS),
      service,
      towards,
      headwayMin: hw,
      source: 'scheduled',
    });
    stationMin += Math.max(1, hw);
  }

  // Always include the exact final scheduled departure at lastMin + offsetMin.
  const finalHw = headwayAt(endMin, serviceDow, peakWindows, bands);
  const finalMs = serviceMidnightMs + Math.round(endMin * MINUTE_MS);
  const prev = items[items.length - 1];
  if (!prev || finalMs - prev.departsAtMs >= MINUTE_MS) {
    items.push({
      departsAtMs: finalMs,
      clock: formatClockHHMM(finalMs),
      etaMin: Math.round((finalMs - nowMs) / MINUTE_MS),
      service,
      towards,
      headwayMin: finalHw,
      source: 'scheduled',
    });
  }

  return items;
}

interface ResolvedQuery {
  ok: true;
  line: IndexedLine;
  schedule: LineSchedule;
  stationIdx: number;
  towards: string;
  serviceMidnightMs: number;
  serviceDow: number;
  nowMs: number;
  nowServiceMin: number;
  services: DepartureService[];
  allDepartures: DepartureItem[];
}

interface FailedQuery {
  ok: false;
  status: 'suspended' | 'upcoming' | 'ended';
  note: string;
}

function resolveScheduleQuery(
  idx: NetworkIndex,
  stationId: string,
  lineId: string,
  dir: 1 | -1,
  now?: Date | number,
  serviceFilter?: DepartureService,
): ResolvedQuery | FailedQuery {
  const line = idx?.lineMap?.get(lineId);
  if (!line) {
    return { ok: false, status: 'ended', note: `Unknown line: ${lineId}.` };
  }

  if (line.status === 'suspended') {
    return {
      ok: false,
      status: 'suspended',
      note: line.statusNote ?? `${line.name} is currently suspended. No scheduled departures.`,
    };
  }
  if (line.status === 'upcoming') {
    return {
      ok: false,
      status: 'upcoming',
      note: line.statusNote ?? `${line.name} is not yet in passenger service.`,
    };
  }

  if (dir !== 1 && dir !== -1) {
    return { ok: false, status: 'ended', note: 'Invalid travel direction.' };
  }

  const stationIdx = line.stations.indexOf(stationId);
  if (stationIdx < 0) {
    return {
      ok: false,
      status: 'ended',
      note: `Station ${stationId} is not on ${line.name}.`,
    };
  }

  const terminusIdx = dir === 1 ? line.stations.length - 1 : 0;
  if (stationIdx === terminusIdx) {
    const endName = idx.stationMap.get(line.stations[terminusIdx])?.name ?? stationId;
    return {
      ok: false,
      status: 'ended',
      note: `Terminal station (${endName}) — no onward departures in this direction.`,
    };
  }

  const schedule = Object.prototype.hasOwnProperty.call(SCHEDULES, lineId)
    ? SCHEDULES[lineId]
    : undefined;
  if (!schedule) {
    return {
      ok: false,
      status: 'ended',
      note: `No offline timetable available for ${line.name}.`,
    };
  }

  const isFastStation = hasExpressFast(line) && Boolean(line.fastStops?.includes(stationId));
  let services: DepartureService[];
  if (line.kind === 'metro') {
    services = ['metro'];
  } else {
    services = isFastStation ? ['slow', 'fast'] : ['slow'];
  }

  if (serviceFilter) {
    services = services.filter((s) => s === serviceFilter);
    if (services.length === 0) {
      const note =
        serviceFilter === 'fast'
          ? `No fast locals halt at ${idx.stationMap.get(stationId)?.name ?? stationId}.`
          : `No ${serviceFilter} service on ${line.name} at this station.`;
      return { ok: false, status: 'ended', note };
    }
  }

  const nowMs = toNowMs(now);
  const { serviceMidnightMs, serviceDow, nowServiceMin } = getServiceDayContext(nowMs);
  const bounds = dir === 1 ? schedule.dir1 : schedule.dirNeg1;
  const firstBaseMin = parseServiceMin(bounds.first);
  const lastBaseMin = parseServiceMin(bounds.last);
  const towardsId = line.stations[terminusIdx];
  const towards = idx.stationMap.get(towardsId)?.name ?? towardsId;

  const allDepartures: DepartureItem[] = [];
  for (const service of services) {
    const offsetMin = computeStationOffsetMin(line, stationIdx, dir, service);
    const bands = service === 'fast' && schedule.fast ? schedule.fast : schedule.slowOrMetro;
    const shift = service === 'fast' ? (schedule.fastStartShiftMin ?? 0) : 0;
    const items = buildServiceDepartures({
      firstMin: firstBaseMin + shift,
      lastMin: lastBaseMin,
      offsetMin,
      serviceMidnightMs,
      serviceDow,
      nowMs,
      peakWindows: schedule.peakWindows,
      bands,
      service,
      towards,
    });
    allDepartures.push(...items);
  }

  allDepartures.sort((a, b) => a.departsAtMs - b.departsAtMs || a.service.localeCompare(b.service));

  return {
    ok: true,
    line,
    schedule,
    stationIdx,
    towards,
    serviceMidnightMs,
    serviceDow,
    nowMs,
    nowServiceMin,
    services,
    allDepartures,
  };
}

/**
 * Returns the next `count` scheduled departures at or after `now` for a given station/line/direction.
 * Returns `[]` for suspended/upcoming lines, terminal stations, invalid IDs, or after last train.
 */
export function nextDepartures(
  idx: NetworkIndex,
  stationId: string,
  lineId: string,
  dir: 1 | -1,
  now?: Date | number,
  count = 5,
  serviceFilter?: DepartureService,
): DepartureItem[] {
  const limit = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 5;
  if (limit === 0) return [];
  const resolved = resolveScheduleQuery(idx, stationId, lineId, dir, now, serviceFilter);
  if (!resolved.ok) return [];
  return resolved.allDepartures
    .filter((item) => item.departsAtMs >= resolved.nowMs)
    .slice(0, limit);
}

/**
 * Computes the "Missed Train / Next Train" view for a station, line, and direction.
 * Honestly labels all departures `source: 'scheduled'` and returns zero fake countdowns
 * for suspended/upcoming lines.
 */
export function missedAndNext(
  idx: NetworkIndex,
  stationId: string,
  lineId: string,
  dir: 1 | -1,
  now?: Date | number,
  serviceFilter?: DepartureService,
): MissedAndNextResult {
  const line = idx?.lineMap?.get(lineId);
  if (line?.kind === 'rail' && line.status === 'live') {
    const exact = exactMissedAndNext(stationId, lineId, dir, now, serviceFilter);
    if (exact) return exact;
  }
  const resolved = resolveScheduleQuery(idx, stationId, lineId, dir, now, serviceFilter);
  if (!resolved.ok) {
    return {
      status: resolved.status,
      missed: null,
      next: null,
      following: null,
      upcoming: [],
      headwayMin: 0,
      note: resolved.note,
    };
  }

  const { allDepartures, nowMs, schedule, serviceDow, services, nowServiceMin } = resolved;
  if (allDepartures.length === 0) {
    return {
      status: 'ended',
      missed: null,
      next: null,
      following: null,
      upcoming: [],
      headwayMin: 0,
      note: schedule.note,
    };
  }

  const first = allDepartures[0];
  const last = allDepartures[allDepartures.length - 1];

  // Primary headway reference: active band of requested (or slow/metro) tier.
  const refBands =
    services.length === 1 && services[0] === 'fast' && schedule.fast
      ? schedule.fast
      : schedule.slowOrMetro;
  const activeBandHeadway = headwayAt(nowServiceMin, serviceDow, schedule.peakWindows, refBands);

  if (nowMs < first.departsAtMs) {
    const upcoming = allDepartures.slice(0, 5);
    return {
      status: 'not_started',
      missed: null,
      next: upcoming[0] ?? null,
      following: upcoming[1] ?? null,
      upcoming,
      headwayMin: upcoming[0]?.headwayMin ?? activeBandHeadway,
      note: `Service starts at ${first.clock} towards ${first.towards}. ${schedule.note}`,
    };
  }

  if (nowMs > last.departsAtMs) {
    return {
      status: 'ended',
      missed: last,
      next: null,
      following: null,
      upcoming: [],
      headwayMin: last.headwayMin,
      note: `Last scheduled train (${last.clock}) has departed. ${schedule.note}`,
    };
  }

  let nextIdx = -1;
  for (let i = 0; i < allDepartures.length; i++) {
    if (allDepartures[i].departsAtMs >= nowMs) {
      nextIdx = i;
      break;
    }
  }

  const missed = nextIdx > 0 ? allDepartures[nextIdx - 1] : null;
  const upcoming = nextIdx >= 0 ? allDepartures.slice(nextIdx, nextIdx + 5) : [];
  const next = upcoming[0] ?? null;
  const following = upcoming[1] ?? null;

  return {
    status: 'live',
    missed,
    next,
    following,
    upcoming,
    headwayMin: next?.headwayMin ?? activeBandHeadway,
    note: schedule.note,
  };
}
