/**
 * Shared 12-hour AM/PM clock formatter for all commuter-facing displays.
 * Internal schedule data & `<input type="time">` values remain 24-hour `HH:MM`.
 */

/** Formats a epoch millisecond timestamp as `"7:33 PM"` / `"12:05 AM"`. */
export function formatClock12(ms: number): string {
  const d = new Date(ms);
  const h24 = d.getHours();
  const m = d.getMinutes();
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Formats a 24-hour `"HH:MM"` string (e.g. `"00:45"`, `"22:30"`) as `"12:45 AM"`, `"10:30 PM"`. */
export function formatHHMM12(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return hhmm;
  const h24 = Number(m[1]) % 24;
  const min = Number(m[2]);
  if (!Number.isFinite(h24) || !Number.isFinite(min) || min < 0 || min > 59) return hhmm;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(min).padStart(2, '0')} ${suffix}`;
}
