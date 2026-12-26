import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface NfcStatus {
  supported: boolean;
  enabled: boolean;
  scanning: boolean;
}

export interface NfcCardResult {
  status: 'ok' | 'locked' | 'no_balance' | 'unsupported' | 'error';
  cardType?: string;
  last4?: string;
  balanceRupees?: number;
  source?: string;
  message: string;
}

interface NfcCardNativePlugin {
  status(): Promise<NfcStatus>;
  startScan(): Promise<{ started: boolean; reason?: 'no_nfc' | 'disabled' }>;
  stopScan(): Promise<void>;
  addListener(event: 'card', cb: (res: NfcCardResult) => void): Promise<PluginListenerHandle>;
}

const native = Capacitor.isNativePlatform() ? registerPlugin<NfcCardNativePlugin>('NfcCard') : null;
let cardHandle: PluginListenerHandle | null = null;

export function isNfcAvailableOnPlatform(): boolean {
  return native !== null;
}

export async function getNfcStatus(): Promise<NfcStatus> {
  if (!native) return { supported: false, enabled: false, scanning: false };
  try {
    return await native.status();
  } catch {
    return { supported: false, enabled: false, scanning: false };
  }
}

export async function startNfcScan(
  onResult: (res: NfcCardResult) => void,
): Promise<{ started: boolean; reason?: 'web' | 'no_nfc' | 'disabled' | 'error' }> {
  if (!native) return { started: false, reason: 'web' };
  try {
    if (cardHandle) {
      await cardHandle.remove().catch(() => {});
      cardHandle = null;
    }
    cardHandle = await native.addListener('card', onResult);
    return await native.startScan();
  } catch {
    return { started: false, reason: 'error' };
  }
}

export async function stopNfcScan(): Promise<void> {
  if (!native) return;
  try {
    if (cardHandle) {
      await cardHandle.remove().catch(() => {});
      cardHandle = null;
    }
    await native.stopScan();
  } catch {
    // Ignore cleanup errors.
  }
}
