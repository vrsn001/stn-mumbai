import type { AlarmStatus } from '../core/alarm';
import {
  coachCard,
  crowdBand,
  fastDecision,
  fasterWalk,
  liveShareText,
  localLabel,
  nightNote,
  sundayBlockNote,
  weekdayArmReady,
  type TravelDir,
} from '../core/everyday';
import { fmtDist, lumContrast, walkMinutes } from '../core/geo';
import type { IndexedLine, NetworkIndex } from '../core/networkIndex';
import type { StoreData } from '../core/store';
import type { TrackerState } from '../core/tracker';
import { hasMoreRideLegs, type ActiveTrip } from '../core/trip';
import { requestNotificationPermission } from './alarmOverlay';
import { esc, lineChipsHtml, shortLineName, stationPrimaryLine } from './dom';
import { iconAlert, iconHome, iconSwap, iconWork } from './icons';

export interface HereRenderInput {
  tracker: TrackerState;
  store: StoreData;
  alarm: AlarmStatus;
  gpsError?: string | null;
  nowMs?: number;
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
  onPinCommute?: (stationId: string) => void;
  onMissed?: () => void;
  onShare?: (text: string) => void;
  onToggleLocal?: () => void;
  onToggleWeekday?: () => void;
  onReverse?: () => void;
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
  if (tracker.mode === 'demo') return 'DEMO';
  if (isEst) {
    if (tracker.lastFixTime > 0) {
      const secs = Math.max(0, Math.round((nowMs - tracker.lastFixTime) / 1000));
      return `${secs}s NO GPS`;
    }
    return 'NO GPS';
  }
  if (tracker.mode === 'manual') return 'MANUAL';
  if (tracker.fix?.acc != null) return `±${Math.round(tracker.fix.acc)} m`;
  return '';
}

