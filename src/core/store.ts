import type { UiLang } from './i18n';
import type { RideMode } from './locate';
import type { NetworkIndex } from './networkIndex';
import type { LegService, RideLeg, RouteLeg, RoutePlan, WalkLeg } from './router';
import type { ActiveTrip } from './trip';

export type NetworkChoice = 'both' | RideMode;

export type ThemeMode = 'light' | 'dark' | 'amoled' | 'auto';
export type AccentId = 'gold' | 'blue' | 'red' | 'pink' | 'green' | 'violet';
export type AlarmMode = 'loud' | 'chime' | 'vibrate';

export interface PlacePin {
  id: string;
  label: string;
  stationId: string;
}

export interface LastTrip {
  fromId: string;
  toId: string;
}

export interface StoreData {
  theme: ThemeMode;
  accent: AccentId;
  home: string | null;
  work: string | null;
  pins: PlacePin[];
  trainSpeed: 'fast' | 'slow';
  rideMode: RideMode;
  /** Which networks the rider wants to see at all. 'both' keeps the Local / Metro switch. */
  networks: NetworkChoice;
  /** The bus map was the last page open, so the app starts there again. */
  onBus: boolean;
  /** Switch between Local and Metro on its own when GPS shows the other network. */
  rideAuto: boolean;
  includeUpcoming: boolean;
  includeSuspended: boolean;
  showLocalNames: boolean;
  weekdayArm: boolean;
  alarmLeadStops: 1 | 2;
  alarmMode: AlarmMode;
  lang: UiLang;
  batterySaver: boolean;
  hapticsEnabled: boolean;
  livePillEnabled: boolean;
  routeFrom: string | null;
  routeTo: string | null;
  singleDest: string | null;
  lastTrip: LastTrip | null;
  activeTrip: ActiveTrip | null;
}

const STORAGE_KEY = 'stn';

const THEME_COLORS: Record<'light' | 'dark' | 'amoled', string> = {
  light: '#f1efe8',
  dark: '#0b0b0b',
  amoled: '#000000',
};

