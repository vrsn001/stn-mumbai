import { hav } from './geo';
import type { LocateOptions } from './locate';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from './networkIndex';

export interface RouteOptions extends LocateOptions {
  trainSpeed: 'fast' | 'slow';
}

export type LegService = 'fast' | 'slow' | 'metro' | 'mono';

export interface RideLeg {
  kind: 'ride';
  lineId: string;
  service: LegService;
  fromId: string;
  toId: string;
  stops: number;
  path: string[];
  minutes: number;
  towards: string;
}

export interface WalkLeg {
  kind: 'walk';
  fromId: string;
  toId: string;
  distM: number;
  minutes: number;
  note?: string;
}

export type RouteLeg = RideLeg | WalkLeg;

export interface RoutePlan {
  fromId: string;
  toId: string;
  trainSpeed: 'fast' | 'slow';
  totalMinutes: number;
  totalStops: number;
  changes: number;
  legs: RouteLeg[];
}

type Tier = 'fast' | 'base';

interface GraphEdge {
  to: string;
  kind: 'ride' | 'change' | 'walk';
  minutes: number;
  fromStation: string;
  toStation: string;
  lineId?: string;
  service?: LegService;
  distM?: number;
  note?: string;
}

interface HeapItem {
  key: string;
  cost: number;
}

interface PrevStep {
  prevKey: string;
  edge: GraphEdge;
}

class MinHeap {
  private items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): HeapItem | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].cost <= this.items[i].cost) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[i];
      this.items[i] = tmp;
      i = parent;
    }
  }

  private sinkDown(index: number): void {
    let i = index;
    const len = this.items.length;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < len && this.items[left].cost < this.items[smallest].cost) {
        smallest = left;
      }
      if (right < len && this.items[right].cost < this.items[smallest].cost) {
        smallest = right;
      }
      if (smallest === i) break;
      const tmp = this.items[i];
      this.items[i] = this.items[smallest];
      this.items[smallest] = tmp;
      i = smallest;
    }
  }
}

const INTRA_LINE_TRANSFER_MIN = 1.5;
const BASE_DWELL_MIN = 0.6;
const FAST_DWELL_MIN = 0.4;

function nodeKey(stationId: string, lineId: string, tier: Tier): string {
  return `${stationId}@${lineId}@${tier}`;
}

function stationFromKey(key: string): string {
  const idx = key.indexOf('@');
  return idx >= 0 ? key.slice(0, idx) : key;
}

function baseServiceForLine(line: IndexedLine): LegService {
  if (line.kind === 'rail') return 'slow';
  return line.kind;
}

function hasFastTier(line: IndexedLine, opts: RouteOptions): boolean {
  return (
    opts.trainSpeed === 'fast' &&
    Boolean(line.fastStops && line.fastStops.length >= 2 && line.fastSpeedKmh)
  );
}

function tiersAtStation(
  stationId: string,
  line: IndexedLine,
  opts: RouteOptions,
): Tier[] {
  if (hasFastTier(line, opts) && line.fastStops!.includes(stationId)) {
    return ['base', 'fast'];
  }
  return ['base'];
}

function interchangePenalty(a: IndexedLine, b: IndexedLine): number {
  if (a.family === b.family) return 0.5;
  if ((a.id === 'L7' && b.id === 'L9') || (a.id === 'L9' && b.id === 'L7')) return 1;
  if (a.kind === 'rail' && b.kind === 'rail') return 4;
  return 6;
}

function addEdge(adj: Map<string, GraphEdge[]>, from: string, edge: GraphEdge): void {
  let list = adj.get(from);
  if (!list) {
    list = [];
    adj.set(from, list);
  }
  list.push(edge);
}

