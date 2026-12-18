import type { ThemeMode } from '../core/store';
import type { TrackerState } from '../core/tracker';
import { iconMoon, iconSun, iconTicket } from './icons';

export interface HeaderRenderInput {
  tracker: TrackerState;
  gpsError?: string | null;
  theme: ThemeMode;
}

export interface HeaderCallbacks {
  onToggleTheme: () => void;
  onOpenTicket: () => void;
}

export interface HeaderController {
  render: (input: HeaderRenderInput) => void;
  destroy: () => void;
}

interface PillStatus {
  dotClass: string;
  label: string;
}

function resolveEffectiveTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme === 'dark') return 'dark';
  if (theme === 'auto') {
    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    return prefersDark ? 'dark' : 'light';
  }
  return 'light';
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
    return { dotClass: 'dot err', label: 'GPS error' };
  }
  if (tracker.gpsActive) {
    return { dotClass: 'dot on', label: 'GPS live' };
  }
  return { dotClass: 'dot', label: 'GPS off' };
}

/**
 * Mounts the sticky signal-box header bar with live GPS pill, theme toggle, and Mumbai One ticket button.
 */
export function mountHeader(
  headerEl: HTMLElement,
  callbacks: HeaderCallbacks,
): HeaderController {
  headerEl.classList.add('top');
  headerEl.innerHTML = `
    <div class="brand">STN.</div>
    <div class="gps" role="status" aria-live="polite">
      <span class="dot"></span>
      <span class="gps-text">GPS off</span>
    </div>
    <button type="button" class="theme-btn" aria-label="Switch theme"></button>
    <button type="button" class="ticket-btn" aria-label="Buy ticket in Mumbai One">
      ${iconTicket(16)}<span>Ticket</span>
    </button>
  `;

  const dotEl = headerEl.querySelector<HTMLElement>('.dot')!;
  const gpsTextEl = headerEl.querySelector<HTMLElement>('.gps-text')!;
  const themeBtn = headerEl.querySelector<HTMLButtonElement>('.theme-btn')!;
  const ticketBtn = headerEl.querySelector<HTMLButtonElement>('.ticket-btn')!;

  const onThemeClick = () => callbacks.onToggleTheme();
  const onTicketClick = () => callbacks.onOpenTicket();

  themeBtn.addEventListener('click', onThemeClick);
  ticketBtn.addEventListener('click', onTicketClick);

  const render = (input: HeaderRenderInput): void => {
    const pill = resolveGpsPill(input.tracker, input.gpsError);
    dotEl.className = pill.dotClass;
    gpsTextEl.textContent = pill.label;

    const effective = resolveEffectiveTheme(input.theme);
    if (effective === 'dark') {
      themeBtn.innerHTML = `${iconSun(16)}<span>Day</span>`;
      themeBtn.setAttribute('aria-label', 'Switch to Daylight theme');
    } else {
      themeBtn.innerHTML = `${iconMoon(16)}<span>Night</span>`;
      themeBtn.setAttribute('aria-label', 'Switch to Night Coach theme');
    }
  };

  const destroy = (): void => {
    themeBtn.removeEventListener('click', onThemeClick);
    ticketBtn.removeEventListener('click', onTicketClick);
    headerEl.innerHTML = '';
  };

  return { render, destroy };
}
