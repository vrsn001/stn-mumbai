import { RING_DISTANCE_M, ringsByDistance } from './alarm';
import type { NetworkIndex } from './networkIndex';
import type { ActiveTrip } from './trip';

export interface WatchPoint {
  lat: number;
  lng: number;
  radiusM: number;
}

/** One place to get off, as the Android alarm service watches it. The last point is the stop itself. */
export interface TripStop {
  id: string;
  title: string;
  body: string;
  points: WatchPoint[];
  /** The ride to this stop, drawn on the live card. */
  ride?: {
    line: string;
    color: string;
    minutes: number;
    path: { name: string; lat: number; lng: number }[];
  };
}

/** Ring when the train reaches the station before the stop. */
const TRIGGER_M = 350;
/** Backup for when that station was missed, for example without signal in a tunnel. */
const STOP_M = 600;

const TRIP_MAX_AGE_MS = 5 * 60 * 60_000;

export const legStopId = (trip: ActiveTrip, legIndex: number): string => `${trip.id}|${legIndex}`;
export const singleStopId = (stationId: string): string => `single|${stationId}`;

/** Every stop still to ring, in order. Null when no alarm is set. */
export function tripStops(
  idx: NetworkIndex,
  trip: ActiveTrip | null,
  single: { stationId: string; fired: boolean } | null,
  leadStops: 1 | 2,
  nowMs = Date.now(),
): TripStop[] | null {
  const point = (stationId: string, radiusM: number): WatchPoint => {
    const { lat, lng } = idx.stationMap.get(stationId)!;
    return { lat, lng, radiusM };
  };
  if (!trip) {
    const station = single && idx.stationMap.get(single.stationId);
    if (!station) return null;
    if (single.fired) return [];
    return [
      {
        id: singleStopId(station.id),
        title: `Get off at ${station.name}`,
        body: 'Your stop is close',
        points: [point(station.id, RING_DISTANCE_M[leadStops])],
      },
    ];
  }
  // A trip left over from another day must not start GPS when the app opens.
  if (nowMs - trip.createdAt > TRIP_MAX_AGE_MS) return null;

  const lastRide = trip.plan.legs.map((leg) => leg.kind).lastIndexOf('ride');
  return trip.plan.legs.flatMap((leg, i) => {
    if (leg.kind !== 'ride' || i < trip.activeLegIndex || trip.alertedLegs[i]) return [];
    const name = idx.stationMap.get(leg.toId)!.name;
    const points = ringsByDistance(leg, leadStops)
      ? [point(leg.toId, RING_DISTANCE_M[leadStops])]
      : [point(leg.path[leg.path.length - 1 - leadStops], TRIGGER_M), point(leg.toId, STOP_M)];
    return [
      {
        id: legStopId(trip, i),
        title: i === lastRide ? `Get off at ${name}` : `Change at ${name}`,
        body: leadStops === 1 ? 'Your stop is next' : 'Your stop is close',
        points,
        ride: {
          line: idx.lineMap.get(leg.lineId)!.name.split(' · ')[0],
          color: idx.lineMap.get(leg.lineId)!.color,
          minutes: leg.minutes,
          path: leg.path.map((id) => {
            const { name: station, lat, lng } = idx.stationMap.get(id)!;
            return { name: station, lat, lng };
          }),
        },
      },
    ];
  });
}
