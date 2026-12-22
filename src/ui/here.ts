import type { AlarmStatus } from '../core/alarm';
import {
  coachCard,
  crowdBand,
  fastDecision,
  fasterWalk,
  lastTrainBanner,
  liveShareText,
  localLabel,
  nightNote,
  suggestedCommute,
  sundayBlockNote,
  weekdayArmReady,
  type TravelDir,
} from '../core/everyday';
import {
  corridorTagLabel,
  formatNoteAge,
  getCommunityCorridorReport,
  getCorridorNote,
  setCorridorNote,
  syncCommunityCorridorReports,
  type CorridorTag,
} from '../core/corridorStatus';
import { fmtDist, fmtWalkOrDist, lumContrast } from '../core/geo';
import { t, type UiLang } from '../core/i18n';
import { nearestStations } from '../core/locate';
import type { IndexedLine, NetworkIndex } from '../core/networkIndex';
import { planRoute } from '../core/router';
import { crowdLabel, formatCrowdAge, getStationCrowd, syncStationCrowd } from '../core/stationCrowd';
import type { AlarmMode, StoreData } from '../core/store';
import type { TrackerState } from '../core/tracker';
import { hasMoreRideLegs, type ActiveTrip } from '../core/trip';
import { requestNotificationPermission } from './alarmOverlay';
import { esc, haptic, lineChipsHtml, plainLabel, shortLineName, stationPrimaryLine } from './dom';
import { msr } from './m3Icon';
import { iconAlert, iconArrowRight, iconHome, iconSearch, iconSwap, iconWork } from './icons';

/** Close enough to a saved station to suggest the commute from it. */
const NEAR_SAVED_M = 2_000;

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
}

export interface HereCallbacks {
  onToggleGps: () => void;
  onToggleDemo: () => void;
  onToggleEst: () => void;
  onSwitchLine: (lineId: string) => void;
  onFlipDir: () => void;
  onUseLiveGps: () => void;
  onSnapStation: (stationId: string) => void;
  onNextLeg: () => void;
  onClearAlarm: () => void;
  onQuickCommute: (target: 'home' | 'work') => void;
  /** Opens the Route tab with the destination picker already up. */
  onOpenRouteSearch?: () => void;
  onPinCommute?: (stationId: string) => void;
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
  onSkipWalkTimer?: () => void;
  onStopWalkTimer?: () => void;
  onOpenCoachGuide?: (lineId: string | null) => void;
  onSelectStation: (stationId: string) => void;
  onToast?: (msg: string) => void;
}

