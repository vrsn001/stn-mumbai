import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNative } from './platform';

export type Constellation = 'GPS' | 'NavIC' | 'GLONASS' | 'Galileo' | 'BeiDou' | 'QZSS' | 'SBAS' | 'Other';

export interface Satellite {
  /** Satellite number within its own system. */
  id: number;
  system: Constellation;
  /** Signal strength in dB-Hz. Open sky is usually 30 to 45. */
  cn0: number;
  used: boolean;
}

export interface GnssSnapshot {
  satellites: Satellite[];
  /** Seconds the phone took to get its first satellite fix, once it has one. */
  firstFixSec: number | null;
}

interface GnssPlugin {
  start(): Promise<{ started: boolean; reason?: 'permission' | 'gps_off' | 'unsupported' }>;
  stop(): Promise<void>;
  addListener(event: 'status', cb: (data: GnssSnapshot) => void): Promise<PluginListenerHandle>;
}

const plugin = isNative ? registerPlugin<GnssPlugin>('Gnss') : null;

/** Browsers never expose satellites, so this is a feature of the Android app only. */
export const gnssAvailable = plugin !== null;

export interface SystemSummary {
  system: Constellation;
  seen: number;
  used: number;
  /** Average of the four strongest signals, 0 when none. */
  cn0: number;
  bars: 0 | 1 | 2 | 3 | 4;
}

/** Always listed, so a rider can see that NavIC is missing rather than wonder. */
export const MAIN_SYSTEMS: readonly Constellation[] = ['GPS', 'NavIC', 'Galileo', 'GLONASS'];

export function signalBars(cn0: number): 0 | 1 | 2 | 3 | 4 {
  if (cn0 >= 38) return 4;
  if (cn0 >= 30) return 3;
  if (cn0 >= 22) return 2;
  return cn0 > 0 ? 1 : 0;
}

export function summarizeSystems(satellites: readonly Satellite[]): SystemSummary[] {
  const names = [...new Set<Constellation>([...MAIN_SYSTEMS, ...satellites.map((s) => s.system)])];
  return names.map((system) => {
    const mine = satellites.filter((s) => s.system === system);
    const top = mine.map((s) => s.cn0).filter((v) => v > 0).sort((a, b) => b - a).slice(0, 4);
    const cn0 = top.length > 0 ? Math.round(top.reduce((a, b) => a + b, 0) / top.length) : 0;
    return { system, seen: mine.length, used: mine.filter((s) => s.used).length, cn0, bars: signalBars(cn0) };
  });
}

/** Watches satellites until the returned function is called. */
export async function watchSatellites(
  onStatus: (snapshot: GnssSnapshot) => void,
): Promise<{ stop: () => void; reason?: 'web' | 'permission' | 'gps_off' | 'unsupported' }> {
  if (!plugin) return { stop: () => {}, reason: 'web' };
  const handle = await plugin.addListener('status', onStatus);
  const stop = (): void => {
    void handle.remove();
    void plugin.stop();
  };
  const res = await plugin.start().catch(() => ({ started: false, reason: 'unsupported' as const }));
  if (!res.started) {
    stop();
    return { stop: () => {}, reason: res.reason ?? 'unsupported' };
  }
  return { stop };
}
