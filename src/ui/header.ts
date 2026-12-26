import { t, type UiLang } from '../core/i18n';
import type { RideMode } from '../core/locate';
import type { TrackerState } from '../core/tracker';
import { haptic } from './dom';
import { msr } from './m3Icon';

export interface HeaderRenderInput {
  tracker: TrackerState;
  gpsError?: string | null;
  rideMode?: RideMode;
  /** False when the rider only uses one network, so there is nothing to switch. */
  showSwitch?: boolean;
  /** True while the current mode came from GPS rather than a tap. */
  rideDetected?: boolean;
  lang?: UiLang;
}

export interface HeaderCallbacks {
  onOpenMenu?: () => void;
  onOpenTicket: () => void;
  onGpsAction?: () => void;
  onRideMode?: (mode: RideMode) => void;
}

export interface HeaderController {
  render: (input: HeaderRenderInput) => void;
  destroy: () => void;
}

interface PillStatus {
  dotClass: string;
  label: string;
}

function resolveGpsPill(tracker: TrackerState, gpsError?: string | null): PillStatus {
  if (tracker.mode === 'demo') {
    return { dotClass: 'dot on', label: 'Demo ride' };
  }
  if (tracker.estimating) {
    return { dotClass: 'dot est', label: 'Estimated' };
  }
  if (tracker.mode === 'manual') {
    return { dotClass: 'dot manual', label: 'Manual' };
  }
  if (gpsError) {
    return { dotClass: 'dot err', label: gpsError === 'GPS timed out' ? 'Retry' : gpsError };
  }
  if (tracker.gpsActive) {
    return { dotClass: 'dot on', label: 'GPS live' };
  }
  return { dotClass: 'dot', label: 'GPS off' };
}

/**
 * Mounts the sticky signal-box header bar with menu button, live GPS pill and Mumbai One ticket button.
 */
