import type { AlarmKind, AlarmStatus } from '../core/alarm';

export interface AlarmOverlayCallbacks {
  onDismiss: (kind: AlarmKind | null) => void;
}

export interface AlarmOverlayController {
  trigger: (status: AlarmStatus) => void;
  stop: () => void;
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
  container.innerHTML = `
    <div class="lab" style="color:inherit"></div>
    <div class="big"></div>
    <button type="button"></button>
  `;

  const labelEl = container.querySelector<HTMLElement>('.lab')!;
  const titleEl = container.querySelector<HTMLElement>('.big')!;
  const dismissBtn = container.querySelector<HTMLButtonElement>('button')!;

  let audioCtx: AudioContext | null = null;
  let pulseTimer: ReturnType<typeof setInterval> | null = null;
  let currentKind: AlarmKind | null = null;
  let activeKey: string | null = null;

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

  const beep = (): void => {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void ctx.resume().catch(() => {});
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

  const stop = (): void => {
    container.classList.remove('on');
    if (pulseTimer !== null) {
      clearInterval(pulseTimer);
      pulseTimer = null;
    }
    activeKey = null;
    currentKind = null;
    vibrateDevice(0);
  };

  const trigger = (status: AlarmStatus): void => {
    if (!status.active || !status.targetName) return;

    const kind: AlarmKind = status.kind ?? 'final';
    const nextKey = `${kind}:${status.targetId ?? status.targetName}`;
    currentKind = kind;

    if (kind === 'interchange') {
      labelEl.textContent = 'CHANGE AT';
      dismissBtn.textContent = 'I GOT OFF · NEXT LEG';
    } else {
      labelEl.textContent = 'GET READY · NEXT STOP';
      dismissBtn.textContent = "I'M GETTING OFF · STOP ALARM";
    }
    titleEl.textContent = status.targetName;

    if (activeKey === nextKey && container.classList.contains('on')) {
      return;
    }

    stop();
    activeKey = nextKey;
    currentKind = kind;
    container.classList.add('on');

    vibrateDevice([400, 200, 400, 200, 800]);
    beep();
    sendStopNotification(kind, status.targetName);

    pulseTimer = setInterval(() => {
      beep();
      vibrateDevice(300);
    }, 900);
  };

  const onDismissClick = (): void => {
    const dismissedKind = currentKind;
    stop();
    callbacks.onDismiss(dismissedKind);
  };

  dismissBtn.addEventListener('click', onDismissClick);

  const isOpen = (): boolean => container.classList.contains('on');

  const destroy = (): void => {
    stop();
    dismissBtn.removeEventListener('click', onDismissClick);
    container.innerHTML = '';
  };

  return { trigger, stop, isOpen, unlockAudio, destroy };
}
