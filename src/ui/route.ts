import type { Station } from '../data/types';
import {
  corridorTagLabel,
  getCommunityCorridorReport,
  syncCommunityCorridorReports,
} from '../core/corridorStatus';
import {
  branchNote,
  fareBreakdown,
  fastDecision,
  leaveByText,
  localLabel,
  routeShareText,
  routeShareUrl,
  shortLoopTrap,
  stationMatchesQuery,
  stationQueryRank,
} from '../core/everyday';
import { coachCount, myCoach } from '../core/coach';
import { exitTip } from '../core/gates';
import { hav, lumContrast } from '../core/geo';
import { nearestStations } from '../core/locate';
import { searchLandmarks } from '../core/landmarkSearch';
import { crowdLabel, getStationCrowd, syncStationCrowd } from '../core/stationCrowd';
import { formatPingAge, getLivePings, syncVehiclePings } from '../core/livePings';
import { missedAndNext } from '../core/timetable';
import { isMetroFaresLoaded, loadMetroFares } from '../core/metroFares';
import { lastTrainStrip } from '../core/lastTrain';
import { isRailTimetableLoaded, loadRailTimetable } from '../core/railTimetable';
import { loadRecentRoutes, saveRecentRoute } from '../core/recentRoutes';
import { isLineEnabled, type IndexedLine, type NetworkIndex } from '../core/networkIndex';
import type { LocateOptions } from '../core/locate';
import { planRoute, type RideLeg, type RouteLeg, type RoutePlan } from '../core/router';
import { formatClock12 } from '../core/time';
import { onlyNetwork, type StoreData } from '../core/store';
import {
  captureFocusKey,
  closeDialogSafe,
  esc,
  isDialogOpen,
  morphHtml,
  openDialogSafe,
  plainLabel,
  restoreFocusKey,
} from './dom';
import { floodAtStation } from '../core/floodRisk';
import { PASS_DAYS, comparePasses, tripsPerMonth } from '../core/passCalc';
import { runOrChill } from '../core/runOrChill';
import { bindTabs, tabsHtml } from './tabs';
import { msr } from './m3Icon';
import { iconClose, iconHome, iconSearch, iconSwap, iconWork } from './icons';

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
  /** Closest stations to the rider, nearest first. */
  nearbyIds?: readonly string[];
  /** The rider's position while they are off the train and GPS is sure. */
  onFoot?: { lat: number; lng: number } | null;
}

export interface RouteCallbacks {
  onPatch: (patch: Partial<StoreData>) => void;
  onStartTrip: (plan: RoutePlan) => void;
  onShowOnMap: (plan: RoutePlan) => void;
  onOpenTicket: (plan: RoutePlan) => void;
  onPickCoach?: (leg: RideLeg) => void;
  onShare?: (text: string) => void;
  onToast?: (msg: string) => void;
}

export interface RouteController {
  render: (input: RouteRenderInput) => void;
  getPlan: () => RoutePlan | null;
  openPicker: (which: 'from' | 'to') => void;
  openStationJump: (label: string, onPick: (stationId: string) => void) => void;
  closePicker: () => void;
  destroy: () => void;
}

const MAX_PICKER_ROWS = 80;
const MAX_SUGGESTED = 3;

const entriesCache = new WeakMap<NetworkIndex, Map<string, StationEntry[]>>();

function buildEntries(idx: NetworkIndex, opts?: LocateOptions): StationEntry[] {
  const optsKey = `${opts?.includeUpcoming ? 1 : 0}|${opts?.includeSuspended ? 1 : 0}|${opts?.rideMode ?? 'all'}`;
  let byOpts = entriesCache.get(idx);
  if (!byOpts) {
    byOpts = new Map();
    entriesCache.set(idx, byOpts);
  }
  const cached = byOpts.get(optsKey);
  if (cached) return cached;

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
  const entries = [...groups.values()].sort((a, b) => a.station.name.localeCompare(b.station.name));
  byOpts.set(optsKey, entries);
  return entries;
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
  const stationHit = (e: StationEntry): boolean =>
    e.ids.some((id) => stationMatchesQuery(id, e.station.name, q));
  const anyStation = entries.some(stationHit);
  const matched = entries.filter(
    (e) => stationHit(e) || (!anyStation && e.lines.some((l) => lineMatches(l, q))),
  );
  const rank = (e: StationEntry): number =>
    Math.min(...e.ids.map((id) => stationQueryRank(id, e.station.name, q)));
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
  fast: 'Fast',
  slow: 'Slow',
  metro: 'Metro',
  mono: 'Mono',
};