function addBidirectionalRide(
  adj: Map<string, GraphEdge[]>,
  aId: string,
  bId: string,
  lineId: string,
  tier: Tier,
  service: LegService,
  minutes: number,
): void {
  const keyA = nodeKey(aId, lineId, tier);
  const keyB = nodeKey(bId, lineId, tier);
  addEdge(adj, keyA, {
    to: keyB,
    kind: 'ride',
    minutes,
    fromStation: aId,
    toStation: bId,
    lineId,
    service,
  });
  addEdge(adj, keyB, {
    to: keyA,
    kind: 'ride',
    minutes,
    fromStation: bId,
    toStation: aId,
    lineId,
    service,
  });
}

function addWalkTransfers(
  idx: NetworkIndex,
  adj: Map<string, GraphEdge[]>,
  enabledLines: Map<string, IndexedLine>,
  opts: RouteOptions,
): void {
  for (const transfer of idx.data.transfers) {
    if (transfer.from === transfer.to) continue;
    const stA = idx.stationMap.get(transfer.from);
    const stB = idx.stationMap.get(transfer.to);
    if (!stA || !stB) continue;

    const linesA = (idx.byStation.get(transfer.from) ?? [])
      .map((id) => enabledLines.get(id))
      .filter((l): l is IndexedLine => l !== undefined);
    const linesB = (idx.byStation.get(transfer.to) ?? [])
      .map((id) => enabledLines.get(id))
      .filter((l): l is IndexedLine => l !== undefined);
    if (linesA.length === 0 || linesB.length === 0) continue;

    const distM = hav(stA.lat, stA.lng, stB.lat, stB.lng);

    for (const la of linesA) {
      for (const ta of tiersAtStation(transfer.from, la, opts)) {
        const keyA = nodeKey(transfer.from, la.id, ta);
        for (const lb of linesB) {
          for (const tb of tiersAtStation(transfer.to, lb, opts)) {
            const keyB = nodeKey(transfer.to, lb.id, tb);
            addEdge(adj, keyA, {
              to: keyB,
              kind: 'walk',
              minutes: transfer.walkMin,
              fromStation: transfer.from,
              toStation: transfer.to,
              distM,
              note: transfer.note,
            });
            addEdge(adj, keyB, {
              to: keyA,
              kind: 'walk',
              minutes: transfer.walkMin,
              fromStation: transfer.to,
              toStation: transfer.from,
              distM,
              note: transfer.note,
            });
          }
        }
      }
    }
  }
}

function buildGraph(
  idx: NetworkIndex,
  enabledLines: Map<string, IndexedLine>,
  opts: RouteOptions,
): Map<string, GraphEdge[]> {
  const adj = new Map<string, GraphEdge[]>();

  for (const line of enabledLines.values()) {
    const baseService = baseServiceForLine(line);
    for (let i = 0; i < line.stations.length - 1; i++) {
      const aId = line.stations[i];
      const bId = line.stations[i + 1];
      const distM = line.cumDist[i + 1] - line.cumDist[i];
      const minutes = distM / (line.avgSpeedKmh / 3.6) / 60 + BASE_DWELL_MIN;
      addBidirectionalRide(adj, aId, bId, line.id, 'base', baseService, minutes);
    }

    if (hasFastTier(line, opts)) {
      const fastStops = line.fastStops!;
      const fastSpeedKmh = line.fastSpeedKmh!;
      for (let i = 0; i < fastStops.length - 1; i++) {
        const aId = fastStops[i];
        const bId = fastStops[i + 1];
        const ia = line.stations.indexOf(aId);
        const ib = line.stations.indexOf(bId);
        if (ia < 0 || ib < 0) continue;
        const trackDistM = Math.abs(line.cumDist[ib] - line.cumDist[ia]);
        const minutes = trackDistM / (fastSpeedKmh / 3.6) / 60 + FAST_DWELL_MIN;
        addBidirectionalRide(adj, aId, bId, line.id, 'fast', 'fast', minutes);
      }

      for (const stopId of fastStops) {
        if (!line.stations.includes(stopId)) continue;
        const fastKey = nodeKey(stopId, line.id, 'fast');
        const baseKey = nodeKey(stopId, line.id, 'base');
        addEdge(adj, fastKey, {
          to: baseKey,
          kind: 'change',
          minutes: INTRA_LINE_TRANSFER_MIN,
          fromStation: stopId,
          toStation: stopId,
        });
        addEdge(adj, baseKey, {
          to: fastKey,
          kind: 'change',
          minutes: INTRA_LINE_TRANSFER_MIN,
          fromStation: stopId,
          toStation: stopId,
        });
      }
    }
  }

  // Cross-line interchanges at shared stations
  for (const [stationId, lineIds] of idx.byStation.entries()) {
    const active = lineIds
      .map((id) => enabledLines.get(id))
      .filter((l): l is IndexedLine => l !== undefined);
    if (active.length < 2) continue;

    for (let i = 0; i < active.length; i++) {
      for (let j = 0; j < active.length; j++) {
        if (i === j) continue;
        const la = active[i];
        const lb = active[j];
        const penalty = interchangePenalty(la, lb);
        const tiersA = tiersAtStation(stationId, la, opts);
        const tiersB = tiersAtStation(stationId, lb, opts);

        for (const ta of tiersA) {
          for (const tb of tiersB) {
            // Keep intra-family fast<->base transfers gated by the 1.5 min wait penalty
            if (la.family === lb.family && ta !== tb) continue;
            addEdge(adj, nodeKey(stationId, la.id, ta), {
              to: nodeKey(stationId, lb.id, tb),
              kind: 'change',
              minutes: penalty,
              fromStation: stationId,
              toStation: stationId,
            });
          }
        }
      }
    }
  }

  addWalkTransfers(idx, adj, enabledLines, opts);
  return adj;
}

