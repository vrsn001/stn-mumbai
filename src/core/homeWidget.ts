import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { NetworkIndex } from './networkIndex';
import { isNative } from './platform';
import { planRoute, type RideLeg } from './router';
import { onlyNetwork, type StoreData } from './store';
import { missedAndNext, nextDepartures } from './timetable';

export type CommuteTarget = 'home' | 'work';

export interface WidgetTrip {
  target: CommuteTarget;
  from: string;
  towards: string;
  minutes: number;
  /** Scheduled departures ahead, in seconds since 1970, soonest first. */
  at: number[];
}

interface WidgetPlugin {
  sync(opts: { trips: string }): Promise<void>;
  takeAction(): Promise<{ go: CommuteTarget | null }>;
  pin(): Promise<{ asked: boolean }>;
  addListener(event: 'go', cb: (data: { go: CommuteTarget }) => void): Promise<PluginListenerHandle>;
}

const plugin = isNative ? registerPlugin<WidgetPlugin>('HomeWidget') : null;
export const widgetAvailable = plugin !== null;

const DAY_MS = 86_400_000;
const REFRESH_MS = 3 * 3_600_000;

/** Which way along the line this leg goes. */
export function legDir(idx: NetworkIndex, leg: Pick<RideLeg, 'lineId' | 'fromId' | 'toId'>): 1 | -1 {
  const stations = idx.lineMap.get(leg.lineId)?.stations ?? [];
  return stations.indexOf(leg.toId) < stations.indexOf(leg.fromId) ? -1 : 1;
}

/** Departures from now until the end of tomorrow's service, so the widget works while the app stays closed. */
function departures(idx: NetworkIndex, leg: RideLeg, now: number): number[] {
  const dir = legDir(idx, leg);
  const out = new Set<number>();
  if (idx.lineMap.get(leg.lineId)?.kind === 'rail') {
    // The real suburban timetable answers a few trains at a time.
    let at = now;
    for (let i = 0; i < 90 && at < now + 1.25 * DAY_MS; i += 1) {
      const next = missedAndNext(idx, leg.fromId, leg.lineId, dir, at).upcoming.filter((d) => d.departsAtMs >= at);
      if (next.length === 0) at += 2 * 3_600_000;
      else {
        for (const d of next) if (leg.service !== 'fast' || d.service === 'fast') out.add(d.departsAtMs);
        at = next[next.length - 1].departsAtMs + 1;
      }
    }
  } else {
    // Noon tomorrow lands safely in tomorrow's service day; its first trains are behind that.
    const tomorrow = new Date(now + DAY_MS);
    tomorrow.setHours(4, 30, 0, 0);
    for (const from of [now, tomorrow.getTime()]) {
      for (const d of nextDepartures(idx, leg.fromId, leg.lineId, dir, from, 400)) out.add(d.departsAtMs);
    }
  }
  return [...out].filter((ms) => ms >= now).sort((a, b) => a - b).slice(0, 500).map((ms) => Math.round(ms / 1000));
}

/** The two commutes, home to work and back, as the widget needs them. */
export function widgetTrips(idx: NetworkIndex, store: StoreData, now: number): WidgetTrip[] {
  const { home, work } = store;
  if (!home || !work || home === work) return [];
  const trips: WidgetTrip[] = [];
  for (const target of ['home', 'work'] as const) {
    const [from, to] = target === 'home' ? [work, home] : [home, work];
    const plan = planRoute(idx, from, to, {
      trainSpeed: store.trainSpeed,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
      rideMode: onlyNetwork(store),
    });
    const ride = plan?.legs.find((l): l is RideLeg => l.kind === 'ride');
    if (!plan || !ride) continue;
    trips.push({
      target,
      from: idx.stationMap.get(ride.fromId)?.name ?? '',
      towards: ride.towards,
      minutes: Math.max(1, Math.round(plan.totalMinutes)),
      at: departures(idx, ride, now),
    });
  }
  return trips;
}

let sentKey = '';
let sentAt = 0;

/** Cheap to call on every render: it works only when the commute changed or the times are getting old. */
export function syncHomeWidget(idx: NetworkIndex, store: StoreData, now: number = Date.now()): void {
  if (!plugin) return;
  const key = [store.home, store.work, store.trainSpeed, store.networks].join('|');
  if (key === sentKey && now - sentAt < REFRESH_MS) return;
  sentKey = key;
  sentAt = now;
  const work = (): void => void plugin.sync({ trips: JSON.stringify(widgetTrips(idx, store, Date.now())) }).catch(() => {});
  if (typeof requestIdleCallback === 'function') requestIdleCallback(work, { timeout: 4000 });
  else setTimeout(work, 500);
}

/** Runs when the rider taps "Go home" on the widget, also when that tap opened the app. */
export function onWidgetGo(go: (target: CommuteTarget) => void): void {
  if (!plugin) return;
  void plugin.addListener('go', (d) => go(d.go));
  void plugin.takeAction().then((d) => {
    if (d.go) go(d.go);
  }).catch(() => {});
}

/** Asks the phone's launcher to place the widget. False when the launcher cannot. */
export const pinHomeWidget = async (): Promise<boolean> =>
  plugin ? plugin.pin().then((r) => r.asked).catch(() => false) : false;
