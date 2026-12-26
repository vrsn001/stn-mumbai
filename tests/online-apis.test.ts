import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyRain,
  fetchRainStatus,
  getCachedRainStatus,
  resetRainCacheForTest,
} from '../src/core/weatherAlert';
import { resetLandmarkCacheForTest, searchLandmarks } from '../src/core/landmarkSearch';

describe('weatherAlert', () => {
  const baseNow = 1_797_700_000_000;

  beforeEach(() => {
    resetRainCacheForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('classifies none, drizzle, rain, heavy, and thunderstorm codes', () => {
    expect(classifyRain(0, 0, 0)).toEqual({
      level: 'none',
      mmPerHr: 0,
      weatherCode: 0,
      label: '',
      hint: '',
    });

    expect(classifyRain(0.4, 0, 3)).toMatchObject({
      level: 'drizzle',
      mmPerHr: 0.4,
      label: 'Light drizzle',
    });
    expect(classifyRain(0, 0.3, 0)).toMatchObject({ level: 'drizzle', mmPerHr: 0.3 });
    expect(classifyRain(0, 0, 51)).toMatchObject({ level: 'drizzle', weatherCode: 51 });

    expect(classifyRain(2.5, 0, 0)).toMatchObject({
      level: 'rain',
      mmPerHr: 2.5,
      label: 'Rain',
    });
    expect(classifyRain(0, 2.0, 0)).toMatchObject({ level: 'rain', mmPerHr: 2.0 });
    expect(classifyRain(0, 0, 80)).toMatchObject({ level: 'rain', weatherCode: 80 });

    expect(classifyRain(8.0, 0, 0)).toMatchObject({
      level: 'heavy',
      mmPerHr: 8,
      label: 'Heavy rain',
    });
    expect(classifyRain(0, 7.5, 0)).toMatchObject({ level: 'heavy', mmPerHr: 7.5 });
    expect(classifyRain(0, 0, 95)).toMatchObject({
      level: 'heavy',
      weatherCode: 95,
      hint: 'Low-lying WR/Harbour tracks may run slow · allow +10m',
    });
    expect(classifyRain(0, 0, 99)).toMatchObject({ level: 'heavy', weatherCode: 99 });
  });

  /** The service answers once per fixed place. */
  const everywhere = (current: object) => Array.from({ length: 9 }, () => ({ current }));

  it('fetches Open-Meteo current rain, caches it for 10 min, and refreshes after TTL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => everywhere({ precipitation: 3.2, rain: 2.8, weather_code: 63 }),
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(getCachedRainStatus()).toBeNull();

    const first = await fetchRainStatus(19.0761, 72.8777, baseNow);
    expect(first).toEqual({
      level: 'rain',
      mmPerHr: 3.2,
      weatherCode: 63,
      label: 'Rain',
      hint: 'Allow a few extra minutes for the commute',
      fetchedAt: baseNow,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const asked = fetchMock.mock.calls[0][0] as string;
    expect(asked).toMatch(/^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=18\.94,.*&current=precipitation,rain,weather_code/);
    expect(getCachedRainStatus()).toEqual(first);

    // Any position within 10 min is answered from memory
    const second = await fetchRainStatus(19.079, 72.876, baseNow + 5 * 60_000);
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After 10 min TTL expires, refetches
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => everywhere({ precipitation: 0, rain: 0, weather_code: 1 }),
    });
    const third = await fetchRainStatus(19.0761, 72.8777, baseNow + 10 * 60_000);
    expect(third?.level).toBe('none');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never tells the weather service where the rider is', async () => {
    const wetInVirar = everywhere({ precipitation: 0, rain: 0, weather_code: 1 });
    wetInVirar[3] = { current: { precipitation: 9, rain: 9, weather_code: 65 } };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => wetInVirar });
    vi.stubGlobal('fetch', fetchMock);
    expect((await fetchRainStatus(19.4553, 72.8115, baseNow))?.level).toBe('heavy');
    resetRainCacheForTest();
    expect((await fetchRainStatus(18.9353, 72.8271, baseNow))?.level).toBe('none');
    // Two riders at opposite ends of the city send the very same request.
    expect(fetchMock.mock.calls[0][0]).toBe(fetchMock.mock.calls[1][0]);
  });

  it('returns cached status or null silently when fetch throws or fails', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await fetchRainStatus(19.1, 72.85, baseNow)).toBeNull();

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => everywhere({ precipitation: 9, rain: 9, weather_code: 95 }),
    });
    const good = await fetchRainStatus(19.1, 72.85, baseNow + 1000);
    expect(good?.level).toBe('heavy');

    fetchMock.mockRejectedValueOnce(new Error('network lost'));
    const fallback = await fetchRainStatus(19.1, 72.85, baseNow + 11 * 60_000);
    expect(fallback).toEqual(good);

    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    const httpFallback = await fetchRainStatus(19.1, 72.85, baseNow + 12 * 60_000);
    expect(httpFallback).toEqual(good);
  });
});

