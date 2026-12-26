export type RainLevel = 'none' | 'drizzle' | 'rain' | 'heavy';

export interface RainStatus {
  level: RainLevel;
  mmPerHr: number;
  weatherCode: number;
  label: string;
  hint: string;
  fetchedAt: number;
}

const CACHE_TTL_MS = 10 * 60_000;
const REQUEST_TIMEOUT_MS = 4_000;

const HEAVY_CODES = new Set([95, 96, 99]);
const RAIN_CODES = new Set([61, 63, 65, 80, 81, 82]);
const DRIZZLE_CODES = new Set([51, 53, 55, 56, 57]);

const cache = new Map<string, RainStatus>();
let lastKey: string | null = null;

function cacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

function toFiniteNonNegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function classifyRain(
  precipitation: number,
  rain: number,
  weatherCode: number,
): Omit<RainStatus, 'fetchedAt'> {
  const safePrecip = toFiniteNonNegative(precipitation);
  const safeRain = toFiniteNonNegative(rain);
  const safeCode = typeof weatherCode === 'number' && Number.isFinite(weatherCode) ? weatherCode : 0;
  const mmPerHr = Math.round(Math.max(safeRain, safePrecip) * 10) / 10;

  if (safeRain >= 7.5 || safePrecip >= 8 || HEAVY_CODES.has(safeCode)) {
    return {
      level: 'heavy',
      mmPerHr,
      weatherCode: safeCode,
      label: 'Heavy rain',
      hint: 'Low-lying WR/Harbour tracks may run slow · allow +10m',
    };
  }

  if (safeRain >= 2.0 || safePrecip >= 2.5 || RAIN_CODES.has(safeCode)) {
    return {
      level: 'rain',
      mmPerHr,
      weatherCode: safeCode,
      label: 'Rain',
      hint: 'Allow a few extra minutes for the commute',
    };
  }

  if (safeRain >= 0.3 || safePrecip >= 0.4 || DRIZZLE_CODES.has(safeCode)) {
    return {
      level: 'drizzle',
      mmPerHr,
      weatherCode: safeCode,
      label: 'Light drizzle',
      hint: 'Wet platforms · watch your step',
    };
  }

  return {
    level: 'none',
    mmPerHr,
    weatherCode: safeCode,
    label: '',
    hint: '',
  };
}

export function getCachedRainStatus(): RainStatus | null {
  if (lastKey === null) return null;
  return cache.get(lastKey) ?? null;
}

export async function fetchRainStatus(
  lat: number,
  lng: number,
  now: number = Date.now(),
): Promise<RainStatus | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const key = cacheKey(lat, lng);
  const cached = cache.get(key);
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    lastKey = key;
    return cached;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return cached ?? null;
  }

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat.toFixed(3)}` +
    `&longitude=${lng.toFixed(3)}` +
    `&current=precipitation,rain,weather_code` +
    `&timezone=Asia%2FKolkata`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return cached ?? null;

    const data = (await res.json()) as {
      current?: {
        precipitation?: unknown;
        rain?: unknown;
        weather_code?: unknown;
      };
    };
    const current = data?.current;
    if (!current || typeof current !== 'object') return cached ?? null;

    const classified = classifyRain(
      toFiniteNonNegative(current.precipitation),
      toFiniteNonNegative(current.rain),
      typeof current.weather_code === 'number' ? current.weather_code : 0,
    );
    const status: RainStatus = { ...classified, fetchedAt: now };
    cache.set(key, status);
    lastKey = key;
    return status;
  } catch {
    return cached ?? null;
  } finally {
    clearTimeout(timer);
  }
}

export function resetRainCacheForTest(): void {
  cache.clear();
  lastKey = null;
}
