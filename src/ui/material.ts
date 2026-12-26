import '@material/web/ripple/ripple.js';
import '@material/web/progress/circular-progress.js';
import { haptic } from './dom';

const RIPPLE_SELECTOR =
  'button, .tabs .nav-pill, .row[role="option"], .row[role="button"], .ticket-link, .home-recent, .where-to-pill, .trip-card, .recent-chip, .route-quick-chip, summary, .credit-link';
const HAPTIC_SELECTOR =
  '.tabs a, .tabs button, summary, .drawer-row, .ln > button, .ticket-link, .route-quick-chip, .recent-chip, .home-recent, .where-to-pill, .top .gps, .top .ticket-btn, .top .menu-btn, .map-layer-pill button';

function ensureRipple(el: Element): void {
  if (!(el instanceof HTMLElement)) return;
  if (el.dataset.mdRipple === '1' || el.matches(':disabled')) return;
  if (el.matches('button.map-nearby-main')) return;
  if (el.querySelector(':scope > md-ripple')) {
    el.dataset.mdRipple = '1';
    return;
  }
  const ripple = document.createElement('md-ripple');
  ripple.setAttribute('aria-hidden', 'true');
  el.appendChild(ripple);
  el.dataset.mdRipple = '1';
}

function scanSubtree(root: ParentNode): void {
  if (root instanceof Element && root.matches(RIPPLE_SELECTOR)) {
    ensureRipple(root);
  }
  const nodes = root.querySelectorAll(RIPPLE_SELECTOR);
  for (const node of nodes) {
    ensureRipple(node);
  }
}

/**
 * Progressively attaches real `@material/web` `<md-ripple>` elements to interactive controls
 * so every button, row, and navigation item delivers authentic Material 3 touch feedback.
 */
export function initMaterialWeb(root: HTMLElement = document.body): () => void {
  if (typeof document === 'undefined' || !root) return () => {};

  scanSubtree(root);

  if (typeof MutationObserver === 'undefined') return () => {};

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const added of m.addedNodes) {
        if (added instanceof Element) {
          scanSubtree(added);
        }
      }
    }
  });

  const onHapticClick = (ev: Event): void => {
    const target = ev.target as Element | null;
    if (!target) return;
    const hit = target.closest(HAPTIC_SELECTOR);
    if (!hit || hit.matches(':disabled')) return;
    haptic(8);
  };

  root.addEventListener('click', onHapticClick, { passive: true });
  observer.observe(root, { childList: true, subtree: true });
  return () => {
    root.removeEventListener('click', onHapticClick);
    observer.disconnect();
  };
}