export interface HereController {
  render: (input: HereRenderInput) => void;
  renderHere: (input: HereRenderInput) => void;
  dismissWakeWarn: () => void;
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

function isTrackingOrAlarming(input: HereRenderInput | null): boolean {
  if (!input) return false;
  return Boolean(
    input.tracker.gpsActive ||
      input.tracker.estimating ||
      input.tracker.mode === 'demo' ||
      input.alarm.active,
  );
}

/** Train position along the strip in station units: 2.5 is halfway from the third stop to the fourth. */
function stripPosition(tracker: TrackerState, line: IndexedLine): number | null {
  const r = tracker.state;
  if (!r || r.state === 'off') return null;
  if (r.state === 'at' && r.stationId) {
    const i = line.stations.indexOf(r.stationId);
    if (i >= 0) return i;
  }
  const at = tracker.t;
  if (at == null || !Number.isFinite(at)) return null;
  const last = line.cumDist.length - 1;
  if (at <= line.cumDist[0]) return 0;
  for (let i = 0; i < last; i++) {
    const from = line.cumDist[i];
    const to = line.cumDist[i + 1];
    if (at <= to) return to > from ? i + (at - from) / (to - from) : i;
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
    <div class="here-top">
      <button type="button" class="where-to-pill" data-action="open-route" aria-label="Where are you going? Search for a destination station">
        <span class="where-to-ic" aria-hidden="true">${iconSearch(18)}</span>
        <span class="where-to-copy">
          <span class="where-to-title">Where are you going?</span>
          <span class="where-to-sub">Search a station · fastest route</span>
        </span>
        <span class="where-to-arrow" aria-hidden="true">${iconArrowRight(18)}</span>
      </button>
      <div class="quick-grid" role="group" aria-label="Saved trips"></div>
    </div>
    <div class="first-hint" hidden>
      <span>New here? Tap <strong>Where are you going?</strong> to plan A → B, or <strong>Start GPS</strong> for live tracking.</span>
      <button type="button" class="first-hint-close" data-action="dismiss-hint" aria-label="Dismiss tip">×</button>
    </div>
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
        <button type="button" data-action="walk-next">Next leg</button>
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
      <div class="trip-progress" hidden aria-label="Trip progress"></div>
    </div>
    <p class="ride-cue"></p>
    <div class="strip-lab lab" hidden>Tap your stop below. That is the only tap that matters.</div>
    <div class="strip" style="display:none"></div>
    <div class="here-lower">
      <div class="here-main">
        <div class="wakelock-warn" role="alert">
          ${iconAlert(16)}
          <span>Screen unlocked or in the background. Keep this tab open for the alarm.</span>
        </div>
        <div class="coach-bar-card" hidden aria-label="Coach position guide"></div>
        <div class="smart-commute-cue" hidden></div>
        <div class="commute-bar" hidden></div>
        <details class="more-tools">
          <summary>More</summary>
          <div class="more-acts">
            <button type="button" data-action="open-coach-guide">Coach guide</button>
            <button type="button" data-action="toggle-wake" aria-pressed="false">Screen on</button>
            <button type="button" data-action="act-third">Demo ride</button>
            <button type="button" data-action="test-alarm">Test alarm</button>
            <button type="button" data-action="toggle-battery" aria-pressed="false">Battery saver</button>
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
          <div class="day-board"></div>
        </details>
      </div>
      <details class="nearby-fold">
        <summary>Nearby</summary>
        <div class="sec"><span class="lab" id="nbFrom"></span></div>
        <div class="nb-split" id="nbSplit" hidden></div>
        <div class="rows" id="nearby">
          <div class="note">Start GPS, run the demo, or tap a station in Lines and choose "I'm here".</div>
        </div>
      </details>
    </div>
    <details class="help-fold">
      <summary>Helplines &amp; free info</summary>
      <div class="help-grid">
        <a class="help-card" href="tel:112"><strong>112</strong><span>Emergency (Police / Fire / Med)</span></a>
        <a class="help-card" href="tel:139"><strong>139</strong><span>Rail Madad (CR / WR / Harbour)</span></a>
        <a class="help-card" href="tel:1512"><strong>1512</strong><span>GRP Railway Police</span></a>
        <a class="help-card" href="tel:182"><strong>182</strong><span>RPF Railway Security</span></a>
        <a class="help-card" href="tel:108"><strong>108</strong><span>Ambulance</span></a>
      </div>
      <div class="help-metro">L1: 022-30310900 · L2A/7: 1800-889-0505 · L3: 1800-120-0033</div>
      <div class="help-acts">
        <button type="button" class="help-sos" data-action="share-live">Copy SOS location</button>
      </div>
      <p class="help-note">STN. Mumbai is 100% free, offline-first, ad-free, and needs no account or login. Live tracking uses your phone GPS locally — never uploaded.</p>
    </details>
    <footer class="here-credit">Made with love in Mumbai by Lakshay Rohilla</footer>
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
  const stripLabEl = container.querySelector<HTMLElement>('.strip-lab')!;
  const moreEl = container.querySelector<HTMLDetailsElement>('.more-tools')!;
  const moreActsEl = container.querySelector<HTMLElement>('.more-acts')!;
  const firstHintEl = container.querySelector<HTMLElement>('.first-hint')!;
  const nearbyFoldEl = container.querySelector<HTMLDetailsElement>('.nearby-fold')!;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(min-width: 1024px)').matches
  ) {
    moreEl.open = true;
    nearbyFoldEl.open = true;
  }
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
  const tripProgressEl = container.querySelector<HTMLElement>('.trip-progress')!;
  const coachCardEl = container.querySelector<HTMLElement>('.coach-bar-card')!;
  const quickGridEl = container.querySelector<HTMLElement>('.quick-grid')!;
  const smartCommuteEl = container.querySelector<HTMLElement>('.smart-commute-cue')!;
  const batteryBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-battery"]')!;
  const testAlarmBtn = container.querySelector<HTMLButtonElement>('[data-action="test-alarm"]')!;
  const moreSummaryEl = moreEl.querySelector<HTMLElement>('summary')!;
  const nearbySummaryEl = nearbyFoldEl.querySelector<HTMLElement>('summary')!;
  const helpSummaryEl = container.querySelector<HTMLElement>('.help-fold summary');
  const commuteEl = container.querySelector<HTMLElement>('.commute-bar')!;
  const nbFromEl = container.querySelector<HTMLElement>('#nbFrom')!;
  const nbSplitEl = container.querySelector<HTMLElement>('#nbSplit')!;
  const nearbyEl = container.querySelector<HTMLElement>('#nearby')!;

  let lastInput: HereRenderInput | null = null;
  let lastHeroKey = '';
  let lastCrowdSig = '';
  let destroyed = false;
  let autoOpenedNearbyForOff = false;
  let coachFilter: 'all' | 'ladies' | 'senior' | 'divyang' = 'all';
  let lastNearbyKey = '';
  const replay = (el: HTMLElement, cls: string): void => {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  };
  let stripLineId: string | null = null;
  let lastScrolledStationId: string | null = null;
  let userWantsWakeLock = false;
  let wakeSentinel: WakeLockSentinelLike | null = null;
  let wakeWarnVisible = false;
  let manualReleasing = false;

  const syncWakeUi = (): void => {
    const active = Boolean(wakeSentinel && !wakeSentinel.released);
    wakeBtn.textContent = active ? 'Screen kept on' : 'Screen on';
    wakeBtn.classList.toggle('inv', active);
    wakeBtn.setAttribute('aria-pressed', String(active));
    wakeWarnEl.classList.toggle('on', wakeWarnVisible);
  };

  const attachSentinelListener = (sentinel: WakeLockSentinelLike): void => {
    const onRelease = () => {
      if (sentinel.removeEventListener) {
        sentinel.removeEventListener('release', onRelease);
      }
      if (wakeSentinel === sentinel) {
        wakeSentinel = null;
      }
      if (!manualReleasing && (isTrackingOrAlarming(lastInput) || userWantsWakeLock)) {
        wakeWarnVisible = true;
      }
      manualReleasing = false;
      syncWakeUi();
    };
    sentinel.addEventListener('release', onRelease);
  };

  const requestWakeLock = async (): Promise<void> => {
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
      if (isTrackingOrAlarming(lastInput)) {
        wakeWarnVisible = true;
      }
      callbacks.onToast?.('Could not keep screen awake');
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
      if (userWantsWakeLock || isTrackingOrAlarming(lastInput)) {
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
      corridorEl.innerHTML = '';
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

    corridorEl.innerHTML = parts.join('');
    corridorEl.hidden = false;
  };

  /** Extra saved stations. Home and Work live in the quick tiles at the top. */
  const renderCommuteBar = (store: StoreData): void => {
    if (store.pins.length === 0) {
      commuteEl.hidden = true;
      commuteEl.innerHTML = '';
      return;
    }

    const buttons: string[] = [];
    for (const pin of store.pins) {
      const pinSt = idx.stationMap.get(pin.stationId);
      if (!pinSt) continue;
      buttons.push(
        `<button type="button" data-commute="pin" data-pin="${esc(pin.stationId)}"><span>→ ${esc(pin.label)}: ${esc(pinSt.name)}</span></button>`,
      );
    }

    commuteEl.style.gridTemplateColumns = buttons.length > 1 ? '' : '1fr';
    commuteEl.innerHTML = buttons.join('');
    commuteEl.hidden = false;
  };

  const renderNearby = (
    input: HereRenderInput,
    isEst: boolean,
  ): void => {
    const r = input.tracker.state;
    if (!r || r.nearby.length === 0) {
      nbFromEl.textContent = '';
      nbSplitEl.hidden = true;
      nbSplitEl.innerHTML = '';
      nearbyEl.innerHTML =
        '<div class="note">Start GPS, run the demo, or tap a station in Lines and choose "I\'m here".</div>';
      return;
    }

    nbFromEl.textContent = isEst
      ? 'From estimated position'
      : input.tracker.mode === 'manual'
        ? 'From manual pin'
        : 'From GPS';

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
      pushNbCard('Local', localNearest);
      pushNbCard('Metro', metroNearest);
      if (cards.length > 0) {
        nbSplitEl.innerHTML = cards.join('');
        nbSplitEl.hidden = false;
      } else {
        nbSplitEl.hidden = true;
        nbSplitEl.innerHTML = '';
      }
    } else {
      nbSplitEl.hidden = true;
      nbSplitEl.innerHTML = '';
    }

    const nearbyKey = r.nearby
      .slice(0, 6)
      .map((n) => n.stationId)
      .join(',');
    const nearbyChanged = nearbyKey !== lastNearbyKey;
    lastNearbyKey = nearbyKey;
    nearbyEl.classList.remove('here-enter');

    nearbyEl.innerHTML = r.nearby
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
      .join('');
    if (nearbyChanged) replay(nearbyEl, 'here-enter');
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
      el.classList.toggle('passed', at !== null && tracker.dir !== 0 && (i - at) * tracker.dir < 0);
    });
    const trainEl = stripEl.querySelector<HTMLElement>('.strip-train')!;
    trainEl.hidden = at === null;
    if (at !== null) trainEl.style.setProperty('--at', at.toFixed(3));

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
    const { tracker, store } = input;
    const now = new Date(input.nowMs ?? Date.now());
    const r = tracker.state;
    const notes: string[] = [];
    const sunday = sundayBlockNote(now);
    if (sunday) {
      notes.push(`<div class="day-note"><span class="lab">Sunday block</span>${esc(sunday)}</div>`);
    }
    const night = nightNote(now, line?.id ?? null);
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
      `<button type="button" data-action="toggle-local" class="${store.showLocalNames ? 'on' : ''}" aria-pressed="${store.showLocalNames}">${store.showLocalNames ? 'Local names on' : 'Local names'}</button>`,
    );
    acts.push(
      `<button type="button" data-action="toggle-weekday" class="${store.weekdayArm ? 'on' : ''}" aria-pressed="${store.weekdayArm}">${store.weekdayArm ? 'Weekday arm on' : 'Weekday arm'}</button>`,
    );

    const wasOpen = moreEl.open;
    dayEl.innerHTML = `${notes.join('')}<div class="day-acts">${acts.join('')}</div>`;
    moreEl.open = wasOpen;
  };

  const renderHeroCrowd = (stationId: string | null, nowMs: number): void => {
    const crowd = stationId ? getStationCrowd(stationId, nowMs) : null;
    heroCrowdEl.hidden = !crowd;
    if (!crowd) {
      heroCrowdEl.textContent = '';
      return;
    }
    const label = crowdLabel(crowd.level);
    const noun = crowd.count === 1 ? 'report' : 'reports';
    heroCrowdEl.className = `leg-crowd leg-crowd-${crowd.level} hero-crowd`;
    heroCrowdEl.textContent = label;
    heroCrowdEl.title = `Platform crowd: ${label} · ${crowd.count} ${noun} · ${formatCrowdAge(crowd.updatedAt, nowMs)}`;
  };

  const render = (input: HereRenderInput): void => {
    lastInput = input;
    void syncStationCrowd().then((map) => {
      const sig = JSON.stringify(map);
      if (destroyed || !lastInput || sig === lastCrowdSig) return;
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
    statusEl.className = isEst ? 'status est' : !r || r.state === 'off' ? 'status idle' : 'status';
    if (!r) {
      statusLabelEl.textContent = gpsError
        ? gpsError
        : tracker.gpsActive
          ? 'Waiting for GPS'
          : 'No position yet';
      statusAccEl.textContent = '';
    } else if (r.state === 'off') {
      statusLabelEl.textContent = 'Off network';
      statusAccEl.textContent =
        tracker.mode === 'demo'
          ? 'Demo'
          : tracker.fix?.acc != null
            ? `±${Math.round(tracker.fix.acc)} m`
            : '';
    } else {
      const prefix = isEst
        ? 'Estimated · No GPS'
        : r.state === 'at'
          ? 'At station'
          : 'Between';
      statusLabelEl.textContent = line ? `${prefix} · ${shortLineName(line.name)}` : prefix;
      statusAccEl.textContent = formatStatusRight(tracker, isEst, nowMs);
    }

    // 2. Corridor bar
    renderCorridorBar(tracker, line);

    // 3. Hero + snap recalibration
    const nextId = resolveNextStationId(tracker, line);
    const nextStation = nextId ? idx.stationMap.get(nextId) ?? null : null;

    if (!r) {
      if (tracker.gpsActive && !gpsError) {
        heroPreEl.textContent = 'Locating';
        heroNameEl.textContent = 'Finding station';
      } else {
        heroPreEl.textContent = 'Standby';
        heroNameEl.textContent = 'Start tracking';
      }
      heroLinesEl.innerHTML = '';
      heroSnapEl.innerHTML = '';
    } else if (r.state === 'off') {
      const nearest = r.nearby[0];
      const nearestSt = nearest ? idx.stationMap.get(nearest.stationId) : undefined;
      heroPreEl.textContent = 'Nearest station';
      heroNameEl.textContent = nearestSt?.name ?? 'Off network';
      heroLinesEl.innerHTML = nearest ? lineChipsHtml(idx, nearest.stationId) : '';
      heroSnapEl.innerHTML = '';
    } else {
      if (r.state === 'at') {
        heroPreEl.textContent = isEst ? 'Estimated at' : 'You are at';
        heroNameEl.textContent = (r.stationId && idx.stationMap.get(r.stationId)?.name) || '—';
        heroSnapEl.innerHTML =
          r.est === true && nextId && nextStation
            ? `<button type="button" class="snap-btn" data-snap-station="${esc(nextId)}">Snap: at ${esc(nextStation.name)}</button>`
            : '';
      } else {
        const fromName = (r.fromId && idx.stationMap.get(r.fromId)?.name) || '';
        const toName = (r.toId && idx.stationMap.get(r.toId)?.name) || '';
        const aheadId = nextId ?? closestSegmentEnd(r);
        const aheadName = (aheadId && idx.stationMap.get(aheadId)?.name) || '—';
        const behindName =
          nextStation && nextStation.name === fromName ? toName : nextStation && nextStation.name === toName ? fromName : '';
        heroPreEl.textContent = !nextStation
          ? 'Nearest stop'
          : isEst
            ? 'Next stop · estimated'
            : 'Next stop';
        heroNameEl.textContent = aheadName;
        const passed = behindName ? `<span class="passed-lab">Passed ${esc(behindName)}</span>` : '';
        const snap =
          r.est === true && nextId && nextStation
            ? `<button type="button" class="snap-btn" data-snap-station="${esc(nextId)}">Snap: at ${esc(nextStation.name)}</button>`
            : '';
        heroSnapEl.innerHTML = `${passed}${snap}`;
      }

      const chipStationId = r.stationId ?? nextId ?? closestSegmentEnd(r);
      heroLinesEl.innerHTML = chipStationId ? lineChipsHtml(idx, chipStationId) : '';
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
    const nightText = lastTrainBanner(new Date(nowMs), line ? [line.id] : [], store.rideMode);
    nightEl.hidden = !nightText;
    if (nightEl.textContent !== (nightText ?? '')) nightEl.textContent = nightText ?? '';
    heroLocalEl.textContent = store.showLocalNames && localId ? (localLabel(localId) ?? '') : '';

    if (!r) {
      rideCueEl.textContent =
        tracker.gpsActive && !gpsError
          ? 'Locking onto your nearest stop — takes a few seconds.'
          : 'Press Start GPS. Then you do not have to tap anything.';
    } else if (alarm.active) {
      rideCueEl.textContent = 'Alarm is set. Leave this screen open.';
    } else if (r.state === 'off') {
      rideCueEl.textContent = 'You are off the mapped lines. Nearest stations are at the bottom.';
    } else {
      rideCueEl.textContent = 'This follows the train. Tap a stop on the line only if you want a wake-up.';
    }

    // 4. Metric cells
    cellsEl.hidden = !r;
    cellNextEl.textContent = nextStation
      ? nextStation.name
      : r?.state === 'between' && r.toId
        ? 'Set dir'
        : '—';

    if (!r) {
      cellDistLabEl.textContent = 'Distance';
      cellDistEl.textContent = '—';
    } else if (r.state === 'off') {
      const distVal = r.nearby[0]?.distM ?? r.distM;
      cellDistLabEl.textContent = 'To station';
      cellDistEl.textContent = Number.isFinite(distVal) ? fmtDist(distVal) : '—';
    } else if (nextId && line && tracker.t != null) {
      const nextIdx = line.stations.indexOf(nextId);
      const distM = nextIdx >= 0 ? Math.abs(line.cumDist[nextIdx] - tracker.t) : r.distM;
      cellDistLabEl.textContent = 'To next';
      cellDistEl.innerHTML = `${esc(fmtDist(distM))}${isEst ? '<span class="est-badge">Estimated</span>' : ''}`;
    } else {
      cellDistLabEl.textContent = 'Distance';
      cellDistEl.textContent =
        !isEst && Number.isFinite(r.distM) ? fmtDist(r.distM) : '—';
    }

    if (isEst && line) {
      const estKmh = Math.round(line.avgSpeedKmh * 0.8);
      cellSpdEl.innerHTML = `${estKmh} km/h<span class="est-badge">Estimated</span>`;
    } else if (tracker.speedMps != null && tracker.mode !== 'manual' && !isEst) {
      cellSpdEl.textContent = `${Math.round(tracker.speedMps * 3.6)} km/h`;
    } else {
      cellSpdEl.textContent = '—';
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
    moreSummaryEl.textContent = strings.more;
    nearbySummaryEl.textContent = strings.nearby;
    if (helpSummaryEl) helpSummaryEl.textContent = strings.helplines;
    testAlarmBtn.textContent = strings.testAlarm;
    batteryBtn.textContent = store.batterySaver ? `${strings.batterySaver} · On` : strings.batterySaver;
    batteryBtn.setAttribute('aria-pressed', String(Boolean(store.batterySaver)));
    batteryBtn.classList.toggle('inv', Boolean(store.batterySaver));
    for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-lang]')) {
      const on = btn.dataset.lang === (store.lang ?? 'en');
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }

    // 6. Action buttons + WakeLock warning
    gpsBtn.textContent = tracker.gpsActive
      ? strings.stopGps
      : gpsError
        ? 'Retry GPS'
        : strings.startGps;
    gpsBtn.classList.toggle('inv', !tracker.gpsActive);

    const canToggleEst =
      (tracker.mode === 'manual' && tracker.dir !== 0) ||
      (tracker.mode === 'gps' && Boolean(tracker.estimating || tracker.estPaused));

    if (canToggleEst) {
      thirdBtn.textContent = tracker.estimating ? 'Pause estimate' : 'Resume estimate';
      thirdBtn.setAttribute('data-third-mode', 'est');
    } else if (tracker.mode === 'demo') {
      thirdBtn.textContent = 'Stop demo';
      thirdBtn.setAttribute('data-third-mode', 'demo');
    } else {
      thirdBtn.textContent = 'Demo ride';
      thirdBtn.setAttribute('data-third-mode', 'demo');
    }

    const showGpsPrimary = !tracker.gpsActive && tracker.mode !== 'demo' && !canToggleEst;
    const showThirdPrimary = tracker.mode === 'demo' || canToggleEst;
    if (showGpsPrimary) actsEl.append(gpsBtn);
    else moreActsEl.append(gpsBtn);
    if (showThirdPrimary) actsEl.append(thirdBtn);
    else moreActsEl.append(thirdBtn);
    actsEl.hidden = !showGpsPrimary && !showThirdPrimary;

    if (!isTrackingOrAlarming(input) && !userWantsWakeLock) {
      wakeWarnVisible = false;
    }
    syncWakeUi();

    // 7. Transfer walk countdown timer & alarm prefs
    const wt = input.walkTimer;
    if (wt && wt.remainingSec > 0) {
      walkTimerEl.hidden = false;
      const mins = Math.floor(wt.remainingSec / 60);
      const secs = wt.remainingSec % 60;
      walkTimerLabelEl.textContent = `Walk to transfer · ${wt.targetName}`;
      walkTimerTimeEl.textContent = `${mins}:${String(secs).padStart(2, '0')}`;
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
    alarmKindLabEl.textContent = trip ? 'Active trip alarm' : 'Stop alarm';
    alarmTitleEl.textContent = formatTripHeadline(trip, alarm);
    alarmMsgEl.textContent = alarm.active
      ? alarm.message
      : 'Off until you tap the stop where you get down.';

    // Live ETA slim animated progress bar inside active trip alarm
    if (alarm.active) {
      const totalStops = trip?.plan.totalStops ?? 0;
      // Unknown until the direction of travel is known. Never read that as arriving.
      const left = alarm.stopsLeft ?? null;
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
      if (metaEl.textContent !== etaText) metaEl.textContent = etaText;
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
      alarmBtns.push('<button type="button" data-action="clear-alarm">Clear</button>');
    }
    alarmActsEl.innerHTML = alarmBtns.join('');

    // Multi-leg journey progress bar
    if (trip && trip.plan.legs.length > 0) {
      tripProgressEl.hidden = false;
      tripProgressEl.innerHTML = trip.plan.legs
        .map((leg, i) => {
          const stateCls = i < trip.activeLegIndex ? 'done' : i === trip.activeLegIndex ? 'cur' : 'next';
          const label =
            leg.kind === 'walk'
              ? `Walk · ${Math.max(1, Math.round(leg.minutes))}m`
              : `${idx.lineMap.get(leg.lineId)?.code ?? leg.lineId} → ${idx.stationMap.get(leg.toId)?.name ?? leg.toId}`;
          return `<span class="tp-step ${stateCls}">${esc(label)}</span>`;
        })
        .join('');
    } else {
      tripProgressEl.hidden = true;
      tripProgressEl.innerHTML = '';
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
      coachCardEl.innerHTML = `
        <div class="coach-hd">
          <div class="lab">${esc(strings.coachGuide)}</div>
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
      `;
    } else {
      coachCardEl.hidden = true;
      coachCardEl.innerHTML = '';
    }

    // Home / Work tiles with live ETAs
    const curId =
      r && r.state !== 'off'
        ? r.state === 'at'
          ? (r.stationId ?? null)
          : (nextId ?? closestSegmentEnd(r) ?? r.nearby[0]?.stationId ?? null)
        : (r?.nearby[0]?.stationId ?? null);
    const etaFor = (destId: string | null): string => {
      if (!destId) return 'Tap to save';
      if (!curId || curId === destId) return idx.stationMap.get(destId)?.name ?? 'Ready';
      const p = planRoute(idx, curId, destId, {
        trainSpeed: store.trainSpeed,
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
      });
      return p ? `~${Math.max(1, Math.round(p.totalMinutes))} min` : (idx.stationMap.get(destId)?.name ?? 'Ready');
    };
    // Near Home on a weekday morning, or near Work in the evening: that commute goes first.
    const isNear = (savedId: string | null): boolean =>
      Boolean(
        savedId &&
          (curId === savedId ||
            r?.nearby.some((n) => n.stationId === savedId && n.distM <= NEAR_SAVED_M)),
      );
    const promoted =
      !alarm.active && store.home !== store.work
        ? suggestedCommute(new Date(nowMs), isNear(store.home), isNear(store.work))
        : null;
    const suggested = promoted && store[promoted] ? promoted : null;
    const commuteTile = (target: 'home' | 'work'): string => {
      const destName = idx.stationMap.get(store[target] ?? '')?.name;
      const eta = etaFor(store[target]);
      const sub = destName && destName !== eta ? `${eta} · ${destName}` : eta;
      return `
      <button type="button" class="quick-tile${target === suggested ? ' is-suggested' : ''}" data-quick-tile="${target}">
        <span class="qt-ic" aria-hidden="true">${target === 'home' ? iconHome(18) : iconWork(18)}</span>
        <span class="qt-lab">${target === 'home' ? 'Go Home' : 'Go Work'}</span>
        <span class="qt-sub">${esc(sub)}</span>
      </button>`;
    };
    const quickHtml =
      suggested === 'work' ? commuteTile('work') + commuteTile('home') : commuteTile('home') + commuteTile('work');
    if (quickGridEl.dataset.sig !== quickHtml) {
      quickGridEl.dataset.sig = quickHtml;
      quickGridEl.innerHTML = quickHtml;
    }

    // Smart time-of-day commute prompt
    const nowH = new Date(input.nowMs ?? Date.now()).getHours();
    const isWeekday = (() => {
      const d = new Date(input.nowMs ?? Date.now()).getDay();
      return d >= 1 && d <= 5;
    })();
    if (!suggested && !alarm.active && isWeekday && nowH >= 7 && nowH < 11 && store.work) {
      smartCommuteEl.hidden = false;
      smartCommuteEl.innerHTML = `<button type="button" data-commute="work">Morning commute → ${esc(idx.stationMap.get(store.work)?.name ?? 'Work')}</button>`;
    } else if (!suggested && !alarm.active && isWeekday && nowH >= 17 && nowH < 21 && store.home) {
      smartCommuteEl.hidden = false;
      smartCommuteEl.innerHTML = `<button type="button" data-commute="home">Heading back → ${esc(idx.stationMap.get(store.home)?.name ?? 'Home')}</button>`;
    } else {
      smartCommuteEl.hidden = true;
      smartCommuteEl.innerHTML = '';
    }

    const FIRST_HINT_KEY = 'stn-first-hint-done';
    let hintDismissed = false;
    try {
      hintDismissed = localStorage.getItem(FIRST_HINT_KEY) === '1';
    } catch {
      hintDismissed = false;
    }
    firstHintEl.hidden = hintDismissed || Boolean(store.home || store.work) || Boolean(r && r.state !== 'off');

    // 8. Commute bar, everyday board, nearby (auto-open Nearby only ONCE on entering 'off' state)
    renderCommuteBar(store);
    if (r?.state === 'off') {
      const nearestDist = r.nearby[0]?.distM ?? Infinity;
      if (!autoOpenedNearbyForOff && nearestDist <= 25_000) {
        nearbyFoldEl.open = true;
        autoOpenedNearbyForOff = true;
      }
    } else {
      autoOpenedNearbyForOff = false;
    }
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

  const onContainerClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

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
      const which = commuteBtn.getAttribute('data-commute');
      if (which === 'home' || which === 'work') {
        void requestNotificationPermission();
        callbacks.onQuickCommute(which);
      } else if (which === 'pin') {
        const pinId = commuteBtn.getAttribute('data-pin');
        if (pinId) {
          void requestNotificationPermission();
          callbacks.onPinCommute?.(pinId);
        }
      }
      return;
    }

    const stationEl = target.closest<HTMLElement>('[data-s]');
    if (stationEl) {
      const stationId = stationEl.getAttribute('data-s');
      if (stationId) callbacks.onSelectStation(stationId);
      return;
    }

    const qtBtn = target.closest<HTMLElement>('[data-quick-tile]');
    if (qtBtn) {
      const kind = qtBtn.dataset.quickTile;
      if (kind === 'home' || kind === 'work') {
        void requestNotificationPermission();
        callbacks.onQuickCommute(kind);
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
      case 'toggle-gps':
        callbacks.onToggleGps();
        break;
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
          callbacks.onToggleDemo();
        }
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
      case 'toggle-battery':
        callbacks.onToggleBattery?.();
        break;
      case 'walk-next':
        callbacks.onSkipWalkTimer?.();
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
    destroy,
  };
}
