/** Real photos of the stations, from Wikimedia Commons, with the credit each licence asks for. */
export interface StationPhoto {
  src: string;
  author: string;
  licence: string;
  licenceUrl: string;
  /** The photo's page on Commons. */
  page: string;
}

interface PhotoFile {
  photos: { file: string; author: string; licence: string; licenceUrl: string; page: string }[];
  /** Station id to a place in `photos`. */
  stations: Record<string, number>;
}

let file: PhotoFile | null = null;
let pending: Promise<boolean> | null = null;

const base = (): string => {
  const b = import.meta.env?.BASE_URL ?? '/';
  return b.endsWith('/') ? b : `${b}/`;
};

/** Resolves to true only when this call brought the list in. */
export function loadStationPhotos(): Promise<boolean> {
  if (file || typeof fetch !== 'function') return Promise.resolve(false);
  pending ??= fetch(`${base()}photos/index.json`)
    .then(async (res) => {
      if (!res.ok) return false;
      const data = (await res.json()) as PhotoFile;
      if (!Array.isArray(data?.photos) || !data.stations) return false;
      file = data;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function stationPhoto(stationId: string): StationPhoto | null {
  if (!file || !Object.prototype.hasOwnProperty.call(file.stations, stationId)) return null;
  const p = file.photos[file.stations[stationId]];
  return p ? { ...p, src: `${base()}photos/${p.file}` } : null;
}

/** Test hook. */
export function setStationPhotosForTest(next: PhotoFile | null): void {
  file = next;
  pending = null;
}
