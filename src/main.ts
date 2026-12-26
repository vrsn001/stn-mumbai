import '@fontsource-variable/google-sans-flex/rond.css';
import '@fontsource/noto-sans-devanagari/devanagari-400.css';
import '@fontsource/noto-sans-devanagari/devanagari-500.css';
import '@fontsource/noto-sans-devanagari/devanagari-700.css';
import './styles/tokens.css';
import './styles/app.css';
import './styles/features.css';
import { registerSW } from 'virtual:pwa-register';
import network from './data/network.json';
import type { NetworkData } from './data/types';
import { evaluateTripAlarm, type AlarmStatus } from './core/alarm';
import { stepAutoStopOnExit, type ExitWatchState } from './core/autoStop';
import { createGpsController, type GpsFixPayload, type GpsPermissionState } from './core/gpsController';
import { buildIndex, isLineEnabled } from './core/networkIndex';
import { planRoute, type RideLeg, type RoutePlan } from './core/router';
import {
  applyAccent,
  applyTheme,
  defaultStore,
  loadStore,
  onlyNetwork,
  patchStore,
  saveStore,
  type NetworkChoice,
  type StoreData,
  type ThemeMode,
} from './core/store';
import {
  createTrackerState,
  flipDirection,
  getInterpolatedCoord,
  onGpsFix,
  reclaimLiveGps,
  setManualPosition,
  snapToStation,
  stopGps,
  switchLine,
  tickDeadReckoning,
  toggleEstimating,
  type TrackerState,
} from './core/tracker';
import { fareBreakdown, missedStop } from './core/everyday';
import { exitTip } from './core/gates';
import { onWidgetGo, pinHomeWidget, syncHomeWidget } from './core/homeWidget';
import { isMetroFaresLoaded, loadMetroFares } from './core/metroFares';
import { createRideDetectState, detectRideMode, type RideDetectFix } from './core/rideDetect';
import { t } from './core/i18n';
import { updateLiveTripNotification } from './core/liveNotification';
import { isNative } from './core/platform';
import { listenToPhone, phoneAsked, phonePermissions, previewOnPhone, retryTripAlarm, ringOnPhone, silencePhone, syncTripAlarm } from './core/tripAlarm';
import { legStopId, singleStopId, tripStops } from './core/tripStops';
import { advanceTripLeg, createActiveTrip, getCurrentTripLeg, hasBoardedNextLeg, hasMoreRideLegs, isNearStation, nextChange } from './core/trip';
import { mountAlarmOverlay, requestNotificationPermission } from './ui/alarmOverlay';
import { mountChangeGuide } from './ui/changeGuide';
import { mountCoachGuide } from './ui/coachGuide';
import { mountCoachPicker } from './ui/coachPicker';
import { closeDialogSafe, haptic, openDialogSafe, setHapticsEnabled, showToast, warmDialog } from './ui/dom';
import { mountBus } from './ui/bus';
import { mountDrawer } from './ui/drawer';
import { mountGnssSheet } from './ui/gnssSheet';
import { mountHeader } from './ui/header';
import { mountHere } from './ui/here';
import { mountLines } from './ui/lines';
import { mountMap } from './ui/map';
import { initMaterialWeb } from './ui/material';
import { initBackButton, syncSystemBars } from './ui/nativeShell';
import { mountRoute } from './ui/route';
import { mountSatMap } from './ui/satMap';
import { mountSettings } from './ui/settings';
import { mountSheet } from './ui/sheet';
import { mountTicket } from './ui/ticket';

type Tab = 'here' | 'route' | 'map' | 'lines' | 'bus';
const TABS: Tab[] = ['here', 'route', 'map', 'lines', 'bus'];
const DR_TICK_MS = 5_000;
/** After the rider picks a network by hand, leave it alone for this long. */
const RIDE_MANUAL_HOLD_MS = 20 * 60_000;
const DEMO_TICK_MS = 1_000;
const DEMO_SPEED_MPS = 40;

const idx = buildIndex(network as NetworkData);
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

let store: StoreData = loadStore(idx);
let tracker: TrackerState = createTrackerState();
let gpsError: string | null = null;
let gpsPerm: GpsPermissionState = 'unknown';
let singleFired = false;
let rideDetect = createRideDetectState();
let rideDetected = false;
let rideHoldUntil = 0;
let mapRoute: RoutePlan | null = null;
let tab: Tab = 'here';
let demoTimer: ReturnType<typeof setInterval> | null = null;
let walkTimer: { targetName: string; endMs: number } | null = null;
let walkTick: ReturnType<typeof setInterval> | null = null;
let demoDist = 0;
let demoLineId = 'L1';
let alarm: AlarmStatus = evaluateTripAlarm(idx, null, null, false, tracker, store.alarmLeadStops);

function stopWalkTimer(): void {
  if (walkTick !== null) clearInterval(walkTick);
  walkTick = null;
  walkTimer = null;
}

const walkLeftSec = (): number => (walkTimer ? Math.max(0, Math.ceil((walkTimer.endMs - Date.now()) / 1000)) : 0);

function startWalkTimer(targetName: string, minutes: number): void {
  stopWalkTimer();
  const durSec = Math.max(60, Math.round(minutes * 60));
  walkTimer = { targetName, endMs: Date.now() + durSec * 1000 };
  walkTick = setInterval(() => {
    if (!walkTimer) {
      stopWalkTimer();
      return;
    }
    if (Date.now() >= walkTimer.endMs) {
      stopWalkTimer();
      toast('Transfer walk window done');
    }
    renderAll();
  }, 1000);
}

applyTheme(store.theme);
applyAccent(store.accent);

const locOpts = () => ({
  includeUpcoming: store.includeUpcoming,
  includeSuspended: store.includeSuspended,
  rideMode: store.rideMode,
});
const toast = (msg: string): void => showToast($('toast'), msg);

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied');
  } catch {
    toast(text);
  }
}

function currentStationId(): string | null {
  const r = tracker.state;
  if (!r || r.state === 'off') return null;
  if (r.state === 'at' && r.stationId) return r.stationId;
  return r.nearby[0]?.stationId ?? null;
}

