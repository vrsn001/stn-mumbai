import type { VerifySource } from '../data/types';
import { lumContrast } from '../core/geo';
import type { LocateOptions } from '../core/locate';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';

const toastTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Triggers a subtle tactile haptic tick on supported mobile devices (no-op elsewhere). */
export function haptic(ms = 10): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(ms);
  } catch {
    // Ignore blocked vibration calls.
  }
}

/**
 * Escapes HTML special characters for safe template interpolation.
 */
export function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Extracts the concise display name of a line before its terminal range separator.
 */
export function shortLineName(name: string): string {
  return name.split(' · ')[0] ?? name;
}

/**
 * Maps a station's coordinate verification source to its UI badge label.
 */
export function verifyBadgeLabel(
  verified: VerifySource,
): 'OSM verified' | 'Datameet' | 'Approximate' {
  if (verified === 'osm') return 'OSM verified';
  if (verified === 'datameet') return 'Datameet';
  return 'Approximate';
}

/**
 * Sentence-cases a stamped status label such as `FARE BAND · EST.` without touching mixed-case names.
 */
export function plainLabel(text: string): string {
  if (!text || !/[A-Z]/.test(text) || /[a-z]/.test(text)) return text;
  const sentence = text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return sentence.replace(/\best\./g, 'estimated');
}

/**
 * Picks the primary line serving a station, preferring `preferredLineId` and enabled lines first.
 */
export function stationPrimaryLine(
  idx: NetworkIndex,
  stationId: string,
  preferredLineId?: string | null,
  opts?: LocateOptions,
): IndexedLine | null {
  const lineIds = idx.byStation.get(stationId) ?? [];
  if (lineIds.length === 0) return null;

  if (preferredLineId && lineIds.includes(preferredLineId)) {
    const preferred = idx.lineMap.get(preferredLineId);
    if (preferred) return preferred;
  }

  for (const lid of lineIds) {
    const line = idx.lineMap.get(lid);
    if (line && isLineEnabled(line, opts)) {
      return line;
    }
  }

  return idx.lineMap.get(lineIds[0]) ?? null;
}

/**
 * Builds family-deduplicated line badge HTML for a station using luminance contrast ink.
 */
export function lineChipsHtml(
  idx: NetworkIndex,
  stationId: string,
  max?: number,
): string {
  const lineIds = idx.byStation.get(stationId) ?? [];
  const seenFamilies = new Set<string>();
  const uniqueLines: IndexedLine[] = [];

  for (const lineId of lineIds) {
    const line = idx.lineMap.get(lineId);
    if (!line || seenFamilies.has(line.family)) continue;
    seenFamilies.add(line.family);
    uniqueLines.push(line);
  }

  const lines = max !== undefined && max >= 0 ? uniqueLines.slice(0, max) : uniqueLines;
  return lines
    .map((line) => {
      const fg = lumContrast(line.color);
      return `<span class="chip" style="background:${esc(line.color)};color:${fg};border-color:${esc(line.color)}">${esc(line.code)}</span>`;
    })
    .join('');
}

/**
 * Opens a `<dialog>` (or fallback overlay) safely across browsers and jsdom.
 */
export function openDialogSafe(dlg: HTMLElement | null | undefined): void {
  if (!dlg) return;
  const dialogEl = dlg as HTMLDialogElement;
  let openedNatively = false;

  if (typeof dialogEl.showModal === 'function') {
    try {
      if (!dialogEl.open && !dlg.hasAttribute('open')) {
        dialogEl.showModal();
      }
      openedNatively = true;
    } catch {
      openedNatively = false;
    }
  }

  if (!openedNatively && !dlg.hasAttribute('open')) {
    dlg.setAttribute('open', '');
  }
  dlg.classList.add('on');
}

/**
 * Closes a `<dialog>` (or fallback overlay) safely across browsers and jsdom.
 */
export function closeDialogSafe(dlg: HTMLElement | null | undefined): void {
  if (!dlg) return;
  const dialogEl = dlg as HTMLDialogElement;

  if (typeof dialogEl.close === 'function') {
    try {
      if (dialogEl.open || dlg.hasAttribute('open')) {
        dialogEl.close();
      }
    } catch {
      // Attribute removal below guarantees closure in fallback environments.
    }
  }

  dlg.removeAttribute('open');
  dlg.classList.remove('on');
}

/**
 * Returns whether a `<dialog>` or fallback modal element is currently open.
 */
export function isDialogOpen(dlg: HTMLElement | null | undefined): boolean {
  if (!dlg) return false;
  const dialogEl = dlg as HTMLDialogElement;
  return Boolean(dialogEl.open || dlg.hasAttribute('open') || dlg.classList.contains('on'));
}

/**
 * Captures a stable focus key from the active element when it lives inside `container`.
 */
export function captureFocusKey(container: HTMLElement): string | null {
  if (typeof document === 'undefined') return null;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !container.contains(active)) return null;
  return active.dataset.focusKey ?? null;
}

/**
 * Restores focus to the element matching a captured focus key after a re-render.
 */
export function restoreFocusKey(container: HTMLElement, key: string | null): void {
  if (!key) return;
  const next = Array.from(container.querySelectorAll<HTMLElement>('[data-focus-key]')).find(
    (el) => el.dataset.focusKey === key,
  );
  next?.focus({ preventScroll: true });
}

/**
 * Displays a Material 3 snackbar, with an optional action, and hides it after `durationMs`.
 */
export function showToast(
  toastEl: HTMLElement | null | undefined,
  msg: string,
  durationMs = 2600,
  action?: { label: string; onAction: () => void },
): void {
  if (!toastEl) return;
  toastEl.textContent = msg;
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      toastEl.classList.remove('on');
      action.onAction();
    });
    toastEl.append(btn);
  }
  toastEl.classList.add('on');

  const existingTimer = toastTimers.get(toastEl);
  if (existingTimer !== undefined) {
    clearTimeout(existingTimer);
  }

  const timer = setTimeout(() => {
    toastEl.classList.remove('on');
    toastTimers.delete(toastEl);
  }, durationMs);
  toastTimers.set(toastEl, timer);
}
