import { closeDialogSafe, openDialogSafe } from './dom';

export interface CoachCarDef {
  lbl: string;
  cls: 'c-l' | 'c-1' | 'c-d' | 'c-g' | 'c-lug';
  role: 'ladies' | 'first' | 'divyang' | 'general' | 'luggage';
}

export interface CoachLineSpec {
  id: string;
  label: string;
  group: 'local' | 'metro';
  cars: number;
  townEnd: string;
  outerEnd: string;
  ladiesNote: string;
  layout: CoachCarDef[];
}

const LOCAL_12: CoachCarDef[] = [
  { lbl: 'L', cls: 'c-l', role: 'ladies' },
  { lbl: '1st', cls: 'c-1', role: 'first' },
  { lbl: 'D', cls: 'c-d', role: 'divyang' },
  { lbl: 'G', cls: 'c-g', role: 'general' },
  { lbl: 'G', cls: 'c-g', role: 'general' },
  { lbl: 'L', cls: 'c-l', role: 'ladies' },
  { lbl: 'G', cls: 'c-g', role: 'general' },
  { lbl: '1st', cls: 'c-1', role: 'first' },
  { lbl: 'G', cls: 'c-g', role: 'general' },
  { lbl: 'D', cls: 'c-d', role: 'divyang' },
  { lbl: 'Lug', cls: 'c-lug', role: 'luggage' },
  { lbl: 'L', cls: 'c-l', role: 'ladies' },
];

