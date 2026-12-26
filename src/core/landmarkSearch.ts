export interface LandmarkHit {
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
}

export interface SearchLandmarksOptions {
  signal?: AbortSignal;
}

const REQUEST_TIMEOUT_MS = 3_500;
const MAX_CACHE_ENTRIES = 25;

const MMR_MIN_LAT = 18.85;
const MMR_MAX_LAT = 19.50;
const MMR_MIN_LNG = 72.72;
const MMR_MAX_LNG = 73.40;

const cache = new Map<string, LandmarkHit[]>();

interface PhotonFeature {
  geometry?: {
    coordinates?: unknown;
  };
  properties?: {
    name?: unknown;
    street?: unknown;
    locality?: unknown;
    suburb?: unknown;
    neighbourhood?: unknown;
    district?: unknown;
    city?: unknown;
    state?: unknown;
  };
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isInMmr(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= MMR_MIN_LAT &&
    lat <= MMR_MAX_LAT &&
    lng >= MMR_MIN_LNG &&
    lng <= MMR_MAX_LNG
  );
}

function setCached(key: string, hits: LandmarkHit[]): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, hits);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
}

function getCached(key: string): LandmarkHit[] | undefined {
  const existing = cache.get(key);
  if (!existing) return undefined;
  cache.delete(key);
  cache.set(key, existing);
  return existing.slice();
}

function mapFeatures(features: unknown): LandmarkHit[] {
  if (!Array.isArray(features)) return [];

  const seen = new Set<string>();
  const hits: LandmarkHit[] = [];

  for (const raw of features as PhotonFeature[]) {
    const coords = raw?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    const lng = coords[0];
    const lat = coords[1];
    if (typeof lat !== 'number' || typeof lng !== 'number' || !isInMmr(lat, lng)) continue;

    const props = raw?.properties ?? {};
    const name =
      cleanText(props.name) ||
      cleanText(props.street) ||
      cleanText(props.district) ||
      cleanText(props.city);
    if (!name) continue;

    const nameLower = name.toLowerCase();
    const parts: string[] = [];
    const partSeen = new Set<string>([nameLower]);

    for (const candidate of [
      cleanText(props.locality) || cleanText(props.suburb) || cleanText(props.neighbourhood),
      cleanText(props.district),
      cleanText(props.city),
      cleanText(props.state),
    ]) {
      if (!candidate) continue;
      const lower = candidate.toLowerCase();
      if (partSeen.has(lower)) continue;
      partSeen.add(lower);
      parts.push(candidate);
    }

    const subtitle = parts.join(', ');
    const dedupeKey = `${nameLower}\0${subtitle.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    hits.push({ name, subtitle, lat, lng });
  }

  return hits;
}

export async function searchLandmarks(
  query: string,
  opts?: SearchLandmarksOptions,
): Promise<LandmarkHit[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) return [];

  const cacheKey = trimmed.toLowerCase();
  const cached = getCached(cacheKey);
  if (cached) return cached;

  if (opts?.signal?.aborted) return [];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return [];

  const url =
    `https://photon.komoot.io/api/` +
    `?q=${encodeURIComponent(trimmed)}` +
    `&lat=19.076&lon=72.8777&limit=5&bbox=72.75,18.88,73.35,19.45`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const externalSignal = opts?.signal;
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return [];

    const data = (await res.json()) as { features?: unknown };
    const hits = mapFeatures(data?.features);
    setCached(cacheKey, hits);
    return hits.slice();
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function resetLandmarkCacheForTest(): void {
  cache.clear();
}
