import type { RideMode } from '../core/locate';
import { clearTicketQr, loadTicketQr, saveTicketQr, type SavedTicketQr } from '../core/ticketWallet';
import {
  isNfcAvailableOnPlatform,
  startNfcScan,
  stopNfcScan,
  type NfcCardResult,
} from '../core/nfcCard';
import { closeDialogSafe, esc, haptic, isDialogOpen, openDialogSafe } from './dom';
import { iconClose, iconTicket } from './icons';
import { bindTabs, tabsHtml } from './tabs';

/** Official Mumbai One Android package (Google Play, verified Dec 2026). */
export const MUMBAI_ONE_ANDROID_PACKAGE = 'com.mmrda';
export const MUMBAI_ONE_PLAY_URL = `https://play.google.com/store/apps/details?id=${MUMBAI_ONE_ANDROID_PACKAGE}`;
export const MUMBAI_ONE_IOS_URL = 'https://apps.apple.com/in/app/mumbai-one/id6478221525';
export const MUMBAI_ONE_FALLBACK_URL = 'https://mmrda.maharashtra.gov.in/';

/** Official CRIS UTS Mobile app (Indian Railways suburban rail). */
export const UTS_ANDROID_PACKAGE = 'com.cris.utsmobile';
export const UTS_PLAY_URL = `https://play.google.com/store/apps/details?id=${UTS_ANDROID_PACKAGE}`;
export const UTS_IOS_URL = 'https://apps.apple.com/in/app/uts/id1357055366';
export const UTS_WEB_URL = 'https://www.utsonmobile.indianrail.gov.in/';

/** Official Rapido passenger app (Play and App Store, verified Dec 2026). */
export const RAPIDO_ANDROID_PACKAGE = 'com.rapido.passenger';
export const RAPIDO_PLAY_URL = `https://play.google.com/store/apps/details?id=${RAPIDO_ANDROID_PACKAGE}`;
export const RAPIDO_IOS_URL = 'https://apps.apple.com/in/app/rapido-bike-taxi-auto-cabs/id1198464606';
export const RAPIDO_WEB_URL = 'https://rapido.bike/Mumbai/main-page';

export interface WhatsAppQrOption {
  id: 'L1' | 'L2A_L7' | 'L3';
  label: string;
  phone: string;
  url: string;
}

/** Official Mumbai Metro WhatsApp QR ticket bots. */
export const METRO_WHATSAPP_OPTIONS: readonly WhatsAppQrOption[] = [
  { id: 'L1', label: 'Line 1 QR (WhatsApp)', phone: '919670008889', url: 'https://wa.me/919670008889?text=Hi' },
  { id: 'L2A_L7', label: 'Line 2A / 7 QR (WhatsApp)', phone: '918652635500', url: 'https://wa.me/918652635500?text=Hi' },
  { id: 'L3', label: 'Aqua Line 3 QR (WhatsApp)', phone: '919873016836', url: 'https://wa.me/919873016836?text=Hi' },
];

export interface TicketRoute {
  fromName: string;
  toName: string;
  lineIds?: string[];
  hasRail?: boolean;
  fareSummary?: string;
}

export interface TicketCallbacks {
  onToast?: (msg: string) => void;
}

export interface TicketController {
  open: (route: TicketRoute | null, rideMode?: RideMode) => void;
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
 * Picks the official Indian Railways UTS Mobile URL for the given user agent.
 */
export function resolveUtsUrl(userAgent: string): string {
  if (/android/i.test(userAgent)) return UTS_PLAY_URL;
  if (/iphone|ipad|ipod/i.test(userAgent)) return UTS_IOS_URL;
  return UTS_WEB_URL;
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

function matchingWhatsAppOptions(lineIds?: string[]): WhatsAppQrOption[] {
  if (!lineIds || lineIds.length === 0) return [...METRO_WHATSAPP_OPTIONS];
  const matched = new Set<WhatsAppQrOption['id']>();
  for (const id of lineIds) {
    if (id === 'L1') matched.add('L1');
    else if (id === 'L2A' || id === 'L7' || id === 'L9') matched.add('L2A_L7');
    else if (id === 'L3') matched.add('L3');
  }
  return METRO_WHATSAPP_OPTIONS.filter((opt) => matched.has(opt.id));
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'));
    reader.readAsDataURL(file);
  });
}

