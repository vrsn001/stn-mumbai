import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNative } from './platform';
import type { AlarmMode } from './store';
import type { TripStop } from './tripStops';

export interface NativeFix {
  lat: number;
  lng: number;
  acc: number | null;
  spd: number | null;
}

interface TripAlarmPlugin {
  arm(opts: { stops: TripStop[]; mode: AlarmMode; livePill?: boolean }): Promise<void>;
  ring(opts: { id: string }): Promise<{ rang: boolean }>;
  silence(): Promise<void>;
  disarm(): Promise<void>;
  checkPermissions(): Promise<{ location: string }>;
  preview(opts: { mode: AlarmMode }): Promise<void>;
  addListener(event: 'location', cb: (fix: NativeFix) => void): Promise<PluginListenerHandle>;
  addListener(event: 'ring', cb: (data: { id: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'silenced' | 'ended', cb: () => void): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<TripAlarmPlugin>('TripAlarm');

/** The web page inside the app cannot see Android's own permission, so ask Android. */
export const phonePermissions = {
  query: async () => {
    const { location } = await plugin.checkPermissions();
    const state = location === 'granted' ? 'granted' : location === 'denied' ? 'denied' : 'prompt';
    return { state, onchange: null };
  },
} as unknown as Permissions;

let armed: string | null = null;
let arming: Promise<void> = Promise.resolve();
let failed = false;
let retried = false;

/** Settles once the phone has asked for its permissions. Android drops a second request made meanwhile. */
export const phoneAsked = (): Promise<void> => arming;

/** Call when a position arrives: location is allowed after all, so an alarm that failed gets one more try. */
export function retryTripAlarm(): void {
  if (!failed || retried) return;
  retried = true;
  armed = null;
}

function stopDedupeKey(stops: TripStop[], mode: AlarmMode, livePill: boolean): string {
  let key = `${mode}|${livePill ? 1 : 0}`;
  for (const s of stops) {
    const p0 = s.points[0];
    key += `|${s.id}:${s.points.length}:${p0 ? p0.radiusM : 0}:${s.body}`;
  }
  return key;
}

/**
 * Tells the phone what to watch for. Cheap to call often: it only acts when something changed.
 * `onFail` runs when the phone still refuses although the app has a position.
 */
export function syncTripAlarm(
  stops: TripStop[] | null,
  mode: AlarmMode,
  onFail: () => void,
  livePill = true,
  dedupeKey?: string,
): void {
  if (!isNative) return;
  // Nothing left to ring and nothing running: there is no service to update.
  const next =
    stops && (stops.length > 0 || armed)
      ? (dedupeKey ?? stopDedupeKey(stops, mode, livePill))
      : null;
  if (next === armed) return;
  const wasArmed = armed;
  armed = next;
  if (next && stops) {
    failed = false;
    arming = plugin.arm({ stops, mode, livePill }).catch(() => {
      failed = true;
      if (retried) onFail();
    });
  } else if (wasArmed) {
    retried = false;
    void plugin.disarm().catch(() => {});
  }
}

/** Rings on the phone's alarm volume. False means the phone did not ring, so the page should. */
export async function ringOnPhone(id: string): Promise<boolean> {
  if (!isNative) return false;
  return plugin.ring({ id }).then(
    (res) => res.rang,
    () => false,
  );
}

export function silencePhone(): void {
  if (isNative) void plugin.silence().catch(() => {});
}

export function previewOnPhone(mode: AlarmMode): void {
  void plugin.preview({ mode }).catch(() => {});
}

export function listenToPhone(on: {
  location: (fix: NativeFix) => void;
  ring: (id: string) => void;
  silenced: () => void;
  ended: () => void;
}): void {
  if (!isNative) return;
  void plugin.addListener('location', on.location);
  void plugin.addListener('ring', ({ id }) => on.ring(id));
  void plugin.addListener('silenced', on.silenced);
  void plugin.addListener('ended', on.ended);
}