function resolveTowards(
  idx: NetworkIndex,
  lineId: string,
  prevStationId: string,
  nextStationId: string,
): string {
  const line = idx.lineMap.get(lineId);
  if (!line || line.stations.length === 0) return '';
  const i = line.stations.indexOf(prevStationId);
  const j = line.stations.indexOf(nextStationId);
  if (i < 0 || j < 0 || i === j) return '';
  const terminusId = j > i ? line.stations[line.stations.length - 1] : line.stations[0];
  return idx.stationMap.get(terminusId)?.name ?? '';
}

function buildPlan(
  idx: NetworkIndex,
  fromId: string,
  toId: string,
  trainSpeed: 'fast' | 'slow',
  goalKey: string,
  prev: Map<string, PrevStep>,
  totalMinutes: number,
): RoutePlan {
  const edges: GraphEdge[] = [];
  let cur = goalKey;
  while (true) {
    const step = prev.get(cur);
    if (!step) break;
    edges.push(step.edge);
    cur = step.prevKey;
  }
  edges.reverse();

  const legs: RouteLeg[] = [];
  const endLineIds: string[] = [];

  for (const edge of edges) {
    if (edge.kind === 'change') continue;

    if (edge.kind === 'walk') {
      const walkLeg: WalkLeg = {
        kind: 'walk',
        fromId: edge.fromStation,
        toId: edge.toStation,
        distM: edge.distM ?? 0,
        minutes: edge.minutes,
        ...(edge.note ? { note: edge.note } : {}),
      };
      legs.push(walkLeg);
      endLineIds.push('');
      continue;
    }

    const lineId = edge.lineId!;
    const service = edge.service!;
    const lastIdx = legs.length - 1;
    const last = lastIdx >= 0 ? legs[lastIdx] : undefined;
    const lastFamily = last?.kind === 'ride' ? idx.lineMap.get(last.lineId)?.family : undefined;
    const curFamily = idx.lineMap.get(lineId)?.family;

    if (
      last?.kind === 'ride' &&
      lastFamily !== undefined &&
      lastFamily === curFamily &&
      last.service === service &&
      last.toId === edge.fromStation
    ) {
      last.toId = edge.toStation;
      last.stops += 1;
      last.path.push(edge.toStation);
      last.minutes += edge.minutes;
      endLineIds[lastIdx] = lineId;
    } else {
      legs.push({
        kind: 'ride',
        lineId,
        service,
        fromId: edge.fromStation,
        toId: edge.toStation,
        stops: 1,
        path: [edge.fromStation, edge.toStation],
        minutes: edge.minutes,
        towards: '',
      });
      endLineIds.push(lineId);
    }
  }

  let totalStops = 0;
  let rideCount = 0;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (leg.kind !== 'ride') continue;
    rideCount += 1;
    totalStops += leg.stops;
    const tailLine = endLineIds[i] || leg.lineId;
    const prevSt = leg.path[leg.path.length - 2];
    const nextSt = leg.path[leg.path.length - 1];
    leg.towards = resolveTowards(idx, tailLine, prevSt, nextSt);
  }

  return {
    fromId,
    toId,
    trainSpeed,
    totalMinutes,
    totalStops,
    changes: Math.max(0, rideCount - 1),
    legs,
  };
}

