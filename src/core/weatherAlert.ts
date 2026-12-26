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

/**
 * Rain is asked for at these same places by every phone, and the nearest one is picked on the phone.
 * So the weather service never learns where the rider is.
 */
const RAIN_POINTS = [
  { lat: 18.94, lng: 72.83 }, // Fort
  { lat: 19.07, lng: 72.87 }, // Kurla
  { lat: 19.18, lng: 72.85 }, // Malad
  { lat: 19.42, lng: 72.82 }, // Virar
  { lat: 19.7, lng: 72.77 }, // Palghar
  { lat: 19.2, lng: 72.97 }, // Thane
  { lat: 19.24, lng: 73.13 }, // Kalyan
  { lat: 19.03, lng: 73.03 }, // Navi Mumbai
  { lat: 18.91, lng: 73.32 }, // Karjat
] as const;

let latest: RainStatus[] | null = null;
let lastPoint = 1;

function nearestPoint(lat: number, lng: number): number {
  let best = 0;
  RAIN_POINTS.forEach((p, i) => {
    const d = Math.hypot(p.lat - lat, (p.lng - lng) * 0.94);
    if (d < Math.hypot(RAIN_POINTS[best].lat - lat, (RAIN_POINTS[best].lng - lng) * 0.94)) best = i;
  });
  return best;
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
  return latest?.[lastPoint] ?? null;
}

export async function fetchRainStatus(
  lat: number,
  lng: number,
  now: number = Date.now(),
): Promise<RainStatus | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  lastPoint = nearestPoint(lat, lng);
  const cached = getCachedRainStatus();
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) return cached;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return cached;

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${RAIN_POINTS.map((p) => p.lat).join(',')}` +
    `&longitude=${RAIN_POINTS.map((p) => p.lng).join(',')}` +
    `&current=precipitation,rain,weather_code` +
    `&timezone=Asia%2FKolkata`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return cached;
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data) || data.length !== RAIN_POINTS.length) return cached;
    const next: RainStatus[] = [];
    for (const entry of data as ({ current?: Record<string, unknown> } | null)[]) {
      const current = entry?.current;
      if (!current || typeof current !== 'object') return cached;
      next.push({
        ...classifyRain(
          toFiniteNonNegative(current.precipitation),
          toFiniteNonNegative(current.rain),
          typeof current.weather_code === 'number' ? current.weather_code : 0,
        ),
        fetchedAt: now,
      });
    }
    latest = next;
    return getCachedRainStatus();
  } catch {
    return cached;
  } finally {
    clearTimeout(timer);
  }
}

export function resetRainCacheForTest(): void {
  latest = null;
  lastPoint = 1;
}