/**
 * Mounts the smart route-aware Ticket handoff `<dialog>` with official Metro WhatsApp QR bots,
 * UTS / Mumbai One launch links, fare summary, and an on-device offline QR Ticket Wallet.
 */
export function mountTicket(
  dialogEl: HTMLElement,
  callbacks: TicketCallbacks = {},
): TicketController {
  dialogEl.classList.add('ticket-modal');
  dialogEl.setAttribute('aria-label', 'Buy ticket in Mumbai One');
  let currentRoute: TicketRoute | null = null;
  let currentRideMode: RideMode | undefined = undefined;
  let savedQr: SavedTicketQr | null = null;
  let nfcState: 'idle' | 'scanning' | 'web' | 'no_nfc' | 'disabled' | 'error' = 'idle';
  let nfcResult: NfcCardResult | null = null;
  let nfcActive = false;

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';

  const stopNfc = (): void => {
    if (!nfcActive && nfcState !== 'scanning') return;
    nfcActive = false;
    void stopNfcScan();
    if (nfcState === 'scanning') nfcState = 'idle';
  };

  const close = (): void => {
    stopNfc();
    closeDialogSafe(dialogEl);
  };
  const onClose = (): void => {
    stopNfc();
    dialogEl.classList.remove('on');
  };

  const renderWalletHtml = (): string => {
    if (savedQr) {
      return `
        <div class="ticket-wallet" data-wallet-state="saved">
          <div class="ticket-wallet-hd">
            <span class="lab">Offline QR wallet</span>
            <button type="button" data-ticket-action="qr-clear">Remove</button>
          </div>
          <div class="ticket-qr-frame">
            <img src="${esc(savedQr.dataUrl)}" alt="Saved QR ticket" class="ticket-qr-img">
          </div>
          <div class="ticket-wallet-meta">${esc(savedQr.label)} · Stored only on this device</div>
        </div>
      `;
    }
    return `
      <div class="ticket-wallet" data-wallet-state="empty">
        <div class="ticket-wallet-hd">
          <span class="lab">Offline QR wallet</span>
          <label class="ticket-upload-btn" tabindex="0" role="button">
            Save QR screenshot
            <input type="file" accept="image/*" data-ticket-qr-input hidden>
          </label>
        </div>
        <div class="ticket-wallet-meta">Keep your booked Metro QR right here for zero-signal Aqua Line 3 exit gates. Never uploaded.</div>
      </div>
    `;
  };

  const beginNfc = (): void => {
    if (!isNfcAvailableOnPlatform()) {
      nfcState = 'web';
      renderDialog();
      return;
    }
    nfcResult = null;
    nfcState = 'scanning';
    nfcActive = true;
    let lastScanAt = 0;
    renderDialog();
    void startNfcScan((res) => {
      const now = Date.now();
      if (now - lastScanAt < 1800) return;
      lastScanAt = now;
      haptic(res.status === 'ok' ? [12, 40, 12] : 10);
      nfcResult = res;
      nfcState = 'idle';
      // Keep Reader Mode active while the NFC Card tab stays open so Android
      // doesn't pop "No supported application for this NFC Tag" right after a read.
      if (isDialogOpen(dialogEl)) renderDialog();
    }).then((out) => {
      if (!out.started) {
        nfcActive = false;
        nfcState = out.reason ?? 'error';
        if (isDialogOpen(dialogEl)) renderDialog();
      }
    });
  };

  const renderNfcHtml = (): string => {
    const iconSvg =
      '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 8.5a7 7 0 0 1 0 7"/><path d="M9.5 6.5a10 10 0 0 1 0 11"/><path d="M13 4.5a13 13 0 0 1 0 15"/><rect x="16" y="7" width="5" height="10" rx="1.5"/></svg>';
    if (nfcResult) {
      const balHtml =
        nfcResult.status === 'ok' && typeof nfcResult.balanceRupees === 'number'
          ? `<div class="nfc-bal">₹${nfcResult.balanceRupees.toFixed(2)}</div>`
          : '';
      const meta = [nfcResult.cardType, nfcResult.last4 ? `•••• ${nfcResult.last4}` : '']
        .filter(Boolean)
        .join(' · ');
      return `
        <div class="nfc-panel">
          <div class="nfc-stage">
            <div class="nfc-ring">${iconSvg}</div>
            ${balHtml}
            ${meta ? `<div class="nfc-meta">${esc(meta)}</div>` : ''}
            <div class="nfc-msg">${esc(nfcResult.message)}</div>
            <button type="button" class="nfc-scan-btn" data-ticket-action="nfc-scan">Scan another card</button>
          </div>
          <p class="nfc-privacy">100% read-only &amp; offline. Full card number is never stored or sent anywhere.</p>
        </div>
      `;
    }
    const msg =
      nfcState === 'scanning'
        ? 'Hold your NCMC card flat against the back of your phone…'
        : nfcState === 'web'
          ? 'Open STN. on an NFC-enabled Android phone to read your Metro card.'
          : nfcState === 'no_nfc'
            ? 'This phone does not have NFC hardware.'
            : nfcState === 'disabled'
              ? 'Turn on NFC in your phone settings, then tap Scan card.'
              : 'Check your NCMC / RuPay Metro card offline balance in 1 tap. Legacy Line 1 cards are encrypted.';
    return `
      <div class="nfc-panel">
        <div class="nfc-stage">
          <div class="nfc-ring${nfcState === 'scanning' ? ' is-scanning' : ''}">${iconSvg}</div>
          <div class="nfc-msg">${esc(msg)}</div>
          ${nfcState === 'scanning' ? '<button type="button" class="nfc-scan-btn" data-ticket-action="nfc-stop">Stop scanning</button>' : nfcState !== 'web' && nfcState !== 'no_nfc' ? '<button type="button" class="nfc-scan-btn" data-ticket-action="nfc-scan">Scan NCMC card</button>' : ''}
        </div>
        <p class="nfc-privacy">Works offline for Mumbai One, Lines 2A/7/9/3 &amp; BEST NCMC cards. Zero data leaves your phone.</p>
      </div>
    `;
  };

  let tab = 'book';
  const unbindTabs = bindTabs(dialogEl, (_group, id) => {
    tab = id;
    if (id === 'card') {
      beginNfc();
    } else {
      stopNfc();
    }
  });

  const renderDialog = (): void => {
    const route = currentRoute;
    const waOpts = matchingWhatsAppOptions(route?.lineIds);
    const showRail = route?.hasRail ?? currentRideMode !== 'metro';
    const routeHtml = route
      ? `<div class="ticket-route"><div>${esc(route.fromName)} → ${esc(route.toName)}</div>${route.fareSummary ? `<div class="ticket-fares">${esc(route.fareSummary)}</div>` : ''}</div>`
      : '<div class="ticket-route">Plan a route first to copy it here.</div>';

    const waHtml =
      waOpts.length > 0
        ? `<div class="ticket-wa-group">
            <span class="lab">Book Metro QR on WhatsApp</span>
            <div class="ticket-wa-list">
              ${waOpts
                .map(
                  (opt) =>
                    `<a class="ticket-link secondary" data-whatsapp-qr="${opt.id}" href="${esc(opt.url)}" target="_blank" rel="noopener noreferrer">${esc(opt.label)}</a>`,
                )
                .join('')}
            </div>
          </div>`
        : '';

    const utsHtml = showRail
      ? `<a class="ticket-link secondary" data-uts href="${esc(resolveUtsUrl(ua))}" target="_blank" rel="noopener noreferrer">Open UTS Mobile</a>`
      : '';

    const hintText = showRail
      ? 'STN. does not sell tickets directly. For local trains, book in UTS or Mumbai One before entering the station premises (geofence).'
      : 'STN. does not sell tickets directly. Book Metro QR in WhatsApp (Metro QR tab) or Mumbai One — save it offline for zero-signal gates.';

    const bookHtml = `
        <div class="ticket-acts">
          <a class="ticket-link" data-mumbai-one href="${esc(resolveMumbaiOneUrl(ua))}" target="_blank" rel="noopener noreferrer">Open Mumbai One</a>
          ${utsHtml}
          <a class="ticket-link secondary" data-rapido href="${esc(resolveRapidoUrl(ua))}" target="_blank" rel="noopener noreferrer">Open Rapido</a>
          ${route ? '<button type="button" data-ticket-action="copy">Copy route</button>' : ''}
        </div>
        <p class="note" style="padding:0">${esc(hintText)}</p>`;

    dialogEl.innerHTML = `
      <div class="ticket-card">
        <div class="ticket-hd">
          <div class="big">${iconTicket(22)} Ticket</div>
          <button type="button" data-ticket-action="close" aria-label="Close">${iconClose(18)}</button>
        </div>
        ${routeHtml}
        ${tabsHtml(
          'ticket',
          [
            { id: 'book', label: 'Book', body: bookHtml },
            { id: 'qr', label: 'Metro QR', body: `${waHtml}${renderWalletHtml()}` },
            { id: 'card', label: 'NFC Card', body: renderNfcHtml() },
          ],
          tab,
        )}
      </div>
    `;
  };

  const open = (route: TicketRoute | null, rideMode?: RideMode): void => {
    currentRoute = route;
    currentRideMode = rideMode;
    const isMetroOnly = route?.hasRail === false || (route?.hasRail === undefined && rideMode === 'metro');
    tab = isMetroOnly ? 'qr' : 'book';
    renderDialog();
    openDialogSafe(dialogEl);
    void loadTicketQr().then((entry) => {
      savedQr = entry;
      if (isDialogOpen(dialogEl)) renderDialog();
    });
  };

  const onChange = (ev: Event): void => {
    const input = ev.target as HTMLInputElement | null;
    if (!input?.matches('[data-ticket-qr-input]')) return;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      callbacks.onToast?.('Image too large (4 MB max)');
      return;
    }
    void readFileAsDataUrl(file)
      .then(async (dataUrl) => {
        const entry: SavedTicketQr = {
          dataUrl,
          label: currentRoute ? `${currentRoute.fromName} → ${currentRoute.toName}` : file.name.slice(0, 28),
          savedAt: Date.now(),
        };
        savedQr = entry;
        await saveTicketQr(entry);
        renderDialog();
        callbacks.onToast?.('QR saved offline on this device');
      })
      .catch(() => {
        callbacks.onToast?.('Could not read QR image');
      });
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
    } else if (btn.dataset.ticketAction === 'nfc-scan') {
      beginNfc();
    } else if (btn.dataset.ticketAction === 'nfc-stop') {
      stopNfc();
      renderDialog();
    } else if (btn.dataset.ticketAction === 'qr-clear') {
      savedQr = null;
      void clearTicketQr().then(() => {
        renderDialog();
        callbacks.onToast?.('Saved QR removed');
      });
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

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const label = (ev.target as HTMLElement | null)?.closest<HTMLLabelElement>('.ticket-upload-btn');
    if (!label) return;
    ev.preventDefault();
    label.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  };

  dialogEl.addEventListener('click', onClick);
  dialogEl.addEventListener('change', onChange);
  dialogEl.addEventListener('keydown', onKeyDown);
  dialogEl.addEventListener('close', onClose);

  return {
    open,
    close,
    isOpen: () => isDialogOpen(dialogEl),
    destroy: () => {
      dialogEl.removeEventListener('click', onClick);
      dialogEl.removeEventListener('change', onChange);
      dialogEl.removeEventListener('keydown', onKeyDown);
      dialogEl.removeEventListener('close', onClose);
      unbindTabs();
      close();
      dialogEl.innerHTML = '';
    },
  };
}
