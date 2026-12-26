import {
  corridorTagLabel,
  getCommunityCorridorReport,
  syncCommunityCorridorReports,
} from '../core/corridorStatus';
import { lineTimetable } from '../core/everyday';
import { lumContrast } from '../core/geo';
import {
  formatPingAge,
  getLivePings,
  syncVehiclePings,
  type PingMode,
} from '../core/livePings';
import type { IndexedLine, NetworkIndex } from '../core/networkIndex';
import type { StoreData } from '../core/store';
import { formatHHMM12 } from '../core/time';
import { captureFocusKey, esc, morphHtml, restoreFocusKey, shortLineName } from './dom';
import { bindTabs, tabsHtml } from './tabs';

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

/** Branches of one railway share a name, so the branch goes in the title. */
const CORRIDOR: Record<string, string> = {
  CR: 'Main',
  CRK: 'Karjat–Khopoli',
  CRX: 'Kasara',
  HR: 'Panvel',
  HRW: 'Goregaon',
  THR: 'Vashi',
  THR2: 'Juinagar link',
};

function lineTitle(line: IndexedLine): string {
  const name = shortLineName(line.name).replace(/\s*\(.*\)$/, '');
  return CORRIDOR[line.id] ? `${name.replace(/ (Railway|Line)$/, '')} · ${CORRIDOR[line.id]}` : name;
}

function statusBadge(line: IndexedLine): string {
  switch (line.status) {
    case 'upcoming':
      return '<span class="status-badge upcoming">Upcoming · trials</span>';
    case 'suspended':
      return '<span class="status-badge suspended">Suspended</span>';
    case 'partial':
      return '<span class="status-badge partial">Phase 1 only</span>';
    default:
      return '';
  }
}

