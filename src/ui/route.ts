import type { Station } from '../data/types';
import { lumContrast } from '../core/geo';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';
import type { LocateOptions } from '../core/locate';
import { planRoute, type RideLeg, type RouteLeg, type RoutePlan } from '../core/router';
import type { StoreData } from '../core/store';
import { closeDialogSafe, esc, isDialogOpen, openDialogSafe } from './dom';
import { iconClose, iconSearch, iconSwap } from './icons';

export interface StationEntry {
  /** Primary station (first one with this name). */
  station: Station;
  /** Every station id sharing this name (interchange pairs such as Dadar W/C/3). */
  ids: string[];
  lines: IndexedLine[];
}

export interface RouteRenderInput {
  store: StoreData;
  /** Nearest station to the rider's current (GPS or estimated) position, if known. */
  meStationId?: string | null;
}

export interface RouteCallbacks {
  onPatch: (patch: Partial<StoreData>) => void;
  onStartTrip: (plan: RoutePlan) => void;
  onShowOnMap: (plan: RoutePlan) => void;
  onOpenTicket: (plan: RoutePlan) => void;
  onToast?: (msg: string) => void;
}

export interface RouteController {
  render: (input: RouteRenderInput) => void;
  getPlan: () => RoutePlan | null;
  openPicker: (which: 'from' | 'to') => void;
  closePicker: () => void;
  destroy: () => void;
}

const MAX_PICKER_ROWS = 80;

function buildEntries(idx: NetworkIndex, opts?: LocateOptions): StationEntry[] {
  const groups = new Map<string, StationEntry>();
  for (const station of idx.data.stations) {
    const lines = (idx.byStation.get(station.id) ?? [])
      .map((id) => idx.lineMap.get(id))
      .filter((l): l is IndexedLine => l !== undefined && isLineEnabled(l, opts));
    if (lines.length === 0) continue;
    const key = station.name.trim().toLowerCase();
    const existing = groups.get(key);
    if (existing) {
      existing.ids.push(station.id);
      for (const l of lines) if (!existing.lines.includes(l)) existing.lines.push(l);
    } else {
      groups.set(key, { station, ids: [station.id], lines: [...lines] });
    }
  }
  return [...groups.values()].sort((a, b) => a.station.name.localeCompare(b.station.name));
}

function lineMatches(line: IndexedLine, q: string): boolean {
  const code = line.code.toLowerCase();
  return code === q || `l${code}` === q || line.id.toLowerCase() === q || line.name.toLowerCase().includes(q);
}

/**
 * Instant station search by name or line code; same-name interchange stations merge into one entry.
 */
export function filterStations(
  idx: NetworkIndex,
  query: string,
  opts?: LocateOptions,
): StationEntry[] {
  const entries = buildEntries(idx, opts);
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const matched = entries.filter(
    (e) => e.station.name.toLowerCase().includes(q) || e.lines.some((l) => lineMatches(l, q)),
  );
  const rank = (e: StationEntry): number => {
    const name = e.station.name.toLowerCase();
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.includes(q)) return 2;
    return 3;
  };
  return matched.sort((a, b) => rank(a) - rank(b) || a.station.name.localeCompare(b.station.name));
}

function chipsForLines(lines: IndexedLine[]): string {
  const seen = new Set<string>();
  return lines
    .filter((l) => (seen.has(l.family) ? false : (seen.add(l.family), true)))
    .map(
      (l) =>
        `<span class="chip" style="background:${esc(l.color)};color:${lumContrast(l.color)};border-color:${esc(l.color)}">${esc(l.code)}</span>`,
    )
    .join('');
}

const fmtMin = (m: number): number => Math.max(1, Math.round(m));

const SERVICE_LABEL: Record<RideLeg['service'], string> = {
  fast: 'FAST',
  slow: 'SLOW',
  metro: 'METRO',
  mono: 'MONO',
};

/**
 * Mounts the `Route` tab: From/To picker triggers, FAST/SLOW toggle, route summary, leg cards and actions.
 */