const VALID_SERVICES = new Set<LegService>(['fast', 'slow', 'metro', 'mono']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickKey(raw: Record<string, unknown>, primary: string, legacy: string): unknown {
  if (Object.prototype.hasOwnProperty.call(raw, primary) && raw[primary] !== undefined) {
    return raw[primary];
  }
  return raw[legacy];
}

function validateStationId(value: unknown, idx: NetworkIndex): string | null {
  return typeof value === 'string' && idx.stationMap.has(value) ? value : null;
}

function validateTheme(value: unknown): ThemeMode {
  return value === 'light' || value === 'dark' || value === 'amoled' || value === 'auto'
    ? value
    : 'light';
}

function validateAccent(value: unknown): AccentId {
  return value === 'blue' ||
    value === 'red' ||
    value === 'pink' ||
    value === 'green' ||
    value === 'violet'
    ? value
    : 'gold';
}

function validateTrainSpeed(value: unknown): 'fast' | 'slow' {
  return value === 'slow' ? 'slow' : 'fast';
}

function validateNetworks(value: unknown): NetworkChoice {
  return value === 'local' || value === 'metro' ? value : 'both';
}

/** The single network to stay on, or undefined when the rider uses both. */
export function onlyNetwork(store: Pick<StoreData, 'networks'>): RideMode | undefined {
  return store.networks === 'both' ? undefined : store.networks;
}

function validateRideMode(value: unknown): RideMode {
  return value === 'metro' ? 'metro' : 'local';
}

function validateAlarmLeadStops(value: unknown): 1 | 2 {
  return value === 2 ? 2 : 1;
}

function validateAlarmMode(value: unknown): AlarmMode {
  return value === 'chime' || value === 'vibrate' ? value : 'loud';
}

function validateLang(value: unknown): UiLang {
  return value === 'mr' || value === 'hi' ? value : 'en';
}

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validateLeg(raw: unknown, idx: NetworkIndex): RouteLeg | null {
  if (!isRecord(raw)) return null;

  if (raw.kind === 'walk') {
    if (
      typeof raw.fromId !== 'string' ||
      !idx.stationMap.has(raw.fromId) ||
      typeof raw.toId !== 'string' ||
      !idx.stationMap.has(raw.toId) ||
      !isNonNegativeFinite(raw.distM) ||
      !isNonNegativeFinite(raw.minutes) ||
      (raw.note !== undefined && typeof raw.note !== 'string')
    ) {
      return null;
    }

    const walkLeg: WalkLeg = {
      kind: 'walk',
      fromId: raw.fromId,
      toId: raw.toId,
      distM: raw.distM,
      minutes: raw.minutes,
      ...(raw.note !== undefined ? { note: raw.note } : {}),
    };
    return walkLeg;
  }

  if (raw.kind === 'ride') {
    if (
      typeof raw.lineId !== 'string' ||
      !idx.lineMap.has(raw.lineId) ||
      typeof raw.service !== 'string' ||
      !VALID_SERVICES.has(raw.service as LegService) ||
      typeof raw.fromId !== 'string' ||
      !idx.stationMap.has(raw.fromId) ||
      typeof raw.toId !== 'string' ||
      !idx.stationMap.has(raw.toId) ||
      !isNonNegativeFinite(raw.stops) ||
      !isNonNegativeFinite(raw.minutes) ||
      typeof raw.towards !== 'string' ||
      !Array.isArray(raw.path) ||
      raw.path.length < 2 ||
      !raw.path.every((id) => typeof id === 'string' && idx.stationMap.has(id))
    ) {
      return null;
    }

    const rideLeg: RideLeg = {
      kind: 'ride',
      lineId: raw.lineId,
      service: raw.service as LegService,
      fromId: raw.fromId,
      toId: raw.toId,
      stops: raw.stops,
      path: [...raw.path],
      minutes: raw.minutes,
      towards: raw.towards,
    };
    return rideLeg;
  }

  return null;
}

function validatePlan(raw: unknown, idx: NetworkIndex): RoutePlan | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.fromId !== 'string' ||
    !idx.stationMap.has(raw.fromId) ||
    typeof raw.toId !== 'string' ||
    !idx.stationMap.has(raw.toId) ||
    (raw.trainSpeed !== 'fast' && raw.trainSpeed !== 'slow') ||
    !isNonNegativeFinite(raw.totalMinutes) ||
    !isNonNegativeFinite(raw.totalStops) ||
    !isNonNegativeFinite(raw.changes) ||
    !Array.isArray(raw.legs) ||
    raw.legs.length === 0
  ) {
    return null;
  }

  const legs: RouteLeg[] = [];
  for (const rawLeg of raw.legs) {
    const leg = validateLeg(rawLeg, idx);
    if (!leg) return null;
    legs.push(leg);
  }

  return {
    fromId: raw.fromId,
    toId: raw.toId,
    trainSpeed: raw.trainSpeed,
    totalMinutes: raw.totalMinutes,
    totalStops: raw.totalStops,
    changes: raw.changes,
    legs,
  };
}

function validatePins(raw: unknown, idx: NetworkIndex): PlacePin[] {
  if (!Array.isArray(raw)) return [];
  const pins: PlacePin[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const stationId = validateStationId(item.stationId, idx);
    if (!stationId || pins.some((pin) => pin.stationId === stationId)) continue;
    const labelRaw = typeof item.label === 'string' ? item.label.trim().slice(0, 18) : '';
    const idRaw = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 40) : stationId;
    pins.push({ id: idRaw, label: labelRaw || 'PIN', stationId });
    if (pins.length >= 6) break;
  }
  return pins;
}

function validateLastTrip(raw: unknown, idx: NetworkIndex): LastTrip | null {
  if (!isRecord(raw)) return null;
  const fromId = validateStationId(raw.fromId, idx);
  const toId = validateStationId(raw.toId, idx);
  if (!fromId || !toId || fromId === toId) return null;
  return { fromId, toId };
}

function validateActiveTrip(raw: unknown, idx: NetworkIndex): ActiveTrip | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.id !== 'string' ||
    raw.id.length === 0 ||
    typeof raw.createdAt !== 'number' ||
    !Number.isFinite(raw.createdAt)
  ) {
    return null;
  }

  const plan = validatePlan(raw.plan, idx);
  if (!plan) return null;

  if (
    typeof raw.activeLegIndex !== 'number' ||
    !Number.isInteger(raw.activeLegIndex) ||
    raw.activeLegIndex < 0 ||
    raw.activeLegIndex >= plan.legs.length
  ) {
    return null;
  }

  if (
    !Array.isArray(raw.alertedLegs) ||
    raw.alertedLegs.length !== plan.legs.length ||
    !raw.alertedLegs.every((flag) => typeof flag === 'boolean')
  ) {
    return null;
  }

  return {
    id: raw.id,
    plan,
    activeLegIndex: raw.activeLegIndex,
    alertedLegs: [...raw.alertedLegs],
    createdAt: raw.createdAt,
  };
}

