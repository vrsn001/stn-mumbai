import { summarizeSystems, watchSatellites, type GnssSnapshot, type SystemSummary } from '../core/gnss';
import { closeDialogSafe, esc, isDialogOpen, morphHtml, openDialogSafe } from './dom';

const WHOSE: Partial<Record<SystemSummary['system'], string>> = {
  GPS: 'USA',
  NavIC: 'India',
  Galileo: 'Europe',
  GLONASS: 'Russia',
  BeiDou: 'China',
  QZSS: 'Japan',
  SBAS: 'Correction signals',
};

const PROBLEM: Record<string, string> = {
  permission: 'Satellites need precise location. Allow it for STN. in your phone settings, then open this again.',
  gps_off: 'Location is off. Turn it on in your phone settings, then open this again.',
  unsupported: 'This phone does not share its satellite details.',
  web: 'Satellite details are only in the Android app.',
};

/** Rows for the satellite sheet. Kept apart from the plugin so it can be tested. */
export function gnssHtml(snapshot: GnssSnapshot | null, accM: number | null, problem: string | null): string {
  if (problem) return `<p class="gn-note">${esc(PROBLEM[problem] ?? PROBLEM.unsupported)}</p>`;
  const sats = snapshot?.satellites ?? [];
  const used = sats.filter((s) => s.used).length;
  const facts = [
    accM !== null ? `Position within about ${Math.round(accM)} m` : '',
    snapshot?.firstFixSec != null ? `First fix in ${snapshot.firstFixSec}s` : '',
  ].filter(Boolean);
  const head =
    sats.length === 0
      ? '<b>Listening for satellites</b><span>Go near a window or out in the open.</span>'
      : used === 0
        ? `<b>${sats.length} heard, none in use yet</b><span>${facts[0] ?? 'Under a roof or underground, the phone uses Wi-Fi and cell towers.'}</span>`
        : `<b>Using ${used} of ${sats.length} satellites</b><span>${esc(facts.join(' · ') || 'Position locked')}</span>`;
  const rows = summarizeSystems(sats)
    .map((s) => {
      const bars = [1, 2, 3, 4].map((n) => `<i class="${n <= s.bars ? 'on' : ''}"></i>`).join('');
      const count = s.seen === 0 ? 'Not heard' : `${s.used} used · ${s.seen} heard`;
      return `<div class="gn-row${s.seen === 0 ? ' is-none' : ''}" data-key="${s.system}">
        <span class="gn-name"><b>${s.system}</b><small>${WHOSE[s.system] ?? ''}</small></span>
        <span class="gn-count">${count}</span>
        <span class="gn-bars" role="img" aria-label="Signal ${s.bars} of 4">${bars}</span>
      </div>`;
    })
    .join('');
  return `<div class="gn-head">${head}</div><div class="gn-list">${rows}</div>
    <p class="gn-note">Not every phone receives NavIC. Underground stations block all satellites.</p>`;
}

export interface GnssSheet {
  open: () => void;
}

/** Live satellite view. Listens only while it is open, so it costs no battery otherwise. */
export function mountGnssSheet(dialogEl: HTMLElement, accuracyM: () => number | null): GnssSheet {
  dialogEl.classList.add('sheet');
  dialogEl.setAttribute('aria-labelledby', 'gnssTitle');
  dialogEl.innerHTML = `<div class="p loc-help">
      <div class="loc-help-hd"><h3 id="gnssTitle">Satellites</h3><button type="button" class="loc-help-close" data-gnss="close">Close</button></div>
      <div class="gn-body"></div>
    </div>`;
  const body = dialogEl.querySelector<HTMLElement>('.gn-body')!;
  let stop: (() => void) | null = null;
  let session = 0;

  const end = (): void => {
    session += 1;
    stop?.();
    stop = null;
    dialogEl.classList.remove('on');
  };
  dialogEl.addEventListener('close', end);
  dialogEl.addEventListener('click', (ev) => {
    if (ev.target === dialogEl || (ev.target as HTMLElement).closest('[data-gnss="close"]')) closeDialogSafe(dialogEl);
  });

  return {
    open: () => {
      if (isDialogOpen(dialogEl)) return;
      const mine = ++session;
      morphHtml(body, gnssHtml(null, accuracyM(), null));
      openDialogSafe(dialogEl);
      void watchSatellites((snap) => {
        if (mine === session) morphHtml(body, gnssHtml(snap, accuracyM(), null));
      }).then((w) => {
        // Closed again before the phone answered.
        if (mine !== session) return w.stop();
        stop = w.stop;
        if (w.reason) morphHtml(body, gnssHtml(null, null, w.reason));
      });
    },
  };
}