export const COACH_LINE_SPECS: readonly CoachLineSpec[] = [
  {
    id: 'WR',
    label: 'WR',
    group: 'local',
    cars: 12,
    townEnd: 'Churchgate',
    outerEnd: 'Virar / Borivali',
    ladiesNote: '3 dedicated Ladies coaches (city end, middle, outer end) + reserved seats for Seniors & Divyang (marked D).',
    layout: LOCAL_12,
  },
  {
    id: 'CR',
    label: 'CR',
    group: 'local',
    cars: 12,
    townEnd: 'CSMT',
    outerEnd: 'Kalyan / Kasara / Khopoli',
    ladiesNote: '3 Ladies coaches across the rake + 1st Class & Divyang/Senior coaches near both ends.',
    layout: LOCAL_12,
  },
  {
    id: 'HR',
    label: 'HR',
    group: 'local',
    cars: 12,
    townEnd: 'CSMT',
    outerEnd: 'Panvel / Goregaon',
    ladiesNote: '12-car rake with Ladies coaches at city end, mid-rake, and outer end.',
    layout: LOCAL_12,
  },
  {
    id: 'TH',
    label: 'TH',
    group: 'local',
    cars: 12,
    townEnd: 'Thane',
    outerEnd: 'Vashi / Panvel',
    ladiesNote: 'Standard 12-car suburban rake; Ladies & 1st Class marked on platform indicator boards.',
    layout: LOCAL_12,
  },
  {
    id: 'L1',
    label: 'Metro 1',
    group: 'metro',
    cars: 4,
    townEnd: 'Versova',
    outerEnd: 'Ghatkopar',
    ladiesNote: '4-coach rake: half of the end coach (~32 seats) is cordoned off exclusively for women. Look for pink floor & hanging strips.',
    layout: [
      { lbl: 'L/G', cls: 'c-l', role: 'ladies' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
    ],
  },
  {
    id: 'L2A',
    label: 'Metro 2A',
    group: 'metro',
    cars: 6,
    townEnd: 'Andheri W',
    outerEnd: 'Dahisar E',
    ladiesNote: '6-coach rake: 1 dedicated women’s coach at the end of the train, plus priority seating for women, seniors & Divyang.',
    layout: [
      { lbl: 'L', cls: 'c-l', role: 'ladies' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
    ],
  },
  {
    id: 'L7',
    label: 'Metro 7',
    group: 'metro',
    cars: 6,
    townEnd: 'Gundavali',
    outerEnd: 'Dahisar E',
    ladiesNote: '6-coach rake: 1 dedicated women’s coach at the end of the train. Follow pink platform screen door markers.',
    layout: [
      { lbl: 'L', cls: 'c-l', role: 'ladies' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
    ],
  },
  {
    id: 'L3',
    label: 'Metro 3',
    group: 'metro',
    cars: 8,
    townEnd: 'Cuffe Parade',
    outerEnd: 'Aarey JVLR',
    ladiesNote: 'Underground Aqua Line: dedicated women’s coach clearly marked on platform screen doors (PSDs) and overhead signs.',
    layout: [
      { lbl: 'L', cls: 'c-l', role: 'ladies' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
      { lbl: 'G', cls: 'c-g', role: 'general' },
    ],
  },
];

type HighlightRole = 'all' | 'ladies' | 'first' | 'senior' | 'divyang';

export interface CoachGuideController {
  open: (initialLineId?: string | null) => void;
  close: () => void;
  destroy: () => void;
}

function escHtml(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function matchesRole(car: CoachCarDef, role: HighlightRole): boolean {
  if (role === 'all') return true;
  if (role === 'ladies') return car.role === 'ladies';
  if (role === 'first') return car.role === 'first';
  if (role === 'senior') return car.role === 'ladies' || car.role === 'divyang' || car.role === 'general';
  return car.role === 'divyang' || car.role === 'general';
}

function normalizeInitialLine(lineId?: string | null): string {
  if (!lineId) return 'WR';
  if (lineId.startsWith('CR')) return 'CR';
  if (lineId.startsWith('THR')) return 'TH';
  if (lineId.startsWith('HR') || lineId === 'UR') return 'HR';
  if (COACH_LINE_SPECS.some((s) => s.id === lineId)) return lineId;
  return 'WR';
}

/**
 * Mounts the dedicated 1-tap Coach & Ladies Bogie Guide dialog covering
 * Mumbai Local (12-car) and Metro (Lines 1, 2A, 3, 7).
 */
export function mountCoachGuide(dialogEl: HTMLElement): CoachGuideController {
  const dlg = dialogEl as HTMLDialogElement;
  let activeLineId = 'WR';
  let towardTown = true;
  let role: HighlightRole = 'all';

  const render = (): void => {
    const spec = COACH_LINE_SPECS.find((s) => s.id === activeLineId) ?? COACH_LINE_SPECS[0];
    const ordered = towardTown ? spec.layout : [...spec.layout].reverse();
    const arrow = towardTown
      ? `← Front (${spec.townEnd})`
      : `Front (${spec.outerEnd}) →`;

    const pill = (s: CoachLineSpec): string =>
        `<button type="button" class="cg-pill${s.id === spec.id ? ' on' : ''}" data-cg-line="${s.id}" aria-pressed="${s.id === spec.id}">${escHtml(s.label.replace(/^Metro /, ''))}</button>`;
    const linePills = (['metro', 'local'] as const)
      .map(
        (group) =>
          `<div class="cg-line-row"><span class="cg-line-lab">${group === 'metro' ? 'Metro' : 'Local'}</span>${COACH_LINE_SPECS.filter((s) => s.group === group).map(pill).join('')}</div>`,
      )
      .join('');

    const roleBtn = (r: HighlightRole, lbl: string) =>
      `<button type="button" class="coach-fbtn${role === r ? ' on' : ''}" data-cg-role="${r}" aria-pressed="${role === r}">${lbl}</button>`;

    const carsHtml = ordered
      .map((car, i) => {
        const dim = matchesRole(car, role) ? '' : ' dim';
        const pos = i + 1;
        return `<span class="coach-seg ${car.cls}${dim}" title="Coach ${pos}: ${car.lbl}">${car.lbl}</span>`;
      })
      .join('');

    dlg.className = 'sheet loc-help-dlg coach-guide-dlg';
    dlg.innerHTML = `
      <div class="p loc-help coach-guide">
        <div class="loc-help-hd">
          <h3>Coach &amp; Ladies guide</h3>
          <button type="button" class="loc-help-close" data-cg-act="close" aria-label="Close">Close</button>
        </div>
        <div class="cg-lines" role="group" aria-label="Choose line">${linePills}</div>
        <div class="cg-meta">
          <span class="cg-cars">${spec.cars}-coach rake</span>
          <button type="button" class="cg-flip" data-cg-act="flip">Flip direction</button>
        </div>
        <div class="coach-dir">${escHtml(arrow)}</div>
        <div class="coach-strip cg-strip" role="img" aria-label="${escHtml(spec.label)} coach order">${carsHtml}</div>
        <div class="coach-filters cg-filters" role="group" aria-label="Highlight coach">
          ${roleBtn('all', 'All')}${roleBtn('ladies', 'Ladies')}${roleBtn('first', '1st Class')}${roleBtn('senior', 'Senior')}${roleBtn('divyang', 'Divyang')}
        </div>
        <p class="cg-note">${escHtml(spec.ladiesNote)}</p>
        <p class="cg-foot">Exact stopping spots follow platform indicators &amp; pink screen-door markers on the day.</p>
      </div>
    `;
  };

  const onClick = (ev: Event): void => {
    if (ev.target === dlg) {
      close();
      return;
    }
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-cg-act="close"]')) {
      close();
      return;
    }
    if (target.closest('[data-cg-act="flip"]')) {
      towardTown = !towardTown;
      render();
      return;
    }
    const lineBtn = target.closest<HTMLElement>('[data-cg-line]');
    if (lineBtn?.dataset.cgLine) {
      activeLineId = lineBtn.dataset.cgLine;
      render();
      return;
    }
    const roleBtn = target.closest<HTMLElement>('[data-cg-role]');
    if (roleBtn?.dataset.cgRole) {
      role = roleBtn.dataset.cgRole as HighlightRole;
      render();
    }
  };

  const open = (initialLineId?: string | null): void => {
    activeLineId = normalizeInitialLine(initialLineId);
    render();
    openDialogSafe(dlg);
  };

  const close = (): void => {
    closeDialogSafe(dlg);
  };

  dlg.addEventListener('click', onClick);

  return {
    open,
    close,
    destroy: () => {
      dlg.removeEventListener('click', onClick);
      dlg.innerHTML = '';
    },
  };
}