describe('landmarkSearch', () => {
  beforeEach(() => {
    resetLandmarkCacheForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns [] immediately for short queries without fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await searchLandmarks('')).toEqual([]);
    expect(await searchLandmarks('  ab ')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps, filters out-of-MMR and invalid coords, deduplicates, and caches results', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        features: [
          {
            geometry: { coordinates: [72.8311, 18.922] },
            properties: {
              name: 'Gateway of India',
              locality: 'Colaba',
              city: 'Mumbai',
              state: 'Maharashtra',
            },
          },
          {
            // Duplicate with different casing
            geometry: { coordinates: [72.8312, 18.9221] },
            properties: {
              name: 'gateway of india',
              locality: 'colaba',
              city: 'mumbai',
              state: 'maharashtra',
            },
          },
          {
            // Outside MMR (Pune)
            geometry: { coordinates: [73.8567, 18.5204] },
            properties: { name: 'Pune Station', city: 'Pune' },
          },
          {
            // Invalid coords
            geometry: { coordinates: [null, 19.07] },
            properties: { name: 'Bad Coord' },
          },
          {
            // Valid fallback name from street
            geometry: { coordinates: [72.8777, 19.076] },
            properties: { street: 'LBS Marg', district: 'Kurla', city: 'Mumbai' },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const hits = await searchLandmarks('  Gateway ');
    expect(hits).toEqual([
      {
        name: 'Gateway of India',
        subtitle: 'Colaba, Mumbai, Maharashtra',
        lat: 18.922,
        lng: 72.8311,
      },
      {
        name: 'LBS Marg',
        subtitle: 'Kurla, Mumbai',
        lat: 19.076,
        lng: 72.8777,
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://photon.komoot.io/api/?q=Gateway&lat=19.076&lon=72.8777&limit=5&bbox=72.75,18.88,73.35,19.45',
    );

    // Case-insensitive cache hit
    const cached = await searchLandmarks('gateway');
    expect(cached).toEqual(hits);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('evicts least-recently-used entries past 25 cached queries', async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => ({
        features: [
          {
            geometry: { coordinates: [72.87, 19.07] },
            properties: { name: new URL(url).searchParams.get('q') },
          },
        ],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    for (let i = 0; i < 26; i++) {
      await searchLandmarks(`spot-${i}`);
    }
    expect(fetchMock).toHaveBeenCalledTimes(26);

    // spot-1 is still cached
    await searchLandmarks('spot-1');
    expect(fetchMock).toHaveBeenCalledTimes(26);

    // spot-0 was evicted
    await searchLandmarks('spot-0');
    expect(fetchMock).toHaveBeenCalledTimes(27);
  });

  it('handles fetch errors and aborted signals gracefully without poisoning the cache', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    expect(await searchLandmarks('bandra')).toEqual([]);

    const controller = new AbortController();
    controller.abort();
    expect(await searchLandmarks('bandra', { signal: controller.signal })).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        features: [
          {
            geometry: { coordinates: [72.8407, 19.0544] },
            properties: { name: 'Bandra Fort', city: 'Mumbai' },
          },
        ],
      }),
    });
    const recovered = await searchLandmarks('bandra');
    expect(recovered).toHaveLength(1);
    expect(recovered[0].name).toBe('Bandra Fort');
  });
});
