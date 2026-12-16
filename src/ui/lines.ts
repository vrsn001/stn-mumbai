import { lumContrast } from '../core/geo';
import type { IndexedLine, NetworkIndex } from '../core/networkIndex';
import type { StoreData } from '../core/store';
import { esc, shortLineName } from './dom';

export interface LinesRenderInput {
  store: StoreData;
}

export interface LinesCallbacks {
  onPatch: (patch: Partial<StoreData>) => void;
  onSelectStation: (stationId: string) => void;
}

export interface LinesController {
  render: (input: LinesRenderInput) => void;
  destroy: () => void;
}

function statusBadge(line: IndexedLine): string {
  switch (line.status) {
    case 'upcoming':
      return '<span class="status-badge upcoming">UPCOMING · TRIALS</span>';
    case 'suspended':
      return '<span class="status-badge suspended">SUSPENDED</span>';
    case 'partial':
      return '<span class="status-badge partial">PHASE 1 ONLY</span>';
    default:
      return '';
  }
}

/**
 * Mounts the `Lines` tab: inclusion toggles plus an accordion of every line with status badges.
 */
export function mountLines(
  container: HTMLElement,
  idx: NetworkIndex,
  callbacks: LinesCallbacks,
): LinesController {
  const open = new Set<string>();
  let last: LinesRenderInput | null = null;

  const render = (input: LinesRenderInput): void => {
    last = input;
    const { store } = input;
    const lines = [...idx.lineMap.values()];
    container.innerHTML = `
      <div class="ln-toggles">
        <button type="button" data-toggle="upcoming" class="${store.includeUpcoming ? 'on' : ''}" aria-pressed="${store.includeUpcoming}">SHOW UPCOMING (LINE 4)</button>
        <button type="button" data-toggle="suspended" class="${store.includeSuspended ? 'on' : ''}" aria-pressed="${store.includeSuspended}">INCLUDE SUSPENDED (MONORAIL)</button>
      </div>
      ${lines
        .map((line) => {
          const isOpen = open.has(line.id);
          const first = idx.stationMap.get(line.stations[0])?.name ?? '';
          const lastName = idx.stationMap.get(line.stations[line.stations.length - 1])?.name ?? '';
          const stationRows = isOpen
            ? line.stations
                .map((sid, i) => {
                  const st = idx.stationMap.get(sid);
                  if (!st) return '';
                  return `<div class="row" role="button" tabindex="0" data-station="${esc(sid)}"><div class="n">${i + 1}. ${esc(st.name)}</div></div>`;
                })
                .join('')
            : '';
          return `
            <div class="ln${isOpen ? ' open' : ''}" data-line-id="${esc(line.id)}" style="--lc:${esc(line.color)}">
              <button type="button" aria-expanded="${isOpen}">
                <span class="sw" style="background:${esc(line.color)};color:${lumContrast(line.color)}">${esc(line.code)}</span>
                <span class="nm"><b>${esc(shortLineName(line.name))}${statusBadge(line)}</b><span>${esc(first)} – ${esc(lastName)}${line.statusNote ? ` · ${esc(line.statusNote)}` : ''}</span></span>
                <span class="ct">${line.stations.length}</span>
              </button>
              <div class="list">${stationRows}</div>
            </div>`;
        })
        .join('')}
    `;
  };

  const onClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const toggle = target.closest<HTMLElement>('[data-toggle]');
    if (toggle && last) {
      if (toggle.dataset.toggle === 'upcoming') {
        callbacks.onPatch({ includeUpcoming: !last.store.includeUpcoming });
      } else {
        callbacks.onPatch({ includeSuspended: !last.store.includeSuspended });
      }
      return;
    }

    const stationRow = target.closest<HTMLElement>('[data-station]');
    if (stationRow?.dataset.station) {
      callbacks.onSelectStation(stationRow.dataset.station);
      return;
    }

    const head = target.closest<HTMLElement>('.ln > button');
    const ln = head?.parentElement;
    const id = ln?.dataset.lineId;
    if (id && last) {
      if (open.has(id)) open.delete(id);
      else open.add(id);
      render(last);
    }
  };
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const row = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.row[data-station]');
    if (row?.dataset.station) {
      ev.preventDefault();
      callbacks.onSelectStation(row.dataset.station);
    }
  };
  container.addEventListener('click', onClick);
  container.addEventListener('keydown', onKey);

  return {
    render,
    destroy: () => {
      container.removeEventListener('click', onClick);
      container.removeEventListener('keydown', onKey);
      container.innerHTML = '';
    },
  };
}