function formatTripHeadline(trip: ActiveTrip | null, alarm: AlarmStatus): string {
  if (!alarm.active || !alarm.targetName) return 'OFF';
  if (!trip) return `FINAL STOP · ${alarm.targetName}`;

  const rideIndices = trip.plan.legs
    .map((leg, i) => (leg.kind === 'ride' ? i : -1))
    .filter((i) => i >= 0);
  const totalRides = rideIndices.length;
  const curPos = rideIndices.indexOf(trip.activeLegIndex) + 1;

  if (totalRides > 1 && curPos > 0) {
    return alarm.kind === 'interchange'
      ? `LEG ${curPos} OF ${totalRides} · CHANGE AT ${alarm.targetName}`
      : `LEG ${curPos} OF ${totalRides} · FINAL STOP · ${alarm.targetName}`;
  }

  return alarm.kind === 'interchange'
    ? `CHANGE AT ${alarm.targetName}`
    : `FINAL STOP · ${alarm.targetName}`;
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
    <div class="status">
      <span class="status-label">NO POSITION YET</span>
      <span class="status-acc"></span>
    </div>
    <div class="corridor-bar" hidden></div>
    <div class="hero">
      <div class="lab hero-pre">STANDBY</div>
      <div class="big hero-name">START TRACKING</div>
      <div class="hero-local local-name"></div>
      <div class="lines hero-lines"></div>
      <div class="hero-snap"></div>
    </div>
    <p class="ride-cue"></p>
    <div class="cells">
      <div><div class="lab">NEXT</div><div class="val cell-next">—</div></div>
      <div><div class="lab cell-dist-lab">DISTANCE</div><div class="val cell-dist">—</div></div>
      <div><div class="lab">SPEED</div><div class="val cell-spd">—</div></div>
    </div>
    <div class="strip-lab lab" hidden>TAP YOUR STOP BELOW. THAT IS THE ONLY TAP THAT MATTERS.</div>
    <div class="strip" style="display:none"></div>
    <div class="here-lower">
      <div class="here-main">
        <div class="acts">
          <button type="button" class="inv" data-action="toggle-gps">START GPS</button>
        </div>
        <div class="wakelock-warn" role="alert">
          ${iconAlert(16)}
          <span>SCREEN UNLOCKED / BACKGROUNDED — KEEP TAB OPEN FOR ALARM</span>
        </div>
        <div class="alarm">
          <div class="t">
            <div class="lab alarm-kind-lab">STOP ALARM</div>
            <div class="big alarm-title">OFF</div>
            <div class="lab alarm-msg">Pick a station or plan a route: it buzzes one stop before.</div>
          </div>
          <div class="alarm-acts"></div>
        </div>
        <div class="commute-bar" hidden></div>
        <details class="more-tools">
          <summary>MORE</summary>
          <div class="more-acts">
            <button type="button" data-action="toggle-wake" aria-pressed="false">SCREEN ON</button>
            <button type="button" data-action="act-third">DEMO RIDE</button>
          </div>
          <div class="day-board"></div>
        </details>
      </div>
      <details class="nearby-fold">
        <summary>NEARBY</summary>
        <div class="sec"><span class="lab" id="nbFrom"></span></div>
        <div class="rows" id="nearby">
          <div class="note">Start GPS, run the demo, or tap a station in Lines and choose "I'm here".</div>
        </div>
      </details>
    </div>
  `;

  const statusEl = container.querySelector<HTMLElement>('.status')!;
  const statusLabelEl = container.querySelector<HTMLElement>('.status-label')!;
  const statusAccEl = container.querySelector<HTMLElement>('.status-acc')!;
  const corridorEl = container.querySelector<HTMLElement>('.corridor-bar')!;
  const heroPreEl = container.querySelector<HTMLElement>('.hero-pre')!;
  const heroNameEl = container.querySelector<HTMLElement>('.hero-name')!;
  const heroLocalEl = container.querySelector<HTMLElement>('.hero-local')!;
  const dayEl = container.querySelector<HTMLElement>('.day-board')!;
  const heroLinesEl = container.querySelector<HTMLElement>('.hero-lines')!;
  const heroSnapEl = container.querySelector<HTMLElement>('.hero-snap')!;
  const rideCueEl = container.querySelector<HTMLElement>('.ride-cue')!;
  const stripLabEl = container.querySelector<HTMLElement>('.strip-lab')!;
  const moreEl = container.querySelector<HTMLDetailsElement>('.more-tools')!;
  const moreActsEl = container.querySelector<HTMLElement>('.more-acts')!;
  const nearbyFoldEl = container.querySelector<HTMLDetailsElement>('.nearby-fold')!;
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(min-width: 1024px)').matches
  ) {
    nearbyFoldEl.open = true;
  }
  const actsEl = container.querySelector<HTMLElement>('.acts')!;
  const cellNextEl = container.querySelector<HTMLElement>('.cell-next')!;
  const cellDistLabEl = container.querySelector<HTMLElement>('.cell-dist-lab')!;
  const cellDistEl = container.querySelector<HTMLElement>('.cell-dist')!;
  const cellSpdEl = container.querySelector<HTMLElement>('.cell-spd')!;
  const stripEl = container.querySelector<HTMLElement>('.strip')!;
  const gpsBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-gps"]')!;
  const wakeBtn = container.querySelector<HTMLButtonElement>('[data-action="toggle-wake"]')!;
  const thirdBtn = container.querySelector<HTMLButtonElement>('[data-action="act-third"]')!;
  const wakeWarnEl = container.querySelector<HTMLElement>('.wakelock-warn')!;
  const alarmEl = container.querySelector<HTMLElement>('.alarm')!;
  const alarmKindLabEl = container.querySelector<HTMLElement>('.alarm-kind-lab')!;
  const alarmTitleEl = container.querySelector<HTMLElement>('.alarm-title')!;
  const alarmMsgEl = container.querySelector<HTMLElement>('.alarm-msg')!;
  const alarmActsEl = container.querySelector<HTMLElement>('.alarm-acts')!;
  const commuteEl = container.querySelector<HTMLElement>('.commute-bar')!;
  const nbFromEl = container.querySelector<HTMLElement>('#nbFrom')!;
  const nearbyEl = container.querySelector<HTMLElement>('#nearby')!;

  let lastInput: HereRenderInput | null = null;
  let lastScrolledStationId: string | null = null;
  let userWantsWakeLock = false;
  let wakeSentinel: WakeLockSentinelLike | null = null;
  let wakeWarnVisible = false;
  let manualReleasing = false;

  const syncWakeUi = (): void => {
    const active = Boolean(wakeSentinel && !wakeSentinel.released);
    wakeBtn.textContent = active ? 'SCREEN KEPT ON' : 'SCREEN ON';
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

    const parts: string[] = ['<span class="lab">CORRIDOR</span>'];

    if (ambiguousId) {
      const altLine = idx.lineMap.get(ambiguousId);
      const code = altLine?.code ?? ambiguousId;
      parts.push(
        `<button type="button" data-switch-line="${esc(ambiguousId)}" title="Switch to ${esc(altLine?.name ?? ambiguousId)}">ON ${esc(code)} INSTEAD?</button>`,
      );
    }

    if (line) {
      let dirLabel = 'REVERSE DIR';
      if (tracker.dir !== 0) {
        const termId =
          tracker.dir > 0 ? line.stations[line.stations.length - 1] : line.stations[0];
        const termName = idx.stationMap.get(termId)?.name ?? '';
        if (termName) {
          dirLabel = `TOWARDS ${termName}`;
        }
      }
      parts.push(
        `<button type="button" data-action="flip-dir" title="Reverse travel direction">${iconSwap(14)}<span>${esc(dirLabel)}</span></button>`,
      );
    }

    if (isManual) {
      parts.push('<button type="button" data-action="use-live-gps">USE LIVE GPS</button>');
    }

    corridorEl.innerHTML = parts.join('');
    corridorEl.hidden = false;
  };

  const renderCommuteBar = (store: StoreData): void => {
    const homeSt = store.home ? idx.stationMap.get(store.home) : undefined;
    const workSt = store.work ? idx.stationMap.get(store.work) : undefined;

    if (!homeSt && !workSt && store.pins.length === 0) {
      commuteEl.hidden = true;
      commuteEl.innerHTML = '';
      return;
    }

    const buttons: string[] = [];
    if (homeSt) {
      buttons.push(
        `<button type="button" data-commute="home">${iconHome(16)}<span>→ HOME: ${esc(homeSt.name)}</span></button>`,
      );
    }
    if (workSt) {
      buttons.push(
        `<button type="button" data-commute="work">${iconWork(16)}<span>→ WORK: ${esc(workSt.name)}</span></button>`,
      );
    }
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
      nearbyEl.innerHTML =
        '<div class="note">Start GPS, run the demo, or tap a station in Lines and choose "I\'m here".</div>';
      return;
    }

    nbFromEl.textContent = isEst
      ? 'FROM EST. POSITION'
      : input.tracker.mode === 'manual'
        ? 'FROM MANUAL PIN'
        : 'FROM GPS';

    const opts = {
      includeUpcoming: input.store.includeUpcoming,
      includeSuspended: input.store.includeSuspended,
    };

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
          <span class="d">${esc(fmtDist(item.distM))} · ${walkMinutes(item.distM)} min</span>
        </button>`;
      })
      .join('');
  };

  const renderStrip = (
    line: IndexedLine | null,
    hasActiveLinePos: boolean,
    curStationId: string | null,
    destId: string | null,
  ): void => {
    if (!line || !hasActiveLinePos) {
      stripEl.style.display = 'none';
      stripEl.innerHTML = '';
      lastScrolledStationId = null;
      return;
    }

    stripEl.style.display = '';
    stripEl.innerHTML = line.stations
      .map((sid) => {
        const name = idx.stationMap.get(sid)?.name ?? sid;
        const meCls = sid === curStationId ? ' me' : '';
        const destCls = sid === destId ? ' dest' : '';
        return `<button type="button" class="s${meCls}${destCls}" data-s="${esc(sid)}"><i></i>${esc(name)}</button>`;
      })
      .join('');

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
      notes.push(`<div class="day-note"><span class="lab">SUNDAY BLOCK</span>${esc(sunday)}</div>`);
    }
    const night = nightNote(now, line?.id ?? null);
    if (night) {
      notes.push(`<div class="day-note"><span class="lab">LAST TRAIN · EST.</span>${esc(night)}</div>`);
    }

    const dir = (tracker.dir === 0 ? 0 : tracker.dir > 0 ? 1 : -1) as TravelDir;
    if (line && r && r.state !== 'off') {
      const crowd = crowdBand(now, line.id, dir, line.kind);
      notes.push(`<div class="day-note"><span class="lab">${esc(crowd.band)}</span>${esc(crowd.detail)}</div>`);
      if (dir !== 0) {
        const cityEnd = idx.stationMap.get(line.stations[0])?.name ?? 'the city end';
        const coach = coachCard(line, dir, cityEnd);
        notes.push(
          `<div class="day-note"><span class="lab">${esc(coach.title)}</span>${coach.lines.map((lineText) => esc(lineText)).join(' ')}</div>`,
        );
      }
    }

    const destId = store.activeTrip?.plan.toId ?? store.singleDest ?? store.routeTo ?? store.work;
    const originId =
      r && r.state === 'at'
        ? (r.stationId ?? null)
        : r && r.state === 'between'
          ? dir >= 0
            ? (r.toId ?? r.fromId ?? null)
            : (r.fromId ?? r.toId ?? null)
          : null;

    if (originId && destId && originId !== destId) {
      const decision = fastDecision(idx, originId, destId, now, {
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
      });
      if (decision) {
        notes.push(
          `<div class="day-note"><span class="lab">${esc(decision.verdict)}</span>${esc(decision.detail)}</div>`,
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
          `<div class="day-note"><span class="lab">WALK TO A FASTER LINE</span>Walk ${shortcut.walkMin} min to ${esc(name)} and save about ${shortcut.saveMin} min.</div>`,
        );
      }
    }

    const atHome = Boolean(store.home && originId === store.home);
    if (weekdayArmReady(now, atHome, store.weekdayArm) && store.work) {
      notes.push('<div class="day-note"><span class="lab">WEEKDAY</span>You are at home. Arm the work trip.</div>');
    }

    const acts: string[] = [];
    if (r && r.state !== 'off' && dir !== 0) {
      acts.push('<button type="button" data-action="missed">I PASSED THIS STOP</button>');
      acts.push('<button type="button" data-action="share-live">SHARE WHERE I AM</button>');
    }
    if (line && corridorEl.hidden) {
      acts.push('<button type="button" data-action="flip-dir">WRONG DIRECTION</button>');
    }
    if (store.lastTrip) {
      acts.push('<button type="button" data-action="reverse-last">REVERSE LAST TRIP</button>');
    }
    if (weekdayArmReady(now, atHome, store.weekdayArm)) {
      acts.push('<button type="button" data-commute="work">ARM WORK TRIP</button>');
    }
    acts.push(
      `<button type="button" data-action="toggle-local" class="${store.showLocalNames ? 'on' : ''}" aria-pressed="${store.showLocalNames}">${store.showLocalNames ? 'LOCAL NAMES ON' : 'LOCAL NAMES'}</button>`,
    );
    acts.push(
      `<button type="button" data-action="toggle-weekday" class="${store.weekdayArm ? 'on' : ''}" aria-pressed="${store.weekdayArm}">${store.weekdayArm ? 'WEEKDAY ARM ON' : 'WEEKDAY ARM'}</button>`,
    );

    const wasOpen = moreEl.open;
    dayEl.innerHTML = `${notes.join('')}<div class="day-acts">${acts.join('')}</div>`;
    moreEl.open = wasOpen;
  };

  const render = (input: HereRenderInput): void => {
    lastInput = input;
    const { tracker, store, alarm, gpsError } = input;
    const nowMs = input.nowMs ?? Date.now();
    const r = tracker.state;
    const line = tracker.line ? idx.lineMap.get(tracker.line) ?? null : null;
    const isEst = Boolean(r && r.state !== 'off' && (r.est || tracker.estimating));

    // Line color cascade on #v-here
    const lc = line && r?.state !== 'off' ? line.color : 'var(--ink)';
    const lcText = line && r?.state !== 'off' ? lumContrast(line.color) : 'var(--bg)';
    container.style.setProperty('--lc', lc);
    container.style.setProperty('--lcText', lcText);

    // 1. Status strip
    statusEl.className = isEst ? 'status est' : 'status';
    if (!r) {
      statusLabelEl.textContent = gpsError
        ? gpsError
        : tracker.gpsActive
          ? 'WAITING FOR GPS'
          : 'NO POSITION YET';
      statusAccEl.textContent = '';
    } else if (r.state === 'off') {
      statusLabelEl.textContent = 'OFF NETWORK';
      statusAccEl.textContent =
        tracker.mode === 'demo'
          ? 'DEMO'
          : tracker.fix?.acc != null
            ? `±${Math.round(tracker.fix.acc)} m`
            : '';
    } else {
      const prefix = isEst
        ? 'ESTIMATED · NO GPS'
        : r.state === 'at'
          ? 'AT STATION'
          : 'BETWEEN';
      statusLabelEl.textContent = line ? `${prefix} · ${shortLineName(line.name)}` : prefix;
      statusAccEl.textContent = formatStatusRight(tracker, isEst, nowMs);
    }

    // 2. Corridor bar
    renderCorridorBar(tracker, line);

    // 3. Hero + snap recalibration
    const nextId = resolveNextStationId(tracker, line);
    const nextStation = nextId ? idx.stationMap.get(nextId) ?? null : null;

    if (!r) {
      heroPreEl.textContent = 'STANDBY';
      heroNameEl.textContent = 'START TRACKING';
      heroLinesEl.innerHTML = '';
      heroSnapEl.innerHTML = '';
    } else if (r.state === 'off') {
      const nearest = r.nearby[0];
      const nearestSt = nearest ? idx.stationMap.get(nearest.stationId) : undefined;
      heroPreEl.textContent = 'NEAREST STATION';
      heroNameEl.textContent = nearestSt?.name ?? 'OFF NETWORK';
      heroLinesEl.innerHTML = nearest ? lineChipsHtml(idx, nearest.stationId) : '';
      heroSnapEl.innerHTML = '';
    } else {
      if (r.state === 'at') {
        heroPreEl.textContent = isEst ? 'ESTIMATED AT' : 'YOU ARE AT';
        heroNameEl.textContent = (r.stationId && idx.stationMap.get(r.stationId)?.name) || '—';
        heroSnapEl.innerHTML =
          r.est === true && nextId && nextStation
            ? `<button type="button" class="snap-btn" data-snap-station="${esc(nextId)}">SNAP: AT ${esc(nextStation.name)}</button>`
            : '';
      } else {
        const fromName = (r.fromId && idx.stationMap.get(r.fromId)?.name) || '';
        const toName = (r.toId && idx.stationMap.get(r.toId)?.name) || '';
        const aheadName = nextStation?.name || toName || fromName || '—';
        const behindName =
          nextStation && nextStation.name === fromName ? toName : nextStation && nextStation.name === toName ? fromName : '';
        heroPreEl.textContent = isEst ? 'NEXT STOP · EST.' : 'NEXT STOP';
        heroNameEl.textContent = aheadName;
        const passed = behindName ? `<span class="passed-lab">Passed ${esc(behindName)}</span>` : '';
        const snap =
          r.est === true && nextId && nextStation
            ? `<button type="button" class="snap-btn" data-snap-station="${esc(nextId)}">SNAP: AT ${esc(nextStation.name)}</button>`
            : '';
        heroSnapEl.innerHTML = `${passed}${snap}`;
      }

      const chipStationId = r.stationId ?? nextId ?? r.toId ?? r.fromId;
      heroLinesEl.innerHTML = chipStationId ? lineChipsHtml(idx, chipStationId) : '';
    }

    const localId =
      r?.state === 'at'
        ? (r.stationId ?? null)
        : r?.state === 'off'
          ? (r.nearby[0]?.stationId ?? null)
          : nextId;
    heroLocalEl.textContent = store.showLocalNames && localId ? (localLabel(localId) ?? '') : '';

    if (!r) {
      rideCueEl.textContent = 'Press START GPS. Then you do not have to tap anything.';
    } else if (alarm.active) {
      rideCueEl.textContent = 'Alarm is set. Leave this screen open.';
    } else if (r.state === 'off') {
      rideCueEl.textContent = 'You are off the mapped lines. Nearest stations are at the bottom.';
    } else {
      rideCueEl.textContent = 'This follows the train. Tap a stop on the line only if you want a wake-up.';
    }

    // 4. Metric cells
    cellNextEl.textContent = nextStation ? nextStation.name : '—';

    if (!r) {
      cellDistLabEl.textContent = 'DISTANCE';
      cellDistEl.textContent = '—';
    } else if (r.state === 'off') {
      const distVal = r.nearby[0]?.distM ?? r.distM;
      cellDistLabEl.textContent = 'TO STATION';
      cellDistEl.textContent = Number.isFinite(distVal) ? fmtDist(distVal) : '—';
    } else if (nextId && line && tracker.t != null) {
      const nextIdx = line.stations.indexOf(nextId);
      const distM = nextIdx >= 0 ? Math.abs(line.cumDist[nextIdx] - tracker.t) : r.distM;
      cellDistLabEl.textContent = 'TO NEXT';
      cellDistEl.innerHTML = `${esc(fmtDist(distM))}${isEst ? '<span class="est-badge">EST.</span>' : ''}`;
    } else {
      cellDistLabEl.textContent = 'DISTANCE';
      cellDistEl.textContent =
        !isEst && Number.isFinite(r.distM) ? fmtDist(r.distM) : '—';
    }

    if (isEst && line) {
      const estKmh = Math.round(line.avgSpeedKmh * 0.8);
      cellSpdEl.innerHTML = `${estKmh} km/h<span class="est-badge">EST.</span>`;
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
          : (nextId ?? r.toId ?? r.fromId ?? null)
        : null;
    const destHighlightId = alarm.targetId ?? store.singleDest;
    const showStrip = Boolean(r && r.state !== 'off');
    stripLabEl.hidden = !showStrip;
    renderStrip(line, showStrip, curStripId, destHighlightId);

    // 6. Action buttons + WakeLock warning
    gpsBtn.textContent = tracker.gpsActive ? 'STOP GPS' : 'START GPS';
    gpsBtn.classList.toggle('inv', !tracker.gpsActive);

    const canToggleEst =
      (tracker.mode === 'manual' && tracker.dir !== 0) ||
      (tracker.mode === 'gps' && Boolean(tracker.estimating || tracker.estPaused));

    if (canToggleEst) {
      thirdBtn.textContent = tracker.estimating ? 'PAUSE EST.' : 'RESUME EST.';
      thirdBtn.setAttribute('data-third-mode', 'est');
    } else if (tracker.mode === 'demo') {
      thirdBtn.textContent = 'STOP DEMO';
      thirdBtn.setAttribute('data-third-mode', 'demo');
    } else {
      thirdBtn.textContent = 'DEMO RIDE';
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

    // 7. Alarm bar
    const trip = store.activeTrip;
    alarmEl.hidden = !alarm.active;
    alarmEl.classList.toggle('active', alarm.active);
    alarmKindLabEl.textContent = trip ? 'ACTIVE TRIP ALARM' : 'STOP ALARM';
    alarmTitleEl.textContent = formatTripHeadline(trip, alarm);
    alarmMsgEl.textContent = alarm.active
      ? alarm.message
      : 'Off until you tap the stop where you get down.';

    const alarmBtns: string[] = [];
    if (trip && hasMoreRideLegs(trip)) {
      alarmBtns.push('<button type="button" data-action="next-leg">NEXT LEG</button>');
    }
    if (alarm.active) {
      alarmBtns.push('<button type="button" data-action="clear-alarm">CLEAR</button>');
    }
    alarmActsEl.innerHTML = alarmBtns.join('');

    // 8. Commute bar, everyday board, nearby
    renderCommuteBar(store);
    if (r?.state === 'off') nearbyFoldEl.open = true;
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

    const actionBtn = target.closest<HTMLButtonElement>('[data-action]');
    if (!actionBtn) return;

    const action = actionBtn.getAttribute('data-action');
    switch (action) {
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
      case 'toggle-local':
        callbacks.onToggleLocal?.();
        break;
      case 'toggle-weekday':
        callbacks.onToggleWeekday?.();
        break;
      case 'reverse-last':
        callbacks.onReverse?.();
        break;
    }
  };

  container.addEventListener('click', onContainerClick);

  const dismissWakeWarn = (): void => {
    wakeWarnVisible = false;
    syncWakeUi();
  };

  const destroy = (): void => {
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