export function mountRoute(
  container: HTMLElement,
  pickerEl: HTMLElement,
  idx: NetworkIndex,
  callbacks: RouteCallbacks,
): RouteController {
  pickerEl.classList.add('picker-modal');
  pickerEl.setAttribute('aria-label', 'Choose station');
  pickerEl.innerHTML = `
    <div class="picker-hd">
      <span aria-hidden="true">${iconSearch(20)}</span>
      <input type="search" inputmode="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="STATION OR LINE (E.G. DADAR, L3)" aria-label="Search stations">
      <button type="button" data-picker="close" aria-label="Close">${iconClose(18)}</button>
    </div>
    <div class="picker-quick"></div>
    <div class="picker-list" role="listbox"></div>
  `;
  const inputEl = pickerEl.querySelector<HTMLInputElement>('input')!;
  const quickEl = pickerEl.querySelector<HTMLElement>('.picker-quick')!;
  const listEl = pickerEl.querySelector<HTMLElement>('.picker-list')!;

  let last: RouteRenderInput | null = null;
  let plan: RoutePlan | null = null;
  let pickerFor: 'from' | 'to' = 'from';
  const expanded = new Set<number>();

  const locOpts = (): LocateOptions => ({
    includeUpcoming: last?.store.includeUpcoming ?? false,
    includeSuspended: last?.store.includeSuspended ?? false,
  });

  const stationName = (id: string | null): string =>
    (id && idx.stationMap.get(id)?.name) || '';

  const legHtml = (leg: RouteLeg, i: number): string => {
    if (leg.kind === 'walk') {
      return `<div class="leg walk"><div class="c"></div><div class="b">
        <div class="big">WALK ~${fmtMin(leg.minutes)} MIN</div>
        <div class="leg-meta">${esc(stationName(leg.fromId))} → ${esc(stationName(leg.toId))} · ${Math.round(leg.distM)} M${leg.note ? ` · ${esc(leg.note)}` : ''}</div>
      </div></div>`;
    }
    const line = idx.lineMap.get(leg.lineId);
    const color = line?.color ?? 'var(--ink)';
    const isOpen = expanded.has(i);
    const stops = isOpen
      ? `<div class="leg-stops">${leg.path.map((id) => esc(stationName(id))).join(' → ')}</div>`
      : '';
    return `<div class="leg" style="--lc:${esc(color)}"><div class="c"></div><div class="b">
      <div class="big">${esc(stationName(leg.fromId))} → ${esc(stationName(leg.toId))}</div>
      <div class="leg-meta"><span class="leg-badge">${SERVICE_LABEL[leg.service]}</span>${esc(line?.code ?? '')} · TOWARDS ${esc(leg.towards)} · ${leg.stops} STOPS · ${fmtMin(leg.minutes)} MIN</div>
      <button type="button" data-toggle-stops="${i}" aria-expanded="${isOpen}" style="margin-top:8px;min-height:46px">${isOpen ? 'HIDE STOPS' : 'SHOW STOPS'}</button>
      ${stops}
    </div></div>`;
  };

  const render = (input: RouteRenderInput): void => {
    last = input;
    const { store } = input;
    plan =
      store.routeFrom && store.routeTo
        ? planRoute(idx, store.routeFrom, store.routeTo, {
            trainSpeed: store.trainSpeed,
            ...locOpts(),
          })
        : null;

    let results: string;
    if (!store.routeFrom || !store.routeTo) {
      results = '<div class="note">Pick a start and a destination. Works fully offline.</div>';
    } else if (store.routeFrom === store.routeTo) {
      results = '<div class="note">Start and destination are the same station.</div>';
    } else if (!plan) {
      results =
        '<div class="note">No route found between these stations with the enabled lines. Check the Lines tab toggles.</div>';
    } else {
      results = `
        <div class="sum">
          <div><div class="lab">TIME ≈</div><div class="val">${fmtMin(plan.totalMinutes)} MIN</div></div>
          <div><div class="lab">STOPS</div><div class="val">${plan.totalStops}</div></div>
          <div><div class="lab">CHANGES</div><div class="val">${plan.changes}</div></div>
        </div>
        ${plan.legs.map(legHtml).join('')}
        <div class="route-acts">
          <button type="button" class="inv" data-route-action="alarm">START TRIP ALARM</button>
          <button type="button" data-route-action="map">SHOW ON MAP</button>
          <button type="button" data-route-action="ticket">BUY TICKET → MUMBAI ONE</button>
        </div>`;
    }

    const fromName = stationName(store.routeFrom);
    const toName = stationName(store.routeTo);
    container.innerHTML = `
      <div class="form">
        <div class="r-title">ROUTE</div>
        <div class="r">
          <button type="button" class="picker-trigger" data-pick="from"><span><span class="lab">FROM</span><br>${fromName ? esc(fromName) : 'CHOOSE STATION'}</span></button>
          <button type="button" data-route-action="swap" aria-label="Swap from and to">${iconSwap(20)}</button>
        </div>
        <div class="r">
          <button type="button" class="picker-trigger" data-pick="to"><span><span class="lab">TO</span><br>${toName ? esc(toName) : 'CHOOSE STATION'}</span></button>
        </div>
        <div class="speed-toggle" role="group" aria-label="Suburban train speed">
          <button type="button" data-speed="fast" class="${store.trainSpeed === 'fast' ? 'on' : ''}" aria-pressed="${store.trainSpeed === 'fast'}">ALL / FAST</button>
          <button type="button" data-speed="slow" class="${store.trainSpeed === 'slow' ? 'on' : ''}" aria-pressed="${store.trainSpeed === 'slow'}">SLOW ONLY</button>
        </div>
      </div>
      <div class="res">${results}</div>
    `;
  };

  const renderQuick = (): void => {
    const store = last?.store;
    const chips: string[] = [];
    if (last?.meStationId) chips.push('<button type="button" data-quick="me">ME</button>');
    if (store?.home) chips.push('<button type="button" data-quick="home">HOME</button>');
    if (store?.work) chips.push('<button type="button" data-quick="work">WORK</button>');
    quickEl.innerHTML = chips.join('');
    quickEl.hidden = chips.length === 0;
  };

  const renderList = (): void => {
    const entries = filterStations(idx, inputEl.value, locOpts());
    if (entries.length === 0) {
      listEl.innerHTML = '<div class="note">No station matches.</div>';
      return;
    }
    listEl.innerHTML = entries
      .slice(0, MAX_PICKER_ROWS)
      .map(
        (e) => `<div class="row" role="option" tabindex="0" data-station="${esc(e.station.id)}">
          <div class="n">${esc(e.station.name)}</div>
          <div class="d">${chipsForLines(e.lines)}</div>
        </div>`,
      )
      .join('');
  };

  const closePicker = (): void => closeDialogSafe(pickerEl);

  const openPicker = (which: 'from' | 'to'): void => {
    pickerFor = which;
    inputEl.value = '';
    renderQuick();
    renderList();
    openDialogSafe(pickerEl);
    inputEl.focus?.();
  };

  const choose = (stationId: string): void => {
    callbacks.onPatch(pickerFor === 'from' ? { routeFrom: stationId } : { routeTo: stationId });
    closePicker();
  };

  const onContainerClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const pick = target.closest<HTMLElement>('[data-pick]');
    if (pick) {
      openPicker(pick.dataset.pick === 'to' ? 'to' : 'from');
      return;
    }
    const speed = target.closest<HTMLElement>('[data-speed]');
    if (speed) {
      callbacks.onPatch({ trainSpeed: speed.dataset.speed === 'slow' ? 'slow' : 'fast' });
      return;
    }
    const stops = target.closest<HTMLElement>('[data-toggle-stops]');
    if (stops && last) {
      const i = Number(stops.dataset.toggleStops);
      if (expanded.has(i)) expanded.delete(i);
      else expanded.add(i);
      render(last);
      return;
    }
    const action = target.closest<HTMLElement>('[data-route-action]')?.dataset.routeAction;
    if (!action || !last) return;
    if (action === 'swap') {
      callbacks.onPatch({ routeFrom: last.store.routeTo, routeTo: last.store.routeFrom });
    } else if (plan) {
      if (action === 'alarm') callbacks.onStartTrip(plan);
      else if (action === 'map') callbacks.onShowOnMap(plan);
      else if (action === 'ticket') callbacks.onOpenTicket(plan);
    }
  };

  const onPickerClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-picker="close"]')) {
      closePicker();
      return;
    }
    const quick = target.closest<HTMLElement>('[data-quick]')?.dataset.quick;
    if (quick && last) {
      const id =
        quick === 'me' ? last.meStationId : quick === 'home' ? last.store.home : last.store.work;
      if (id) choose(id);
      else callbacks.onToast?.('NOT SET YET');
      return;
    }
    const row = target.closest<HTMLElement>('[data-station]');
    if (row?.dataset.station) choose(row.dataset.station);
  };

  const onPickerKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') {
      closePicker();
    } else if (ev.key === 'Enter') {
      const row = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-station]');
      const first = row ?? listEl.querySelector<HTMLElement>('[data-station]');
      if (first?.dataset.station) {
        ev.preventDefault();
        choose(first.dataset.station);
      }
    }
  };
  const onInput = (): void => renderList();

  container.addEventListener('click', onContainerClick);
  pickerEl.addEventListener('click', onPickerClick);
  pickerEl.addEventListener('keydown', onPickerKey);
  inputEl.addEventListener('input', onInput);
  // Native <dialog> Esc closes without our handler; keep class state in sync.
  const onCancel = (): void => pickerEl.classList.remove('on');
  pickerEl.addEventListener('close', onCancel);

  return {
    render,
    getPlan: () => plan,
    openPicker,
    closePicker,
    destroy: () => {
      container.removeEventListener('click', onContainerClick);
      pickerEl.removeEventListener('click', onPickerClick);
      pickerEl.removeEventListener('keydown', onPickerKey);
      pickerEl.removeEventListener('close', onCancel);
      inputEl.removeEventListener('input', onInput);
      if (isDialogOpen(pickerEl)) closePicker();
      container.innerHTML = '';
      pickerEl.innerHTML = '';
    },
  };
}
