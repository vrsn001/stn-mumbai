import { isNative } from '../core/platform';
import type { AlarmStatus } from '../core/alarm';
import {
  coachCard,
  crowdBand,
  fastDecision,
  fasterWalk,
  liveShareText,
  localLabel,
  nightNote,
  suggestedCommute,
  sundayBlockNote,
  weekdayArmReady,
  type TravelDir,
} from '../core/everyday';
import { lastTrainBannerWithCountdown, lineDisplayLabel } from '../core/lastTrain';
import {
  corridorTagLabel,
  formatNoteAge,
  getCommunityCorridorReport,
  getCorridorNote,
  setCorridorNote,
  syncCommunityCorridorReports,
  type CorridorTag,
} from '../core/corridorStatus';
import { coachCount, myCoach, standTip } from '../core/coach';
import { gateLabel, myGate } from '../core/gates';
import { fmtDist, fmtWalkOrDist, hav, lumContrast } from '../core/geo';
import { t, type UiLang } from '../core/i18n';
import { nearestStations } from '../core/locate';
import type { IndexedLine, NetworkIndex } from '../core/networkIndex';
import { loadRecentRoutes } from '../core/recentRoutes';
import { planRoute, type RideLeg, type RoutePlan } from '../core/router';
import { crowdLabel, formatCrowdAge, getStationCrowd, syncStationCrowd } from '../core/stationCrowd';
import { formatClock12 } from '../core/time';
import { floodHeadline, getFloodReport, syncFloodReport } from '../core/floodRisk';
import { gnssAvailable } from '../core/gnss';
import { legDir, widgetAvailable } from '../core/homeWidget';
import { isRailTimetableLoaded, loadRailTimetable } from '../core/railTimetable';
import { runOrChill, type PaceRead } from '../core/runOrChill';
import { missedAndNext, type DepartureItem } from '../core/timetable';
import { fetchRainStatus, getCachedRainStatus, type RainStatus } from '../core/weatherAlert';
import { onlyNetwork, type AlarmMode, type StoreData } from '../core/store';
import type { TrackerState } from '../core/tracker';
import { hasMoreRideLegs, isNearStation, type ActiveTrip } from '../core/trip';
import { requestNotificationPermission } from './alarmOverlay';
import { creditHtml, esc, haptic, lineChipsHtml, morphHtml, openDialogSafe, setText, closeDialogSafe, isDialogOpen, plainLabel, shortLineName, stationPrimaryLine } from './dom';
import { msr } from './m3Icon';
import { footerArt, heroArt, TILE_ART } from './homeArt';
import { iconAlert, iconArrowRight, iconSearch, iconSwap } from './icons';


export interface WalkTimerState {
  targetName: string;
  remainingSec: number;
}

export interface HereRenderInput {
  tracker: TrackerState;
  store: StoreData;
  alarm: AlarmStatus;
  gpsError?: string | null;
  nowMs?: number;
  walkTimer?: WalkTimerState | null;
  /** The rider's position while they are off the train and GPS is sure. */
  onFoot?: { lat: number; lng: number } | null;
}

export interface HereCallbacks {
  onToggleGps: () => void;
  onRideMode?: (mode: StoreData['rideMode']) => void;
  onToggleDemo: () => void;
  onToggleEst: () => void;
  onSwitchLine: (lineId: string) => void;
  onFlipDir: () => void;
  onUseLiveGps: () => void;
  onSnapStation: (stationId: string) => void;
  onNextLeg: () => void;
  onClearAlarm: () => void;
  onQuickCommute: (target: 'home' | 'work') => void;
  onOpenSatellites?: () => void;
  onAddWidget?: () => void;
  /** Opens the Route tab with the destination picker already up. */
  onOpenRouteSearch?: () => void;
  onOpenRecentRoute?: (fromId: string, toId: string) => void;
  onPinCommute?: (stationId: string) => void;
  /** Picks the station for Home, Work or an extra saved place. */
  onSetPlace?: (place: 'home' | 'work' | 'pin') => void;
  onMissed?: () => void;
  onShare?: (text: string) => void;
  onToggleLocal?: () => void;
  onToggleWeekday?: () => void;
  onReverse?: () => void;
  onAlarmLead?: (stops: 1 | 2) => void;
  onAlarmMode?: (mode: AlarmMode) => void;
  onTestAlarm?: () => void;
  onToggleBattery?: () => void;
  onLang?: (lang: UiLang) => void;
  onStopWalkTimer?: () => void;
  /** Opens the change-of-trains screen again during the walk. */
  onOpenChange?: () => void;
  onPickCoach?: (leg: RideLeg) => void;
  onOpenCoachGuide?: (lineId: string | null) => void;
  onSelectStation: (stationId: string) => void;
  onToast?: (msg: string) => void;
}

export interface HereController {
  render: (input: HereRenderInput) => void;
  renderHere: (input: HereRenderInput) => void;
  dismissWakeWarn: () => void;
  /** Opens a sub-page, from any tab. */
  openPage: (page: HerePage) => void;
  closePages: () => void;
  isPageOpen: () => boolean;
  destroy: () => void;
}

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

function resolveNextStationId(
  tracker: TrackerState,
  line: IndexedLine | null,
): string | null {
  const r = tracker.state;
  if (!line || !r || r.state === 'off') return null;

  if (r.state === 'between') {
    if (tracker.dir > 0) return r.toId ?? null;
    if (tracker.dir < 0) return r.fromId ?? null;
    return null;
  }

  if (r.state === 'at' && r.stationId && tracker.dir !== 0) {
    const curIdx = line.stations.indexOf(r.stationId);
    if (curIdx < 0) return null;
    const nextIdx = curIdx + tracker.dir;
    return nextIdx >= 0 && nextIdx < line.stations.length
      ? line.stations[nextIdx]
      : null;
  }

  return null;
}

function formatStatusRight(
  tracker: TrackerState,
  isEst: boolean,
  nowMs: number,
): string {
  if (tracker.mode === 'demo') return 'Demo';
  if (isEst) {
    if (tracker.lastFixTime > 0) {
      const secs = Math.max(0, Math.round((nowMs - tracker.lastFixTime) / 1000));
      return `${secs}s No GPS`;
    }
    return 'No GPS';
  }
  if (tracker.mode === 'manual') return 'Manual';
  if (tracker.fix?.acc != null) return `±${Math.round(tracker.fix.acc)} m`;
  return '';
}

function formatTripHeadline(trip: ActiveTrip | null, alarm: AlarmStatus): string {
  if (!alarm.active || !alarm.targetName) return 'Off';
  if (!trip) return `Final stop · ${alarm.targetName}`;

  const rideIndices = trip.plan.legs
    .map((leg, i) => (leg.kind === 'ride' ? i : -1))
    .filter((i) => i >= 0);
  const totalRides = rideIndices.length;
  const curPos = rideIndices.indexOf(trip.activeLegIndex) + 1;

  if (totalRides > 1 && curPos > 0) {
    return alarm.kind === 'interchange'
      ? `Leg ${curPos} of ${totalRides} · Change at ${alarm.targetName}`
      : `Leg ${curPos} of ${totalRides} · Final stop · ${alarm.targetName}`;
  }

  return alarm.kind === 'interchange'
    ? `Change at ${alarm.targetName}`
    : `Final stop · ${alarm.targetName}`;
}

/** Train position along the strip in station units: 2.5 is halfway from the third stop to the fourth. */
/** The screen warning only matters when an alarm could be missed. */
function alarmIsSet(input: { alarm: AlarmStatus } | null): boolean {
  return Boolean(input?.alarm.active);
}

/** Until the train has moved, take the direction from the trip leg being ridden. */
function withTripDirection(input: HereRenderInput, line: IndexedLine | null): HereRenderInput {
  const { tracker, store } = input;
  const leg = store.activeTrip?.plan.legs[store.activeTrip.activeLegIndex];
  if (tracker.dir !== 0 || !line || !leg || leg.kind !== 'ride' || leg.lineId !== line.id || tracker.t === null) return input;
  const start = line.stations.indexOf(leg.fromId);
  const end = line.stations.indexOf(leg.toId);
  if (start < 0 || end < 0 || start === end) return input;
  const dir = end > start ? 1 : -1;
  // Already at or past the last stop: the trip says nothing about where the train goes now.
  if ((line.cumDist[end] - tracker.t) * dir <= 0) return input;
  return { ...input, tracker: { ...tracker, dir } };
}

function stripPosition(tracker: TrackerState, line: IndexedLine): number | null {
  const r = tracker.state;
  if (!r || r.state === 'off') return null;
  const atStop = r.state === 'at' && r.stationId ? line.stations.indexOf(r.stationId) : -1;
  const at = tracker.t;
  if (at == null || !Number.isFinite(at)) return atStop >= 0 ? atStop : null;
  const last = line.cumDist.length - 1;
  if (at <= line.cumDist[0]) return 0;
  for (let i = 0; i < last; i++) {
    const from = line.cumDist[i];
    const to = line.cumDist[i + 1];
    if (at <= to) {
      const u = to > from ? (at - from) / (to - from) : 0;
      // Lingers at each stop and hurries in between, so the train never half-covers a stop's dot.
      return i + u ** 3 / (u ** 3 + (1 - u) ** 3);
    }
  }
  return last;
}

/** Closer end of the current segment, for when the travel direction is unknown. */
function closestSegmentEnd(r: NonNullable<TrackerState['state']>): string | null {
  const nearest = r.nearby.find((n) => n.stationId === r.fromId || n.stationId === r.toId);
  return nearest?.stationId ?? r.toId ?? r.fromId ?? null;
}

/** Station named in the hero card: current, next, or nearest when off the network. */
function heroStationId({ tracker }: HereRenderInput, line: IndexedLine | null): string | null {
  const r = tracker.state;
  if (!r) return null;
  if (r.state === 'at') return r.stationId ?? null;
  if (r.state === 'off') return r.nearby[0]?.stationId ?? null;
  return resolveNextStationId(tracker, line) ?? closestSegmentEnd(r);
}

export type HerePage = 'nearby' | 'tips' | 'tools' | 'help';

const pageLink = (page: HerePage, badge?: 'LIVE' | 'NEW'): string =>
  `<button type="button" class="page-link page-link-${page}${badge ? ' has-badge' : ''}" data-open-page="${page}">
    ${badge ? `<span class="tile-badge tile-badge-${badge.toLowerCase()}">${badge}</span>` : ''}
    <span class="page-link-copy"><span class="page-link-title" data-page-title="${page}"></span><span class="page-link-sub" data-page-sub="${page}"></span></span>
    ${TILE_ART[page]}
  </button>`;

/** Nearby has nothing to list until it knows where the rider is, so it offers the ways to find out. */
const nearbyEmpty = (finding: boolean): string =>
  finding
    ? `<div class="nb-empty" data-key="finding"><span class="nb-empty-ic">${msr('my_location')}</span><h3>Finding you</h3><p>Usually takes a few seconds. Longer indoors or underground.</p></div>`
    : `<div class="nb-empty" data-key="idle"><span class="nb-empty-ic">${msr('location_on')}</span><h3>See the stations around you</h3><p>Your location stays on this phone.</p>
        <button type="button" class="inv" data-action="nearby-gps">Start GPS</button>
        <button type="button" data-action="nearby-demo">Try a demo ride</button></div>`;