function compactStatusNote(line: IndexedLine, first: string, lastName: string): string {
  const raw = line.statusNote?.trim() ?? '';
  if (!raw) return '';
  const norm = raw.toLowerCase();
  const rangeNorm = `${first}–${lastName}`.toLowerCase();
  const rangeSpaced = `${first} - ${lastName}`.toLowerCase();
  if (norm.includes(rangeNorm) || norm.includes(rangeSpaced)) {
    const cleaned = raw
      .replace(new RegExp(`·?\\s*${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[–-]\\s*${lastName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '')
      .replace(/^phase\s*1\s*·?\s*/i, '')
      .trim();
    return cleaned ? ` · ${cleaned}` : '';
  }
  return ` · ${raw}`;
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
  const tabOf = new Map<string, string>();
  const unbindTabs = bindTabs(container, (lineId, id) => tabOf.set(lineId, id));
  let last: LinesRenderInput | null = null;
  let destroyed = false;

  const pingSignature = (pings: readonly { updatedAt: number }[]): string =>
    pings.length > 0 ? `${pings.length}:${pings[0].updatedAt}` : '0';

  const render = (input: LinesRenderInput): void => {
    last = input;
    const { store } = input;
    const focusKey = captureFocusKey(container);
    const lines = [...idx.lineMap.values()].filter((line) =>
      store.rideMode === 'metro' ? line.kind !== 'rail' : line.kind === 'rail',
    );
    const metroToggles =
      store.rideMode === 'metro'
        ? `<details class="info-fold ln-filter"><summary><span class="info-answer">Upcoming and suspended lines</span></summary><div class="ln-toggles">
        <button type="button" data-toggle="upcoming" data-focus-key="toggle-upcoming" class="${store.includeUpcoming ? 'on' : ''}" aria-pressed="${store.includeUpcoming}">Upcoming (Line 4)</button>
        <button type="button" data-toggle="suspended" data-focus-key="toggle-suspended" class="${store.includeSuspended ? 'on' : ''}" aria-pressed="${store.includeSuspended}">Suspended (Monorail)</button>
      </div></details>`
        : '';
    void syncCommunityCorridorReports();
    morphHtml(
      container,
      `
      ${metroToggles}
      ${lines
        .map((line) => {
          const isOpen = open.has(line.id);
          const first = idx.stationMap.get(line.stations[0])?.name ?? '';
          const lastName = idx.stationMap.get(line.stations[line.stations.length - 1])?.name ?? '';
          const listId = `line-list-${line.id}`;
          const tt = lineTimetable(line.id);
          const community = getCommunityCorridorReport(line.id);
          const liveBadge = community
            ? `<span class="ln-live-badge tag-${esc(community.tag)}">${esc(corridorTagLabel(community.tag))} (${community.count})</span>`
            : '';
          const noteText = compactStatusNote(line, first, lastName);
          const mode: PingMode = line.kind === 'metro' ? 'metro' : 'rail';
          const pings = isOpen ? getLivePings(mode, line.id) : [];
          const liveSpan =
            pings.length > 0
              ? `<span class="ln-tt-live">${pings.length} ${pings.length === 1 ? 'rider' : 'riders'} live · ${esc(formatPingAge(pings[0].updatedAt))}</span>`
              : '';
          const ttRow =
            isOpen && tt
              ? `<dl class="ln-times">${[
                  ['First train', tt.firstTrain === '—' ? '—' : `~${formatHHMM12(tt.firstTrain)}`],
                  ['Last train', tt.lastTrain === '—' ? '—' : `~${formatHHMM12(tt.lastTrain)}`],
                  ['Peak, every', tt.peakEveryMin],
                  ['Off-peak, every', tt.offPeakEveryMin],
                ]
                  .map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`)
                  .join('')}</dl><p class="ln-times-note">${esc(tt.note ? `${tt.note} Typical times, so check the board.` : 'Typical times. Check the platform board.')}</p>${liveSpan}`
              : '';
          const stops = isOpen
            ? line.stations
                .map((sid, i) => {
                  const st = idx.stationMap.get(sid);
                  if (!st) return '';
                  return `<button type="button" class="row" data-station="${esc(sid)}" data-focus-key="station-${esc(sid)}"><span class="n">${i + 1}. ${esc(st.name)}</span></button>`;
                })
                .join('')
            : '';
          const stationRows =
            isOpen && ttRow
              ? tabsHtml(
                  line.id,
                  [
                    { id: 'stations', label: 'Stations', body: stops },
                    { id: 'times', label: 'Train times', body: ttRow },
                  ],
                  tabOf.get(line.id) ?? 'stations',
                )
              : stops;
          const noteBanner =
            isOpen && noteText
              ? `<div class="ln-status-note">${esc(noteText.replace(/^\s*·\s*/, ''))}</div>`
              : '';
          return `
            <div class="ln${isOpen ? ' open' : ''}" data-line-id="${esc(line.id)}" style="--lc:${esc(line.color)}">
              <button type="button" data-focus-key="line-${esc(line.id)}" aria-expanded="${isOpen}" aria-controls="${esc(listId)}">
                <span class="sw" style="background:${esc(line.color)};color:${lumContrast(line.color)}">${esc(line.code)}</span>
                <span class="nm"><b class="ln-title-row">${esc(lineTitle(line))}${statusBadge(line)}${liveBadge}</b><span>${esc(first)} – ${esc(lastName)}</span></span>
                <span class="ct" aria-label="${line.stations.length} stations">${line.stations.length}</span>
              </button>
              <div class="list" id="${esc(listId)}">${noteBanner}${stationRows}</div>
            </div>`;
        })
        .join('')}
    `,
    );
    restoreFocusKey(container, focusKey);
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
      if (open.has(id)) {
        open.delete(id);
      } else {
        open.add(id);
        const openedLine = idx.lineMap.get(id);
        if (openedLine) {
          const mode: PingMode = openedLine.kind === 'metro' ? 'metro' : 'rail';
          const beforeSig = pingSignature(getLivePings(mode, id));
          void syncVehiclePings(mode, id).then((synced) => {
            if (destroyed || !last || !open.has(id)) return;
            if (pingSignature(synced) !== beforeSig) render(last);
          });
        }
      }
      render(last);
    }
  };
  container.addEventListener('click', onClick);

  return {
    render,
    destroy: () => {
      destroyed = true;
      container.removeEventListener('click', onClick);
    unbindTabs();
      container.innerHTML = '';
    },
  };
}
