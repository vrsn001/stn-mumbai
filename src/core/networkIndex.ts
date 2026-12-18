import type { LineDef, NetworkData, Station, Transfer } from '../data/types';
import { hav, xy } from './geo';
import type { LocateOptions } from './locate';

export interface IndexedLine extends LineDef {
  cumDist: number[];
}

export interface NetworkIndex {
  data: NetworkData;
  stationMap: Map<string, Station>;
  lineMap: Map<string, IndexedLine>;
  byStation: Map<string, string[]>;
  sxy: Map<string, [number, number]>;
  transfersByStation: Map<string, Transfer[]>;
}

/**
 * Returns whether a line is active under the given inclusion options.
 */
export function isLineEnabled(line: LineDef, opts?: LocateOptions): boolean {
  if (line.status === 'upcoming' && !opts?.includeUpcoming) return false;
  if (line.status === 'suspended' && !opts?.includeSuspended) return false;
  if (opts?.rideMode === 'local' && line.kind !== 'rail') return false;
  if (opts?.rideMode === 'metro' && line.kind === 'rail') return false;
  return true;
}

/**
 * Builds a pure, shared in-memory spatial and topological index for the Mumbai transit network.
 */
export function buildIndex(data: NetworkData): NetworkIndex {
  const stationMap = new Map<string, Station>();
  const sxy = new Map<string, [number, number]>();
  const byStation = new Map<string, string[]>();
  const transfersByStation = new Map<string, Transfer[]>();
  const lineMap = new Map<string, IndexedLine>();

  for (const station of data.stations) {
    stationMap.set(station.id, station);
    sxy.set(station.id, xy(station.lat, station.lng));
    byStation.set(station.id, []);
    transfersByStation.set(station.id, []);
  }

  for (const line of data.lines) {
    const cumDist: number[] = new Array(line.stations.length).fill(0);
    for (let i = 0; i < line.stations.length; i++) {
      const sid = line.stations[i];
      const list = byStation.get(sid);
      if (list && !list.includes(line.id)) {
        list.push(line.id);
      }
      if (i > 0) {
        const prev = stationMap.get(line.stations[i - 1]);
        const curr = stationMap.get(sid);
        const step = prev && curr ? hav(prev.lat, prev.lng, curr.lat, curr.lng) : 0;
        cumDist[i] = cumDist[i - 1] + step;
      }
    }
    lineMap.set(line.id, { ...line, cumDist });
  }

  for (const transfer of data.transfers) {
    const forwardList = transfersByStation.get(transfer.from);
    if (forwardList) {
      forwardList.push(transfer);
    }
    if (transfer.to !== transfer.from) {
      const reverseList = transfersByStation.get(transfer.to);
      if (reverseList) {
        reverseList.push({
          ...transfer,
          from: transfer.to,
          to: transfer.from,
        });
      }
    }
  }

  return {
    data,
    stationMap,
    lineMap,
    byStation,
    sxy,
    transfersByStation,
  };
}
