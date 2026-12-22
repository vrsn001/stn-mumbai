import { coachCount, myCoach, setMyCoach } from '../core/coach';
import type { NetworkIndex } from '../core/networkIndex';
import type { RideLeg } from '../core/router';
import { closeDialogSafe, esc, haptic, openDialogSafe } from './dom';
import { iconClose } from './icons';

export interface CoachPickerController {
  open: (leg: RideLeg) => void;
}

/** Asks which coach stops nearest the rider's exit, for one station and direction. */
export function mountCoachPicker(dialogEl: HTMLElement, idx: NetworkIndex, onChange: () => void): CoachPickerController {
  dialogEl.className = 'sheet loc-help-dlg';
  let current: RideLeg | null = null;

  const close = (): void => closeDialogSafe(dialogEl);

  const open = (leg: RideLeg): void => {
    const cars = coachCount(idx, leg.lineId);
    if (!cars) return;
    current = leg;
    const line = idx.lineMap.get(leg.lineId);
    const mine = myCoach(idx, leg);
    const name = idx.stationMap.get(leg.toId)?.name ?? '';
    const cells = Array.from({ length: cars }, (_, i) => i + 1)
      .map((n) => `<button type="button" class="cp-car" data-coach="${n}" aria-pressed="${n === mine}" aria-label="Coach ${n} from the front">${n}</button>`)
      .join('');
    dialogEl.innerHTML = `
      <div class="p loc-help cp" style="--lc:${esc(line?.color ?? 'var(--ink)')}">
        <div class="loc-help-hd">
          <h3 id="cpTitle">My coach for ${esc(name)}</h3>
          <button type="button" class="sheet-close" data-coach-close aria-label="Close">${iconClose(18)}</button>
        </div>
        <p class="cp-lead">On trains towards ${esc(leg.towards)}, which coach stops nearest your exit? Coach 1 is the front.</p>
        <div class="cp-train" role="group" aria-labelledby="cpTitle">${cells}</div>
        ${cars === 15 ? '<p class="gate-foot">Coaches 13 to 15 are only on 15-car trains.</p>' : ''}
        ${mine ? '<button type="button" data-coach="0">Remove my coach</button>' : ''}
      </div>`;
    dialogEl.setAttribute('aria-labelledby', 'cpTitle');
    openDialogSafe(dialogEl);
  };

  dialogEl.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target === dialogEl || target.closest('[data-coach-close]')) return close();
    const btn = target.closest<HTMLElement>('[data-coach]');
    if (!btn || !current) return;
    haptic(8);
    setMyCoach(idx, current, Number(btn.dataset.coach) || null);
    close();
    onChange();
  });

  return { open };
}