function effectiveTheme(theme: ThemeMode): 'light' | 'dark' {
  if (theme === 'auto') {
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return theme === 'amoled' ? 'dark' : theme;
}

function setStore(patch: Partial<StoreData>): void {
  store = patchStore(idx, store, patch);
  if (patch.theme !== undefined) applyTheme(store.theme);
  if (patch.accent !== undefined) applyAccent(store.accent);
  if (patch.hapticsEnabled !== undefined) setHapticsEnabled(store.hapticsEnabled);
  settings?.update(store);
  renderAll();
}

function navigate(next: Tab): void {
  haptic(8);
  here.closePages();
  if (location.hash !== `#${next}`) location.hash = `#${next}`;
  else applyTab(next);
}

function applyTab(next: Tab): void {
  if (tab === 'map' && next !== 'map') mapRoute = null;
  tab = next;
  if (store.onBus !== (next === 'bus')) store = patchStore(idx, store, { onBus: next === 'bus' });
  for (const t of TABS) $(`v-${t}`).classList.toggle('on', t === next);
  document.querySelectorAll<HTMLElement>('.tabs [data-tab]').forEach((el) => {
    const on = el.dataset.tab === next;
    el.classList.toggle('on', on);
    if (on) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  renderAll();
}

function stopRinging(): void {
  overlay.stop();
  silencePhone();
}

function runTestAlarm(): void {
  overlay.unlockAudio();
  overlay.trigger(
    {
      active: true,
      hit: true,
      kind: 'final',
      targetId: 'test',
      targetName: 'Test alarm · All good',
      stopsLeft: 1,
      distM: 500,
      message: 'Previewing your alert mode.',
    },
    store.alarmMode,
    null,
    isNative,
  );
  if (isNative) previewOnPhone(store.alarmMode);
  setTimeout(() => {
    stopRinging();
    renderAll();
  }, 2200);
}

const settings = mountSettings($('settings'), {
  onPatch: (patch) => {
    const prevBattery = store.batterySaver;
    setStore(patch);
    if (patch.batterySaver !== undefined && patch.batterySaver !== prevBattery) {
      gps.restartIfWatching();
    }
  },
  onTestAlarm: runTestAlarm,
  onClearData: () => {
    try {
      localStorage.clear();
    } catch {
      // Ignore storage errors.
    }
    store = defaultStore();
    saveStore(store);
    applyTheme(store.theme);
    applyAccent(store.accent);
    mapRoute = null;
    stopWalkTimer();
    settings.update(store);
    renderAll();
    toast('Local data cleared');
  },
  onToast: toast,
});

// ---- UI mounts ----------------------------------------------------------
const locHelpDlg = $('locHelp') as HTMLDialogElement;
function openLocHelp(): void {
  if (!locHelpDlg) return;
  const blocked = gpsPerm === 'denied' || gpsError === 'Location blocked';
  const title = blocked ? 'Allow live location' : 'Enable live location';
  const lead = blocked
    ? `Location is blocked for this ${isNative ? 'app' : 'site'}. Turn it back on in your ${isNative ? '' : 'browser or '}phone settings:`
    : 'STN. uses your phone GPS on-device to track stops and alert you before you arrive. Nothing is uploaded.';
  locHelpDlg.className = 'sheet loc-help-dlg';
  locHelpDlg.innerHTML = `
    <div class="p loc-help">
      <div class="loc-help-hd">
        <h3>${title}</h3>
        <button type="button" class="loc-help-close" data-loc-act="close" aria-label="Close">Close</button>
      </div>
      <p class="loc-help-lead">${lead}</p>
      <ul class="loc-help-steps">
        ${isNative ? '<li>Phone Settings → <b>Apps</b> → <b>STN. Mumbai</b> → <b>Permissions</b> → <b>Location</b> → <b>Allow while using the app</b>, with <b>precise location</b> on.</li>' : `<li><b>Android / Chrome:</b> Tap the lock or tune icon beside the URL → <b>Permissions</b> → <b>Location</b> → <b>Allow</b>.</li>
        <li><b>iPhone / Safari:</b> Settings → Apps → Safari → <b>Location</b> → <b>Allow</b> (and turn on Location Services).</li>`}
      </ul>
      <div class="loc-help-acts">
        <button type="button" class="inv" data-loc-act="retry">${blocked ? 'Try again' : 'Allow location'}</button>
        <button type="button" data-loc-act="close">Not now</button>
      </div>
    </div>
  `;
  locHelpDlg.onclick = (ev) => {
    if (ev.target === locHelpDlg) {
      closeDialogSafe(locHelpDlg);
      return;
    }
    const act = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-loc-act]')?.dataset.locAct;
    if (act === 'close') {
      closeDialogSafe(locHelpDlg);
    } else if (act === 'retry') {
      closeDialogSafe(locHelpDlg);
      gps.start(true);
    }
  };
  openDialogSafe(locHelpDlg);
}

const LAST_FIX_KEY = 'stn-last-fix';
const GPS_PAUSED_KEY = 'stn-gps-paused';
const LAST_FIX_MAX_AGE_MS = 30 * 60_000;

function readGpsPaused(): boolean {
  try {
    return localStorage.getItem(GPS_PAUSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeGpsPaused(paused: boolean): void {
  try {
    if (paused) localStorage.setItem(GPS_PAUSED_KEY, '1');
    else localStorage.removeItem(GPS_PAUSED_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function persistLastFix(fix: { lat: number; lng: number; acc: number | null; spd: number | null; time: number }): void {
  try {
    localStorage.setItem(LAST_FIX_KEY, JSON.stringify(fix));
  } catch {
    // Ignore storage failures.
  }
}

function hydrateLastFix(): void {
  try {
    const raw = localStorage.getItem(LAST_FIX_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { lat?: number; lng?: number; acc?: number | null; spd?: number | null; time?: number };
    if (
      typeof parsed.lat !== 'number' ||
      typeof parsed.lng !== 'number' ||
      typeof parsed.time !== 'number' ||
      Date.now() - parsed.time > LAST_FIX_MAX_AGE_MS
    ) {
      return;
    }
    tracker = onGpsFix(
      tracker,
      idx,
      {
        lat: parsed.lat,
        lng: parsed.lng,
        acc: parsed.acc ?? null,
        spd: parsed.spd ?? null,
        time: parsed.time,
      },
      locOpts(),
    );
  } catch {
    // Ignore invalid cached fix.
  }
}

/** False until this GPS session has a real position. The one saved from last time may be another station. */
let freshPosition = false;
let exitWatch: ExitWatchState | null = null;

function maybeAutoStopOnExit(fix: GpsFixPayload): boolean {
  const trip = store.activeTrip;
  let key: string | null = null;
  let isFinalLeg = false;
  let destId: string | null = null;

  if (trip) {
    isFinalLeg = !hasMoreRideLegs(trip);
    const leg = getCurrentTripLeg(trip);
    if (leg && leg.kind === 'ride') {
      destId = leg.toId;
      key = `${trip.id}|${destId}`;
    }
  } else if (store.singleDest) {
    isFinalLeg = true;
    destId = store.singleDest;
    key = `single|${destId}`;
  }

  const dest = destId ? idx.stationMap.get(destId) : null;
  if (!key || !dest) {
    exitWatch = null;
    return false;
  }

  const res = stepAutoStopOnExit(exitWatch, {
    key,
    isFinalLeg,
    isLiveGps: tracker.mode === 'gps' && tracker.gpsActive,
    freshPosition,
    atDestStation: Boolean(tracker.state?.state === 'at' && tracker.state.stationId === destId),
    fixLat: fix.lat,
    fixLng: fix.lng,
    fixAcc: fix.acc ?? null,
    destLat: dest.lat,
    destLng: dest.lng,
  });
  exitWatch = res.next;
  if (!res.shouldAutoStop) return false;

  exitWatch = null;
  clearAlarm();
  stopGpsWatch();
  haptic([12, 45, 12]);
  toast('Trip complete · GPS paused to save battery');
  return true;
}

function onPosition(fix: GpsFixPayload): void {
  const isFresh = typeof fix.time === 'number' && Number.isFinite(fix.time) && fix.time > 0
    ? Date.now() - fix.time < 30_000
    : true;
  if (isFresh) freshPosition = true;
  retryTripAlarm();
  persistLastFix(fix);
  tracker = onGpsFix(tracker, idx, fix, locOpts());
  autoDetectRide(fix);
  watchForNextTrain(fix);
  if (maybeAutoStopOnExit(fix)) return;
  if (pendingCommute && tracker.state) startCommute(pendingCommute.target);
  renderAll();
}

const gps = createGpsController({
  isSecureContext: () => typeof window === 'undefined' || window.isSecureContext !== false,
  getGeolocation: () => (typeof navigator !== 'undefined' && 'geolocation' in navigator ? navigator.geolocation : undefined),
  getPermissions: () => isNative ? phonePermissions : (typeof navigator !== 'undefined' ? (navigator as Navigator & { permissions?: Permissions }).permissions : undefined),
  isBatterySaver: () => store.batterySaver,
  hasActiveFix: () => Boolean(tracker.fix),
  isActive: () => tracker.gpsActive,
  isDemoMode: () => tracker.mode === 'demo',
  getLastFixTime: () => tracker.lastFixTime,
  now: () => Date.now(),
  isUserPaused: readGpsPaused,
  setUserPaused: writeGpsPaused,
  onStart: () => {
    stopDemo();
    if (!tracker.gpsActive) freshPosition = false;
    tracker = { ...tracker, gpsActive: true, mode: tracker.mode === 'demo' ? null : tracker.mode };
  },
  onFix: onPosition,
  onStop: () => {
    freshPosition = false;
    exitWatch = null;
    rideDetect = createRideDetectState();
    rideDetected = false;
    tracker = stopGps(tracker);
    try {
      localStorage.removeItem(LAST_FIX_KEY);
    } catch {
      // Ignore storage failures.
    }
    renderAll();
  },
  onStateChange: (err, perm) => {
    // Sent with every position too. Drawing for no change would double the work of each GPS update.
    if (err === gpsError && perm === gpsPerm) return;
    gpsError = err;
    gpsPerm = perm;
    renderAll();
  },
  onBlocked: (fromUserGesture) => {
    if (fromUserGesture) openLocHelp();
  },
  onToast: toast,
});

function setRideByHand(rideMode: StoreData['rideMode']): void {
  rideDetect = createRideDetectState();
  rideDetected = false;
  rideHoldUntil = Date.now() + RIDE_MANUAL_HOLD_MS;
  // Place the rider on the new network now only when GPS is actively tracking.
  if (tracker.gpsActive && tracker.mode === 'gps' && tracker.fix) {
    tracker = onGpsFix(tracker, idx, tracker.fix, { ...locOpts(), rideMode });
  }
  setStore({ rideMode });
}

/** Switches network, restarting a demo ride on the new one. */
function switchRide(rideMode: StoreData['rideMode']): void {
  const wasDemo = tracker.mode === 'demo';
  if (wasDemo) {
    stopDemo();
    tracker = createTrackerState();
  }
  setRideByHand(rideMode);
  if (wasDemo) toggleDemo();
}

const menuState = (): Parameters<typeof drawer.open>[0] => ({
  dark: effectiveTheme(store.theme) === 'dark',
  lang: store.lang,
  networks: tab === 'bus' ? 'bus' : store.networks,
});

/** Menu choice: show both networks, or make the whole app Local-only or Metro-only. */
function chooseNetworks(networks: NetworkChoice | 'bus'): void {
  if (networks === 'bus') {
    navigate('bus');
    return;
  }
  if (tab === 'bus') navigate('here');
  if (networks === store.networks) return;
  const before = store.rideMode;
  rideDetected = false;
  setStore({ networks });
  const only = onlyNetwork(store);
  if (only && only !== before) switchRide(only);
  if (!store.routeFrom || !store.routeTo) return;
  const plan = planRoute(idx, store.routeFrom, store.routeTo, {
    trainSpeed: store.trainSpeed,
    includeUpcoming: store.includeUpcoming,
    includeSuspended: store.includeSuspended,
    rideMode: only,
  });
  if (mapRoute) mapRoute = plan;
  // A trip that needs the hidden network cannot be shown any more.
  if (plan) renderAll();
  else setStore({ routeFrom: null, routeTo: null });
}

/** Moves to the network the rider is actually on. Never touches a trip or alarm in progress. */
function autoDetectRide(fix: RideDetectFix): void {
  const busy = store.activeTrip !== null || store.singleDest !== null || alarm.active;
  if (!store.rideAuto || store.networks !== 'both' || busy || tracker.mode !== 'gps' || Date.now() < rideHoldUntil) {
    rideDetect = createRideDetectState();
    return;
  }
  const res = detectRideMode(rideDetect, idx, fix, store.rideMode, {
    includeUpcoming: store.includeUpcoming,
    includeSuspended: store.includeSuspended,
  });
  rideDetect = res.state;
  // Do not swap networks under someone planning a route or reading a dialog; try again later.
  const free = (tab === 'here' || tab === 'map') && !document.querySelector('dialog[open]');
  if (!res.detected || !free) return;

  const previous = store.rideMode;
  rideDetect = createRideDetectState();
  rideDetected = true;
  setStore({ rideMode: res.detected });
  tracker = onGpsFix(tracker, idx, fix, locOpts());
  haptic(10);
  showToast($('toast'), `Looks like you're on the ${res.detected === 'metro' ? 'Metro' : 'local train'}`, 8000, {
    label: 'Undo',
    onAction: () => setRideByHand(previous),
  });
}

function handleGpsAction(): void {
  gps.handleAction();
}

const drawer = mountDrawer($('drawer'), (item) => {
  switch (item) {
    case 'coach':
      coachGuide.open(tracker.line ?? (store.rideMode === 'metro' ? 'L1' : 'WR'));
      break;
    case 'ticket':
      openTicket();
      break;
    case 'theme':
      setStore({ theme: effectiveTheme(store.theme) === 'dark' ? 'light' : 'dark' });
      break;
    case 'settings':
      settings.open(store);
      break;
    case 'about':
      settings.open(store, 'about');
      break;
    case 'satellites':
      gnssSheet.open();
      break;
    default:
      renderHere();
      here.openPage(item);
  }
}, chooseNetworks);

const gnssSheet = mountGnssSheet($('gnss'), () => (tracker.mode === 'gps' ? (tracker.fix?.acc ?? null) : null));

const header = mountHeader($('hdr'), {
  onOpenMenu: () => drawer.open(menuState()),
  onOpenTicket: () => openTicket(),
  onGpsAction: handleGpsAction,
  onRideMode: switchRide,
});

const overlay = mountAlarmOverlay($('boom'), {
  onDismiss: (kind) => {
    stopRinging();
    if (kind === 'interchange' && store.activeTrip) {
      const legs = store.activeTrip.plan.legs;
      const walkLeg = legs.slice(store.activeTrip.activeLegIndex + 1).find((l) => l.kind === 'walk');
      const targetName =
        alarm.targetName ??
        (walkLeg ? idx.stationMap.get(walkLeg.toId)?.name : null) ??
        'next platform';
      const mins = walkLeg ? Math.max(1, walkLeg.minutes) : 4;
      startWalkTimer(targetName, mins);
      changeGuide.open(store.activeTrip, walkLeftSec());
    }
    renderAll();
  },
});

const coachPicker = mountCoachPicker($('coachPicker'), idx, () => renderAll());

/** Moves the trip to its next train and follows that line from here on. */
function boardNextLeg(): void {
  if (!store.activeTrip) return;
  const next = advanceTripLeg(store.activeTrip);
  stopWalkTimer();
  if (!next) return clearAlarm();
  const leg = next.plan.legs[next.activeLegIndex];
  store = patchStore(idx, store, { activeTrip: next });
  if (leg.kind === 'ride') followLeg(leg);
  renderAll();
}

/** A second tracker on the next train's line. The visible one stays on the old network until then. */
let nextTrain: { key: string; tracker: TrackerState } | null = null;

/** Moves the trip on by itself when the rider is on the next train but has not tapped. */
function watchForNextTrain(fix: Parameters<typeof onGpsFix>[2]): void {
  const trip = store.activeTrip;
  const ride = trip?.alertedLegs[trip.activeLegIndex] ? nextChange(trip)?.ride : null;
  if (!trip || !ride) {
    nextTrain = null;
    return;
  }
  const key = `${trip.id}|${trip.activeLegIndex}`;
  const opts = { ...locOpts(), rideMode: rideModeOf(ride) };
  let probe = onGpsFix(nextTrain?.key === key ? nextTrain.tracker : createTrackerState(), idx, fix, opts);
  if (probe.line !== ride.lineId) probe = switchLine(probe, idx, ride.lineId, Date.now(), opts);
  nextTrain = { key, tracker: probe };
  if (!hasBoardedNextLeg(idx, trip, probe)) return;
  nextTrain = null;
  stopRinging();
  boardNextLeg();
  tracker = { ...probe, gpsActive: tracker.gpsActive };
  toast('On the next train · alarm moved on');
}

const rideModeOf = ({ lineId }: RideLeg): StoreData['rideMode'] =>
  idx.lineMap.get(lineId)?.kind === 'rail' ? 'local' : 'metro';

/** Puts the tracker on the network and line of the train being boarded. */
function followLeg(leg: RideLeg): void {
  const { lineId, fromId } = leg;
  const kind = rideModeOf(leg);
  if (store.networks === 'both' && store.rideMode !== kind) setRideByHand(kind);
  const atStart = tracker.state?.nearby.some((n) => n.stationId === fromId);
  if (atStart && tracker.mode === 'gps' && tracker.line !== lineId) tracker = switchLine(tracker, idx, lineId, Date.now(), locOpts());
}

const changeGuide = mountChangeGuide($('changeGuide'), idx, {
  onBoarded: boardNextLeg,
  onPickCoach: (trip) => {
    const change = nextChange(trip);
    if (change) coachPicker.open(change.ride);
  },
});

const pinDlg = $('pinDlg') as HTMLDialogElement;
function openPinDialog(suggested: string, onSave: (label: string) => void): void {
  if (!pinDlg) {
    onSave(suggested.slice(0, 18));
    return;
  }
  const safe = suggested.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  pinDlg.className = 'sheet loc-help-dlg';
  pinDlg.innerHTML = `
    <form class="p loc-help pin-dlg" method="dialog">
      <div class="loc-help-hd">
        <h3>Save pin</h3>
        <button type="button" class="loc-help-close" data-pin-act="cancel" aria-label="Close">Close</button>
      </div>
      <label class="pin-dlg-label" for="pinNameInput">Name this station pin</label>
      <input id="pinNameInput" class="pin-dlg-input" type="text" maxlength="18" value="${safe}" placeholder="e.g. Gym, Mom's" autocomplete="off" />
      <div class="loc-help-acts">
        <button type="submit" class="inv" data-pin-act="save">Save pin</button>
        <button type="button" data-pin-act="cancel">Cancel</button>
      </div>
    </form>
  `;
  const input = pinDlg.querySelector<HTMLInputElement>('#pinNameInput')!;
  const form = pinDlg.querySelector<HTMLFormElement>('form')!;
  const closeDlg = () => closeDialogSafe(pinDlg);
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const label = input.value.trim().slice(0, 18) || suggested.slice(0, 18);
    closeDlg();
    onSave(label);
  };
  pinDlg.onclick = (ev) => {
    if (ev.target === pinDlg || (ev.target as HTMLElement | null)?.closest('[data-pin-act="cancel"]')) {
      closeDlg();
    }
  };
  openDialogSafe(pinDlg);
  setTimeout(() => {
    input.focus();
    input.select();
  }, 40);
}

function savePlace(stationId: string): void {
  if (store.pins.some((pin) => pin.stationId === stationId)) return toast('Already saved');
  if (store.pins.length >= 6) return toast('6 pins max · unpin one first');
  openPinDialog(idx.stationMap.get(stationId)?.name ?? 'Pin', (label) => {
    setStore({ pins: [...store.pins, { id: stationId, label, stationId }] });
    toast('Pin saved');
  });
}

const sheet = mountSheet($('sheet'), idx, {
  onSetHere: (stationId, lineId, dir) => {
    tracker = setManualPosition(tracker, idx, stationId, lineId, dir, Date.now(), locOpts());
    navigate('here');
    renderAll();
  },
  onAlarmHere: (stationId) => {
    singleFired = false;
    setStore({ singleDest: stationId, activeTrip: null });
    toast(`Alarm set · ${idx.stationMap.get(stationId)?.name ?? ''}`);
    navigate('here');
  },
  onRouteFrom: (stationId) => {
    mapRoute = null;
    setStore({ routeFrom: stationId });
    navigate('route');
  },
  onRouteTo: (stationId) => {
    mapRoute = null;
    setStore({ routeTo: stationId });
    navigate('route');
  },
  onSetHome: (stationId) => {
    haptic(12);
    setStore({ home: stationId });
    toast('Home saved');
  },
  onSetWork: (stationId) => {
    haptic(12);
    setStore({ work: stationId });
    toast('Work saved');
  },
  onPin: (stationId) => {
    const existing = store.pins.some((pin) => pin.stationId === stationId);
    if (existing) {
      setStore({ pins: store.pins.filter((pin) => pin.stationId !== stationId) });
      toast('Pin removed');
      return;
    }
    savePlace(stationId);
  },
  onCopyReport: (_text, copied) => toast(copied ? 'Fix report copied' : 'Copy failed'),
  onToast: toast,
});

const ticket = mountTicket($('ticket'), { onToast: toast });
const coachGuide = mountCoachGuide($('coachGuide'));

function openTicket(plan?: RoutePlan | null): void {
  const activePlan =
    plan ??
    (store.activeTrip?.plan ?? null) ??
    (store.routeFrom && store.routeTo
      ? planRoute(idx, store.routeFrom, store.routeTo, {
          trainSpeed: store.trainSpeed,
          includeUpcoming: store.includeUpcoming,
          includeSuspended: store.includeSuspended,
          rideMode: onlyNetwork(store),
        })
      : null);
  if (activePlan) {
    const rideLegs = activePlan.legs.filter((l) => l.kind === 'ride');
    const lineIds = rideLegs.map((l) => l.lineId);
    const hasRail = lineIds.some((id) => idx.lineMap.get(id)?.kind === 'rail');
    const fares = fareBreakdown(idx, activePlan);
    const bits: string[] = [];
    if (fares.railSecond !== null) {
      bits.push(`Rail 2nd ₹${fares.railSecond} (ret ₹${fares.railReturn}) · 1st ₹${fares.railFirst} · AC ₹${fares.railAc}`);
    }
    if (fares.metroSingle !== null) {
      bits.push(`Metro ₹${fares.metroSingle} (ret ₹${fares.metroReturn})`);
    }
    const official = fares.metroOfficial && fares.railSecond === null;
    if (!isMetroFaresLoaded() && fares.metroSingle !== null) {
      void loadMetroFares().then((ok) => {
        if (ok && ticket.isOpen()) openTicket(activePlan);
      });
    }
    ticket.open({
      fromName: idx.stationMap.get(activePlan.fromId)?.name ?? activePlan.fromId,
      toName: idx.stationMap.get(activePlan.toId)?.name ?? activePlan.toId,
      lineIds,
      hasRail,
      fareSummary: bits.length > 0 ? `${official ? '' : 'Est. '}${bits.join(' + ')}${official ? ' · official' : ''}` : undefined,
    });
    return;
  }
  const fallback =
    store.routeFrom && store.routeTo
      ? { fromId: store.routeFrom, toId: store.routeTo }
      : null;
  ticket.open(
    fallback
      ? {
          fromName: idx.stationMap.get(fallback.fromId)?.name ?? fallback.fromId,
          toName: idx.stationMap.get(fallback.toId)?.name ?? fallback.toId,
        }
      : null,
    store.rideMode,
  );
}

function openSheet(stationId: string): void {
  sheet.open(stationId, {
    preferredLineId: tracker.line,
    locateOpts: locOpts(),
    homeId: store.home,
    workId: store.work,
    pinned: store.pins.some((pin) => pin.stationId === stationId),
    showLocalNames: store.showLocalNames,
    gpsFix: tracker.fix,
    gpsMode: tracker.mode,
  });
}

function startTrip(plan: RoutePlan): void {
  singleFired = false;
  setStore({
    activeTrip: createActiveTrip(plan),
    singleDest: null,
    lastTrip: { fromId: plan.fromId, toId: plan.toId },
  });
  const first = plan.legs.find((leg) => leg.kind === 'ride');
  if (first?.kind === 'ride') followLeg(first);
  // The alarm can only ring if the app knows where the train is.
  const startGps = (): void => {
    if (!tracker.gpsActive && tracker.mode !== 'demo') handleGpsAction();
  };
  if (isNative) void phoneAsked().then(startGps);
  else startGps();
  if (!isNative) void requestNotificationPermission();
  // The phone rings by itself, so only the website has to prepare its sound.
  if (!isNative) overlay.unlockAudio();
  haptic(16);
  navigate('here');
  toast('Trip alarm armed');
}

function clearAlarm(): void {
  singleFired = false;
  exitWatch = null;
  stopRinging();
  setStore({ activeTrip: null, singleDest: null });
}

function stopDemo(): void {
  if (demoTimer !== null) clearInterval(demoTimer);
  demoTimer = null;
}

function stopGpsWatch(): void {
  gps.stop(true);
}

function toggleDemo(): void {
  if (tracker.mode === 'demo') {
    stopDemo();
    tracker = createTrackerState();
    renderAll();
    return;
  }
  if (gps.isWatching()) stopGpsWatch();
  const currentLine = tracker.line ? idx.lineMap.get(tracker.line) : undefined;
  const fallbackLine = store.rideMode === 'metro' ? 'L1' : 'WR';
  demoLineId =
    currentLine && isLineEnabled(currentLine, locOpts()) ? currentLine.id : fallbackLine;
  demoDist = 0;
  const line = idx.lineMap.get(demoLineId)!;
  const total = line.cumDist[line.cumDist.length - 1] ?? 0;
  overlay.unlockAudio();
  demoTimer = setInterval(() => {
    demoDist = demoDist + DEMO_SPEED_MPS * (DEMO_TICK_MS / 1000);
    if (demoDist >= total) demoDist = 0;
    const c = getInterpolatedCoord(idx, demoLineId, demoDist);
    if (!c) return;
    tracker = onGpsFix(
      tracker,
      idx,
      { lat: c.lat, lng: c.lng, acc: 10, spd: DEMO_SPEED_MPS, time: Date.now() },
      locOpts(),
      'demo',
    );
    renderAll();
  }, DEMO_TICK_MS);
  toast(`Demo ride · ${line.code}`);
}

const COMMUTE_WAIT_MS = 8_000;
let pendingCommute: { target: 'home' | 'work'; timer: ReturnType<typeof setTimeout> } | null = null;

function startCommute(target: 'home' | 'work'): void {
  clearTimeout(pendingCommute?.timer);
  pendingCommute = null;
  const dest = store[target];
  const other = target === 'home' ? store.work : store.home;
  if (!dest) return;
  const nearby = tracker.state?.nearby ?? [];
  // At home or work the saved station wins over a slightly closer one on another line.
  const from =
    (isNearStation(idx, tracker, other) ? other : null) ??
    currentStationId() ??
    nearby[0]?.stationId ??
    other;
  if (!from) return toast('No position yet · start GPS or pick "I\'m here"');
  if (from === dest) return toast(`You are already at ${idx.stationMap.get(dest)?.name}`);
  const plan = planRoute(idx, from, dest, { trainSpeed: store.trainSpeed, ...locOpts(), rideMode: onlyNetwork(store) });
  if (!plan) return toast('No route found');
  startTrip(plan);
  toast(`Alarm set · ${idx.stationMap.get(from)?.name} to ${idx.stationMap.get(dest)?.name}`);
}

/** One tap from anywhere: find the rider, then start the saved trip. */
function quickCommute(target: 'home' | 'work'): void {
  if (!store[target]) return toast(`Set ${target} first`);
  if (tracker.state) return startCommute(target);
  // No position yet: start GPS, and leave from the other saved station if it takes too long.
  overlay.unlockAudio();
  if (!tracker.gpsActive) handleGpsAction();
  toast('Finding you, then starting your trip');
  clearTimeout(pendingCommute?.timer);
  pendingCommute = { target, timer: setTimeout(() => startCommute(target), COMMUTE_WAIT_MS) };
}

const here = mountHere($('v-here'), idx, {
  onOpenSatellites: () => gnssSheet.open(),
  onAddWidget: () => {
    if (!store.home || !store.work) return toast('Save your home and work first');
    void pinHomeWidget().then((asked) => {
      if (!asked) toast('Long-press your home screen, then Widgets, then STN.');
    });
  },
  onToggleGps: () => (tracker.gpsActive ? stopGpsWatch() : handleGpsAction()),
  onRideMode: setRideByHand,
  onToggleDemo: toggleDemo,
  onToggleEst: () => {
    tracker = toggleEstimating(tracker);
    renderAll();
  },
  onSwitchLine: (lineId) => {
    tracker = switchLine(tracker, idx, lineId, Date.now(), locOpts());
    renderAll();
  },
  onFlipDir: () => {
    tracker = flipDirection(tracker, idx);
    renderAll();
  },
  onUseLiveGps: () => {
    tracker = reclaimLiveGps(tracker);
    if (!tracker.gpsActive) handleGpsAction();
    else renderAll();
  },
  onSnapStation: (stationId) => {
    tracker = snapToStation(tracker, idx, stationId, Date.now(), locOpts());
    renderAll();
  },
  onNextLeg: () => {
    if (!store.activeTrip) return;
    boardNextLeg();
  },
  onClearAlarm: clearAlarm,
  onQuickCommute: quickCommute,
  onOpenRouteSearch: () => {
    const from = currentStationId();
    if (from) setStore({ routeFrom: from });
    openDestinationSearch();
  },
  onOpenRecentRoute: (fromId, toId) => {
    setStore({ routeFrom: fromId, routeTo: toId });
    navigate('route');
  },
  onSetPlace: (place) => {
    if (place === 'pin') return route.openStationJump('Pick a place to save', savePlace);
    route.openStationJump(place === 'home' ? 'Pick your home station' : 'Pick your work station', (stationId) => {
      haptic(12);
      setStore({ [place]: stationId });
      toast(place === 'home' ? 'Home saved' : 'Work saved');
    });
  },
  onPinCommute: (stationId) => {
    const from = currentStationId();
    if (!from) return toast('No position yet · start GPS or pick "I\'m here"');
    const plan = planRoute(idx, from, stationId, { trainSpeed: store.trainSpeed, ...locOpts() });
    if (!plan) return toast('No route found');
    startTrip(plan);
  },
  onMissed: () => {
    const r = tracker.state;
    const line = tracker.line ? idx.lineMap.get(tracker.line) : undefined;
    if (!r || r.state === 'off' || !line || tracker.dir === 0) {
      toast('Set a direction first');
      return;
    }
    const dest = store.activeTrip?.plan.toId ?? store.singleDest ?? store.routeTo ?? null;
    const rec = missedStop(
      idx,
      {
        line,
        dir: tracker.dir > 0 ? 1 : -1,
        state: r.state,
        stationId: r.stationId,
        fromId: r.fromId,
        toId: r.toId,
        destId: dest,
      },
      { trainSpeed: store.trainSpeed, ...locOpts() },
    );
    if (!rec) {
      toast('No way back from here');
      return;
    }
    startTrip(rec.plan);
    toast('Missed stop · rerouted');
  },
  onShare: (text) => {
    void copyText(text);
  },
  onToggleLocal: () => setStore({ showLocalNames: !store.showLocalNames }),
  onToggleWeekday: () => {
    const next = !store.weekdayArm;
    setStore({ weekdayArm: next });
    toast(next ? 'Weekday reminder on' : 'Weekday reminder off');
  },
  onReverse: () => {
    if (!store.lastTrip) return toast('No last trip');
    mapRoute = null;
    setStore({ routeFrom: store.lastTrip.toId, routeTo: store.lastTrip.fromId });
    navigate('route');
  },
  onAlarmLead: (stops) => {
    setStore({ alarmLeadStops: stops });
    toast(stops === 2 ? 'Alarm set to 2 stops before' : 'Alarm set to 1 stop before');
  },
  onAlarmMode: (mode) => {
    setStore({ alarmMode: mode });
    toast(mode === 'loud' ? 'Loud 880 Hz alarm' : mode === 'chime' ? 'Soft chime alarm' : 'Vibrate only alarm');
  },
  onTestAlarm: runTestAlarm,
  onToggleBattery: () => {
    const next = !store.batterySaver;
    setStore({ batterySaver: next });
    gps.restartIfWatching();
    toast(next ? 'Battery saver on (lower GPS polling)' : 'Battery saver off (high accuracy GPS)');
  },
  onLang: (lang) => {
    setStore({ lang });
    const s = t(lang);
    const navMap: Record<Tab, string> = {
      here: s.tabHere,
      route: s.tabRoute,
      map: s.tabMap,
      lines: s.tabLines,
      bus: s.bus,
    };
    document.querySelectorAll<HTMLElement>('.tabs [data-tab]').forEach((el) => {
      const key = el.dataset.tab as Tab;
      const lab = el.querySelector<HTMLElement>('.nav-lab');
      if (navMap[key]) {
        if (lab) lab.textContent = navMap[key];
        else el.textContent = navMap[key];
      }
    });
  },
  onOpenChange: () => {
    if (store.activeTrip) changeGuide.open(store.activeTrip, walkLeftSec());
  },
  onPickCoach: (leg) => coachPicker.open(leg),
  onStopWalkTimer: () => {
    stopWalkTimer();
    renderAll();
  },
  onOpenCoachGuide: (lineId) => coachGuide.open(lineId),
  onSelectStation: openSheet,
  onToast: toast,
});

const route = mountRoute($('v-route'), $('picker'), idx, {
  onPatch: (patch) => {
    mapRoute = null;
    setStore(patch);
  },
  onStartTrip: startTrip,
  onPickCoach: (leg) => coachPicker.open(leg),
  onShowOnMap: (plan) => {
    mapRoute = plan;
    satMap.showSchematic();
    navigate('map');
  },
  onOpenTicket: (plan) => openTicket(plan),
  onShare: (text) => {
    void copyText(text);
  },
  onToast: toast,
});

const bus = mountBus($('v-bus'), idx, { onRequestGps: handleGpsAction });

const map = mountMap($('v-map'), idx, {
  onSelectStation: openSheet,
  onPlanRoute: (fromId, toId) => {
    const plan = planRoute(idx, fromId, toId, {
      trainSpeed: store.trainSpeed,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
      rideMode: onlyNetwork(store),
    });
    mapRoute = plan;
    setStore({ routeFrom: fromId, routeTo: toId, singleDest: null });
    if (!plan) toast(store.networks === 'both' ? 'No route found' : 'No route found. Try Both in the menu.');
  },
  onClearRoute: () => {
    mapRoute = null;
    setStore({ routeFrom: null, routeTo: null });
  },
  onStartTrip: startTrip,
  onOpenTicket: (plan) => openTicket(plan),
  onOpenRouteTab: (plan) => {
    setStore({ routeFrom: plan.fromId, routeTo: plan.toId });
    navigate('route');
  },
  onSwapRoute: (fromId, toId) => {
    const plan = planRoute(idx, fromId, toId, {
      trainSpeed: store.trainSpeed,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
      rideMode: onlyNetwork(store),
    });
    mapRoute = plan;
    setStore({ routeFrom: fromId, routeTo: toId });
  },
  onPatchStore: (patch) => {
    const next = patchStore(idx, store, patch);
    store = next;
    if (mapRoute && (patch.trainSpeed !== undefined || patch.includeUpcoming !== undefined || patch.includeSuspended !== undefined)) {
      mapRoute = planRoute(idx, mapRoute.fromId, mapRoute.toId, {
        trainSpeed: store.trainSpeed,
        includeUpcoming: store.includeUpcoming,
        includeSuspended: store.includeSuspended,
        rideMode: onlyNetwork(store),
      });
    }
    renderAll();
  },
  onOpenSearch: () => {
    route.openStationJump('Jump to station on map', (stationId) => {
      satMap.showSchematic();
      map.focusStation(stationId);
      const name = idx.stationMap.get(stationId)?.name;
      if (name) toast(`Centered · ${name}`);
    });
  },
  onShareRoute: (text) => {
    void copyText(text);
  },
  onRequestGps: handleGpsAction,
  onToast: toast,
});

const satMap = mountSatMap($('v-map').querySelector<HTMLElement>('#mapBox')!, idx, {
  onSelectStation: openSheet,
  onRequestGps: handleGpsAction,
});

const lines = mountLines($('v-lines'), idx, {
  onPatch: setStore,
  onSelectStation: openSheet,
});

// ---- render loop --------------------------------------------------------
function resolveAlarmExitGuide(targetId: string | null): string | null {
  const trip = store.activeTrip;
  const next = trip?.plan.legs[trip.activeLegIndex + 1];
  return exitTip(targetId, next?.kind === 'walk' && next.fromId === targetId ? next.toId : null);
}

function evaluateAlarm(): void {
  alarm = evaluateTripAlarm(
    idx,
    store.activeTrip,
    store.singleDest,
    singleFired,
    tracker,
    store.alarmLeadStops,
  );
  if (tracker.mode === 'gps' && !freshPosition) alarm = { ...alarm, hit: false };
  if (!alarm.hit) return;
  overlay.trigger(alarm, store.alarmMode, resolveAlarmExitGuide(alarm.targetId), isNative);
  if (isNative) {
    // The phone rings at alarm volume. If it cannot, the page makes the sound.
    const { activeTrip, singleDest } = store;
    const id = activeTrip ? legStopId(activeTrip, activeTrip.activeLegIndex) : singleStopId(singleDest!);
    void ringOnPhone(id).then((rang) => {
      if (!rang) overlay.sound();
    });
  }
  markAlerted();
}

function markAlerted(): void {
  if (store.activeTrip) {
    const alerted = [...store.activeTrip.alertedLegs];
    alerted[store.activeTrip.activeLegIndex] = true;
    store = patchStore(idx, store, { activeTrip: { ...store.activeTrip, alertedLegs: alerted } });
  } else {
    singleFired = true;
  }
}

/** Keeps the phone's own alarm in step with the trip on screen. */
function syncPhone(): void {
  const single = store.singleDest ? { stationId: store.singleDest, fired: singleFired } : null;
  syncTripAlarm(
    tripStops(idx, store.activeTrip, single, store.alarmLeadStops),
    store.alarmMode,
    () => toast('Allow precise location, or the alarm cannot ring with the screen off'),
    store.livePillEnabled,
  );
}

/** The phone rang first, usually with the screen off. Brings the page to the same point. */
function onPhoneRang(id: string): void {
  let trip = store.activeTrip;
  if (trip) {
    const leg = trip.plan.legs.findIndex((_, i) => legStopId(trip!, i) === id);
    if (leg < trip.activeLegIndex || trip.alertedLegs[leg]) return;
    // The rider changed trains without telling the app.
    while (trip.activeLegIndex < leg) {
      const next = advanceTripLeg(trip);
      if (!next) return;
      trip = next;
    }
    if (trip !== store.activeTrip) {
      stopWalkTimer();
      store = patchStore(idx, store, { activeTrip: trip });
      const ride = trip.plan.legs[leg];
      if (ride.kind === 'ride') followLeg(ride);
    }
  } else if (!store.singleDest || singleFired || singleStopId(store.singleDest) !== id) return;
  alarm = evaluateTripAlarm(idx, store.activeTrip, store.singleDest, singleFired, tracker, store.alarmLeadStops);
  overlay.trigger(alarm, store.alarmMode, resolveAlarmExitGuide(alarm.targetId), true);
  markAlerted();
  renderAll();
}

listenToPhone({
  // On screen the page has its own GPS. With the screen off, only the phone's service keeps going.
  location: (fix) => {
    if (document.hidden && tracker.gpsActive) onPosition({ ...fix, time: Date.now() });
  },
  ring: onPhoneRang,
  silenced: () => overlay.dismiss(),
  ended: clearAlarm,
});

/** Closes whatever is on top. False when already on the first screen. */
initBackButton(() => {
  if (overlay.isOpen()) return true;
  const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open], dialog.on')].pop();
  if (dialog) closeDialogSafe(dialog);
  else if (here.isPageOpen()) here.closePages();
  else if (tab !== 'here') navigate('here');
  else return false;
  return true;
});

function syncLiveTripNotification(): void {
  if (!alarm.active || !alarm.targetName) {
    updateLiveTripNotification(null);
    return;
  }
  const stopsPart =
    alarm.stopsLeft !== null && alarm.stopsLeft > 0
      ? `${alarm.stopsLeft} ${alarm.stopsLeft === 1 ? 'stop' : 'stops'} away`
      : 'Approaching now';
  const distPart =
    alarm.distM !== null && Number.isFinite(alarm.distM) && alarm.distM > 0
      ? ` · ${alarm.distM >= 1000 ? `${(alarm.distM / 1000).toFixed(1)} km` : `${Math.round(alarm.distM)} m`}`
      : '';
  const etaPart =
    tracker.speedMps != null && tracker.speedMps > 1 && alarm.distM != null && alarm.distM > 0
      ? ` · ~${Math.max(1, Math.round(alarm.distM / tracker.speedMps / 60))} min`
      : '';
  updateLiveTripNotification({
    title: alarm.kind === 'interchange' ? `Change at ${alarm.targetName}` : `To ${alarm.targetName}`,
    body: `${stopsPart}${distPart}${etaPart}`,
  });
}

/** Where the rider stands, when GPS is sure and they are not on a train. */
function onFoot(): { lat: number; lng: number } | null {
  const { fix, mode, speedMps } = tracker;
  if (mode !== 'gps' || !fix || !freshPosition || (speedMps ?? 0) > 3 || (fix.acc ?? 0) > 200) return null;
  return { lat: fix.lat, lng: fix.lng };
}

function renderRoute(): void {
  route.render({
    store,
    meStationId: currentStationId(),
    nearbyIds: tracker.state?.nearby.map((n) => n.stationId) ?? [],
    onFoot: onFoot(),
  });
}

/** Opens Route with the destination picker up. The tab switches on hashchange, so render first. */
function openDestinationSearch(): void {
  renderRoute();
  navigate('route');
  route.openPicker('to');
}

function renderHere(): void {
  const nowMs = Date.now();
  const remainingSec = walkLeftSec();
  const walkState = walkTimer && remainingSec > 0 ? { targetName: walkTimer.targetName, remainingSec } : null;
  here.render({ tracker, store, alarm, gpsError, nowMs, walkTimer: walkState, onFoot: onFoot() });
}

function renderAll(): void {
  evaluateAlarm();
  syncHomeWidget(idx, store);
  changeGuide.update(store.activeTrip, walkLeftSec());
  syncLiveTripNotification();
  syncPhone();
  syncSystemBars(overlay.isOpen() ? 'dark' : effectiveTheme(store.theme));
  header.render({ tracker, gpsError, rideMode: store.rideMode, showSwitch: store.networks === 'both' && tab !== 'bus', rideDetected, lang: store.lang });
  document.documentElement.dataset.ride = store.rideMode;
  document.documentElement.lang = store.lang ?? 'en';
  const navLabels = t(store.lang ?? 'en');
  document.querySelectorAll<HTMLElement>('.tabs [data-tab]').forEach((el) => {
    const key = el.dataset.tab as Tab;
    const text =
      key === 'here' ? navLabels.tabHere : key === 'route' ? navLabels.tabRoute : key === 'map' ? navLabels.tabMap : key === 'lines' ? navLabels.tabLines : '';
    const lab = el.querySelector<HTMLElement>('.nav-lab');
    if (text) {
      if (lab && lab.textContent !== text) lab.textContent = text;
      else if (!lab && el.textContent !== text) el.textContent = text;
    }
  });
  if (tab === 'here' || here.isPageOpen()) renderHere();
  if (tab === 'route') renderRoute();
  else if (tab === 'map') {
    map.render({ tracker, store, activeRoute: mapRoute ?? store.activeTrip?.plan ?? null, gpsError });
    satMap.render({ coord: tracker.estCoord ?? tracker.fix, networks: store.networks, includeUpcoming: store.includeUpcoming });
  } else if (tab === 'lines') lines.render({ store });
  else if (tab === 'bus') bus.render({ coord: tracker.estCoord ?? tracker.fix });
}

let lastRenderMinute = Math.floor(Date.now() / 60_000);
setInterval(() => {
  const next = tickDeadReckoning(tracker, idx, Date.now(), locOpts());
  if (next !== tracker) {
    tracker = next;
    renderAll();
  } else if (alarm.active) {
    renderAll();
  } else {
    // Keep clock-driven UI (last-train countdown, commute suggestion) fresh while idle.
    const minute = Math.floor(Date.now() / 60_000);
    const typing = document.activeElement?.matches('input, textarea, select') ?? false;
    if (minute !== lastRenderMinute && !typing && (tab === 'here' || tab === 'route')) {
      lastRenderMinute = minute;
      renderAll();
    }
  }
}, DR_TICK_MS);

document.addEventListener('pointerdown', () => overlay.unlockAudio(), { once: true });

function parseHashRoute(): { tab: Tab; fromId: string | null; toId: string | null } {
  const raw = location.hash.replace(/^#/, '');
  const [tabPart, queryPart] = raw.split('?');
  const parsedTab = TABS.includes(tabPart as Tab) ? (tabPart as Tab) : 'here';
  if (!queryPart) return { tab: parsedTab, fromId: null, toId: null };
  const params = new URLSearchParams(queryPart);
  const f = params.get('from');
  const t = params.get('to');
  return {
    tab: parsedTab,
    fromId: f && idx.stationMap.has(f) ? f : null,
    toId: t && idx.stationMap.has(t) ? t : null,
  };
}

function applyHashState(): void {
  const { tab: nextTab, fromId, toId } = parseHashRoute();
  if (fromId && toId && fromId !== toId) {
    const plan = planRoute(idx, fromId, toId, {
      trainSpeed: store.trainSpeed,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
      rideMode: onlyNetwork(store),
    });
    store = patchStore(idx, store, { routeFrom: fromId, routeTo: toId });
    mapRoute = nextTab === 'map' ? plan : null;
  }
  applyTab(nextTab);
}

window.addEventListener('hashchange', applyHashState);

// Desktop keyboard shortcuts (ignored while typing inside inputs/dialogs).
document.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  const target = ev.target as HTMLElement | null;
  if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;
  if (document.querySelector('dialog[open]')) return;
  if (ev.key === '1') navigate('here');
  else if (ev.key === '2') navigate('route');
  else if (ev.key === '3') navigate('map');
  else if (ev.key === '4') navigate('lines');
  else if (ev.key === '/') {
    ev.preventDefault();
    if (tab === 'map') {
      route.openStationJump('Jump to station on map', (stationId) => {
        satMap.showSchematic();
        map.focusStation(stationId);
      });
    } else {
      openDestinationSearch();
    }
  } else if (ev.key === 't' || ev.key === 'T') {
    setStore({ theme: effectiveTheme(store.theme) === 'dark' ? 'light' : 'dark' });
    applyTheme(store.theme);
  } else if (tab === 'map') {
    if (ev.key === '+' || ev.key === '=') map.zoomBy(1.5);
    else if (ev.key === '-') map.zoomBy(1 / 1.5);
    else if (ev.key === '0') map.centerOnMe();
    else if (ev.key === 'm' || ev.key === 'M') map.toggleFrame();
  }
});

// ---- PWA update banner (non-blocking) ------------------------------------
// The new service worker activates immediately (skipWaiting + clientsClaim), which also evicts the
// legacy v1 worker. If a worker takes over a page that was already running, offer a reload.
// The Android app already carries its files, so it needs no worker.
if (!isNative && 'serviceWorker' in navigator && import.meta.env.PROD) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) $('swBar').classList.add('on');
  });
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void registration.update();
        }
      });
    },
  });
  if ('caches' in window) {
    void caches.keys().then((keys) => {
      for (const k of keys) if (/^stn-v\d/.test(k)) void caches.delete(k);
    });
  }
  $('swReload').addEventListener('click', () => location.reload());
}

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