/**
 * Mounts the `Route` tab: from/to picker triggers, fast/slow toggle, route summary, leg cards and actions.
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
    <div class="picker-context">
      <span class="lab">Pick start</span>
      <button type="button" data-picker="close" aria-label="Close">${iconClose(18)}</button>
    </div>
    <div class="picker-hd">
      <span aria-hidden="true">${iconSearch(20)}</span>
      <input type="search" inputmode="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Station or line (e.g. Dadar, L3)" aria-label="Search stations">
    </div>
    <div class="picker-quick"></div>
    <div class="picker-list" role="listbox" aria-label="Stations"></div>
  `;
  const inputEl = pickerEl.querySelector<HTMLInputElement>('input')!;
  const pickerContextEl = pickerEl.querySelector<HTMLElement>('.picker-context .lab')!;
  const quickEl = pickerEl.querySelector<HTMLElement>('.picker-quick')!;
  const listEl = pickerEl.querySelector<HTMLElement>('.picker-list')!;

  let last: RouteRenderInput | null = null;
  let lastCrowdSig = '';
  let lastPingSig = '';
  let destroyed = false;
  let plan: RoutePlan | null = null;
  let pickerFor: 'from' | 'to' = 'from';
  let customPickCb: ((stationId: string) => void) | null = null;
  /** Commuting days a week, for the pass calculator. */
  let passDays = 5;
  let arriveBy = '';
  let arriveTouched = false;
  const expanded = new Set<number>();

  const locOpts = (): LocateOptions => ({
    includeUpcoming: last?.store.includeUpcoming ?? false,
    includeSuspended: last?.store.includeSuspended ?? false,
    rideMode: last?.store.rideMode ?? 'local',
  });

  const stationName = (id: string | null): string =>
    (id && idx.stationMap.get(id)?.name) || '';

  const nodeHtml = (stationId: string, atMs: number): string =>
    `<div class="jn-stop"><span class="big">${esc(stationName(stationId))}</span><span class="jn-time">~${formatClock12(atMs)}</span></div>`;

  const legHtml = (leg: RouteLeg, i: number, startMs: number, isChange: boolean): string => {
    if (leg.kind === 'walk') {
      const tip = exitTip(leg.fromId, leg.toId);
      return `<li class="leg walk"><div class="c"></div><div class="b">
        ${nodeHtml(leg.fromId, startMs)}
        <div class="leg-meta">Walk ~${fmtMin(leg.minutes)} min · ${Math.round(leg.distM)} m${leg.note ? ` · ${esc(leg.note)}` : ''}</div>
        ${tip ? `<div class="leg-gate">${esc(tip)}</div>` : ''}
      </div></li>`;
    }
    const line = idx.lineMap.get(leg.lineId);
    const color = line?.color ?? 'var(--ink)';
    const branch = branchNote(leg.lineId);
    const isOpen = expanded.has(i);
    const stopsId = `leg-stops-${i}`;
    const between = leg.path.slice(1, -1);
    const stopsLabel = `${leg.stops} ${leg.stops === 1 ? 'stop' : 'stops'}`;
    const stops =
      between.length === 0
        ? ''
        : `<button type="button" class="jn-toggle" data-toggle-stops="${i}" data-focus-key="stops-${i}" aria-expanded="${isOpen}" aria-controls="${stopsId}">${isOpen ? 'Hide stops' : 'Show stops'}</button>
      ${isOpen ? `<ul class="leg-stops" id="${stopsId}">${between.map((id) => `<li>${esc(stationName(id))}</li>`).join('')}</ul>` : ''}`;
    const coach = myCoach(idx, leg);
    const coachBtn = coachCount(idx, leg.lineId)
      ? `<button type="button" class="jn-toggle" data-pick-coach="${i}" data-focus-key="coach-${i}">${coach ? `Coach ${coach} from the front` : 'Add my coach'}</button>`
      : '';
    const crowd = getStationCrowd(leg.fromId);
    const crowdBadge = crowd
      ? ` <span class="leg-crowd leg-crowd-${crowd.level}">${esc(crowdLabel(crowd.level))}</span>`
      : '';
    return `<li class="leg" style="--lc:${esc(color)}"><div class="c"></div><div class="b">
      ${isChange ? '<div class="jn-change">Change trains here</div>' : ''}
      ${nodeHtml(leg.fromId, startMs)}
      <div class="leg-meta">${line ? `<span class="chip" style="background:${esc(line.color)};color:${lumContrast(line.color)};border-color:${esc(line.color)}">${esc(line.code)}</span>` : ''}<span class="leg-towards">${leg.service === 'fast' || leg.service === 'slow' ? `${SERVICE_LABEL[leg.service]} · ` : ''}Towards ${esc(leg.towards)}</span>${crowdBadge}</div>
      <div class="leg-meta">${stopsLabel} · ${fmtMin(leg.minutes)} min${branch ? ` · ${esc(branch)}` : ''}</div>
      <div class="leg-acts">${stops}${coachBtn}</div>
    </div></li>`;
  };

  /** One continuous line from start to destination, with approximate clock times at each node. */
  const journeyHtml = (route: RoutePlan, startMs: number): string => {
    const isChange = (i: number): boolean =>
      i > 0 && route.legs[i].kind === 'ride' && route.legs[i - 1].kind === 'ride';
    const legMinutes = route.legs.reduce((sum, leg) => sum + leg.minutes, 0);
    const changes = route.legs.filter((_, i) => isChange(i)).length;
    // The plan total includes time to change trains, which no leg carries itself.
    const perChange = changes > 0 ? Math.max(0, route.totalMinutes - legMinutes) / changes : 0;
    let elapsed = 0;
    const legs = route.legs.map((leg, i) => {
      if (isChange(i)) elapsed += perChange;
      const html = legHtml(leg, i, startMs + elapsed * 60_000, isChange(i));
      elapsed += leg.minutes;
      return html;
    });
    return `<ol class="journey" aria-label="Journey">${legs.join('')}
      <li class="jn-end"><div class="c"></div><div class="b">${nodeHtml(route.toId, startMs + route.totalMinutes * 60_000)}</div></li>
    </ol>`;
  };

  /** One tappable row: the short answer up front, the explanation inside. */
  const fold = (answer: string, about: string, bodyHtml: string): string =>
    `<details class="info-fold"><summary><span class="info-copy"><span class="lab">${esc(about)}</span><span class="info-answer">${esc(answer)}</span></span></summary><div class="info-body">${bodyHtml}</div></details>`;

  let resultTab = 'journey';
  const unbindTabs = bindTabs(container, (_group, id) => {
    resultTab = id;
  });

  const emptyState = (kicker: string, title: string, copy: string): string =>
    `<div class="res-empty"><div class="lab">${esc(kicker)}</div><div class="empty-title">${esc(title)}</div><p class="empty-copy">${esc(copy)}</p></div>`;

  const render = (input: RouteRenderInput): void => {
    last = input;
    const { store } = input;
    void syncStationCrowd().then((map) => {
      if (destroyed || !last) return;
      const keys = Object.keys(map);
      if (keys.length === 0) return;
      let maxUpdated = 0;
      for (const k of keys) {
        const u = map[k]?.updatedAt ?? 0;
        if (u > maxUpdated) maxUpdated = u;
      }
      const sig = `${keys.length}:${maxUpdated}`;
      if (sig !== lastCrowdSig) {
        lastCrowdSig = sig;
        render(last);
      }
    });
    const focusKey = captureFocusKey(container);
    plan =
      store.routeFrom && store.routeTo
        ? (planRoute(idx, store.routeFrom, store.routeTo, {
            trainSpeed: store.trainSpeed,
            ...locOpts(),
          }) ??
          // Nothing in the chosen mode: the Map plans across Local and Metro, so match it.
          planRoute(idx, store.routeFrom, store.routeTo, {
            trainSpeed: store.trainSpeed,
            ...locOpts(),
            rideMode: onlyNetwork(store),
          }))
        : null;

    let results: string;
    if (!store.routeFrom || !store.routeTo) {
      const quickChips: string[] = [];
      if (store.home) {
        quickChips.push(
          `<button type="button" class="route-quick-chip" data-route-quick="${esc(store.home)}">Home · ${esc(stationName(store.home))}</button>`,
        );
      }
      if (store.work) {
        quickChips.push(
          `<button type="button" class="route-quick-chip" data-route-quick="${esc(store.work)}">Work · ${esc(stationName(store.work))}</button>`,
        );
      }
      const routeArt = `<svg class="route-empty-art" viewBox="0 0 180 40" width="180" height="40" fill="none" aria-hidden="true">
        <line x1="28" y1="20" x2="152" y2="20" stroke="currentColor" stroke-width="2.5" stroke-dasharray="6 6" opacity="0.35"/>
        <circle cx="24" cy="20" r="8" stroke="currentColor" stroke-width="3"/>
        <circle cx="90" cy="20" r="4" fill="currentColor" opacity="0.45"/>
        <circle cx="156" cy="20" r="9" class="route-empty-dest"/>
      </svg>`;
      results = `<div class="res-empty res-empty-illus">
        ${routeArt}
        <div class="lab">Route planner</div>
        <div class="empty-title">Pick a start and a destination</div>
        <p class="empty-copy">Works fully offline. See travel time, stops, changes, exit gates and fare band.</p>
        ${quickChips.length > 0 ? `<div class="route-quick-row">${quickChips.join('')}</div>` : ''}
      </div>`;
    } else if (store.routeFrom === store.routeTo) {
      results = emptyState(
        'Same station',
        'Start and destination match',
        'Change one of the stations to plan a route.',
      );
    } else if (!plan) {
      results = emptyState(
        'No route found',
        'No enabled line connects these stations',
        store.networks === 'both'
          ? 'Check the Lines tab toggles, or try another pair of stations.'
          : `You are seeing ${store.networks === 'metro' ? 'Metro' : 'Local'} only. Choose Both in the menu to use every line.`,
      );
    } else {
      if (!arriveTouched) {
        const t = new Date(Date.now() + (plan.totalMinutes + 15) * 60_000);
        t.setMinutes(Math.ceil(t.getMinutes() / 5) * 5, 0, 0);
        arriveBy = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      }
      const startMs = Date.now();
      const firstRide = plan.legs.find((l): l is RideLeg => l.kind === 'ride') ?? null;
      const firstLine = firstRide ? idx.lineMap.get(firstRide.lineId) : undefined;
      const firstDir: 1 | -1 =
        firstRide && firstLine && firstLine.stations.indexOf(firstRide.toId) > firstLine.stations.indexOf(firstRide.fromId)
          ? 1
          : -1;
      const dep =
        firstRide && firstLine
          ? missedAndNext(
              idx,
              firstRide.fromId,
              firstRide.lineId,
              firstDir,
              new Date(startMs),
              firstRide.service === 'fast' ? 'fast' : firstRide.service === 'slow' ? 'slow' : undefined,
            )
          : null;
      const pingMode = firstLine?.kind === 'metro' ? 'metro' : 'rail';
      const pings = firstRide && firstLine ? getLivePings(pingMode, firstRide.lineId, firstDir) : [];
      if (firstRide && firstLine) {
        const syncLineId = firstRide.lineId;
        const syncMode = pingMode;
        const syncDir = firstDir;
        void syncVehiclePings(syncMode, syncLineId).then(() => {
          if (destroyed || !last) return;
          const curFirst = plan?.legs.find((l): l is RideLeg => l.kind === 'ride');
          if (!curFirst || curFirst.lineId !== syncLineId) return;
          const latest = getLivePings(syncMode, syncLineId, syncDir);
          const sig = `${syncMode}:${syncLineId}:${syncDir}:${latest.length}:${latest[0]?.updatedAt ?? 0}`;
          if (sig !== lastPingSig && latest.length > 0) {
            lastPingSig = sig;
            render(last);
          }
        });
      }
      if (firstRide && !isRailTimetableLoaded() && idx.lineMap.get(firstRide.lineId)?.kind === 'rail') {
        void loadRailTimetable().then((ok) => {
          if (!destroyed && ok && last) render(last);
        });
      }
      const metroLegs = plan.legs.filter(
        (l): l is RideLeg => l.kind === 'ride' && idx.lineMap.get(l.lineId)?.kind === 'metro',
      );
      if (metroLegs.length > 0 && !isMetroFaresLoaded()) {
        void loadMetroFares().then((ok) => {
          if (!destroyed && ok && last) render(last);
        });
      }
      let waitMin = 0;
      let sumNote = 'If you board now. Waiting time is extra.';
      if (dep?.status === 'live' && dep.next) {
        waitMin = Math.max(0, dep.next.etaMin);
        const baseLabel = dep.next.service === 'fast' ? 'Fast' : dep.next.service === 'slow' ? 'Slow' : 'Train';
        const boardLabel = `${dep.next.isAc ? 'AC ' : ''}${baseLabel}${dep.next.trainNo ? ` #${dep.next.trainNo}` : ''}`;
        const srcTag = dep.next.source === 'gtfs' ? 'exact TT' : 'sched.';
        const noteParts = [`Next ${dep.next.clock} ${boardLabel} in ${waitMin}m (${srcTag})`];
        if (dep.missed && startMs - dep.missed.departsAtMs >= 0 && startMs - dep.missed.departsAtMs <= 5 * 60_000) {
          noteParts.push(`Missed ${dep.missed.clock}`);
        }
        if (pings.length > 0) {
          noteParts.push(
            `${pings.length} rider${pings.length === 1 ? '' : 's'} live (${formatPingAge(pings[0].updatedAt)})`,
          );
        }
        sumNote = noteParts.join(' · ');
      }
      const boardStartMs = startMs + waitMin * 60_000;
      const decision = fastDecision(idx, plan.fromId, plan.toId, new Date(), locOpts());
      const fares = fareBreakdown(idx, plan);
      const { metroSingle, metroReturn, metroOfficial } = fares;
      const trap = shortLoopTrap(plan.fromId);
      const fareCells: string[] = [];
      if (fares.railSecond !== null) {
        fareCells.push(`<span>Rail 2nd <b>₹${fares.railSecond}</b> (ret ₹${fares.railReturn})</span>`);
        fareCells.push(`<span>1st <b>₹${fares.railFirst}</b></span>`);
        fareCells.push(`<span>AC <b>₹${fares.railAc}</b></span>`);
        fareCells.push(`<span>Pass/mo ~<b>₹${fares.railPassMonthly}</b></span>`);
      }
      if (metroSingle !== null) {
        const officialTag = metroOfficial ? ' · official' : '';
        fareCells.push(`<span>Metro <b>₹${metroSingle}</b> (ret ₹${metroReturn})${officialTag}</span>`);
      }
      const fareNote =
        fares.railSecond === null && metroOfficial
          ? 'Official token fare from operator tariff (Dec 2026). Confirm in Mumbai One.'
          : 'Estimated slab fare. Confirm real tariff in Mumbai One.';
      const fareHtml = `<div class="fare-matrix">${fareCells.join('')}</div><div class="fare-note">${fareNote}</div>`;
      const passes = comparePasses(plan, fares.railSecond === null && metroOfficial ? metroSingle : null, tripsPerMonth(passDays));
      const passHtml = passes
        ? `<div class="pass-days" role="group" aria-label="Days you travel each week">${PASS_DAYS.map(
            (d) => `<button type="button" data-pass-days="${d}" data-focus-key="pass-${d}" aria-pressed="${d === passDays}">${d} days</button>`,
          ).join('')}</div>
          <div class="pass-list">${passes.options
            .map((o) => `<div class="pass-row${o === passes.best ? ' is-best' : ''}"><span>${esc(o.label)}</span><b>₹${o.cost}</b></div>`)
            .join('')}</div>
          <p class="fare-note">${passes.trips} trips in 30 days, there and back. The 45-trip pass wins from ${passes.breakEven} trips. ${esc(passes.note)} Rates can change, so check at the counter.</p>`
        : '';
      const passTitle = passes
        ? passes.best.id === 'token' ? 'Single tickets cost least' : `Save about ₹${passes.saves} a month`
        : '';
      const boardAt = idx.stationMap.get(firstRide?.fromId ?? '');
      const pace =
        input.onFoot && boardAt && dep?.status === 'live'
          ? runOrChill(hav(input.onFoot.lat, input.onFoot.lng, boardAt.lat, boardAt.lng), dep.upcoming, startMs)
          : null;
      const floods = [...new Map(
        plan.legs.flatMap((l) => (l.kind === 'ride' ? l.path : [])).flatMap((id) => {
          const f = floodAtStation(id);
          return f ? [[f.spot.id, f] as const] : [];
        }),
      ).values()];
      const leave = leaveByText(plan.totalMinutes, arriveBy, new Date());
      const rideLineIds = plan.legs.flatMap((l) => (l.kind === 'ride' ? [l.lineId] : []));
      const routeNight = rideLineIds.length > 0 ? lastTrainStrip(new Date(), rideLineIds) : null;
      const nightBannerHtml = routeNight
        ? `<div class="route-night" role="status">${esc(routeNight)}</div>`
        : '';
      const tripHtml = `${journeyHtml(plan, boardStartMs)}
        <div class="route-acts">
          <button type="button" class="inv" data-route-action="alarm">Start trip alarm</button>
          <button type="button" data-route-action="map">Show on map</button>
          <button type="button" data-route-action="ticket">Buy in Mumbai One</button>
          <button type="button" data-route-action="share">Share route</button>
        </div>`;
      const infoHtml = `
        <div class="more-info">
          ${decision ? fold(plainLabel(decision.verdict), 'Fast or slow', esc(decision.detail)) : ''}
          ${trap ? fold('Check the board', 'Before you board', esc(trap)) : ''}
          ${fold(fares.summary, metroOfficial && fares.railSecond === null ? 'Fare' : 'Fare estimate', fareHtml)}
          ${passes ? fold(passTitle, 'Pass or tickets', passHtml) : ''}
          ${fold(
            'Plan by arrival time',
            'When to leave',
            `<div class="leave-row">
              <label class="lab" for="arriveBy">Arrive by</label>
              <input id="arriveBy" type="time" data-arrive value="${esc(arriveBy)}" aria-label="Arrive by">
            </div>
            <div class="leave-by">${esc(leave)}</div>`,
          )}
        </div>`;
      results = `
        ${nightBannerHtml}
        ${floods.length > 0 ? `<div class="route-night flood-strip" role="status">Waterlogging risk near ${esc(floods.map((f) => f.spot.name).join(', '))}. Allow extra time.</div>` : ''}
        ${pace ? `<div class="pace pace-card" data-pace="${pace.verdict}"><b>${esc(pace.title)}</b><span>${esc(pace.detail)} (sched.)</span></div>` : ''}
        <div class="sum">
          <div class="lab">Arrive about</div>
          <div class="val sum-arrive">${formatClock12(boardStartMs + plan.totalMinutes * 60_000)}</div>
          <div class="sum-meta">${fmtMin(plan.totalMinutes)} min · ${plan.totalStops} ${plan.totalStops === 1 ? 'stop' : 'stops'} · ${
            plan.changes === 0 ? 'No changes' : `${plan.changes} ${plan.changes === 1 ? 'change' : 'changes'}`
          }${waitMin > 0 ? ` · +${waitMin}m wait` : ''}</div>
          <div class="sum-note">${esc(sumNote)}</div>
        </div>
        ${tabsHtml(
          'route',
          [
            { id: 'journey', label: 'Journey', body: tripHtml },
            { id: 'info', label: 'Fare & tips', body: infoHtml },
          ],
          resultTab,
        )}`;
    }

    const fromName = stationName(store.routeFrom);
    const toName = stationName(store.routeTo);
    morphHtml(
      container,
      `
      <div class="form">
        <div class="r-title">Route</div>
        <div class="route-fields">
          <div class="route-inputs">
            <div class="r">
              <button type="button" class="picker-trigger" data-pick="from" data-focus-key="pick-from"><span><span class="lab">From</span><br>${fromName ? esc(fromName) : 'Choose station'}</span></button>
            </div>
            <div class="r">
              <button type="button" class="picker-trigger" data-pick="to" data-focus-key="pick-to"><span><span class="lab">To</span><br>${toName ? esc(toName) : 'Choose station'}</span></button>
            </div>
          </div>
          <button type="button" class="route-swap-btn" data-route-action="swap" data-focus-key="swap" aria-label="Swap from and to">${iconSwap(20)}</button>
        </div>
        ${
          store.rideMode === 'metro'
            ? ''
            : `<div class="speed-toggle" role="group" aria-label="Suburban train speed">
          <button type="button" data-speed="fast" data-focus-key="speed-fast" class="${store.trainSpeed === 'fast' ? 'on' : ''}" aria-pressed="${store.trainSpeed === 'fast'}">All / fast</button>
          <button type="button" data-speed="slow" data-focus-key="speed-slow" class="${store.trainSpeed === 'slow' ? 'on' : ''}" aria-pressed="${store.trainSpeed === 'slow'}">Slow only</button>
        </div>`
        }
        ${store.lastTrip && !plan ? '<button type="button" data-route-action="reverse" data-focus-key="reverse" style="width:100%;border:var(--b);min-height:46px">Reverse last trip</button>' : ''}
        ${(() => {
          const recents = loadRecentRoutes().filter(
            (r) => idx.stationMap.has(r.fromId) && idx.stationMap.has(r.toId),
          );
          if (plan || recents.length === 0) return '';
          return `<div class="recent-routes" aria-label="Recent trips">${recents
            .map((r) => {
              const fn = idx.stationMap.get(r.fromId)?.name ?? r.fromId;
              const tn = idx.stationMap.get(r.toId)?.name ?? r.toId;
              return `<button type="button" class="recent-chip" data-recent-from="${esc(r.fromId)}" data-recent-to="${esc(r.toId)}">${esc(fn)} → ${esc(tn)}</button>`;
            })
            .join('')}</div>`;
        })()}
      </div>
      ${(() => {
        if (!plan) return '';
        void syncCommunityCorridorReports();
        const alerts: string[] = [];
        for (const leg of plan.legs) {
          if (leg.kind !== 'ride') continue;
          const rep = getCommunityCorridorReport(leg.lineId);
          if (rep && (rep.tag === 'delayed' || rep.tag === 'block')) {
            const lineName = idx.lineMap.get(leg.lineId)?.code ?? leg.lineId;
            alerts.push(`${lineName}: ${corridorTagLabel(rep.tag)} (${rep.count})`);
          }
        }
        if (alerts.length === 0) return '';
        return `<div class="route-live-alert" role="status">Live rider reports: ${esc(alerts.join(' · '))}. Consider Slow or allow extra buffer.</div>`;
      })()}
      <div class="res" data-key="${esc([store.routeFrom, store.routeTo, store.trainSpeed].join('|'))}">${results}</div>
    `,
    );
    restoreFocusKey(container, focusKey);
  };

  const renderQuick = (): void => {
    const store = last?.store;
    const chips: string[] = [];
    const saved = (kind: 'home' | 'work', label: string, id: string): string =>
      `<button type="button" data-quick="${kind}">${kind === 'home' ? iconHome(16) : iconWork(16)}<span class="pq-copy"><small>${label}<span class="pq-dot"> · </span></small><b>${esc(stationName(id))}</b></span></button>`;
    const startsAtMe = !customPickCb && pickerFor === 'to' && last?.meStationId === store?.routeFrom;
    if (last?.meStationId && !startsAtMe) chips.push(`<button type="button" class="pq-wide" data-quick="me">${msr('my_location')}<span class="pq-copy"><small>Where I am<span class="pq-dot"> · </span></small><b>${esc(stationName(last.meStationId))}</b></span></button>`);
    if (store?.home) chips.push(saved('home', 'Home', store.home));
    if (store?.work) chips.push(saved('work', 'Work', store.work));
    for (const pin of store?.pins ?? []) {
      chips.push(`<button type="button" data-quick="pin" data-pin="${esc(pin.stationId)}">${esc(pin.label)}</button>`);
    }
    quickEl.innerHTML = chips.join('');
    quickEl.hidden = chips.length === 0;
  };

  const renderList = (): void => {
    const searchOpts = customPickCb
      ? {
          includeUpcoming: last?.store.includeUpcoming ?? false,
          includeSuspended: last?.store.includeSuspended ?? false,
          rideMode: last ? onlyNetwork(last.store) : undefined,
        }
      : locOpts();
    const entries = filterStations(idx, inputEl.value, searchOpts);
    if (entries.length === 0) {
      listEl.innerHTML = '<div class="note">No station matches.</div>';
      return;
    }
    const selectedId = customPickCb ? null : pickerFor === 'from' ? last?.store.routeFrom : last?.store.routeTo;
    const query = inputEl.value.trim();
    /** Station name with the typed part marked. */
    const nameHtml = (name: string): string => {
      const at = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1;
      return at < 0
        ? esc(name)
        : `${esc(name.slice(0, at))}<mark>${esc(name.slice(at, at + query.length))}</mark>${esc(name.slice(at + query.length))}`;
    };
    const groupHtml = (rows: readonly StationEntry[]): string =>
      `<div class="picker-group" role="presentation">${rows.map(rowHtml).join('')}</div>`;
    const rowHtml = (e: StationEntry): string => {
          const local = last?.store.showLocalNames ? localLabel(e.station.id) : null;
          const selected = Boolean(selectedId && e.ids.includes(selectedId));
          return `<div class="row" role="option" aria-selected="${selected}" tabindex="0" data-station="${esc(e.station.id)}">
          <div class="n">${nameHtml(e.station.name)}${local ? `<div class="local-name">${esc(local)}</div>` : ''}</div>
          <div class="d">${chipsForLines(e.lines)}</div>
        </div>`;
    };
    const shown = entries.slice(0, MAX_PICKER_ROWS);
    cancelLandmarks();
    if (query) {
      listEl.innerHTML = groupHtml(shown);
      if (query.length >= 3) {
        landmarkTimer = setTimeout(() => {
          const ac = new AbortController();
          landmarkAbort = ac;
          void searchLandmarks(query, { signal: ac.signal }).then((hits) => {
            if (destroyed || ac.signal.aborted || !isDialogOpen(pickerEl)) return;
            if (inputEl.value.trim() !== query || hits.length === 0) return;
            const opts = {
              includeUpcoming: last?.store.includeUpcoming,
              includeSuspended: last?.store.includeSuspended,
              rideMode: last ? onlyNetwork(last.store) : undefined,
            };
            const rows: string[] = [];
            const seenSt = new Set<string>();
            for (const h of hits) {
              const near = nearestStations(idx, h.lat, h.lng, 1, opts)[0];
              if (!near) continue;
              const st = idx.stationMap.get(near.stationId);
              if (!st || seenSt.has(st.id)) continue;
              seenSt.add(st.id);
              const distLabel = near.distM >= 1000 ? `${(near.distM / 1000).toFixed(1)} km` : `${Math.round(near.distM)} m`;
              rows.push(
                `<div class="row" role="option" aria-selected="false" tabindex="0" data-station="${esc(st.id)}"><div class="n">${esc(h.name)}<div class="picker-landmark-sub">Nearest: ${esc(st.name)} · ${esc(distLabel)}${h.subtitle ? ` · ${esc(h.subtitle)}` : ''}</div></div><div class="d">Place</div></div>`,
              );
            }
            if (rows.length > 0 && !listEl.querySelector('.picker-landmarks')) {
              listEl.insertAdjacentHTML(
                'beforeend',
                `<div class="picker-sec picker-landmarks" role="presentation">Places in Mumbai</div>${rows.join('')}`,
              );
            }
          });
        }, 250);
      }
      return;
    }
    const byLetter = new Map<string, StationEntry[]>();
    for (const entry of shown) {
      const letter = entry.station.name.charAt(0).toUpperCase();
      byLetter.set(letter, [...(byLetter.get(letter) ?? []), entry]);
    }
    const allHtml = [...byLetter]
      .map(([letter, rows]) => `<div class="picker-letter" role="presentation">${esc(letter)}</div>${groupHtml(rows)}`)
      .join('');

    // Nothing typed yet: recent trips and nearby stations before the full A–Z list.
    const otherEnd = customPickCb ? null : pickerFor === 'to' ? last?.store.routeFrom : last?.store.routeTo;
    const used = new Set<StationEntry>();
    const section = (title: string, ids: readonly string[]): string => {
      const picked: StationEntry[] = [];
      for (const id of ids) {
        const entry = entries.find((e) => e.ids.includes(id));
        if (!entry || used.has(entry) || (otherEnd && entry.ids.includes(otherEnd))) continue;
        used.add(entry);
        picked.push(entry);
        if (picked.length === MAX_SUGGESTED) break;
      }
      return picked.length > 0
        ? `<div class="picker-sec" role="presentation">${title}</div>${groupHtml(picked)}`
        : '';
    };
    const recentIds = loadRecentRoutes().map((r) => (pickerFor === 'from' && !customPickCb ? r.fromId : r.toId));
    const suggestedHtml = section('Recent', recentIds) + section('Nearby', last?.nearbyIds ?? []);
    listEl.innerHTML = suggestedHtml
      ? `${suggestedHtml}<div class="picker-sec" role="presentation">All stations</div>${allHtml}`
      : allHtml;
  };

  let landmarkTimer: ReturnType<typeof setTimeout> | null = null;
  let landmarkAbort: AbortController | null = null;
  const cancelLandmarks = (): void => {
    if (landmarkTimer) {
      clearTimeout(landmarkTimer);
      landmarkTimer = null;
    }
    if (landmarkAbort) {
      landmarkAbort.abort();
      landmarkAbort = null;
    }
  };
  const closePicker = (): void => {
    cancelLandmarks();
    customPickCb = null;
    closeDialogSafe(pickerEl);
  };

  const openPicker = (which: 'from' | 'to'): void => {
    customPickCb = null;
    pickerFor = which;
    pickerContextEl.textContent = which === 'from' ? 'Pick start' : 'Pick destination';
    pickerEl.setAttribute('aria-label', which === 'from' ? 'Pick start station' : 'Pick destination station');
    inputEl.value = '';
    renderQuick();
    renderList();
    listEl.scrollTop = 0;
    openDialogSafe(pickerEl);
    inputEl.focus?.();
  };

  const openStationJump = (label: string, onPick: (stationId: string) => void): void => {
    customPickCb = onPick;
    pickerContextEl.textContent = label;
    pickerEl.setAttribute('aria-label', label);
    inputEl.value = '';
    renderQuick();
    renderList();
    listEl.scrollTop = 0;
    openDialogSafe(pickerEl);
    requestAnimationFrame(() => {
      if (!destroyed && isDialogOpen(pickerEl)) inputEl.focus?.();
    });
  };

  const choose = (stationId: string): void => {
    const cb = customPickCb;
    const which = pickerFor;
    closePicker();
    if (cb) {
      cb(stationId);
      return;
    }
    callbacks.onPatch(which === 'from' ? { routeFrom: stationId } : { routeTo: stationId });
    const trigger = Array.from(container.querySelectorAll<HTMLElement>('[data-pick]')).find(
      (el) => el.dataset.pick === which,
    );
    trigger?.focus({ preventScroll: true });
  };

  const onContainerClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;

    const recentBtn = target.closest<HTMLElement>('[data-recent-from]');
    if (recentBtn?.dataset.recentFrom && recentBtn.dataset.recentTo) {
      callbacks.onPatch({
        routeFrom: recentBtn.dataset.recentFrom,
        routeTo: recentBtn.dataset.recentTo,
      });
      return;
    }
    const quickRoute = target.closest<HTMLElement>('[data-route-quick]');
    if (quickRoute && last) {
      const sid = quickRoute.dataset.routeQuick ?? '';
      if (sid) {
        if (!last.store.routeFrom) callbacks.onPatch({ routeFrom: sid });
        else callbacks.onPatch({ routeTo: sid });
      }
      return;
    }
    const pick = target.closest<HTMLElement>('[data-pick]');
    if (pick) {
      openPicker(pick.dataset.pick === 'to' ? 'to' : 'from');
      return;
    }
    const days = target.closest<HTMLElement>('[data-pass-days]');
    if (days && last) {
      passDays = Number(days.dataset.passDays);
      render(last);
      return;
    }
    const speed = target.closest<HTMLElement>('[data-speed]');
    if (speed) {
      callbacks.onPatch({ trainSpeed: speed.dataset.speed === 'slow' ? 'slow' : 'fast' });
      return;
    }
    const coachBtn = target.closest<HTMLElement>('[data-pick-coach]');
    if (coachBtn) {
      const leg = plan?.legs[Number(coachBtn.dataset.pickCoach)];
      if (leg?.kind === 'ride') callbacks.onPickCoach?.(leg);
      return;
    }

    const stops = target.closest<HTMLElement>('[data-toggle-stops]');
    if (stops && last) {
      const i = Number(stops.dataset.toggleStops);
      if (expanded.has(i)) expanded.delete(i);
      else expanded.add(i);
      render(last);
      container.querySelector<HTMLElement>(`[data-toggle-stops="${i}"]`)?.focus({ preventScroll: true });
      return;
    }
    const action = target.closest<HTMLElement>('[data-route-action]')?.dataset.routeAction;
    if (!action || !last) return;
    if (action === 'swap') {
      callbacks.onPatch({ routeFrom: last.store.routeTo, routeTo: last.store.routeFrom });
    } else if (action === 'reverse' && last.store.lastTrip) {
      callbacks.onPatch({
        routeFrom: last.store.lastTrip.toId,
        routeTo: last.store.lastTrip.fromId,
      });
    } else if (plan) {
      if (action === 'alarm') {
        saveRecentRoute(plan.fromId, plan.toId);
        callbacks.onStartTrip(plan);
      } else if (action === 'map') {
        saveRecentRoute(plan.fromId, plan.toId);
        callbacks.onShowOnMap(plan);
      } else if (action === 'ticket') callbacks.onOpenTicket(plan);
      else if (action === 'share') {
        callbacks.onShare?.(
          `${routeShareText(stationName(plan.fromId), stationName(plan.toId), plan)} ${routeShareUrl('route', plan.fromId, plan.toId)}`,
        );
      }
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
        quick === 'me'
          ? last.meStationId
          : quick === 'home'
            ? last.store.home
            : quick === 'work'
              ? last.store.work
              : quick === 'pin'
                ? target.closest<HTMLElement>('[data-pin]')?.dataset.pin ?? null
                : null;
      if (id) choose(id);
      else callbacks.onToast?.('Not set yet');
      return;
    }
    const row = target.closest<HTMLElement>('[data-station]');
    if (row?.dataset.station) choose(row.dataset.station);
  };

  const onPickerKey = (ev: KeyboardEvent): void => {
    const target = ev.target as HTMLElement | null;
    const row = target?.closest<HTMLElement>('[data-station]');
    const rows = Array.from(listEl.querySelectorAll<HTMLElement>('[data-station]'));
    const rowAt = row ? rows.indexOf(row) : -1;
    if (ev.key === 'Escape') {
      closePicker();
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      rows[rowAt + 1]?.focus();
    } else if (ev.key === 'ArrowUp') {
      if (row) {
        ev.preventDefault();
        (rows[rowAt - 1] ?? inputEl).focus();
      }
    } else if (ev.key === 'Enter' || (ev.key === ' ' && row)) {
      const first = row ?? listEl.querySelector<HTMLElement>('[data-station]');
      if (first?.dataset.station) {
        ev.preventDefault();
        choose(first.dataset.station);
      }
    }
  };
  const onInput = (): void => renderList();

  const onArrive = (ev: Event): void => {
    const input = ev.target as HTMLInputElement | null;
    if (!input || input.dataset.arrive === undefined || !plan) return;
    arriveTouched = true;
    arriveBy = input.value;
    const out = container.querySelector('.leave-by');
    if (out) out.textContent = leaveByText(plan.totalMinutes, arriveBy, new Date());
  };

  container.addEventListener('click', onContainerClick);
  container.addEventListener('input', onArrive);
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
    openStationJump,
    closePicker,
    destroy: () => {
      destroyed = true;
      cancelLandmarks();
      container.removeEventListener('click', onContainerClick);
    unbindTabs();
      container.removeEventListener('input', onArrive);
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