/** A pill's name and what it does. */
const actCopy = (title: string, sub: string): string =>
  `<span class="act-t">${title}</span><span class="act-s">${sub}</span>`;

const setActTitle = (btn: HTMLElement, text: string, sub?: string): void => {
  setText(btn.querySelector('.act-t') ?? btn, text);
  const subEl = sub === undefined ? null : btn.querySelector('.act-s');
  if (subEl && sub !== undefined) setText(subEl, sub);
};

const helpCard = (tel: string, name: string, forWhat: string): string =>
  `<a class="help-card" href="tel:${tel.replace(/\D/g, '')}"><strong>${name}</strong><span>${forWhat}</span></a>`;

/** Full-screen sub-page. A native dialog, so Esc and the Android back gesture close it. */
const subpage = (page: HerePage, body: string): string =>
  `<dialog class="subpage" data-page="${page}" aria-labelledby="page-${page}">
    <div class="subpage-card">
      <div class="subpage-hd">
        <button type="button" class="subpage-back" data-action="close-page" aria-label="Back">${msr('arrow_back')}</button>
        <h2 id="page-${page}" data-page-title="${page}"></h2>
      </div>
      <div class="subpage-body">${body}</div>
    </div>
  </dialog>`;

/**
 * Mounts the live `Here` rider view with status bar, corridor override, station strip,
 * WakeLock monitor, trip alarm bar, commute quick-launch, and top-6 nearby stations.
 */
