import type { VerifySource } from '../data/types';
import { lumContrast } from '../core/geo';
import type { LocateOptions } from '../core/locate';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';

const toastTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

let hapticsEnabled = true;

/** Enables or disables tactile micro-haptics globally (synced with Settings). */
export function setHapticsEnabled(on: boolean): void {
  hapticsEnabled = on;
}

/** Triggers a subtle tactile haptic tick on supported mobile devices (no-op elsewhere). */
export function haptic(ms: number | number[] = 10): void {
  if (!hapticsEnabled) return;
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

/** Lays a closed dialog out once, unseen, so its first opening does not have to. */
export function warmDialog(dlg: HTMLElement): void {
  if (isDialogOpen(dlg)) return;
  dlg.style.cssText = 'display:flex;visibility:hidden;transition:none';
  void dlg.offsetHeight;
  dlg.style.cssText = '';
}

/** Sets text only when it differs, so live ticks leave a settled page alone. */
export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Added by the ripple installer, never part of rendered markup. */
const isRipple = (n: Node): boolean => n.nodeName === 'MD-RIPPLE';

function canPatch(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (!(a instanceof Element) || !(b instanceof Element)) return true;
  return a.id === b.id && a.getAttribute('data-key') === b.getAttribute('data-key');
}

function patchAttributes(el: Element, next: Element): void {
  const focused = el === document.activeElement;
  for (const { name, value } of [...next.attributes]) {
    if (el.getAttribute(name) === value) continue;
    el.setAttribute(name, value);
    if (name === 'value' && el instanceof HTMLInputElement && !focused) el.value = value;
  }
  for (const { name } of [...el.attributes]) {
    // Whether a fold is open belongs to the reader, not the renderer.
    const keep = name === 'data-md-ripple' || (name === 'open' && el.nodeName === 'DETAILS');
    if (!keep && !next.hasAttribute(name)) el.removeAttribute(name);
  }
}

function patchChildren(el: Element, next: ParentNode & Node): void {
  const old = [...el.childNodes].filter((n) => !isRipple(n));
  const tail = [...el.childNodes].find(isRipple) ?? null;
  const fresh = [...next.childNodes];
  fresh.forEach((node, i) => {
    const cur = old[i];
    if (!cur) {
      el.insertBefore(node, tail);
    } else if (!canPatch(cur, node)) {
      el.replaceChild(node, cur);
    } else if (cur instanceof Element && node instanceof Element) {
      patchAttributes(cur, node);
      patchChildren(cur, node);
    } else if (cur.nodeValue !== node.nodeValue) {
      cur.nodeValue = node.nodeValue;
    }
  });
  for (const extra of old.slice(fresh.length)) extra.remove();
}

/**
 * Like setting `innerHTML`, but touches only what changed. Live updates then never restart
 * animations, drop focus, close folds or make the page blink. Give an element a `data-key`
 * to force a fresh one when it stands for something new.
 */
export function morphHtml(el: Element, html: string): void {
  const tpl = document.createElement('template');
  const isSvg = el.namespaceURI === 'http://www.w3.org/2000/svg';
  tpl.innerHTML = isSvg ? `<svg>${html}</svg>` : html;
  patchChildren(el, isSvg ? tpl.content.firstElementChild! : tpl.content);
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
  // Top layer, so it also shows above an open sub-page.
  if (typeof toastEl.showPopover === 'function') {
    toastEl.popover = 'manual';
    try {
      toastEl.hidePopover();
      toastEl.showPopover();
    } catch {
      // Not connected yet. The class alone still shows it.
    }
  }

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

/** Who made the app. Shown under Here, in the menu and in Settings. */
export const creditHtml = `
  <span class="credit-line">Made with <span class="heart" role="img" aria-label="love">♥</span> in Mumbai</span>
  <span class="credit-name">by <b>Lakshay Rohilla</b></span>
  <a class="credit-link" href="https://lakshay.work" target="_blank" rel="noopener noreferrer" aria-label="Lakshay Rohilla's portfolio, lakshay.work">lakshay.work<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg></a>`;