let deferredInstall: InstallPrompt | null = null;
if (!isNative) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    try {
      if (localStorage.getItem('stn-install-dismissed') === '1') return;
    } catch {
      // Ignore storage failures.
    }
    if (window.matchMedia?.('(display-mode: standalone)').matches) return;
    deferredInstall = event as InstallPrompt;
    $('installBar').classList.add('on');
  });
}
$('installBtn').addEventListener('click', () => {
  if (!deferredInstall) return;
  void deferredInstall.prompt().then(() => {
    deferredInstall = null;
    $('installBar').classList.remove('on');
  });
});
$('installHide').addEventListener('click', () => {
  try {
    localStorage.setItem('stn-install-dismissed', '1');
  } catch {
    // Ignore storage failures.
  }
  $('installBar').classList.remove('on');
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') gps.onVisibilityVisible();
});

// A plain start (no page in the address) returns to the bus map if that is where the rider left off.
if (!location.hash && store.onBus) history.replaceState(null, '', '#bus');

// Small and bundled. Loaded up front so the first fare shown is already the official one.
void loadMetroFares().then((ok) => {
  if (ok && mapRoute) renderAll();
});
hydrateLastFix();
setHapticsEnabled(store.hapticsEnabled);
initMaterialWeb(document.body);
gps.initPermissionMonitor();
applyHashState();
onWidgetGo((target) => {
  navigate('here');
  quickCommute(target);
});

