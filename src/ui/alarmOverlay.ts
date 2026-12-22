import { closeDialogSafe } from './dom';
import type { AlarmKind, AlarmStatus } from '../core/alarm';
import type { AlarmMode } from '../core/store';

export interface AlarmOverlayCallbacks {
  onDismiss: (kind: AlarmKind | null) => void;
}

export interface AlarmOverlayController {
  /** `silent` shows the alarm without sound, for when the phone itself rings. */
  trigger: (status: AlarmStatus, mode?: AlarmMode, exitGuide?: string | null, silent?: boolean) => void;
  /** Starts the sound of an open alarm. */
  sound: () => void;
  stop: () => void;
  /** Same as pressing the alarm's button. */
  dismiss: () => void;
  isOpen: () => boolean;
  unlockAudio: () => void;
  destroy: () => void;
}

type AudioContextCtor = new () => AudioContext;

type WindowWithAudio = Window & {
  AudioContext?: AudioContextCtor;
  webkitAudioContext?: AudioContextCtor;
};

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithAudio;
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Safely requests Web Notification permission when arming an alarm (no-op if unsupported).
 */
export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof Notification === 'undefined' || typeof Notification.requestPermission !== 'function') {
    return 'unsupported';
  }
  try {
    if (Notification.permission === 'default') {
      return await Notification.requestPermission();
    }
    return Notification.permission;
  } catch {
    return Notification.permission ?? 'denied';
  }
}

function sendStopNotification(kind: AlarmKind, targetName: string): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return;
  }
  try {
    const title = kind === 'interchange' ? `Change at ${targetName}` : `Next stop: ${targetName}`;
    const body =
      kind === 'interchange'
        ? `Get ready to alight and transfer at ${targetName}.`
        : `Prepare to alight at ${targetName}.`;
    new Notification(title, { body, tag: 'stn-mumbai-alarm' });
  } catch {
    // Ignore Notification failures in restricted webviews or test environments.
  }
}

function vibrateDevice(pattern: number | number[]): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore blocked vibration calls.
  }
}

/**
 * Mounts the full-screen flashing alarm overlay with 880 Hz WebAudio pulse, vibration, and Notification support.
 */
