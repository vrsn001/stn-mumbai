import '@fontsource-variable/google-sans-flex/rond.css';
import '@fontsource/roboto-mono/latin-500.css';
import '@fontsource/roboto-mono/latin-600.css';
import '@fontsource/noto-sans-devanagari/devanagari-500.css';
import '@fontsource/noto-sans-devanagari/devanagari-600.css';
import './styles/tokens.css';
import './styles/app.css';
import { registerSW } from 'virtual:pwa-register';
import network from './data/network.json';
import type { NetworkData } from './data/types';
import { evaluateTripAlarm, type AlarmStatus } from './core/alarm';
import { buildIndex, isLineEnabled } from './core/networkIndex';
import { planRoute, type RoutePlan } from './core/router';
import {
  applyAccent,
  applyTheme,
  defaultStore,
  loadStore,
  patchStore,
  saveStore,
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
import { t } from './core/i18n';
import { advanceTripLeg, createActiveTrip } from './core/trip';
import { mountAlarmOverlay, requestNotificationPermission } from './ui/alarmOverlay';
import { showToast } from './ui/dom';
import { mountHeader } from './ui/header';
import { mountHere } from './ui/here';
import { mountLines } from './ui/lines';
import { mountMap } from './ui/map';
import { initMaterialWeb } from './ui/material';
import { mountRoute } from './ui/route';
import { mountSettings } from './ui/settings';
import { mountSheet } from './ui/sheet';
import { mountTicket } from './ui/ticket';

type Tab = 'here' | 'route' | 'map' | 'lines';
const TABS: Tab[] = ['here', 'route', 'map', 'lines'];
const DR_TICK_MS = 5_000;
const DEMO_TICK_MS = 1_000;
const DEMO_SPEED_MPS = 40;

const idx = buildIndex(network as NetworkData);
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

let store: StoreData = loadStore(idx);
let tracker: TrackerState = createTrackerState();
let gpsError: string | null = null;
let gpsPerm: 'prompt' | 'granted' | 'denied' | 'unknown' = 'unknown';
let gpsRetriedLowAcc = false;
let gpsEpoch = 0;
let geoPermStatus: PermissionStatus | null = null;
let singleFired = false;
let mapRoute: RoutePlan | null = null;
let tab: Tab = 'here';
let watchId: number | null = null;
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
  settings?.update(store);
  renderAll();
}

function navigate(next: Tab): void {
  if (location.hash !== `#${next}`) location.hash = `#${next}`;
  else applyTab(next);
}