export function mountHeader(
  headerEl: HTMLElement,
  callbacks: HeaderCallbacks,
): HeaderController {
  headerEl.classList.add('top');
  headerEl.innerHTML = `
    <div class="top-row">
      <button type="button" class="menu-btn" aria-label="Open menu">
        ${msr('menu')}
      </button>
      <div class="brand">STN<span class="brand-dot">.</span></div>
      <button type="button" class="gps" aria-label="Start live location" title="Tap to start or check live location">
        <span class="dot"></span>
        <md-circular-progress class="gps-spin" indeterminate hidden aria-hidden="true"></md-circular-progress>
        <span class="gps-text">GPS off</span>
      </button>
      <button type="button" class="ticket-btn" aria-label="Buy ticket in Mumbai One">
        ${msr('confirmation_number')}<span>Ticket</span>
      </button>
    </div>
    <div class="ride-switch" data-mode="metro" role="group" aria-label="Are you on the metro or a local">
      <button type="button" data-ride="metro" aria-pressed="true">${msr('directions_subway')}<span>Metro</span></button>
      <button type="button" data-ride="local" aria-pressed="false">${msr('train')}<span>Local</span></button>
    </div>
    <p class="ride-note">Suburban trains. A fast can skip stops.</p>
  `;

  headerEl.querySelector<HTMLElement>('.menu-btn')!.addEventListener('click', () => callbacks.onOpenMenu?.());
  const gpsBtn = headerEl.querySelector<HTMLButtonElement>('.gps')!;
  const dotEl = headerEl.querySelector<HTMLElement>('.dot')!;
  const spinEl = headerEl.querySelector<HTMLElement>('.gps-spin')!;
  const gpsTextEl = headerEl.querySelector<HTMLElement>('.gps-text')!;
  const ticketBtn = headerEl.querySelector<HTMLButtonElement>('.ticket-btn')!;
  const switchEl = headerEl.querySelector<HTMLElement>('.ride-switch')!;
  const noteEl = headerEl.querySelector<HTMLElement>('.ride-note')!;

  const onGpsClick = () => callbacks.onGpsAction?.();
  const onTicketClick = () => callbacks.onOpenTicket();
  let flowTimer: ReturnType<typeof setTimeout> | null = null;
  const triggerFlow = (): void => {
    switchEl.classList.remove('is-flowing');
    void switchEl.offsetWidth;
    switchEl.classList.add('is-flowing');
    if (flowTimer !== null) clearTimeout(flowTimer);
    flowTimer = setTimeout(() => {
      switchEl.classList.remove('is-flowing');
      flowTimer = null;
    }, 380);
  };

  const onSwitchClick = (ev: Event): void => {
    if (suppressNextClick) {
      suppressNextClick = false;
      return;
    }
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-ride]');
    if (!btn) return;
    const next: RideMode = btn.dataset.ride === 'metro' ? 'metro' : 'local';
    if (switchEl.dataset.mode !== next) {
      haptic(8);
      triggerFlow();
    }
    callbacks.onRideMode?.(next);
  };

  // Liquid glass 1:1 pointer-tracking slider with midpoint haptic tick & zero-shadow stretch
  let dragStartX: number | null = null;
  let dragStartP = 0;
  let dragLastSide = 0;
  let dragP = 0;
  let dragging = false;
  let suppressNextClick = false;
  const clearDragStyles = (): void => {
    switchEl.classList.remove('dragging');
    switchEl.style.removeProperty('--drag-p');
    switchEl.style.removeProperty('--drag-sx');
    switchEl.style.removeProperty('--drag-sy');
  };
  const onSwitchDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    dragStartX = ev.clientX;
    dragStartP = switchEl.dataset.mode === 'local' ? 1 : 0;
    dragLastSide = dragStartP;
    dragP = dragStartP;
    dragging = false;
    try {
      switchEl.setPointerCapture?.(ev.pointerId);
    } catch {
      // Ignore synthetic events in tests.
    }
  };
  const onSwitchMove = (ev: PointerEvent): void => {
    if (dragStartX === null) return;
    if (!dragging) {
      if (Math.abs(ev.clientX - dragStartX) < 5) return;
      dragging = true;
      switchEl.classList.remove('is-flowing');
      switchEl.classList.add('dragging');
    }
    const r = switchEl.getBoundingClientRect();
    if (r.width <= 0) return;
    const half = r.width / 2;
    const p = Math.max(0, Math.min(1, dragStartP + (ev.clientX - dragStartX) / half));
    dragP = p;
    const bulge = Math.sin(p * Math.PI);
    switchEl.style.setProperty('--drag-p', p.toFixed(4));
    switchEl.style.setProperty('--drag-sx', (1 + 0.14 * bulge).toFixed(4));
    switchEl.style.setProperty('--drag-sy', (1 - 0.08 * bulge).toFixed(4));
    const side = p >= 0.5 ? 1 : 0;
    if (side !== dragLastSide) {
      dragLastSide = side;
      haptic(8);
    }
  };
  const onSwitchUp = (ev: PointerEvent): void => {
    if (dragStartX === null) return;
    try {
      switchEl.releasePointerCapture?.(ev.pointerId);
    } catch {
      // Ignore if not captured.
    }
    const wasDragging = dragging;
    const endP = dragP;
    dragStartX = null;
    dragging = false;
    clearDragStyles();
    if (!wasDragging) return;
    suppressNextClick = true;
    setTimeout(() => {
      suppressNextClick = false;
    }, 0);
    const next: RideMode = endP >= 0.5 ? 'local' : 'metro';
    if (switchEl.dataset.mode !== next) {
      triggerFlow();
      callbacks.onRideMode?.(next);
    }
  };

  gpsBtn.addEventListener('click', onGpsClick);
  ticketBtn.addEventListener('click', onTicketClick);
  switchEl.addEventListener('click', onSwitchClick);
  switchEl.addEventListener('pointerdown', onSwitchDown);
  window.addEventListener('pointermove', onSwitchMove);
  window.addEventListener('pointerup', onSwitchUp);
  window.addEventListener('pointercancel', onSwitchUp);

  const render = (input: HeaderRenderInput): void => {
    const s = t(input.lang ?? 'en');
    const rideMode: RideMode = input.rideMode === 'metro' ? 'metro' : 'local';
    switchEl.dataset.mode = rideMode;
    switchEl.hidden = input.showSwitch === false;
    for (const btn of switchEl.querySelectorAll<HTMLButtonElement>('[data-ride]')) {
      const on = btn.dataset.ride === rideMode;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
      const span = btn.querySelector('span:not(.msr)');
      const label = btn.dataset.ride === 'metro' ? s.metro : s.local;
      if (span) span.textContent = label;
      else btn.textContent = label;
    }
    const ticketLabel = ticketBtn.querySelector('span:not(.msr)');
    if (ticketLabel) ticketLabel.textContent = s.ticket;
    noteEl.classList.toggle('is-detected', Boolean(input.rideDetected));
    noteEl.textContent = input.rideDetected
      ? `${rideMode === 'metro' ? s.metro : s.local} detected from your GPS. Tap to change.`
      : rideMode === 'metro'
        ? 'Metro trains stop at every station on the line.'
        : 'Suburban trains. A fast can skip stops.';
    const pill = resolveGpsPill(input.tracker, input.gpsError);
    const acquiring = input.tracker.gpsActive && !input.tracker.fix && !input.gpsError && input.tracker.mode !== 'demo';
    dotEl.className = pill.dotClass;
    dotEl.hidden = acquiring;
    spinEl.hidden = !acquiring;
    const accM = input.tracker.fix?.acc;
    const accQuality =
      accM == null || !Number.isFinite(accM)
        ? ''
        : accM <= 15
          ? ` ±${Math.round(accM)}m`
          : accM <= 45
            ? ` ±${Math.round(accM)}m`
            : ` ~${Math.round(accM)}m`;
    gpsTextEl.textContent = acquiring
      ? s.gpsLocking
      : pill.label === 'GPS off'
        ? s.gpsOff
        : pill.label === 'GPS live'
          ? `${s.gpsLive}${accQuality}`
          : pill.label;
    gpsBtn.setAttribute(
      'aria-label',
      input.gpsError
        ? `${input.gpsError}. Tap to retry or allow location`
        : input.tracker.gpsActive
          ? `${gpsTextEl.textContent}. Tap to stop or refresh GPS`
          : 'Enable live location permission',
    );
    gpsBtn.classList.toggle('is-err', Boolean(input.gpsError));
  };

  const destroy = (): void => {
    if (flowTimer !== null) clearTimeout(flowTimer);
    gpsBtn.removeEventListener('click', onGpsClick);
    ticketBtn.removeEventListener('click', onTicketClick);
    switchEl.removeEventListener('click', onSwitchClick);
    switchEl.removeEventListener('pointerdown', onSwitchDown);
    window.removeEventListener('pointermove', onSwitchMove);
    window.removeEventListener('pointerup', onSwitchUp);
    window.removeEventListener('pointercancel', onSwitchUp);
    headerEl.innerHTML = '';
  };

  return { render, destroy };
}