export function mountAlarmOverlay(
  container: HTMLElement,
  callbacks: AlarmOverlayCallbacks,
): AlarmOverlayController {
  container.classList.add('boom');
  container.setAttribute('role', 'alertdialog');
  container.setAttribute('aria-modal', 'true');
  container.setAttribute('aria-labelledby', 'boomTitle');
  container.innerHTML = `
    <div class="lab" id="boomLabel" style="color:inherit"></div>
    <div class="big" id="boomTitle"></div>
    <div class="boom-exit" id="boomExit" hidden></div>
    <button type="button"></button>
  `;

  const labelEl = container.querySelector<HTMLElement>('.lab')!;
  const titleEl = container.querySelector<HTMLElement>('.big')!;
  const exitEl = container.querySelector<HTMLElement>('#boomExit')!;
  const dismissBtn = container.querySelector<HTMLButtonElement>('button')!;

  let audioCtx: AudioContext | null = null;
  let pulseTimer: ReturnType<typeof setInterval> | null = null;
  let currentKind: AlarmKind | null = null;
  let currentMode: AlarmMode = 'loud';
  let activeKey: string | null = null;
  let previousFocus: HTMLElement | null = null;
  const inerted = new Map<HTMLElement, boolean>();

  const isOpen = (): boolean => container.classList.contains('on');

  const setBackgroundInert = (on: boolean): void => {
    const parent = container.parentElement;
    if (!parent) return;
    if (on) {
      for (const child of Array.from(parent.children)) {
        if (child === container || !(child instanceof HTMLElement) || inerted.has(child)) continue;
        const el = child as HTMLElement & { inert?: boolean };
        inerted.set(child, Boolean(el.inert) || child.hasAttribute('inert'));
        el.inert = true;
        child.setAttribute('inert', '');
      }
      return;
    }
    for (const [el, wasInert] of inerted) {
      const target = el as HTMLElement & { inert?: boolean };
      target.inert = wasInert;
      if (!wasInert) el.removeAttribute('inert');
    }
    inerted.clear();
  };

  const ensureAudioCtx = (): AudioContext | null => {
    if (audioCtx) return audioCtx;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      audioCtx = null;
    }
    return audioCtx;
  };

  const unlockAudio = (): void => {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore AudioContext resume rejections.
    }
  };

  const beep = (mode: AlarmMode): void => {
    if (mode === 'vibrate') return;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void ctx.resume().catch(() => {});
      }
      if (mode === 'chime') {
        const now = ctx.currentTime;
        const playTone = (freq: number, offset: number): void => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          gain.gain.value = 0.14;
          osc.connect(gain).connect(ctx.destination);
          osc.start(now + offset);
          osc.stop(now + offset + 0.18);
        };
        playTone(523.25, 0);
        playTone(659.25, 0.16);
        return;
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.value = 0.25;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch {
      // Safely ignore WebAudio errors when unplayable.
    }
  };

  const stop = (restoreFocus = true): void => {
    const wasOpen = isOpen();
    container.classList.remove('on');
    if (pulseTimer !== null) {
      clearInterval(pulseTimer);
      pulseTimer = null;
    }
    activeKey = null;
    currentKind = null;
    vibrateDevice(0);
    if (!wasOpen) return;
    setBackgroundInert(false);
    const target = previousFocus;
    previousFocus = null;
    if (restoreFocus && target && target.isConnected) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    }
  };

  const sound = (): void => {
    if (!isOpen() || pulseTimer !== null) return;
    const chime = currentMode === 'chime';
    vibrateDevice(chime ? [200, 150, 200] : [400, 200, 400, 200, 800]);
    beep(currentMode);
    pulseTimer = setInterval(() => {
      beep(currentMode);
      vibrateDevice(chime ? 180 : 300);
    }, chime ? 1400 : 900);
  };

  const trigger = (
    status: AlarmStatus,
    mode: AlarmMode = 'loud',
    exitGuide?: string | null,
    silent = false,
  ): void => {
    if (!status.active || !status.targetName) return;

    const kind: AlarmKind = status.kind ?? 'final';
    const nextKey = `${kind}:${status.targetId ?? status.targetName}`;

    if (activeKey === nextKey && isOpen()) {
      return;
    }

    const wasOpen = isOpen();
    const activeEl =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    const opener =
      activeEl && activeEl !== document.body && activeEl !== dismissBtn ? activeEl : null;
    const savedFocus = wasOpen ? previousFocus : opener;
    stop(false);
    previousFocus = savedFocus;

    currentKind = kind;
    currentMode = mode;
    if (kind === 'interchange') {
      labelEl.textContent = 'Change at';
      dismissBtn.textContent = 'Got off';
    } else {
      labelEl.textContent = 'Next stop';
      dismissBtn.textContent = 'Get off';
    }
    titleEl.textContent = status.targetName;
    if (exitGuide) {
      exitEl.textContent = exitGuide;
      exitEl.hidden = false;
    } else {
      exitEl.textContent = '';
      exitEl.hidden = true;
    }

    // An open dialog sits above everything else, so it would hide the alarm and its button.
    for (const dlg of document.querySelectorAll<HTMLElement>('dialog[open]')) closeDialogSafe(dlg);

    activeKey = nextKey;
    container.classList.add('on');
    setBackgroundInert(true);
    try {
      dismissBtn.focus({ preventScroll: true });
    } catch {
      dismissBtn.focus();
    }

    if (silent) return;
    sound();
    sendStopNotification(kind, status.targetName);
  };

  const onDismissClick = (): void => {
    if (!isOpen()) return;
    const dismissedKind = currentKind;
    stop();
    callbacks.onDismiss(dismissedKind);
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (!isOpen()) return;
    if (ev.key === 'Tab') {
      ev.preventDefault();
      dismissBtn.focus({ preventScroll: true });
    }
  };

  dismissBtn.addEventListener('click', onDismissClick);
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', onKeyDown);
  }

  const destroy = (): void => {
    stop();
    if (audioCtx && typeof audioCtx.close === 'function') {
      try {
        void audioCtx.close().catch(() => {});
      } catch {
        // Ignore AudioContext close failures.
      }
      audioCtx = null;
    }
    dismissBtn.removeEventListener('click', onDismissClick);
    if (typeof document !== 'undefined') {
      document.removeEventListener('keydown', onKeyDown);
    }
    container.innerHTML = '';
  };

  return { trigger, sound, stop, dismiss: onDismissClick, isOpen, unlockAudio, destroy };
}
