import '@material/web/ripple/ripple.js';
import '@material/web/progress/circular-progress.js';

const RIPPLE_SELECTOR = 'button, .tabs .nav-pill, .row[role="option"], .row[role="button"]';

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

  observer.observe(root, { childList: true, subtree: true });
  return () => observer.disconnect();
}