// Build the menu and settings in quiet moments after the splash exits, so first paint never janks.
const warmAfterSplash = (): void => {
  if (typeof requestIdleCallback !== 'function') return;
  requestIdleCallback(() => {
    drawer.prepare(menuState());
    warmDialog($('drawer'));
  });
  requestIdleCallback(() => {
    settings.prepare(store);
    warmDialog($('settings'));
  });
  requestIdleCallback(() => {
    if (tab === 'map') return;
    const view = $('v-map');
    // Laid out once out of sight, so the first real opening does not have to measure every label.
    view.classList.add('warming');
    map.render({ tracker, store, activeRoute: mapRoute ?? store.activeTrip?.plan ?? null, gpsError });
    view.classList.remove('warming');
  });
};

// Dismiss opening splash cleanly (skip immediately on warm reload or reduced motion; plays on cold native launch)
const splashEl = document.getElementById('splash');
if (splashEl) {
  const skip =
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.classList.contains('warm');
  let removed = false;
  const cleanup = (): void => {
    if (removed) return;
    removed = true;
    splashEl.style.willChange = 'auto';
    splashEl.remove();
    warmAfterSplash();
  };
  const finish = (): void => {
    splashEl.classList.add('done');
    if (skip) {
      cleanup();
      return;
    }
    splashEl.addEventListener('transitionend', cleanup, { once: true });
    setTimeout(cleanup, 360);
  };
  if (skip) finish();
  else setTimeout(() => requestAnimationFrame(finish), isNative ? 360 : 280);
} else {
  warmAfterSplash();
}