export function mountHere(
  container: HTMLElement,
  idx: NetworkIndex,
  callbacks: HereCallbacks,
): HereController {
  container.innerHTML = `
    <div class="home-hero">
      <p class="hero-hello"></p>
      <h1 class="hero-line"></h1>
      ${heroArt}
    </div>
    <div class="home-sheet">
      <button type="button" class="where-to-pill" data-action="open-route" aria-label="Where are you going? Search for a destination station">
        <span class="where-to-ic" aria-hidden="true">${iconSearch(18)}</span>
        <span class="where-to-copy">
          <span class="where-to-title">Where are you going?</span>
          <span class="where-to-sub">Search a station · fastest route</span>
        </span>
        <span class="where-to-arrow" aria-hidden="true">${iconArrowRight(18)}</span>
      </button>
      <div class="rain-pill" hidden role="status" aria-live="polite"><span class="rain-dot" aria-hidden="true"></span><span class="rain-text"></span></div>
      <button type="button" class="rain-pill flood-pill" data-open-page="tips" hidden><span class="rain-dot" aria-hidden="true"></span><span class="flood-text"></span></button>
      <div class="home-recents" hidden aria-label="Recent trips"></div>
    <div class="first-hint" hidden>
      <span>New here? Tap <strong>Where are you going?</strong> to plan A → B, or <strong>Start GPS</strong> for live tracking.</span>
      <button type="button" class="first-hint-close" data-action="dismiss-hint" aria-label="Dismiss tip">×</button>
    </div>
    <section class="trips" aria-labelledby="tripsTitle">
      <h2 id="tripsTitle">Your trips</h2>
      <div class="trip-list"></div>
      <div class="commute-bar" hidden></div>
    </section>
    <div class="live-card">
      <div class="status">
        <span class="status-label">No position yet</span>
        <span class="status-acc"></span>
      </div>
      <div class="night-banner here-night" role="status" hidden></div>
      <div class="hero">
        <div class="lab hero-pre">Standby</div>
        <div class="hero-title">
          <div class="big hero-name">Start tracking</div>
          <span class="leg-crowd hero-crowd" hidden></span>
        </div>
        <div class="hero-local local-name"></div>
        <div class="lines hero-lines"></div>
        <div class="hero-snap"></div>
        <div class="corridor-bar" hidden></div>
      </div>
      <div class="cells" hidden>
        <div><div class="lab">Next</div><div class="val cell-next">—</div></div>
        <div><div class="lab cell-dist-lab">Distance</div><div class="val cell-dist">—</div></div>
        <div><div class="lab">Speed</div><div class="val cell-spd">—</div></div>
      </div>
    </div>
    <div class="acts">
      <button type="button" class="inv" data-action="toggle-gps">Start GPS</button>
    </div>
    <div class="walk-timer-bar" hidden role="status" aria-live="polite">
      <div class="walk-timer-main">
        <span class="lab walk-timer-label">Transfer walk</span>
        <span class="walk-timer-time">0:00</span>
      </div>
      <div class="walk-timer-acts">
        <button type="button" class="inv" data-action="open-change">Show guide</button>
        <button type="button" data-action="walk-stop">Dismiss</button>
      </div>
    </div>
    <div class="alarm">
      <div class="t">
        <div class="lab alarm-kind-lab">Stop alarm</div>
        <div class="big alarm-title">Off</div>
        <div class="lab alarm-msg">Pick a station or plan a route: it buzzes one stop before.</div>
      </div>
      <div class="alarm-acts"></div>
      <button type="button" class="spot-btn" data-action="pick-coach" hidden></button>
      <div class="trip-progress" hidden aria-label="Trip progress"></div>
    </div>
    <p class="ride-cue"></p>
    <button type="button" class="closer-mode-pill" data-action="switch-closer-mode" hidden></button>
    <div class="strip-lab lab" hidden>Tap your stop to set an alarm</div>
    <div class="strip" style="display:none"></div>
    <div class="here-lower">
      <div class="here-main">
        <div class="wakelock-warn" role="alert">
          ${iconAlert(16)}
          <span>Keep STN. open with the screen on, or the alarm may not ring.</span>
        </div>
        <div class="coach-bar-card" hidden aria-label="Coach position guide"></div>
      </div>
      <nav class="page-links" aria-label="More pages">
        ${pageLink('nearby', 'LIVE')}
        ${pageLink('tips', 'NEW')}
        ${pageLink('tools')}
        ${pageLink('help')}
      </nav>
      <footer class="app-credit home-foot">${footerArt}<p class="foot-tagline">Made for Mumbai.</p><div class="foot-meta">${creditHtml}</div></footer>
    </div>
    </div>
    ${subpage('nearby', `
        <div class="sec"><span class="lab" id="nbFrom"></span></div>
        <div class="nb-split" id="nbSplit" hidden></div>
        <div class="rows" id="nearby">${nearbyEmpty(false)}</div>
    `)}
    ${subpage('tips', '<div class="day-board"></div>')}
    ${subpage('tools', `
          <div class="more-acts">
            <button type="button" data-action="toggle-wake" aria-pressed="false">${actCopy('Screen on', 'Keeps the display awake')}</button>
            <button type="button" data-action="act-third">${actCopy('Demo ride', 'Try it without a train')}</button>
            <button type="button" data-action="test-alarm">${actCopy('Test alarm', 'Hear the stop alert')}</button>
            <button type="button" data-action="toggle-battery" aria-pressed="false">${actCopy('Battery saver', 'Checks GPS less often')}</button>
            ${gnssAvailable ? `<button type="button" data-action="satellites">${actCopy('Satellites', 'GPS and NavIC signal')}</button>` : ''}
            ${widgetAvailable ? `<button type="button" data-action="add-widget">${actCopy('Home widget', 'Next train at a glance')}</button>` : ''}
          </div>
          <div class="alarm-prefs" role="group" aria-label="Alarm and language settings">
            <div class="alarm-pref-row">
              <span class="lab">Warn</span>
              <button type="button" data-alarm-lead="1" aria-pressed="true">1 stop</button>
              <button type="button" data-alarm-lead="2" aria-pressed="false">2 stops</button>
            </div>
            <div class="alarm-pref-row">
              <span class="lab">Alert</span>
              <button type="button" data-alarm-mode="loud" aria-pressed="true">Loud</button>
              <button type="button" data-alarm-mode="chime" aria-pressed="false">Chime</button>
              <button type="button" data-alarm-mode="vibrate" aria-pressed="false">Vibrate</button>
            </div>
            <div class="alarm-pref-row">
              <span class="lab">Lang</span>
              <button type="button" data-lang="en" aria-pressed="true">EN</button>
              <button type="button" data-lang="mr" aria-pressed="false">मराठी</button>
              <button type="button" data-lang="hi" aria-pressed="false">हिंदी</button>
            </div>
          </div>
    `)}
    ${subpage('help', `
      <div class="help-grid">
        ${helpCard('112', '112', 'Emergency: police, fire, medical')}
        ${helpCard('108', '108', 'Ambulance')}
        ${helpCard('139', '139', 'Railway help and security')}
        ${helpCard('1512', '1512', 'Railway police (GRP)')}
        ${helpCard('103', '103', 'Women: Mumbai, Thane, Navi Mumbai')}
        ${helpCard('1090', '1090', 'Senior citizens: Mumbai Police')}
      </div>
      <h3 class="help-sub">Metro helplines</h3>
      <div class="help-grid">
        ${helpCard('02230310900', 'Line 1', '022-30310900')}
        ${helpCard('18008890505', 'Lines 2A, 7', '1800-889-0505')}
        ${helpCard('1800220220', 'Aqua Line 3', '1800-220-220')}
        ${helpCard('18008890808', 'Women, seniors', 'Lines 2A, 7: 1800-889-0808')}
      </div>
      <div class="help-acts">
        <button type="button" class="help-sos" data-action="share-live">Copy SOS location</button>
      </div>
      <p class="help-note">STN. Mumbai is 100% free, offline-first, ad-free, and needs no account or login. Your GPS position is used on this phone only.</p>
    `)}
  `;

  const statusEl = container.querySelector<HTMLElement>('.status')!;
  const statusLabelEl = container.querySelector<HTMLElement>('.status-label')!;
  const statusAccEl = container.querySelector<HTMLElement>('.status-acc')!;
  const corridorEl = container.querySelector<HTMLElement>('.corridor-bar')!;
  const heroPreEl = container.querySelector<HTMLElement>('.hero-pre')!;
  const heroNameEl = container.querySelector<HTMLElement>('.hero-name')!;
  const heroCrowdEl = container.querySelector<HTMLElement>('.hero-crowd')!;
  const nightEl = container.querySelector<HTMLElement>('.here-night')!;
  const heroLocalEl = container.querySelector<HTMLElement>('.hero-local')!;
  const dayEl = container.querySelector<HTMLElement>('.day-board')!;
  const heroLinesEl = container.querySelector<HTMLElement>('.hero-lines')!;
  const heroSnapEl = container.querySelector<HTMLElement>('.hero-snap')!;
  const rideCueEl = container.querySelector<HTMLElement>('.ride-cue')!;
  const closerModeBtn = container.querySelector<HTMLButtonElement>('[data-action="switch-closer-mode"]')!;
  const stripLabEl = container.querySelector<HTMLElement>('.strip-lab')!;
  const moreActsEl = container.querySelector<HTMLElement>('.more-acts')!;
  const firstHintEl = container.querySelector<HTMLElement>('.first-hint')!;
  const actsEl = container.querySelector<HTMLElement>('.acts')!;
  const liveCardEl = container.querySelector<HTMLElement>('.live-card')!;
  const cellsEl = container.querySelector<HTMLElement>('.cells')!;
  const cellNextEl = container.querySelector<HTMLElement>('.cell-next')!;
  const cellDistLabEl = container.querySelector<HTMLElement>('.cell-dist-lab')!;
  const cellDistEl = container.querySelector<HTMLElement>('.cell-dist')!;
  const cellSpdEl = container.querySelector<HTMLElement>('.cell-spd')!;
  const stripEl = container.querySelector<HTMLElement>('.strip')!;
  const gpsBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-gps"]')!;
  const wakeBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-wake"]')!;
  const thirdBtn = container.querySelector<HTMLButtonElement>('[data-action="act-third"]')!;
  const wakeWarnEl = container.querySelector<HTMLElement>('.wakelock-warn')!;
  const walkTimerEl = container.querySelector<HTMLElement>('.walk-timer-bar')!;
  const walkTimerLabelEl = container.querySelector<HTMLElement>('.walk-timer-label')!;
  const walkTimerTimeEl = container.querySelector<HTMLElement>('.walk-timer-time')!;
  const alarmEl = container.querySelector<HTMLElement>('.alarm')!;
  const alarmKindLabEl = container.querySelector<HTMLElement>('.alarm-kind-lab')!;
  const alarmTitleEl = container.querySelector<HTMLElement>('.alarm-title')!;
  const alarmMsgEl = container.querySelector<HTMLElement>('.alarm-msg')!;
  const alarmActsEl = container.querySelector<HTMLElement>('.alarm-acts')!;
  const spotBtn = container.querySelector<HTMLButtonElement>('[data-action="pick-coach"]')!;
  const tripProgressEl = container.querySelector<HTMLElement>('.trip-progress')!;
  const coachCardEl = container.querySelector<HTMLElement>('.coach-bar-card')!;
  const homeHeroEl = container.querySelector<HTMLElement>('.home-hero')!;
  const rainPillEl = container.querySelector<HTMLElement>('.rain-pill')!;
  const rainTextEl = rainPillEl.querySelector<HTMLElement>('.rain-text')!;
  const heroHelloEl = container.querySelector<HTMLElement>('.hero-hello')!;
  const heroLineEl = container.querySelector<HTMLElement>('.hero-line')!;
  const tripsEl = container.querySelector<HTMLElement>('.trips')!;
  const tripListEl = container.querySelector<HTMLElement>('.trip-list')!;
  const lowerEl = container.querySelector<HTMLElement>('.here-lower')!;
  const batteryBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-battery"]')!;
  const testAlarmBtn = container.querySelector<HTMLButtonElement>('[data-action="test-alarm"]')!;
  const commuteEl = container.querySelector<HTMLElement>('.commute-bar')!;
  const nbFromEl = container.querySelector<HTMLElement>('#nbFrom')!;
  const nbSplitEl = container.querySelector<HTMLElement>('#nbSplit')!;
  const nearbyEl = container.querySelector<HTMLElement>('#nearby')!;

  let lastInput: HereRenderInput | null = null;
  let lastHeroKey = '';
  let tripsBelow = false;
  /** Planning is the slow part of a render, so each saved trip is planned again only when it changes. */
  const tripPlans = new Map<string, RoutePlan | null>();
  const savedTripPlan = (from: string, dest: string, store: StoreData): RoutePlan | null => {
    const opts = {
      trainSpeed: store.trainSpeed,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
      rideMode: onlyNetwork(store),
    };
    const key = JSON.stringify([from, dest, opts]);
    const known = tripPlans.get(key);
    if (known !== undefined) return known;
    if (tripPlans.size > 20) tripPlans.clear();
    const plan = planRoute(idx, from, dest, opts);
    tripPlans.set(key, plan);
    return plan;
  };
  let lastCrowdSig = '';
  let lastRainSyncAt = 0;
  const floodPillEl = container.querySelector<HTMLElement>('.flood-pill')!;
  const floodTextEl = floodPillEl.querySelector<HTMLElement>('.flood-text')!;
  const applyFlood = (nowMs: number): void => {
    const head = floodHeadline(getFloodReport(nowMs));
    floodPillEl.hidden = !head;
    if (!head) return;
    floodPillEl.classList.toggle('is-heavy', head.level === 'high');
    setText(floodTextEl, head.text);
  };

  /** Departures change by the minute, positions by the second, so keep the last answer for a minute. */
  const boardCache = new Map<string, DepartureItem[]>();
  let boardMinute = 0;
  const paceFor = (leg: RideLeg, at: { lat: number; lng: number }, nowMs: number): PaceRead | null => {
    const from = idx.stationMap.get(leg.fromId);
    if (!from) return null;
    if (idx.lineMap.get(leg.lineId)?.kind === 'rail' && !isRailTimetableLoaded()) void loadRailTimetable();
    const minute = Math.floor(nowMs / 60_000);
    if (minute !== boardMinute) boardCache.clear();
    boardMinute = minute;
    const key = `${leg.fromId}|${leg.lineId}|${leg.toId}|${isRailTimetableLoaded()}`;
    let board = boardCache.get(key);
    if (!board) {
      const res = missedAndNext(idx, leg.fromId, leg.lineId, legDir(idx, leg), nowMs);
      board = res.status === 'live' ? res.upcoming.filter((d) => leg.service !== 'fast' || d.service === 'fast') : [];
      boardCache.set(key, board);
    }
    return runOrChill(hav(at.lat, at.lng, from.lat, from.lng), board, nowMs);
  };
  let destroyed = false;
  const applyRain = (rain: RainStatus | null): void => {
    if (!rain || rain.level === 'none') {
      rainPillEl.hidden = true;
      return;
    }
    rainPillEl.hidden = false;
    rainPillEl.classList.toggle('is-heavy', rain.level === 'heavy');
    setText(rainTextEl, `${rain.label} · ${rain.hint}`);
  };
  let coachFilter: 'all' | 'ladies' | 'senior' | 'divyang' = 'all';
  let lastNearbyKey = '';
  const replay = (el: HTMLElement, cls: string): void => {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  };
  let stripLineId: string | null = null;
  let lastTrainMove = 0;
  let lastScrolledStationId: string | null = null;
  let userWantsWakeLock = false;
  let wakeSentinel: WakeLockSentinelLike | null = null;
  let wakeWarnVisible = false;
  let manualReleasing = false;

  const syncWakeUi = (): void => {
    const active = Boolean(wakeSentinel && !wakeSentinel.released);
    setActTitle(wakeBtn, active ? 'Screen kept on' : 'Screen on');
    wakeBtn.classList.toggle('inv', active);
    wakeBtn.setAttribute('aria-pressed', String(active));
    // The Android app rings with the screen off, so there is nothing to warn about.
    wakeWarnEl.classList.toggle('on', wakeWarnVisible && !isNative);
  };

  const attachSentinelListener = (sentinel: WakeLockSentinelLike): void => {
    const onRelease = () => {
      if (sentinel.removeEventListener) {
        sentinel.removeEventListener('release', onRelease);
      }
      if (wakeSentinel === sentinel) {
        wakeSentinel = null;
      }
      if (!manualReleasing && (alarmIsSet(lastInput) || userWantsWakeLock)) {
        wakeWarnVisible = true;
      }
      manualReleasing = false;
      syncWakeUi();
    };
    sentinel.addEventListener('release', onRelease);
  };

  /** `quiet` leaves other messages on screen. The warning card still says when it failed. */
  const requestWakeLock = async (quiet = false): Promise<void> => {
    const nav = typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorWithWakeLock) : null;
    if (!nav?.wakeLock || typeof nav.wakeLock.request !== 'function') {
      userWantsWakeLock = false;
      callbacks.onToast?.('Screen WakeLock is not supported in this browser');
      syncWakeUi();
      return;
    }

    try {
      const sentinel = await nav.wakeLock.request('screen');
      wakeSentinel = sentinel;
      wakeWarnVisible = false;
      attachSentinelListener(sentinel);
    } catch {
      if (quiet || alarmIsSet(lastInput)) {
        wakeWarnVisible = true;
      }
      if (!quiet) callbacks.onToast?.('Could not keep screen awake');
    }
    syncWakeUi();
  };

  const releaseWakeLock = async (): Promise<void> => {
    userWantsWakeLock = false;
    wakeWarnVisible = false;
    if (wakeSentinel) {
      manualReleasing = true;
      try {
        await wakeSentinel.release();
      } catch {
        // Ignore release errors.
      } finally {
        wakeSentinel = null;
        manualReleasing = false;
      }
    }
    syncWakeUi();
  };

  const onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      if (userWantsWakeLock || alarmIsSet(lastInput)) {
        wakeWarnVisible = true;
        syncWakeUi();
      }
      return;
    }

    if (document.visibilityState === 'visible' && userWantsWakeLock && !wakeSentinel) {
      void requestWakeLock();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const renderCorridorBar = (tracker: TrackerState, line: IndexedLine | null): void => {
    const ambiguousId = tracker.state?.ambiguousLine ?? null;
    const isManual = tracker.mode === 'manual';

    if (!ambiguousId && !isManual) {
      corridorEl.hidden = true;
      morphHtml(corridorEl, '');
      return;
    }

    const parts: string[] = [];

    if (ambiguousId) {
      const altLine = idx.lineMap.get(ambiguousId);
      const code = altLine?.code ?? ambiguousId;
      parts.push(
        `<button type="button" data-switch-line="${esc(ambiguousId)}" title="Switch to ${esc(altLine?.name ?? ambiguousId)}">On ${esc(code)} instead?</button>`,
      );
    }

    if (line) {
      let dirLabel = 'Reverse direction';
      if (tracker.dir !== 0) {
        const termId =
          tracker.dir > 0 ? line.stations[line.stations.length - 1] : line.stations[0];
        const termName = idx.stationMap.get(termId)?.name ?? '';
        if (termName) {
          dirLabel = `Towards ${termName}`;
        }
      }
      parts.push(
        `<button type="button" data-action="flip-dir" title="Reverse travel direction">${iconSwap(14)}<span>${esc(dirLabel)}</span></button>`,
      );
    }

    if (isManual) {
      parts.push('<button type="button" data-action="use-live-gps">Use live GPS</button>');
    }

    morphHtml(corridorEl, parts.join(''));
    corridorEl.hidden = false;
  };

  /** Extra saved stations. Home and Work have their own cards. */
  const renderCommuteBar = (store: StoreData): void => {
    if (store.pins.length === 0) {
      commuteEl.hidden = true;
      morphHtml(commuteEl, '');
      return;
    }

    const buttons: string[] = [];
    for (const pin of store.pins) {
      const pinSt = idx.stationMap.get(pin.stationId);
      if (!pinSt) continue;
      buttons.push(
        `<button type="button" data-commute="pin" data-pin="${esc(pin.stationId)}"><span>${esc(pin.label)}${pin.label === pinSt.name ? '' : `: ${esc(pinSt.name)}`}</span>${iconArrowRight(16)}</button>`,
      );
    }

    morphHtml(commuteEl, buttons.join(''));
    commuteEl.hidden = false;
  };

  const nearbyDlg = container.querySelector<HTMLDialogElement>('dialog[data-page="nearby"]');
  const tipsDlg = container.querySelector<HTMLDialogElement>('dialog[data-page="tips"]');

  const renderNearby = (
    input: HereRenderInput,
    isEst: boolean,
  ): void => {
    if (!nearbyDlg || (!nearbyDlg.open && !nearbyDlg.classList.contains('on'))) return;
    const r = input.tracker.state;
    if (!r || r.nearby.length === 0) {
      setText(nbFromEl, '');
      nbSplitEl.hidden = true;
      morphHtml(nbSplitEl, '');
      morphHtml(nearbyEl, nearbyEmpty(input.tracker.gpsActive && !input.gpsError));
      return;
    }

    setText(nbFromEl, isEst
      ? 'From estimated position'
      : input.tracker.mode === 'manual'
        ? 'From manual pin'
        : 'From GPS');

    const opts = {
      includeUpcoming: input.store.includeUpcoming,
      includeSuspended: input.store.includeSuspended,
    };

    const coord = input.tracker.estCoord ?? input.tracker.fix;
    if (coord) {
      const localNearest = nearestStations(idx, coord.lat, coord.lng, 1, {
        ...opts,
        rideMode: 'local',
      })[0];
      const metroNearest = nearestStations(idx, coord.lat, coord.lng, 1, {
        ...opts,
        rideMode: 'metro',
      })[0];
      const cards: string[] = [];
      const pushNbCard = (label: string, item: { stationId: string; distM: number } | undefined): void => {
        if (!item) return;
        const st = idx.stationMap.get(item.stationId);
        if (!st) return;
        cards.push(`<button type="button" class="nb-card" data-s="${esc(item.stationId)}">
          <span class="nb-card-lab">${esc(label)}</span>
          <span class="nb-card-name">${esc(st.name)}</span>
          <span class="nb-card-meta">${esc(fmtWalkOrDist(item.distM, 'min'))}</span>
        </button>`);
      };
      if (input.store.networks === 'both') {
        pushNbCard('Local', localNearest);
        pushNbCard('Metro', metroNearest);
      }
      if (cards.length > 0) {
        morphHtml(nbSplitEl, cards.join(''));
        nbSplitEl.hidden = false;
      } else {
        nbSplitEl.hidden = true;
        morphHtml(nbSplitEl, '');
      }
    } else {
      nbSplitEl.hidden = true;
      morphHtml(nbSplitEl, '');
    }

    const nearbyKey = r.nearby
      .slice(0, 6)
      .map((n) => n.stationId)
      .join(',');
    // Rows slide in when the list first appears; later changes of order just update in place.
    const nearbyAppears = nearbyKey !== '' && lastNearbyKey === '';
    lastNearbyKey = nearbyKey;
    nearbyEl.classList.remove('here-enter');

    morphHtml(nearbyEl, r.nearby
      .slice(0, 6)
      .map((item) => {
        const st = idx.stationMap.get(item.stationId);
        if (!st) return '';
        const primary = stationPrimaryLine(idx, item.stationId, input.tracker.line, opts);
        const barColor = primary?.color ?? 'var(--ink)';
        return `<button type="button" class="row" data-s="${esc(item.stationId)}">
          <span class="bar" style="background:${esc(barColor)}"></span>
          <span class="n">${esc(st.name)}</span>
          <span>${lineChipsHtml(idx, item.stationId, 3)}</span>
          <span class="d">${esc(fmtWalkOrDist(item.distM, 'min'))}</span>
        </button>`;
      })
      .join(''));
    if (nearbyAppears) replay(nearbyEl, 'here-enter');
  };

  const renderStrip = (
    tracker: TrackerState,
    line: IndexedLine | null,
    hasActiveLinePos: boolean,
    curStationId: string | null,
    destId: string | null,
  ): void => {
    if (!line || !hasActiveLinePos) {
      stripEl.style.display = 'none';
      stripEl.innerHTML = '';
      stripLineId = null;
      lastScrolledStationId = null;
      return;
    }

    stripEl.style.display = '';
    // Rebuild only when the line changes, so the train marker can glide between renders.
    if (stripLineId !== line.id) {
      stripLineId = line.id;
      stripEl.innerHTML =
        line.stations
          .map((sid) => {
            const name = idx.stationMap.get(sid)?.name ?? sid;
            return `<button type="button" class="s" data-s="${esc(sid)}"><i></i>${esc(name)}</button>`;
          })
          .join('') + `<span class="strip-train" aria-hidden="true">${msr('train')}</span>`;
    }
    const at = stripPosition(tracker, line);
    stripEl.querySelectorAll<HTMLElement>('.s').forEach((el, i) => {
      const sid = line.stations[i];
      el.classList.toggle('me', sid === curStationId);
      el.classList.toggle('dest', sid === destId);
      el.classList.toggle('passed', at !== null && tracker.dir !== 0 && sid !== curStationId && (i - at) * tracker.dir < 0);
    });
    const trainEl = stripEl.querySelector<HTMLElement>('.strip-train')!;
    trainEl.hidden = at === null;
    if (at !== null && at.toFixed(3) !== trainEl.style.getPropertyValue('--at')) {
      // Glide for as long as positions usually take to arrive, so one move runs into the next.
      const now = performance.now();
      const gap = Math.max(400, Math.min(5200, now - lastTrainMove));
      lastTrainMove = now;
      trainEl.style.setProperty('--glide', `${Math.round(gap)}ms`);
      trainEl.style.setProperty('--at', at.toFixed(3));
    }

    if (curStationId && curStationId !== lastScrolledStationId) {
      lastScrolledStationId = curStationId;
      const meEl = stripEl.querySelector<HTMLElement>('.me');
      if (meEl && typeof stripEl.scrollTo === 'function') {
        try {
          const halfItem = (meEl.offsetWidth || 84) / 2;
          stripEl.scrollTo({
            left: Math.max(0, meEl.offsetLeft - stripEl.clientWidth / 2 + halfItem),
            behavior: 'smooth',
          });
        } catch {
          // Ignore unimplemented scrollTo in restricted DOM environments.
        }
      }
    }
  };

  const renderDayBoard = (input: HereRenderInput, line: IndexedLine | null): void => {
    if (!tipsDlg || (!tipsDlg.open && !tipsDlg.classList.contains('on'))) return;
    const { tracker, store } = input;
    const now = new Date(input.nowMs ?? Date.now());
    const r = tracker.state;
    const notes: string[] = [];
    // Mega blocks close suburban lines, not the Metro.
    const sunday = store.rideMode === 'metro' ? null : sundayBlockNote(now);
    if (sunday) {
      notes.push(`<div class="day-note"><span class="lab">Sunday block</span>${esc(sunday)}</div>`);
    }
    const night = nightNote(now, line?.id ?? null, store.rideMode);
    if (night) {
      notes.push(`<div class="day-note"><span class="lab">Last train · estimated</span>${esc(night)}</div>`);
    }

    const dir = (tracker.dir === 0 ? 0 : tracker.dir > 0 ? 1 : -1) as TravelDir;
    if (line && r && r.state !== 'off') {
      const crowd = crowdBand(now, line.id, dir, line.kind);
      notes.push(`<div class="day-note"><span class="lab">${esc(plainLabel(crowd.band))}</span>${esc(crowd.detail)}</div>`);
      if (dir !== 0) {
        const cityEnd = idx.stationMap.get(line.stations[0])?.name ?? 'the city end';
        const coach = coachCard(line, dir, cityEnd);
        notes.push(
          `<div class="day-note"><span class="lab">${esc(plainLabel(coach.title))}</span>${coach.lines.map((lineText) => esc(lineText)).join(' ')}</div>`,
        );
      }
    }

    const destId = store.activeTrip?.plan.toId ?? store.singleDest ?? store.routeTo ?? store.work;
    const originId =
      r && r.state === 'at'
        ? (r.stationId ?? null)
        : r && r.state === 'between'
          ? (resolveNextStationId(tracker, line) ?? closestSegmentEnd(r))
          : null;

    if (originId && destId && originId !== destId) {
      const decision = fastDecision(idx, originId, destId, now, {
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
      });
      if (decision) {
        notes.push(
          `<div class="day-note"><span class="lab">${esc(plainLabel(decision.verdict))}</span>${esc(decision.detail)}</div>`,
        );
      }
      const shortcut = fasterWalk(idx, originId, destId, r?.nearby ?? [], {
        trainSpeed: store.trainSpeed,
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
      });
      if (shortcut) {
        const name = idx.stationMap.get(shortcut.stationId)?.name ?? shortcut.stationId;
        notes.push(
          `<div class="day-note"><span class="lab">Walk to a faster line</span>Walk ${shortcut.walkMin} min to ${esc(name)} and save about ${shortcut.saveMin} min.</div>`,
        );
      }
    }

    const atHome = Boolean(store.home && originId === store.home);
    if (weekdayArmReady(now, atHome, store.weekdayArm) && store.work) {
      notes.push('<div class="day-note"><span class="lab">Weekday</span>You are at home. Arm the work trip.</div>');
    }

    const flood = getFloodReport(now.getTime());
    if (flood) {
      const rows = flood.readings
        .map((f) => {
          const say = f.level === 'high' ? 'High risk' : f.level === 'watch' ? 'Risk' : f.past3hMm > 0 ? 'Wet, low risk' : 'Dry';
          return `<li data-level="${f.level}"><span>${esc(f.spot.name)}</span><b>${say}</b></li>`;
        })
        .join('');
      notes.push(
        `<div class="day-note flood-note"><span class="lab">Waterlogging watch</span><ul>${rows}</ul><small>Our estimate from the last 3 hours of rain and the next 3. Not an official alert.</small></div>`,
      );
    }

    const acts: string[] = [];
    if (r && r.state !== 'off' && dir !== 0) {
      acts.push('<button type="button" data-action="missed">I passed this stop</button>');
      acts.push('<button type="button" data-action="share-live">Share where I am</button>');
      acts.push('<button type="button" data-action="share-wa">WhatsApp ETA</button>');
    }
    if (line) {
      const nowMs = input.nowMs ?? Date.now();
      const note = getCorridorNote(line.id, nowMs);
      const community = getCommunityCorridorReport(line.id, nowMs);
      void syncCommunityCorridorReports(nowMs);
      const tagBtn = (tag: CorridorTag) =>
        `<button type="button" class="corridor-tag${note?.tag === tag ? ' on' : ''}" data-corridor-tag="${tag}" data-corridor-line="${esc(line.id)}" aria-pressed="${note?.tag === tag}">${corridorTagLabel(tag)}</button>`;
      const metaParts: string[] = [];
      if (note) metaParts.push(`Your note · ${formatNoteAge(note.updatedAt, nowMs)}`);
      if (community) {
        metaParts.push(
          `Community: ${corridorTagLabel(community.tag)} (${community.count} ${community.count === 1 ? 'report' : 'reports'})`,
        );
      }
      const meta =
        metaParts.length > 0 ? metaParts.join(' · ') : 'Tag live status (shared anonymously for 45m)';
      notes.push(
        `<div class="day-note corridor-note"><span class="lab">Line status</span><div class="corridor-tags">${tagBtn('smooth')}${tagBtn('delayed')}${tagBtn('block')}</div><span class="corridor-meta">${esc(meta)}</span></div>`,
      );
    }
    if (line && corridorEl.hidden) {
      acts.push('<button type="button" data-action="flip-dir">Wrong direction</button>');
    }
    if (store.lastTrip) {
      acts.push('<button type="button" data-action="reverse-last">Reverse last trip</button>');
    }
    if (weekdayArmReady(now, atHome, store.weekdayArm)) {
      acts.push('<button type="button" data-commute="work">Arm work trip</button>');
    }
    acts.push(
      `<button type="button" data-action="toggle-local" class="${store.showLocalNames ? 'on' : ''}" aria-pressed="${store.showLocalNames}">${actCopy(store.showLocalNames ? 'Local names on' : 'Local names', 'मराठी and हिंदी')}</button>`,
    );
    acts.push(
      `<button type="button" data-action="toggle-weekday" class="${store.weekdayArm ? 'on' : ''}" aria-pressed="${store.weekdayArm}">${actCopy(store.weekdayArm ? 'Weekday reminder on' : 'Weekday reminder', 'Work trip, Mon–Fri')}</button>`,
    );

    morphHtml(dayEl, `${notes.join('')}<div class="day-acts">${acts.join('')}</div>`);
  };

  const renderHeroCrowd = (stationId: string | null, nowMs: number): void => {
    const crowd = stationId ? getStationCrowd(stationId, nowMs) : null;
    heroCrowdEl.hidden = !crowd;
    if (!crowd) {
      setText(heroCrowdEl, '');
      return;
    }
    const label = crowdLabel(crowd.level);
    const noun = crowd.count === 1 ? 'report' : 'reports';
    heroCrowdEl.className = `leg-crowd leg-crowd-${crowd.level} hero-crowd`;
    setText(heroCrowdEl, label);
    heroCrowdEl.title = `Platform crowd: ${label} · ${crowd.count} ${noun} · ${formatCrowdAge(crowd.updatedAt, nowMs)}`;
  };

  const render = (raw: HereRenderInput): void => {
    const input = withTripDirection(raw, raw.tracker.line ? idx.lineMap.get(raw.tracker.line) ?? null : null);
    lastInput = input;
    void syncStationCrowd().then((map) => {
      if (destroyed || !lastInput) return;
      const keys = Object.keys(map);
      let maxUpdated = 0;
      for (const k of keys) {
        const u = map[k]?.updatedAt ?? 0;
        if (u > maxUpdated) maxUpdated = u;
      }
      const sig = `${keys.length}:${maxUpdated}`;
      if (sig === lastCrowdSig) return;
      lastCrowdSig = sig;
      const trackedLine = lastInput.tracker.line ? idx.lineMap.get(lastInput.tracker.line) ?? null : null;
      renderHeroCrowd(heroStationId(lastInput, trackedLine), Date.now());
    });
    const { tracker, store, alarm, gpsError } = input;
    const nowMs = input.nowMs ?? Date.now();
    const r = tracker.state;
    const line = tracker.line ? idx.lineMap.get(tracker.line) ?? null : null;
    const isEst = Boolean(r && r.state !== 'off' && (r.est || tracker.estimating));

    // Line color cascade on #v-here
    const hasLine = Boolean(line && r?.state !== 'off');
    const lc = hasLine ? line!.color : 'var(--rule)';
    const lcText = hasLine ? lumContrast(line!.color) : 'var(--ink)';
    container.style.setProperty('--lc', lc);
    container.style.setProperty('--lcText', lcText);
    liveCardEl.classList.toggle('has-line', hasLine);

    // 1. Status strip
    const staleGps = tracker.mode === 'gps' && !tracker.gpsActive;
    statusEl.className = isEst ? 'status est' : !r || r.state === 'off' || staleGps ? 'status idle' : 'status';
    if (!r) {
      setText(statusLabelEl, gpsError
        ? gpsError
        : tracker.gpsActive
          ? 'Waiting for GPS'
          : 'No position yet');
      setText(statusAccEl, '');
    } else if (staleGps) {
      setText(statusLabelEl, 'GPS off · last seen');
      setText(statusAccEl, '');
    } else if (r.state === 'off') {
      setText(statusLabelEl, 'Off network');
      setText(statusAccEl, tracker.mode === 'demo'
          ? 'Demo'
          : tracker.fix?.acc != null
            ? `±${Math.round(tracker.fix.acc)} m`
            : '');
    } else {
      const prefix = isEst
        ? 'Estimated · No GPS'
        : r.state === 'at'
          ? 'At station'
          : 'Between';
      setText(statusLabelEl, line ? `${prefix} · ${shortLineName(line.name)}` : prefix);
      setText(statusAccEl, formatStatusRight(tracker, isEst, nowMs));
    }

    // 2. Corridor bar
    renderCorridorBar(tracker, line);

    // 3. Hero + snap recalibration
    const nextId = resolveNextStationId(tracker, line);
    const nextStation = nextId ? idx.stationMap.get(nextId) ?? null : null;

    if (!r) {
      if (tracker.gpsActive && !gpsError) {
        setText(heroPreEl, 'Locating');
        setText(heroNameEl, 'Finding station');
      } else {
        setText(heroPreEl, 'Standby');
        setText(heroNameEl, 'Start tracking');
      }
      morphHtml(heroLinesEl, '');
      morphHtml(heroSnapEl, '');
    } else if (r.state === 'off') {
      const nearest = r.nearby[0];
      const nearestSt = nearest ? idx.stationMap.get(nearest.stationId) : undefined;
      setText(heroPreEl, 'Nearest station');
      setText(heroNameEl, nearestSt?.name ?? 'Off network');
      morphHtml(heroLinesEl, nearest ? lineChipsHtml(idx, nearest.stationId) : '');
      morphHtml(heroSnapEl, '');
    } else {
      if (r.state === 'at') {
        setText(heroPreEl, isEst ? 'Estimated at' : 'You are at');
        setText(heroNameEl, (r.stationId && idx.stationMap.get(r.stationId)?.name) || '—');
        morphHtml(heroSnapEl, r.est === true && nextId && nextStation
            ? `<button type="button" class="snap-btn" data-snap-station="${esc(nextId)}">Snap: at ${esc(nextStation.name)}</button>`
            : '');
      } else {
        const fromName = (r.fromId && idx.stationMap.get(r.fromId)?.name) || '';
        const toName = (r.toId && idx.stationMap.get(r.toId)?.name) || '';
        const aheadId = nextId ?? closestSegmentEnd(r);
        const aheadName = (aheadId && idx.stationMap.get(aheadId)?.name) || '—';
        const behindName =
          nextStation && nextStation.name === fromName ? toName : nextStation && nextStation.name === toName ? fromName : '';
        setText(heroPreEl, !nextStation
          ? 'Nearest stop'
          : isEst
            ? 'Next stop · estimated'
            : 'Next stop');
        setText(heroNameEl, aheadName);
        const passed = behindName ? `<span class="passed-lab">Passed ${esc(behindName)}</span>` : '';
        const snap =
          r.est === true && nextId && nextStation
            ? `<button type="button" class="snap-btn" data-snap-station="${esc(nextId)}">Snap: at ${esc(nextStation.name)}</button>`
            : '';
        morphHtml(heroSnapEl, `${passed}${snap}`);
      }

      const chipStationId = r.stationId ?? nextId ?? closestSegmentEnd(r);
      morphHtml(heroLinesEl, chipStationId ? lineChipsHtml(idx, chipStationId) : '');
    }

    const heroKey = `${heroPreEl.textContent}|${heroNameEl.textContent}`;
    if (heroKey !== lastHeroKey) {
      if (lastHeroKey) replay(heroNameEl, 'here-swap');
      lastHeroKey = heroKey;
    }

    const localId =
      r?.state === 'at'
        ? (r.stationId ?? null)
        : r?.state === 'off'
          ? (r.nearby[0]?.stationId ?? null)
          : nextId;
    renderHeroCrowd(heroStationId(input, line), nowMs);
    const nightText = lastTrainBannerWithCountdown(new Date(nowMs), line ? [line.id] : [], store.rideMode);
    nightEl.hidden = !nightText;
    if (nightEl.textContent !== (nightText ?? '')) setText(nightEl, nightText ?? '');
    setText(heroLocalEl, store.showLocalNames && localId ? (localLabel(localId) ?? '') : '');

    setText(rideCueEl, r
      ? r.state === 'off'
        ? 'You are off the mapped lines.'
        : ''
      : tracker.gpsActive && !gpsError
        ? 'Finding your nearest stop. Takes a few seconds.'
        : 'Start GPS and the app follows your train.');
    rideCueEl.hidden = !rideCueEl.textContent;

    // Cross-network true-nearest check: if the OTHER network has a station physically closer
    // (e.g. Jogeshwari Local 860m vs Lower Oshiwara Metro 1.0km), offer a 1-tap switch chip.
    let closerMode: StoreData['rideMode'] | null = null;
    if (tracker.fix && store.networks === 'both' && r && r.state === 'off') {
      const otherMode: StoreData['rideMode'] = store.rideMode === 'metro' ? 'local' : 'metro';
      const curDist = r.nearby[0]?.distM ?? Infinity;
      const otherNear = nearestStations(idx, tracker.fix.lat, tracker.fix.lng, 1, {
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
        rideMode: otherMode,
      })[0];
      if (otherNear && Number.isFinite(otherNear.distM) && otherNear.distM + 40 < curDist) {
        const stName = idx.stationMap.get(otherNear.stationId)?.name ?? '';
        const modeLabel = otherMode === 'metro' ? 'Metro' : 'Local';
        if (stName) {
          closerMode = otherMode;
          closerModeBtn.dataset.closerMode = otherMode;
          setText(closerModeBtn, `Closer on ${modeLabel}: ${stName} (${fmtDist(otherNear.distM)}) →`);
        }
      }
    }
    closerModeBtn.hidden = !closerMode;

    // Live Mumbai rain check (Open-Meteo, 10-min cache, zero key, silent offline)
    applyRain(getCachedRainStatus());
    applyFlood(nowMs);
    if (nowMs - lastRainSyncAt > 10 * 60_000) {
      lastRainSyncAt = nowMs;
      const lat = tracker.fix?.lat ?? 19.076;
      const lng = tracker.fix?.lng ?? 72.8777;
      void fetchRainStatus(lat, lng, nowMs).then((rain) => {
        if (!destroyed) applyRain(rain);
      });
      void syncFloodReport(nowMs).then(() => {
        if (!destroyed) applyFlood(Date.now());
      });
    }

    // 4. Metric cells
    cellsEl.hidden = !r;
    setText(cellNextEl, nextStation
      ? nextStation.name
      : r?.state === 'between' && r.toId
        ? 'Set dir'
        : '—');

    if (!r) {
      setText(cellDistLabEl, 'Distance');
      setText(cellDistEl, '—');
    } else if (r.state === 'off') {
      const distVal = r.nearby[0]?.distM ?? r.distM;
      setText(cellDistLabEl, 'To station');
      setText(cellDistEl, Number.isFinite(distVal) ? fmtDist(distVal) : '—');
    } else if (nextId && line && tracker.t != null) {
      const nextIdx = line.stations.indexOf(nextId);
      const distM = nextIdx >= 0 ? Math.abs(line.cumDist[nextIdx] - tracker.t) : r.distM;
      setText(cellDistLabEl, 'To next');
      morphHtml(cellDistEl, `${esc(fmtDist(distM))}${isEst ? '<span class="est-badge">Estimated</span>' : ''}`);
    } else {
      setText(cellDistLabEl, 'Distance');
      // Between stops `distM` is the distance to the track, not to the station named above.
      const named = r.state === 'between' ? closestSegmentEnd(r) : null;
      const toNamed = named ? r.nearby.find((n) => n.stationId === named)?.distM : r.distM;
      setText(cellDistEl, !isEst && toNamed !== undefined && Number.isFinite(toNamed) ? fmtDist(toNamed) : '—');
    }

    if (isEst && line) {
      const estKmh = Math.round(line.avgSpeedKmh * 0.8);
      morphHtml(cellSpdEl, `${estKmh} km/h<span class="est-badge">Estimated</span>`);
    } else if (tracker.speedMps != null && tracker.mode !== 'manual' && !isEst) {
      setText(cellSpdEl, `${Math.round(tracker.speedMps * 3.6)} km/h`);
    } else {
      setText(cellSpdEl, '—');
    }

    // 5. Strip
    const curStripId =
      r && r.state !== 'off'
        ? r.state === 'at'
          ? (r.stationId ?? null)
          : (nextId ?? closestSegmentEnd(r))
        : null;
    const destHighlightId = alarm.targetId ?? store.singleDest;
    const showStrip = Boolean(r && r.state !== 'off');
    stripLabEl.hidden = !showStrip;
    renderStrip(tracker, line, showStrip, curStripId, destHighlightId);

    const strings = t(store.lang ?? 'en');
    const titles: Record<HerePage, string> = {
      nearby: strings.nearby,
      tips: strings.travelTips,
      tools: strings.tripTools,
      help: strings.helplines,
    };
    const near = r?.nearby[0];
    const nearName = near ? idx.stationMap.get(near.stationId)?.name : null;
    const subs: Record<HerePage, string> = {
      nearby: near && nearName ? `${nearName} · ${fmtWalkOrDist(near.distM, 'min')}` : 'Start GPS to see them',
      tips: 'Crowd, line status, share trip',
      tools: 'Alarm style, language, demo',
      help: '112 · 139 · Copy SOS location',
    };
    for (const el of container.querySelectorAll<HTMLElement>('[data-page-title]')) {
      setText(el, titles[el.dataset.pageTitle as HerePage]);
    }
    for (const el of container.querySelectorAll<HTMLElement>('[data-page-sub]')) {
      setText(el, subs[el.dataset.pageSub as HerePage]);
    }
    setActTitle(testAlarmBtn, strings.testAlarm);
    setActTitle(batteryBtn, store.batterySaver ? `${strings.batterySaver} · On` : strings.batterySaver);
    batteryBtn.setAttribute('aria-pressed', String(Boolean(store.batterySaver)));
    batteryBtn.classList.toggle('inv', Boolean(store.batterySaver));
    for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
      const on = btn.dataset.lang === (store.lang ?? 'en');
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }

    // 6. Action buttons + WakeLock warning
    setText(gpsBtn, tracker.gpsActive
      ? strings.stopGps
      : gpsError
        ? 'Retry GPS'
        : strings.startGps);
    gpsBtn.classList.toggle('inv', !tracker.gpsActive);

    const canToggleEst =
      (tracker.mode === 'manual' && tracker.dir !== 0) ||
      (tracker.mode === 'gps' && Boolean(tracker.estimating || tracker.estPaused));

    if (canToggleEst) {
      setActTitle(thirdBtn, tracker.estimating ? 'Pause estimate' : 'Resume estimate', 'Position between stops');
      thirdBtn.setAttribute('data-third-mode', 'est');
    } else if (tracker.mode === 'demo') {
      setActTitle(thirdBtn, 'Stop demo', 'Back to your own trip');
      thirdBtn.setAttribute('data-third-mode', 'demo');
    } else {
      setActTitle(thirdBtn, 'Demo ride', 'Try it without a train');
      thirdBtn.setAttribute('data-third-mode', 'demo');
    }

    const showGpsPrimary = !tracker.gpsActive && tracker.mode !== 'demo' && !canToggleEst;
    const showThirdPrimary = tracker.mode === 'demo' || canToggleEst;
    if (showGpsPrimary) {
      if (gpsBtn.parentElement !== actsEl) actsEl.append(gpsBtn);
    } else if (gpsBtn.parentElement !== moreActsEl) {
      moreActsEl.append(gpsBtn);
    }
    if (showThirdPrimary) {
      if (thirdBtn.parentElement !== actsEl) actsEl.append(thirdBtn);
    } else if (thirdBtn.parentElement !== moreActsEl) {
      moreActsEl.append(thirdBtn);
    }
    actsEl.hidden = !showGpsPrimary && !showThirdPrimary;

    if (!alarmIsSet(input) && !userWantsWakeLock) {
      wakeWarnVisible = false;
    }
    syncWakeUi();

    // 7. Transfer walk countdown timer & alarm prefs
    const wt = input.walkTimer;
    if (wt && wt.remainingSec > 0) {
      walkTimerEl.hidden = false;
      const mins = Math.floor(wt.remainingSec / 60);
      const secs = wt.remainingSec % 60;
      setText(walkTimerLabelEl, `Walk to transfer · ${wt.targetName}`);
      setText(walkTimerTimeEl, `${mins}:${String(secs).padStart(2, '0')}`);
    } else {
      walkTimerEl.hidden = true;
    }
    for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-alarm-lead]')) {
      const on = Number(btn.dataset.alarmLead) === store.alarmLeadStops;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-alarm-mode]')) {
      const on = btn.dataset.alarmMode === store.alarmMode;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }

    // 8. Alarm bar + Swiggy/Zomato-style Live ETA progress bar
    const trip = store.activeTrip;
    alarmEl.hidden = !alarm.active;
    alarmEl.classList.toggle('active', alarm.active);
    setText(alarmKindLabEl, trip ? 'Active trip alarm' : 'Stop alarm');
    setText(alarmTitleEl, formatTripHeadline(trip, alarm));
    setText(alarmMsgEl, alarm.active
      ? alarm.message
      : 'Off until you tap the stop where you get down.');

    // Live ETA slim animated progress bar inside active trip alarm
    let arrived = false;
    const tripGoesOn = Boolean(trip && hasMoreRideLegs(trip));
    const gateHere = alarm.targetId ? myGate(alarm.targetId) : null;
    if (alarm.active) {
      const totalStops = trip?.plan.totalStops ?? 0;
      // Unknown until the direction of travel is known. Never read that as arriving.
      const left = alarm.stopsLeft ?? null;
      arrived = left !== null && left <= 0 && r?.state === 'at' && r.stationId === alarm.targetId;
      const pct =
        left === null
          ? 8
          : totalStops > 0
          ? Math.max(8, Math.min(100, Math.round(((totalStops - Math.max(0, left)) / totalStops) * 100)))
          : left <= 1
            ? 92
            : 45;
      const etaText =
        left === null
          ? totalStops > 0
            ? `${totalStops} ${totalStops === 1 ? 'stop' : 'stops'} · starts when you move`
            : 'Starts when you move'
          : arrived
          ? tripGoesOn
            ? 'Change trains here'
            : `You have arrived${gateHere ? ` · take ${gateLabel(gateHere)}` : ''}`
          : left <= 0
          ? 'Arriving now'
          : tracker.speedMps != null && tracker.speedMps > 1 && alarm.distM != null && alarm.distM > 0
            ? `~${Math.max(1, Math.round(alarm.distM / tracker.speedMps / 60))} min · ${left} ${left === 1 ? 'stop' : 'stops'} left`
            : `${left} ${left === 1 ? 'stop' : 'stops'} left`;
      let bar = alarmEl.querySelector<HTMLElement>('.live-eta-wrap');
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'live-eta-wrap';
        bar.innerHTML = '<div class="live-eta-meta"></div><div class="live-eta-track"><div class="live-eta-fill"></div></div>';
        alarmEl.insertBefore(bar, tripProgressEl);
      }
      bar.hidden = false;
      const metaEl = bar.querySelector<HTMLElement>('.live-eta-meta')!;
      if (metaEl.textContent !== etaText) setText(metaEl, etaText);
      const fillEl = bar.querySelector<HTMLElement>('.live-eta-fill')!;
      fillEl.style.width = `${pct}%`;
    } else {
      const bar = alarmEl.querySelector<HTMLElement>('.live-eta-wrap');
      if (bar) bar.hidden = true;
    }

    const alarmBtns: string[] = [];
    if (trip && hasMoreRideLegs(trip)) {
      alarmBtns.push('<button type="button" data-action="next-leg">Next leg</button>');
    }
    if (alarm.active) {
      alarmBtns.push(`<button type="button" data-action="clear-alarm">${arrived && !tripGoesOn ? 'Done' : 'Clear'}</button>`);
    }
    // Before boarding this says where to stand. On arrival it offers to save the coach for next time.
    const rideLeg = trip ? trip.plan.legs[trip.activeLegIndex] : undefined;
    const spotLeg = rideLeg?.kind === 'ride' && coachCount(idx, rideLeg.lineId) ? rideLeg : null;
    spotBtn.hidden = !alarm.active || !spotLeg || (arrived && myCoach(idx, spotLeg) !== null);
    if (spotLeg) {
      setText(spotBtn, arrived && !myCoach(idx, spotLeg) ? 'Save the coach you were in' : (standTip(idx, spotLeg) ?? 'Add my coach for this stop'));
    }
    alarmEl.classList.toggle('arrived', arrived);
    morphHtml(alarmActsEl, alarmBtns.join(''));

    // Multi-leg journey progress bar
    if (trip && trip.plan.legs.length > 0) {
      tripProgressEl.hidden = false;
      morphHtml(tripProgressEl, trip.plan.legs
        .map((leg, i) => {
          const stateCls = i < trip.activeLegIndex ? 'done' : i === trip.activeLegIndex ? 'cur' : 'next';
          const label =
            leg.kind === 'walk'
              ? `Walk · ${Math.max(1, Math.round(leg.minutes))}m`
              : `${idx.lineMap.get(leg.lineId)?.code ?? leg.lineId} → ${idx.stationMap.get(leg.toId)?.name ?? leg.toId}`;
          return `<span class="tp-step ${stateCls}">${esc(label)}</span>`;
        })
        .join(''));
    } else {
      tripProgressEl.hidden = true;
      morphHtml(tripProgressEl, '');
    }

    // Direction-aware 12-car visual coach bar on suburban rail lines
    if (line && line.kind === 'rail' && r && r.state !== 'off' && tracker.dir !== 0) {
      const cityName = idx.stationMap.get(line.stations[0])?.name ?? 'city end';
      const headCity = tracker.dir < 0;
      const coaches = [
        { cls: 'c-l', lbl: 'L' },
        { cls: 'c-1', lbl: '1st' },
        { cls: 'c-d', lbl: 'D' },
        { cls: 'c-g', lbl: 'G' },
        { cls: 'c-g', lbl: 'G' },
        { cls: 'c-l', lbl: 'L' },
        { cls: 'c-g', lbl: 'G' },
        { cls: 'c-1', lbl: '1st' },
        { cls: 'c-g', lbl: 'G' },
        { cls: 'c-d', lbl: 'D' },
        { cls: 'c-lug', lbl: 'Lug' },
        { cls: 'c-l', lbl: 'L' },
      ];
      const ordered = headCity ? coaches : [...coaches].reverse();
      const arrowText = headCity ? `← Front (${strings.towardsTown} · ${cityName})` : `Front (${strings.awayFromTown}) →`;
      const matchCoach = (cls: string): boolean => {
        if (coachFilter === 'all') return true;
        if (coachFilter === 'ladies') return cls === 'c-l';
        if (coachFilter === 'senior') return cls === 'c-l' || cls === 'c-d';
        return cls === 'c-d';
      };
      const filterBtn = (id: typeof coachFilter, label: string) =>
        `<button type="button" class="coach-fbtn${coachFilter === id ? ' on' : ''}" data-coach-filter="${id}" aria-pressed="${coachFilter === id}">${label}</button>`;
      coachCardEl.hidden = false;
      morphHtml(coachCardEl, `
        <details class="coach-fold">
        <summary>${esc(strings.coachGuide)}</summary>
        <div class="coach-hd">
          <div class="coach-filters" role="group" aria-label="Highlight coach">
            ${filterBtn('all', 'All')}${filterBtn('ladies', 'Ladies')}${filterBtn('senior', 'Senior')}${filterBtn('divyang', 'Divyang')}
          </div>
        </div>
        <div class="coach-dir">${esc(arrowText)}</div>
        <div class="coach-strip" role="img" aria-label="Typical coach order: Ladies, First Class, Divyang at city end, General middle, Luggage and Ladies at outer end">
          ${ordered.map((c) => `<span class="coach-seg ${c.cls}${matchCoach(c.cls) ? '' : ' dim'}">${c.lbl}</span>`).join('')}
        </div>
        <div class="coach-legend">L Ladies · 1st First · D Divyang/Senior · G General · Lug Luggage/Vendors</div>
        <button type="button" class="cg-open-inline" data-action="open-coach-guide">Open full Coach &amp; Ladies guide</button>
        </details>
      `);
    } else {
      coachCardEl.hidden = true;
      morphHtml(coachCardEl, '');
    }

    // Home / Work trip cards with live ETAs
    const curId =
      r && r.state !== 'off'
        ? r.state === 'at'
          ? (r.stationId ?? null)
          : (nextId ?? closestSegmentEnd(r) ?? r.nearby[0]?.stationId ?? null)
        : (r?.nearby[0]?.stationId ?? null);
    // Near Home on a weekday morning, or near Work in the evening: that commute goes first.
    const isNear = (savedId: string | null): boolean => isNearStation(idx, tracker, savedId);
    // With no position yet, the time of day decides. GPS starts with the trip.
    const hasPlace = Boolean(r);
    const promoted =
      !alarm.active && store.home !== store.work
        ? suggestedCommute(new Date(nowMs), !hasPlace || isNear(store.home), !hasPlace || isNear(store.work))
        : null;
    const suggested = promoted && store[promoted] ? promoted : null;
    const formatTripShareEta = (plan: RoutePlan, destName: string): string => {
      const mins = Math.max(1, Math.round(plan.totalMinutes));
      const eta = formatClock12(nowMs + mins * 60_000);
      const firstRide = plan.legs.find((leg): leg is RideLeg => leg.kind === 'ride');
      const shortLine = firstRide
        ? (lineDisplayLabel(firstRide.lineId) ?? shortLineName(idx.lineMap.get(firstRide.lineId)?.name ?? firstRide.lineId))
        : null;
      return `${shortLine ? `On ${shortLine} · ` : ''}heading to ${destName}, reaching ~${eta} (STN. Mumbai)`;
    };
    const shareIcon =
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98"/></svg>';
    /** A saved trip as a card: where from, where to, how long, and one button that starts it. */
    const tripCard = (target: 'home' | 'work'): string => {
      const dest = store[target];
      if (!dest) return '';
      const other = target === 'home' ? store.work : store.home;
      const from = (isNear(other) ? other : null) ?? curId ?? other;
      const isHere = from === dest;
      const plan = from && !isHere ? savedTripPlan(from, dest, store) : null;
      const rides = plan?.legs.filter((leg): leg is RideLeg => leg.kind === 'ride') ?? [];
      const first = rides[0];
      const gate = myGate(dest);
      const pace = first && input.onFoot && !alarm.active ? paceFor(first, input.onFoot, nowMs) : null;
      const coach = first ? myCoach(idx, first) : null;
      const facts = plan
        ? [
            first ? `Towards ${first.towards}` : '',
            coach ? `Coach ${coach}` : '',
            plan.changes > 0 ? `${plan.changes} ${plan.changes === 1 ? 'change' : 'changes'}` : '',
            gate && first ? `Exit ${gateLabel(gate)}` : '',
          ].filter(Boolean)
        : [];
      let time = isHere ? 'You are near it' : '';
      if (plan) {
        const mins = Math.max(1, Math.round(plan.totalMinutes));
        const at = new Date(nowMs + mins * 60_000);
        time = `~${mins} min · by ${formatClock12(at.getTime())}`;
      }
      const name = target === 'home' ? 'Home' : 'Work';
      const destName = idx.stationMap.get(dest)?.name ?? '';
      const fromName = from && !isHere ? idx.stationMap.get(from)?.name : null;
      const shareText = plan && destName ? formatTripShareEta(plan, destName) : '';
      return `
      <div class="trip-card${target === suggested ? ' is-suggested' : ''}" data-key="${target}" data-trip="${target}">
        <div class="trip-hd">
          <span class="qt-ic" aria-hidden="true">${msr(target)}</span>
          <h3>${target === 'home' ? 'Go home' : 'Go to work'}</h3>
          <button type="button" class="trip-edit" data-set-place="${target}" aria-label="Change ${name} station">Edit</button>
        </div>
        <div class="trip-main">
          <div class="trip-stops">
            ${fromName ? `<span class="trip-stop"><span class="sr-only">From </span>${esc(fromName)}</span>` : ''}
            <span class="trip-stop is-end"><span class="sr-only">To </span>${esc(destName)}</span>
          </div>
          <div class="trip-actions">
            ${shareText ? `<button type="button" class="share-eta-btn" data-share-trip="${target}" data-share-text="${esc(shareText)}" aria-label="Share ${name} ETA on WhatsApp">${shareIcon}<span class="sr-only">Share ETA</span></button>` : ''}
            ${isHere ? '' : `<button type="button" class="raised trip-go" data-quick-tile="${target}" data-start-commute aria-label="Start trip to ${name}, ${esc(destName)}">Start${iconArrowRight(16)}</button>`}
          </div>
        </div>
        ${time ? `<div class="trip-facts"><b>${time}</b>${facts.length > 0 ? `<span>${esc(facts.join(' · '))}</span>` : ''}</div>` : ''}
        ${pace ? `<div class="pace" data-pace="${pace.verdict}"><b>${esc(pace.title)}</b><span>${esc(pace.detail)} (sched.)</span></div>` : ''}
      </div>`;
    };
    const order: Array<'home' | 'work'> = suggested === 'work' ? ['work', 'home'] : ['home', 'work'];
    const addBtn = (place: 'home' | 'work' | 'pin', label: string): string =>
      `<button type="button" class="raised is-tonal" data-set-place="${place}">${msr('add')}${label}</button>`;
    const adds = [
      store.home ? '' : addBtn('home', 'Add home'),
      store.work ? '' : addBtn('work', 'Add work'),
      store.home && store.work && store.pins.length < 6 ? addBtn('pin', 'Add a place') : '',
    ].join('');
    const tripsHtml = order.map(tripCard).join('') + (adds ? `<div class="trip-add" data-key="add">${adds}</div>` : '');
    if (tripListEl.dataset.sig !== tripsHtml) {
      tripListEl.dataset.sig = tripsHtml;
      morphHtml(tripListEl, tripsHtml);
    }

    // The banner is for planning. On the line or with an alarm set, the live card comes first.
    const riding = alarm.active || Boolean(r && r.state !== 'off');
    homeHeroEl.hidden = riding;
    container.classList.toggle('is-riding', riding);

    // Rapido-style compact recent trips right below "Where are you going?"
    const recentsEl = container.querySelector<HTMLElement>('.home-recents');
    if (recentsEl) {
      const recents = riding
        ? []
        : loadRecentRoutes()
            .filter((e) => idx.stationMap.has(e.fromId) && idx.stationMap.has(e.toId))
            .slice(0, 3);
      if (recents.length === 0) {
        recentsEl.hidden = true;
        if (recentsEl.dataset.sig) {
          recentsEl.dataset.sig = '';
          recentsEl.innerHTML = '';
        }
      } else {
        const html = recents
          .map((e) => {
            const fromName = idx.stationMap.get(e.fromId)?.name ?? e.fromId;
            const toName = idx.stationMap.get(e.toId)?.name ?? e.toId;
            return `<button type="button" class="home-recent" data-recent-from="${esc(e.fromId)}" data-recent-to="${esc(e.toId)}">
              <span class="home-recent-ic" aria-hidden="true">${msr('history')}</span>
              <span class="home-recent-copy"><strong>${esc(toName)}</strong><span>from ${esc(fromName)}</span></span>
              <span class="home-recent-arrow" aria-hidden="true">${iconArrowRight(16)}</span>
            </button>`;
          })
          .join('');
        recentsEl.hidden = false;
        if (recentsEl.dataset.sig !== html) {
          recentsEl.dataset.sig = html;
          morphHtml(recentsEl, html);
        }
      }
    }

    // The last-train warning sits in the live card, so late at night that goes first too.
    const liveFirst = riding || Boolean(nightText);
    if (liveFirst !== tripsBelow) {
      tripsBelow = liveFirst;
      if (liveFirst) lowerEl.before(tripsEl);
      else liveCardEl.before(tripsEl);
    }
    const hour = new Date(nowMs).getHours();
    setText(heroHelloEl, hour >= 4 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 17 ? 'Good afternoon' : 'Good evening');
    setText(heroLineEl, suggested === 'work' ? 'Time to head to work?' : suggested === 'home' ? 'Ready to go home?' : 'Where to today?');
    // Nothing to report before GPS starts, so the card waits.
    liveCardEl.classList.toggle('is-idle', !r && !tracker.gpsActive && !gpsError);

    const FIRST_HINT_KEY = 'stn-first-hint-done';
    let hintDismissed = false;
    try {
      hintDismissed = localStorage.getItem(FIRST_HINT_KEY) === '1';
    } catch {
      hintDismissed = false;
    }
    firstHintEl.hidden = hintDismissed || Boolean(store.home || store.work) || Boolean(r && r.state !== 'off');

    // 8. Commute bar, everyday board, nearby
    renderCommuteBar(store);
    renderDayBoard(input, line);
    renderNearby(input, isEst);
  };

  const shareWhereIAm = (): string => {
    const input = lastInput;
    if (!input) return 'STN. Mumbai. No position yet.';
    const { tracker, store } = input;
    const r = tracker.state;
    const line = tracker.line ? idx.lineMap.get(tracker.line) ?? null : null;
    let place = 'position unknown';
    if (r?.state === 'at' && r.stationId) {
      place = `at ${idx.stationMap.get(r.stationId)?.name ?? r.stationId}`;
    } else if (r?.state === 'between') {
      const fromName = r.fromId ? idx.stationMap.get(r.fromId)?.name : null;
      const toName = r.toId ? idx.stationMap.get(r.toId)?.name : null;
      place = fromName && toName ? `between ${fromName} and ${toName}` : 'between stations';
    } else if (r?.state === 'off' && r.nearby[0]) {
      place = `near ${idx.stationMap.get(r.nearby[0].stationId)?.name ?? 'a station'}`;
    }
    const nextId = resolveNextStationId(tracker, line);
    let towards: string | null = null;
    if (line && tracker.dir !== 0) {
      const termId = tracker.dir > 0 ? line.stations[line.stations.length - 1] : line.stations[0];
      towards = idx.stationMap.get(termId)?.name ?? null;
    }
    const destId = store.activeTrip?.plan.toId ?? store.singleDest;
    return liveShareText({
      lineName: line ? shortLineName(line.name) : null,
      place,
      next: nextId ? (idx.stationMap.get(nextId)?.name ?? null) : null,
      towards,
      dest: destId ? (idx.stationMap.get(destId)?.name ?? null) : null,
      minutes: store.activeTrip?.plan.totalMinutes ?? null,
    });
  };

  const shareEtaText = async (text: string): Promise<void> => {
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    if (nav && typeof nav.share === 'function') {
      try {
        await nav.share({ text });
        return;
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') return;
      }
    }
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
      return;
    }
    if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
      try {
        await nav.clipboard.writeText(text);
        callbacks.onToast?.('ETA copied to clipboard');
        return;
      } catch {
        // Fall through to host share callback.
      }
    }
    if (callbacks.onShare) {
      callbacks.onShare(text);
      return;
    }
    callbacks.onToast?.('Could not share ETA');
  };

  const pages = Array.from(container.querySelectorAll<HTMLElement>('.subpage'));
  const isPageOpen = (): boolean => pages.some(isDialogOpen);
  /** Keeps the section on screen until the closing page has slid away. */
  const releasePage = (): void => {
    setTimeout(() => {
      if (!isPageOpen()) container.classList.remove('page-open');
    }, 260);
  };
  const closePages = (): void => {
    pages.filter(isDialogOpen).forEach(closeDialogSafe);
    releasePage();
  };
  const openPage = (page: HerePage): void => {
    closePages();
    container.classList.add('page-open');
    openDialogSafe(pages.find((el) => el.dataset.page === page));
    if (lastInput) {
      if (page === 'nearby') {
        const r = lastInput.tracker.state;
        const isEst = Boolean(r && r.state !== 'off' && (r.est || lastInput.tracker.estimating));
        renderNearby(lastInput, isEst);
      } else if (page === 'tips') {
        const line = lastInput.tracker.line ? idx.lineMap.get(lastInput.tracker.line) ?? null : null;
        renderDayBoard(lastInput, line);
      }
    }
  };
  for (const el of pages) {
    el.addEventListener('close', () => {
      el.classList.remove('on');
      releasePage();
    });
  }

  const onContainerClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const pageBtn = target.closest<HTMLElement>('[data-open-page]');
    if (pageBtn) {
      openPage(pageBtn.dataset.openPage as HerePage);
      return;
    }

    const switchBtn = target.closest<HTMLButtonElement>('[data-switch-line]');
    if (switchBtn) {
      const lineId = switchBtn.getAttribute('data-switch-line');
      if (lineId) callbacks.onSwitchLine(lineId);
      return;
    }

    const snapBtn = target.closest<HTMLButtonElement>('[data-snap-station]');
    if (snapBtn) {
      const stationId = snapBtn.getAttribute('data-snap-station');
      if (stationId) callbacks.onSnapStation(stationId);
      return;
    }

    const leadBtn = target.closest<HTMLButtonElement>('[data-alarm-lead]');
    if (leadBtn) {
      const stops = Number(leadBtn.dataset.alarmLead) === 2 ? 2 : 1;
      callbacks.onAlarmLead?.(stops);
      return;
    }

    const modeBtn = target.closest<HTMLButtonElement>('[data-alarm-mode]');
    if (modeBtn) {
      const raw = modeBtn.dataset.alarmMode;
      const mode: AlarmMode = raw === 'chime' || raw === 'vibrate' ? raw : 'loud';
      callbacks.onAlarmMode?.(mode);
      return;
    }

    const langBtn = target.closest<HTMLButtonElement>('[data-lang]');
    if (langBtn) {
      const raw = langBtn.dataset.lang;
      const next: UiLang = raw === 'mr' || raw === 'hi' ? raw : 'en';
      callbacks.onLang?.(next);
      return;
    }

    const commuteBtn = target.closest<HTMLButtonElement>('[data-commute]');
    if (commuteBtn) {
      closePages();
      const which = commuteBtn.getAttribute('data-commute');
      if (which === 'home' || which === 'work') {
        if (!isNative) void requestNotificationPermission();
        callbacks.onQuickCommute(which);
      } else if (which === 'pin') {
        const pinId = commuteBtn.getAttribute('data-pin');
        if (pinId) {
          if (!isNative) void requestNotificationPermission();
          callbacks.onPinCommute?.(pinId);
        }
      }
      return;
    }

    const recentBtn = target.closest<HTMLElement>('[data-recent-from][data-recent-to]');
    if (recentBtn) {
      const fromId = recentBtn.dataset.recentFrom ?? '';
      const toId = recentBtn.dataset.recentTo ?? '';
      if (fromId && toId) {
        haptic(8);
        if (callbacks.onOpenRecentRoute) callbacks.onOpenRecentRoute(fromId, toId);
        else if (callbacks.onOpenRouteSearch) callbacks.onOpenRouteSearch();
        else if (typeof location !== 'undefined') location.hash = '#route';
      }
      return;
    }

    const stationEl = target.closest<HTMLElement>('[data-s]');
    if (stationEl) {
      const stationId = stationEl.getAttribute('data-s');
      if (stationId) callbacks.onSelectStation(stationId);
      return;
    }

    const placeBtn = target.closest<HTMLElement>('[data-set-place]');
    if (placeBtn) {
      callbacks.onSetPlace?.(placeBtn.dataset.setPlace as 'home' | 'work' | 'pin');
      return;
    }

    const shareEtaBtn = target.closest<HTMLButtonElement>('[data-share-trip]');
    if (shareEtaBtn) {
      const text = shareEtaBtn.dataset.shareText ?? '';
      if (text) {
        haptic(8);
        void shareEtaText(text);
      }
      return;
    }

    const qtBtn = target.closest<HTMLElement>('[data-quick-tile]');
    if (qtBtn) {
      const kind = qtBtn.dataset.quickTile;
      if (kind === 'home' || kind === 'work') {
        if (!isNative) void requestNotificationPermission();
        if (!isNative && qtBtn.hasAttribute('data-start-commute') && 'wakeLock' in navigator && !wakeSentinel) {
          // The alarm needs the screen on, so starting the commute asks for that too.
          userWantsWakeLock = true;
          void requestWakeLock(true);
        }
        callbacks.onQuickCommute(kind);
        // The live card and the alarm are at the top.
        document.scrollingElement?.scrollTo?.({ top: 0, behavior: 'smooth' });
      }
      return;
    }

    const corridorTagBtn = target.closest<HTMLElement>('[data-corridor-tag]');
    if (corridorTagBtn && lastInput) {
      const lineId = corridorTagBtn.dataset.corridorLine ?? '';
      const tag = corridorTagBtn.dataset.corridorTag as CorridorTag;
      if (lineId && (tag === 'smooth' || tag === 'delayed' || tag === 'block')) {
        const existing = getCorridorNote(lineId);
        const next = existing?.tag === tag ? null : tag;
        setCorridorNote(lineId, next);
        haptic(10);
        callbacks.onToast?.(next ? `Marked ${corridorTagLabel(next)}` : 'Note cleared');
        render(lastInput);
      }
      return;
    }

    const coachBtn = target.closest<HTMLElement>('[data-coach-filter]');
    if (coachBtn && lastInput) {
      const next = coachBtn.dataset.coachFilter as typeof coachFilter;
      if (next === 'all' || next === 'ladies' || next === 'senior' || next === 'divyang') {
        coachFilter = next;
        render(lastInput);
      }
      return;
    }

    const actionBtn = target.closest<HTMLButtonElement>('[data-action]');
    if (!actionBtn) return;

    const action = actionBtn.getAttribute('data-action');
    switch (action) {
      case 'close-page':
        closePages();
        break;
      case 'dismiss-hint':
        try {
          localStorage.setItem('stn-first-hint-done', '1');
        } catch {
          // Ignore storage errors.
        }
        firstHintEl.hidden = true;
        break;
      case 'open-route':
        haptic(8);
        if (callbacks.onOpenRouteSearch) callbacks.onOpenRouteSearch();
        else if (typeof location !== 'undefined') location.hash = '#route';
        break;
      case 'open-change':
        callbacks.onOpenChange?.();
        break;
      case 'pick-coach': {
        const trip = lastInput?.store.activeTrip;
        const leg = trip?.plan.legs[trip.activeLegIndex];
        if (leg?.kind === 'ride') callbacks.onPickCoach?.(leg);
        break;
      }
      case 'nearby-gps':
      case 'toggle-gps':
        callbacks.onToggleGps();
        break;
      case 'switch-closer-mode': {
        const next = closerModeBtn.dataset.closerMode === 'metro' ? 'metro' : 'local';
        haptic(8);
        callbacks.onRideMode?.(next);
        break;
      }
      case 'toggle-wake':
        if (wakeSentinel && !wakeSentinel.released) {
          void releaseWakeLock();
        } else {
          userWantsWakeLock = true;
          wakeWarnVisible = false;
          syncWakeUi();
          void requestWakeLock();
        }
        break;
      case 'act-third':
        if (actionBtn.getAttribute('data-third-mode') === 'est') {
          callbacks.onToggleEst();
        } else {
          closePages();
          callbacks.onToggleDemo();
        }
        break;
      case 'nearby-demo':
        // The page stays open and fills in as the demo moves.
        callbacks.onToggleDemo();
        break;
      case 'flip-dir':
        callbacks.onFlipDir();
        break;
      case 'use-live-gps':
        callbacks.onUseLiveGps();
        break;
      case 'next-leg':
        callbacks.onNextLeg();
        break;
      case 'clear-alarm':
        callbacks.onClearAlarm();
        break;
      case 'missed':
        callbacks.onMissed?.();
        break;
      case 'share-live':
        callbacks.onShare?.(shareWhereIAm());
        break;
      case 'share-wa': {
        const text = shareWhereIAm();
        callbacks.onShare?.(text);
        if (typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
        }
        break;
      }
      case 'open-coach-guide':
        callbacks.onOpenCoachGuide?.(lastInput?.tracker.line ?? null);
        break;
      case 'toggle-local':
        callbacks.onToggleLocal?.();
        break;
      case 'toggle-weekday':
        callbacks.onToggleWeekday?.();
        break;
      case 'reverse-last':
        callbacks.onReverse?.();
        break;
      case 'test-alarm':
        callbacks.onTestAlarm?.();
        break;
      case 'satellites':
        callbacks.onOpenSatellites?.();
        break;
      case 'add-widget':
        callbacks.onAddWidget?.();
        break;
      case 'toggle-battery':
        callbacks.onToggleBattery?.();
        break;
      case 'walk-stop':
        callbacks.onStopWalkTimer?.();
        break;
    }
  };

  container.addEventListener('click', onContainerClick);

  const dismissWakeWarn = (): void => {
    wakeWarnVisible = false;
    syncWakeUi();
  };

  const destroy = (): void => {
    destroyed = true;
    container.removeEventListener('click', onContainerClick);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    void releaseWakeLock();
    container.innerHTML = '';
  };

  return {
    render,
    renderHere: render,
    dismissWakeWarn,
    openPage,
    closePages,
    isPageOpen,
    destroy,
  };
}
