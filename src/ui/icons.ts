function svg(body: string, size = 18): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${body}</svg>`;
}

/**
 * Returns an inline SVG icon for swapping origin and destination stations.
 */
export function iconSwap(size = 18): string {
  return svg(
    '<path d="M7 4v14M3 8l4-4 4 4"/><path d="M17 20V6M13 16l4 4 4-4"/>',
    size,
  );
}

/**
 * Returns an inline SVG crosshair icon for centering on the live position.
 */
export function iconLocate(size = 18): string {
  return svg(
    '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    size,
  );
}

/**
 * Returns an inline SVG sun icon for Daylight theme selection.
 */
export function iconSun(size = 18): string {
  return svg(
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>',
    size,
  );
}

/**
 * Returns an inline SVG crescent moon icon for Night Coach theme selection.
 */
export function iconMoon(size = 18): string {
  return svg('<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>', size);
}

/**
 * Returns an inline SVG notched transit ticket stub icon.
 */
export function iconTicket(size = 18): string {
  return svg(
    '<path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V6Z"/><path d="M9 6v12"/>',
    size,
  );
}

/**
 * Returns an inline SVG close cross icon.
 */
export function iconClose(size = 18): string {
  return svg('<path d="M5 5l14 14M19 5L5 19"/>', size);
}

/**
 * Returns an inline SVG magnifying glass icon for station search.
 */
export function iconSearch(size = 18): string {
  return svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>', size);
}

/**
 * Returns an inline SVG alert triangle icon for alarms and warnings.
 */
export function iconAlert(size = 18): string {
  return svg('<path d="M12 3L2 20h20L12 3Z"/><path d="M12 9v5M12 17v.2"/>', size);
}

/**
 * Returns an inline SVG home icon for the pinned Home station shortcut.
 */
export function iconHome(size = 18): string {
  return svg('<path d="M3 10.5L12 3l9 7.5V21H3V10.5Z"/><path d="M9 21v-7h6v7"/>', size);
}

/**
 * Returns an inline SVG briefcase icon for the pinned Work station shortcut.
 */
export function iconWork(size = 18): string {
  return svg('<rect x="3" y="7" width="18" height="13"/><path d="M8 7V4h8v3M3 12h18"/>', size);
}

/**
 * Returns an inline SVG right-pointing arrow icon.
 */
export function iconArrowRight(size = 18): string {
  return svg('<path d="M4 12h16M14 6l6 6-6 6"/>', size);
}

/**
 * Returns an inline SVG downward chevron icon for accordions and pickers.
 */
export function iconChevronDown(size = 18): string {
  return svg('<path d="M6 9l6 6 6-6"/>', size);
}