/**
 * Plans an optimal time-weighted multimodal route supporting Fast/Slow suburban trains,
 * intra-line fast/slow handoffs, cross-line interchanges, and symmetric walk transfers.
 */
const graphCache = new WeakMap<NetworkIndex, Map<string, Map<string, GraphEdge[]>>>();

function getCachedGraph(
  idx: NetworkIndex,
  enabledLines: Map<string, IndexedLine>,
  opts: RouteOptions,
): Map<string, GraphEdge[]> {
  let byOpts = graphCache.get(idx);
  if (!byOpts) {
    byOpts = new Map();
    graphCache.set(idx, byOpts);
  }
  const cacheKey = `${opts.trainSpeed}:${opts.rideMode ?? ''}:${Boolean(opts.includeUpcoming)}:${Boolean(opts.includeSuspended)}`;
  const hit = byOpts.get(cacheKey);
  if (hit) return hit;
  const built = buildGraph(idx, enabledLines, opts);
  byOpts.set(cacheKey, built);
  return built;
}

export function planRoute(
  idx: NetworkIndex,
  fromId: string,
  toId: string,
  opts: RouteOptions = { trainSpeed: 'fast' },
): RoutePlan | null {
  if (fromId === toId) return null;
  if (!idx.stationMap.has(fromId) || !idx.stationMap.has(toId)) return null;

  const enabledLines = new Map<string, IndexedLine>();
  for (const line of idx.lineMap.values()) {
    if (isLineEnabled(line, opts)) {
      enabledLines.set(line.id, line);
    }
  }

  const startLines = (idx.byStation.get(fromId) ?? [])
    .map((id) => enabledLines.get(id))
    .filter((l): l is IndexedLine => l !== undefined);
  const endLines = (idx.byStation.get(toId) ?? [])
    .map((id) => enabledLines.get(id))
    .filter((l): l is IndexedLine => l !== undefined);
  if (startLines.length === 0 || endLines.length === 0) return null;

  const adj = getCachedGraph(idx, enabledLines, opts);
  const dist = new Map<string, number>();
  const prev = new Map<string, PrevStep>();
  const heap = new MinHeap();

  for (const line of startLines) {
    for (const tier of tiersAtStation(fromId, line, opts)) {
      const key = nodeKey(fromId, line.id, tier);
      dist.set(key, 0);
      heap.push({ key, cost: 0 });
    }
  }

  while (heap.size > 0) {
    const top = heap.pop()!;
    const best = dist.get(top.key);
    if (best === undefined || top.cost > best) continue;

    if (stationFromKey(top.key) === toId) {
      return buildPlan(idx, fromId, toId, opts.trainSpeed, top.key, prev, top.cost);
    }

    for (const edge of adj.get(top.key) ?? []) {
      const nextCost = top.cost + edge.minutes;
      const curBest = dist.get(edge.to);
      if (curBest === undefined || nextCost < curBest) {
        dist.set(edge.to, nextCost);
        prev.set(edge.to, { prevKey: top.key, edge });
        heap.push({ key: edge.to, cost: nextCost });
      }
    }
  }

  return null;
}
