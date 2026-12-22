import { coachCount, standTip } from '../core/coach';
import { exitTip } from '../core/gates';
import type { NetworkIndex } from '../core/networkIndex';
import { nextChange, type ActiveTrip } from '../core/trip';
import { closeDialogSafe, esc, haptic, isDialogOpen, morphHtml, openDialogSafe, shortLineName } from './dom';
import { iconClose } from './icons';

export interface ChangeGuideController {
  open: (trip: ActiveTrip, remainingSec: number) => void;
  /** Keeps the walk countdown live while the guide is showing. */
  update: (trip: ActiveTrip | null, remainingSec: number) => void;
  close: () => void;
}

const step = (title: string, detail = ''): string =>
  `<li class="chg-step"><div><b>${title}</b>${detail ? `<span>${detail}</span>` : ''}</div></li>`;

/** One screen for a change of trains: the gate, the walk, then the next train and where to stand. */
export function mountChangeGuide(
  dialogEl: HTMLElement,
  idx: NetworkIndex,
  callbacks: { onBoarded: () => void; onPickCoach: (trip: ActiveTrip) => void },
): ChangeGuideController {
  dialogEl.className = 'subpage chg';
  dialogEl.setAttribute('aria-labelledby', 'chgTitle');
  dialogEl.innerHTML = '<div class="subpage-card chg-card"></div>';
  const cardEl = dialogEl.firstElementChild as HTMLElement;
  let shown: ActiveTrip | null = null;

  const name = (id: string): string => esc(idx.stationMap.get(id)?.name ?? id);

  const draw = (trip: ActiveTrip, remainingSec: number): boolean => {
    const change = nextChange(trip);
    const leaving = trip.plan.legs[trip.activeLegIndex];
    if (!change || !leaving) return false;
    const { walk, ride } = change;
    const line = idx.lineMap.get(ride.lineId);
    const gate = walk ? exitTip(walk.fromId, walk.toId) : null;
    const left = `${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}`;
    const tip = standTip(idx, ride);
    dialogEl.style.setProperty('--lc', line?.color ?? 'var(--ink)');
    morphHtml(
      cardEl,
      `<div class="chg-hd"><div><span class="lab">Change at</span><h2 id="chgTitle">${name(leaving.toId)}</h2></div>
        <button type="button" class="sheet-close" data-chg="close" aria-label="Close">${iconClose(18)}</button></div>
      <ol class="chg-steps">
        ${gate ? step(esc(gate)) : ''}
        ${walk
          ? step(`Walk to ${name(walk.toId)}`, `About ${Math.max(1, Math.round(walk.minutes))} min${remainingSec > 0 ? ` · <span class="chg-left">${left} left</span>` : ''}`)
          : step('Stay in the station', 'Follow the signs to the next platform.')}
      </ol>
      <div class="chg-next">
        <span class="lab">Next train</span>
        <div class="chg-line">${esc(shortLineName(line?.name ?? ''))}</div>
        <div class="chg-towards">Towards ${esc(ride.towards)}</div>
        <div class="chg-off">Get off at <b>${name(ride.toId)}</b> · ${ride.stops} ${ride.stops === 1 ? 'stop' : 'stops'}</div>
        ${tip ? `<div class="chg-coach">${esc(tip)}</div>` : ''}
        ${coachCount(idx, ride.lineId) ? `<button type="button" class="spot-btn" data-chg="coach">${tip ? 'Change my coach' : 'Add my coach'}</button>` : ''}
      </div>
      <button type="button" class="inv chg-go" data-chg="boarded">I’m on the next train</button>
      <p class="gate-foot">If you forget to tap, the trip moves on by itself once GPS sees you on this line.</p>`,
    );
    return true;
  };

  const close = (): void => {
    shown = null;
    closeDialogSafe(dialogEl);
  };

  dialogEl.addEventListener('click', (event) => {
    const act = (event.target as HTMLElement).closest<HTMLElement>('[data-chg]')?.dataset.chg;
    if (act === 'close') close();
    else if (act === 'coach' && shown) callbacks.onPickCoach(shown);
    else if (act === 'boarded') {
      haptic(12);
      close();
      callbacks.onBoarded();
    }
  });

  return {
    open: (trip, remainingSec) => {
      if (!draw(trip, remainingSec)) return;
      shown = trip;
      openDialogSafe(dialogEl);
    },
    update: (trip, remainingSec) => {
      if (!isDialogOpen(dialogEl)) return;
      if (!trip || trip.activeLegIndex !== shown?.activeLegIndex || !draw(trip, remainingSec)) close();
    },
    close,
  };
}
