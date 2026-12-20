import mumbaiNetwork from './network.json';
import type { NetworkData } from './types';

export type CityId = 'mumbai';

export interface CityConfig {
  id: CityId;
  name: string;
  shortName: string;
  country: string;
  currency: string;
  defaultCenter: { lat: number; lng: number };
  loadNetwork: () => NetworkData;
}

/**
 * Multi-city registry powering the STN. engine.
 * Add new cities (e.g. delhi, bengaluru, hyderabad) by registering their verified NetworkData pack here.
 */
export const CITIES: Readonly<Record<CityId, CityConfig>> = {
  mumbai: {
    id: 'mumbai',
    name: 'Mumbai',
    shortName: 'STN.',
    country: 'IN',
    currency: 'INR',
    defaultCenter: { lat: 19.076, lng: 72.8777 },
    loadNetwork: () => mumbaiNetwork as NetworkData,
  },
};

export const DEFAULT_CITY_ID: CityId = 'mumbai';

export function getCityConfig(id: CityId = DEFAULT_CITY_ID): CityConfig {
  return CITIES[id] ?? CITIES[DEFAULT_CITY_ID];
}

export function listCities(): CityConfig[] {
  return Object.values(CITIES);
}
