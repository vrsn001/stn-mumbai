const EARTH_DIAMETER_M = 12_742_000;
const EARTH_RADIUS_M = 6_371_000;
const MUMBAI_CENTER = { lat: 19.07, lng: 72.88 } as const;
const COS_MUMBAI_LAT = Math.cos((MUMBAI_CENTER.lat * Math.PI) / 180);

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** Fixed contrast-picked chip foregrounds; mirror `--fixed-ink` / `--white` in tokens.css. */
export const CHIP_INK = '#0b0b0b';
export const CHIP_WHITE = '#ffffff';

/**
 * Computes great-circle distance in meters between two WGS84 coordinates.
 */
export function hav(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_DIAMETER_M * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * Projects a WGS84 coordinate into local planar meters centered on Mumbai (19.07, 72.88).
 */
export function xy(lat: number, lng: number): [number, number] {
  const x = toRad(lng - MUMBAI_CENTER.lng) * EARTH_RADIUS_M * COS_MUMBAI_LAT;
  const y = toRad(lat - MUMBAI_CENTER.lat) * EARTH_RADIUS_M;
  return [x, y];
}

/**
 * Formats a distance in meters for display (`340 m`, `2.4 km`, `14 km`).
 */
export function fmtDist(meters: number): string {
  const m = Math.max(0, meters);
  if (m < 1000) {
    return `${Math.round(m / 10) * 10} m`;
  }
  if (m < 10000) {
    return `${(m / 1000).toFixed(1)} km`;
  }
  return `${(m / 1000).toFixed(0)} km`;
}

/**
 * Estimates walking minutes for a straight-line distance in meters.
 */
export function walkMinutes(meters: number): number {
  return Math.max(1, Math.round((meters * 1.25) / 80));
}

export const WALK_MAX_M = 15_000;

/**
 * Formats distance with walking time only when within realistic walking range (<= 15 km).
 * Outside Mumbai / > 15 km, omits absurd walk-minute estimates (e.g. `339 km away`).
 */
export function fmtWalkOrDist(meters: number, suffix: 'min' | 'min walk' = 'min'): string {
  const dist = fmtDist(meters);
  if (meters > WALK_MAX_M) return suffix === 'min walk' ? `${dist} away` : dist;
  return `${dist} · ${walkMinutes(meters)} ${suffix}`;
}

/**
 * Picks the foreground ink (`#0b0b0b` or `#ffffff`) with the higher WCAG contrast ratio for a hex background color.
 */
export function lumContrast(hex: string): '#0b0b0b' | '#ffffff' {
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (full.length !== 6) return CHIP_WHITE;

  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return CHIP_WHITE;

  const lin = (v: number): number => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  // WCAG contrast against near-black ink (L ≈ 0.0033) vs white; pick whichever reads better.
  const contrastBlack = (lum + 0.05) / (0.0033 + 0.05);
  const contrastWhite = 1.05 / (lum + 0.05);
  return contrastBlack >= contrastWhite ? CHIP_INK : CHIP_WHITE;
}
