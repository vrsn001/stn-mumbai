import { closeDialogSafe, esc, isDialogOpen, openDialogSafe } from './dom';
import { iconClose, iconTicket } from './icons';

/** Official Mumbai One Android package (Google Play, verified Dec 2026). */
export const MUMBAI_ONE_ANDROID_PACKAGE = 'com.mmrda';
export const MUMBAI_ONE_PLAY_URL = `https://play.google.com/store/apps/details?id=${MUMBAI_ONE_ANDROID_PACKAGE}`;
export const MUMBAI_ONE_IOS_URL = 'https://apps.apple.com/in/app/mumbai-one/id6478221525';
export const MUMBAI_ONE_FALLBACK_URL = 'https://mmrda.maharashtra.gov.in/';

/** Official Rapido passenger app (Play and App Store, verified Dec 2026). */
export const RAPIDO_ANDROID_PACKAGE = 'com.rapido.passenger';
export const RAPIDO_PLAY_URL = `https://play.google.com/store/apps/details?id=${RAPIDO_ANDROID_PACKAGE}`;
export const RAPIDO_IOS_URL = 'https://apps.apple.com/in/app/rapido-bike-taxi-auto-cabs/id1198464606';
export const RAPIDO_WEB_URL = 'https://rapido.bike/Mumbai/main-page';

export interface TicketRoute {
  fromName: string;
  toName: string;
}

export interface TicketCallbacks {
  onToast?: (msg: string) => void;
}

export interface TicketController {
  open: (route: TicketRoute | null) => void;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

/**
 * Picks the Mumbai One store URL for the given user agent (Play Store, App Store, or MMRDA fallback).
 */
export function resolveMumbaiOneUrl(userAgent: string): string {
  if (/android/i.test(userAgent)) return MUMBAI_ONE_PLAY_URL;
  if (/iphone|ipad|ipod/i.test(userAgent)) return MUMBAI_ONE_IOS_URL;
  return MUMBAI_ONE_FALLBACK_URL;
}

/**
 * Opens the Rapido passenger app on Android when it is installed, otherwise the right store or the Mumbai page.
 */
export function resolveRapidoUrl(userAgent: string): string {
  if (/android/i.test(userAgent)) {
    const fallback = encodeURIComponent(RAPIDO_PLAY_URL);
    return `intent://#Intent;package=${RAPIDO_ANDROID_PACKAGE};S.browser_fallback_url=${fallback};end`;
  }
  if (/iphone|ipad|ipod/i.test(userAgent)) return RAPIDO_IOS_URL;
  return RAPIDO_WEB_URL;
}

/**
 * Mounts the Mumbai One handoff `<dialog>` showing the planned route and a store launch link.
 */
export function mountTicket(
  dialogEl: HTMLElement,
  callbacks: TicketCallbacks = {},
): TicketController {
  dialogEl.classList.add('ticket-modal');
  dialogEl.setAttribute('aria-label', 'Buy ticket in Mumbai One');
  let currentRoute: TicketRoute | null = null;

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';

  const close = (): void => closeDialogSafe(dialogEl);
  // Native Esc closes the dialog without removing our `.on` display class.
  const onClose = (): void => {
    dialogEl.classList.remove('on');
  };

  const open = (route: TicketRoute | null): void => {
    currentRoute = route;
    const routeHtml = route
      ? `<div class="ticket-route">${esc(route.fromName)} → ${esc(route.toName)}</div>`
      : '<div class="ticket-route">No route planned. Plan one in Route to copy it.</div>';
    dialogEl.innerHTML = `
      <div class="ticket-card">
        <div class="ticket-hd">
          <div class="big">${iconTicket(22)} Ticket</div>
          <button type="button" data-ticket-action="close" aria-label="Close">${iconClose(18)}</button>
        </div>
        ${routeHtml}
        <p class="note" style="padding:0">STN. does not sell tickets or book rides. Metro and local tickets are in Mumbai One. A bike, auto, or cab from the station is in Rapido.</p>
        <div class="ticket-acts">
          <a class="ticket-link" data-mumbai-one href="${esc(resolveMumbaiOneUrl(ua))}" target="_blank" rel="noopener noreferrer">Open Mumbai One</a>
          <a class="ticket-link secondary" data-rapido href="${esc(resolveRapidoUrl(ua))}" target="_blank" rel="noopener noreferrer">Open Rapido</a>
          ${route ? '<button type="button" data-ticket-action="copy">Copy route</button>' : ''}
        </div>
      </div>
    `;
    openDialogSafe(dialogEl);
  };

  const onClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target === dialogEl) {
      close();
      return;
    }
    const btn = target.closest<HTMLElement>('[data-ticket-action]');
    if (!btn) return;
    if (btn.dataset.ticketAction === 'close') {
      close();
    } else if (btn.dataset.ticketAction === 'copy' && currentRoute) {
      const text = `${currentRoute.fromName} → ${currentRoute.toName}`;
      const done = (ok: boolean): void =>
        callbacks.onToast?.(ok ? 'Route copied' : 'Copy failed. Select the text and copy it yourself.');
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(
          () => done(true),
          () => done(false),
        );
      } else {
        done(false);
      }
    }
  };
  dialogEl.addEventListener('click', onClick);
  dialogEl.addEventListener('close', onClose);

  return {
    open,
    close,
    isOpen: () => isDialogOpen(dialogEl),
    destroy: () => {
      dialogEl.removeEventListener('click', onClick);
      dialogEl.removeEventListener('close', onClose);
      close();
      dialogEl.innerHTML = '';
    },
  };
}