function sanitizeStore(raw: unknown, idx: NetworkIndex): StoreData {
  if (!isRecord(raw)) return defaultStore();

  return {
    theme: validateTheme(raw.theme),
    accent: validateAccent(raw.accent),
    home: validateStationId(raw.home, idx),
    work: validateStationId(raw.work, idx),
    pins: validatePins(raw.pins, idx),
    trainSpeed: validateTrainSpeed(raw.trainSpeed),
    // Showing one network means being on it, whatever was saved.
    rideMode: onlyNetwork({ networks: validateNetworks(raw.networks) }) ?? validateRideMode(raw.rideMode),
    networks: validateNetworks(raw.networks),
    onBus: raw.onBus === true,
    rideAuto: raw.rideAuto !== false,
    includeUpcoming: raw.includeUpcoming === true,
    includeSuspended: raw.includeSuspended === true,
    showLocalNames: raw.showLocalNames === true,
    weekdayArm: raw.weekdayArm === true,
    alarmLeadStops: validateAlarmLeadStops(raw.alarmLeadStops),
    alarmMode: validateAlarmMode(raw.alarmMode),
    lang: validateLang(raw.lang),
    batterySaver: raw.batterySaver === true,
    hapticsEnabled: raw.hapticsEnabled !== false,
    livePillEnabled: raw.livePillEnabled !== false,
    routeFrom: validateStationId(pickKey(raw, 'routeFrom', 'rf'), idx),
    routeTo: validateStationId(pickKey(raw, 'routeTo', 'rt'), idx),
    singleDest: validateStationId(pickKey(raw, 'singleDest', 'dest'), idx),
    lastTrip: validateLastTrip(raw.lastTrip, idx),
    activeTrip: validateActiveTrip(raw.activeTrip, idx),
  };
}

/**
 * Returns the default v1.5 persistence payload (Light mode, fast trains, no saved pins).
 */
export function defaultStore(): StoreData {
  return {
    theme: 'light',
    accent: 'gold',
    home: null,
    work: null,
    pins: [],
    trainSpeed: 'fast',
    rideMode: 'local',
    networks: 'both',
    onBus: false,
    rideAuto: true,
    includeUpcoming: false,
    includeSuspended: false,
    showLocalNames: false,
    weekdayArm: false,
    alarmLeadStops: 1,
    alarmMode: 'loud',
    lang: 'en',
    batterySaver: false,
    hapticsEnabled: true,
    livePillEnabled: true,
    routeFrom: null,
    routeTo: null,
    singleDest: null,
    lastTrip: null,
    activeTrip: null,
  };
}

/**
 * Loads persisted state from localStorage (`stn`), migrates v1 keys, and validates all IDs against the network index.
 */
export function loadStore(idx: NetworkIndex): StoreData {
  try {
    if (typeof localStorage === 'undefined') return defaultStore();
    const rawText = localStorage.getItem(STORAGE_KEY);
    if (!rawText) return defaultStore();
    const parsed: unknown = JSON.parse(rawText);
    return sanitizeStore(parsed, idx);
  } catch {
    return defaultStore();
  }
}

/**
 * Writes the full store payload to localStorage (`stn`) without throwing on storage errors.
 */
export function saveStore(data: StoreData): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota or restricted private-browsing failures.
  }
}

/**
 * Merges a partial update onto the current store, validates against the index, persists, and returns the result.
 */
export function patchStore(
  idx: NetworkIndex,
  current: StoreData,
  patch: Partial<StoreData>,
): StoreData {
  const next = sanitizeStore({ ...current, ...patch }, idx);
  saveStore(next);
  return next;
}

/**
 * Applies the selected theme mode to the root element and resolves the browser theme-color meta tag.
 */
export function applyTheme(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;

  let resolved: 'light' | 'dark' | 'amoled';
  if (theme === 'amoled') {
    resolved = 'amoled';
  } else if (theme === 'dark') {
    resolved = 'dark';
  } else if (theme === 'auto') {
    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    resolved = prefersDark ? 'dark' : 'light';
  } else {
    resolved = 'light';
  }

  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_COLORS[resolved]);
  }
}

/**
 * Applies the chosen dynamic Material 3 accent palette to the root element.
 */
export function applyAccent(accent: AccentId): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.accent = accent;
}