function applyTab(next: Tab): void {
  if (tab === 'map' && next !== 'map') mapRoute = null;
  tab = next;
  for (const t of TABS) $(`v-${t}`).classList.toggle('on', t === next);
  document.querySelectorAll<HTMLElement>('.tabs [data-tab]').forEach((el) => {
    const on = el.dataset.tab === next;
    el.classList.toggle('on', on);
    if (on) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
  renderAll();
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
  );
  setTimeout(() => {
    overlay.stop();
    renderAll();
  }, 2200);
}

const settings = mountSettings($('settings'), {
  onPatch: (patch) => {
    const prevBattery = store.batterySaver;
    setStore(patch);
    if (patch.batterySaver !== undefined && patch.batterySaver !== prevBattery && watchId !== null) {
      stopGpsWatch();
      startGps();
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
    ? 'Location is blocked for this site. Turn it back on in your browser or phone settings:'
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
        <li><b>Android / Chrome:</b> Tap the lock or tune icon beside the URL → <b>Permissions</b> → <b>Location</b> → <b>Allow</b>.</li>
        <li><b>iPhone / Safari:</b> Settings → Apps → Safari → <b>Location</b> → <b>Allow</b> (and turn on Location Services).</li>
      </ul>
      <div class="loc-help-acts">
        <button type="button" class="inv" data-loc-act="retry">${blocked ? 'Try again' : 'Allow location'}</button>
        <button type="button" data-loc-act="close">Not now</button>
      </div>
    </div>
  `;
  locHelpDlg.onclick = (ev) => {
    if (ev.target === locHelpDlg) {
      locHelpDlg.close?.();
      return;
    }
    const act = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-loc-act]')?.dataset.locAct;
    if (act === 'close') {
      locHelpDlg.close?.();
    } else if (act === 'retry') {
      locHelpDlg.close?.();
      startGps(true);
    }
  };
  if (typeof locHelpDlg.showModal === 'function' && !locHelpDlg.open) {
    locHelpDlg.showModal();
  } else {
    locHelpDlg.setAttribute('open', '');
  }
}

function handleGpsAction(): void {
  if (tracker.gpsActive && !gpsError) {
    stopGpsWatch();
    toast('GPS stopped');
    return;
  }
  if (gpsPerm === 'denied' || gpsError === 'Location blocked') {
    openLocHelp();
    return;
  }
  startGps(true);
}

const header = mountHeader($('hdr'), {
  onToggleTheme: () => {
    const cur = effectiveTheme(store.theme);
    setStore({ theme: cur === 'dark' ? 'light' : 'dark' });
  },
  onOpenSettings: () => settings.open(store),
  onOpenTicket: () => openTicket(),
  onGpsAction: handleGpsAction,
  onRideMode: (rideMode) => {
    const wasDemo = tracker.mode === 'demo';
    if (wasDemo) {
      stopDemo();
      tracker = createTrackerState();
    }
    setStore({ rideMode });
    if (wasDemo) toggleDemo();
  },
});

const overlay = mountAlarmOverlay($('boom'), {
  onDismiss: (kind) => {
    overlay.stop();
    if (kind === 'interchange' && store.activeTrip) {
      const legs = store.activeTrip.plan.legs;
      const walkLeg = legs.slice(store.activeTrip.activeLegIndex + 1).find((l) => l.kind === 'walk');
      const targetName =
        alarm.targetName ??
        (walkLeg ? idx.stationMap.get(walkLeg.toId)?.name : null) ??
        'next platform';
      const mins = walkLeg ? Math.max(1, walkLeg.minutes) : 4;
      startWalkTimer(targetName, mins);
    }
    renderAll();
  },
});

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
    setStore({ home: stationId });
    toast('Home saved');
  },
  onSetWork: (stationId) => {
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
    if (store.pins.length >= 6) {
      toast('6 pins max · unpin one first');
      return;
    }
    const station = idx.stationMap.get(stationId);
    const suggested = station?.name ?? 'Pin';
    const named =
      typeof window.prompt === 'function' ? window.prompt('Pin name', suggested) : suggested;
    if (named === null) return;
    const label = named.trim().slice(0, 18) || suggested.slice(0, 18);
    setStore({ pins: [...store.pins, { id: stationId, label, stationId }] });
    toast('Pin saved');
  },
  onCopyReport: (_text, copied) => toast(copied ? 'Fix report copied' : 'Copy failed'),
  onToast: toast,
});

const ticket = mountTicket($('ticket'), { onToast: toast });

function openTicket(plan?: RoutePlan | null): void {
  const activePlan =
    plan ??
    (store.activeTrip?.plan ?? null) ??
    (store.routeFrom && store.routeTo
      ? planRoute(idx, store.routeFrom, store.routeTo, {
          trainSpeed: store.trainSpeed,
          includeUpcoming: store.includeUpcoming,
          includeSuspended: store.includeSuspended,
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
    ticket.open({
      fromName: idx.stationMap.get(activePlan.fromId)?.name ?? activePlan.fromId,
      toName: idx.stationMap.get(activePlan.toId)?.name ?? activePlan.toId,
      lineIds,
      hasRail,
      fareSummary: bits.length > 0 ? `Est. ${bits.join(' + ')}` : undefined,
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
  void requestNotificationPermission();
  overlay.unlockAudio();
  navigate('here');
  toast('Trip alarm armed');
}

function clearAlarm(): void {
  singleFired = false;
  overlay.stop();
  setStore({ activeTrip: null, singleDest: null });
}

function stopDemo(): void {
  if (demoTimer !== null) clearInterval(demoTimer);
  demoTimer = null;
}

function handleGpsFix(pos: GeolocationPosition): void {
  gpsError = null;
  gpsPerm = 'granted';
  gpsRetriedLowAcc = false;
  tracker = onGpsFix(
    tracker,
    idx,
    {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      acc: pos.coords.accuracy ?? null,
      spd: pos.coords.speed,
      time: Date.now(),
    },
    locOpts(),
  );
  renderAll();
}

function clearGpsWatchOnly(): void {
  if (watchId !== null) {
    try {
      navigator.geolocation.clearWatch(watchId);
    } catch {
      // Ignore cleanup errors.
    }
    watchId = null;
  }
}

function startGps(fromUserGesture = false, forceLowAcc = false): void {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    gpsError = 'HTTPS required';
    tracker = stopGps(tracker);
    toast('Live location requires HTTPS');
    renderAll();
    return;
  }
  if (!('geolocation' in navigator)) {
    gpsError = 'GPS unsupported';
    tracker = stopGps(tracker);
    toast('GPS not supported on this device');
    renderAll();
    return;
  }
  stopDemo();
  clearGpsWatchOnly();
  const epoch = ++gpsEpoch;
  gpsError = null;
  if (!forceLowAcc) gpsRetriedLowAcc = false;
  const useHighAcc = !store.batterySaver && !forceLowAcc;
  const watchOpts: PositionOptions = {
    enableHighAccuracy: useHighAcc,
    maximumAge: useHighAcc ? 15_000 : 60_000,
    timeout: useHighAcc ? 30_000 : 45_000,
  };
  tracker = { ...tracker, gpsActive: true, mode: tracker.mode === 'demo' ? null : tracker.mode };

  const onFix = (pos: GeolocationPosition): void => {
    if (epoch !== gpsEpoch) return;
    handleGpsFix(pos);
  };

  const onDenied = (): void => {
    if (epoch !== gpsEpoch) return;
    clearGpsWatchOnly();
    tracker = stopGps(tracker);
    gpsPerm = 'denied';
    gpsError = 'Location blocked';
    toast('Location blocked · tap GPS pill to allow');
    if (fromUserGesture) openLocHelp();
    renderAll();
  };

  const onWatchErr = (err: GeolocationPositionError): void => {
    if (epoch !== gpsEpoch) return;
    if (err.code === 1) {
      onDenied();
      return;
    }
    if (err.code === 3) {
      // If high-accuracy timed out before any first lock, fall back silently to cell/Wi-Fi.
      if (useHighAcc && !gpsRetriedLowAcc && !tracker.fix) {
        gpsRetriedLowAcc = true;
        startGps(false, true);
        return;
      }
      // If we already have a live fix, keep watchPosition alive through tunnels/buildings!
      if (tracker.fix) {
        gpsError = null;
        renderAll();
        return;
      }
      clearGpsWatchOnly();
      tracker = stopGps(tracker);
      gpsError = 'GPS timed out';
      toast('GPS timed out · tap Retry');
      renderAll();
      return;
    }
    if (err.code === 2) {
      if (tracker.fix) {
        // Keep watching after transient signal drops (underground/flyovers).
        renderAll();
        return;
      }
      clearGpsWatchOnly();
      tracker = stopGps(tracker);
      gpsError = 'No GPS signal';
      toast('No GPS signal · tap Retry');
      renderAll();
    }
  };

  // Warm-up call on user tap: surfaces permission prompt immediately and grabs any recent cached fix
  // without ever aborting the long-running watchPosition if the warm-up times out.
  if (fromUserGesture && typeof navigator.geolocation.getCurrentPosition === 'function') {
    try {
      navigator.geolocation.getCurrentPosition(
        onFix,
        (err) => {
          if (epoch === gpsEpoch && err.code === 1) onDenied();
        },
        { enableHighAccuracy: false, maximumAge: 300_000, timeout: 10_000 },
      );
    } catch {
      // Fall through to watchPosition.
    }
  }

  try {
    watchId = navigator.geolocation.watchPosition(onFix, onWatchErr, watchOpts);
  } catch {
    tracker = stopGps(tracker);
    gpsError = 'GPS error';
    toast('Could not start GPS');
  }
  renderAll();
}

function stopGpsWatch(): void {
  gpsEpoch++;
  clearGpsWatchOnly();
  gpsError = null;
  gpsRetriedLowAcc = false;
  tracker = stopGps(tracker);
  renderAll();
}

function initLocationPermissionMonitor(): void {
  const perms = (navigator as Navigator & { permissions?: Permissions }).permissions;
  if (!perms || typeof perms.query !== 'function') return;
  void perms
    .query({ name: 'geolocation' as PermissionName })
    .then((status) => {
      geoPermStatus = status;
      gpsPerm = status.state;
      if (status.state === 'granted' && !tracker.gpsActive && tracker.mode !== 'demo') {
        startGps(false);
      }
      status.onchange = () => {
        gpsPerm = status.state;
        if (status.state === 'granted') {
          gpsError = null;
          if (!tracker.gpsActive && tracker.mode !== 'demo') startGps(false);
        } else if (status.state === 'denied') {
          clearGpsWatchOnly();
          tracker = stopGps(tracker);
          gpsError = 'Location blocked';
          renderAll();
        }
      };
    })
    .catch(() => {
      // Ignore unsupported Permissions API implementations (e.g. older Safari).
    });
}
void geoPermStatus;

function toggleDemo(): void {
  if (tracker.mode === 'demo') {
    stopDemo();
    tracker = createTrackerState();
    renderAll();
    return;
  }
  if (watchId !== null) stopGpsWatch();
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

const here = mountHere($('v-here'), idx, {
  onToggleGps: () => (tracker.gpsActive ? stopGpsWatch() : handleGpsAction()),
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
    const next = advanceTripLeg(store.activeTrip);
    if (next) setStore({ activeTrip: next });
    else clearAlarm();
  },
  onClearAlarm: clearAlarm,
  onQuickCommute: (target) => {
    const dest = target === 'home' ? store.home : store.work;
    const from = currentStationId();
    if (!dest) return toast(`Set ${target} first`);
    if (!from) return toast('No position yet · start GPS or pick "I\'m here"');
    const plan = planRoute(idx, from, dest, { trainSpeed: store.trainSpeed, ...locOpts() });
    if (!plan) return toast('No route found');
    startTrip(plan);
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
    toast(next ? 'Weekday arm on' : 'Weekday arm off');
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
    if (watchId !== null) {
      stopGpsWatch();
      startGps();
    }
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
  onSkipWalkTimer: () => {
    stopWalkTimer();
    if (store.activeTrip) {
      const next = advanceTripLeg(store.activeTrip);
      if (next) setStore({ activeTrip: next });
      else clearAlarm();
    } else {
      renderAll();
    }
  },
  onStopWalkTimer: () => {
    stopWalkTimer();
    renderAll();
  },
  onSelectStation: openSheet,
  onToast: toast,
});

const route = mountRoute($('v-route'), $('picker'), idx, {
  onPatch: (patch) => {
    mapRoute = null;
    setStore(patch);
  },
  onStartTrip: startTrip,
  onShowOnMap: (plan) => {
    mapRoute = plan;
    navigate('map');
  },
  onOpenTicket: (plan) => openTicket(plan),
  onShare: (text) => {
    void copyText(text);
  },
  onToast: toast,
});

const map = mountMap($('v-map'), idx, {
  onSelectStation: openSheet,
  onPlanRoute: (fromId, toId) => {
    const plan = planRoute(idx, fromId, toId, {
      trainSpeed: store.trainSpeed,
      includeUpcoming: store.includeUpcoming,
      includeSuspended: store.includeSuspended,
    });
    mapRoute = plan;
    setStore({ routeFrom: fromId, routeTo: toId, singleDest: null });
    if (!plan) toast('No route found');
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
      });
    }
    renderAll();
  },
  onOpenSearch: () => {
    route.openStationJump('Jump to station on map', (stationId) => {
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

const lines = mountLines($('v-lines'), idx, {
  onPatch: setStore,
  onSelectStation: openSheet,
});

// ---- render loop --------------------------------------------------------
function evaluateAlarm(): void {
  alarm = evaluateTripAlarm(
    idx,
    store.activeTrip,
    store.singleDest,
    singleFired,
    tracker,
    store.alarmLeadStops,
  );
  if (!alarm.hit) return;
  overlay.trigger(alarm, store.alarmMode);
  if (store.activeTrip) {
    const alerted = [...store.activeTrip.alertedLegs];
    alerted[store.activeTrip.activeLegIndex] = true;
    store = patchStore(idx, store, { activeTrip: { ...store.activeTrip, alertedLegs: alerted } });
  } else {
    singleFired = true;
  }
}

function renderAll(): void {
  evaluateAlarm();
  const nowMs = Date.now();
  const remainingSec = walkTimer ? Math.max(0, Math.ceil((walkTimer.endMs - nowMs) / 1000)) : 0;
  const walkState = walkTimer && remainingSec > 0 ? { targetName: walkTimer.targetName, remainingSec } : null;
  header.render({ tracker, gpsError, theme: store.theme, rideMode: store.rideMode, lang: store.lang });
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
  if (tab === 'here') here.render({ tracker, store, alarm, gpsError, nowMs, walkTimer: walkState });
  else if (tab === 'route') route.render({ store, meStationId: currentStationId() });
  else if (tab === 'map') {
    map.render({ tracker, store, activeRoute: mapRoute ?? store.activeTrip?.plan ?? null, gpsError });
  } else lines.render({ store });
}

setInterval(() => {
  const next = tickDeadReckoning(tracker, idx, Date.now(), locOpts());
  if (next !== tracker) {
    tracker = next;
    renderAll();
  } else if (alarm.active) {
    renderAll();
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
        map.focusStation(stationId);
      });
    } else {
      navigate('route');
      route.openPicker('to');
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
if ('serviceWorker' in navigator && import.meta.env.PROD) {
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

initMaterialWeb(document.body);
initLocationPermissionMonitor();
applyHashState();

// Dismiss opening splash smoothly on the compositor (instant under reduced motion)
const splashEl = document.getElementById('splash');
if (splashEl) {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finish = (): void => {
    splashEl.classList.add('done');
    setTimeout(() => splashEl.remove(), reduced ? 0 : 380);
  };
  if (reduced) finish();
  else setTimeout(() => requestAnimationFrame(finish), 420);
}
