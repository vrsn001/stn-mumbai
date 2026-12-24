export type GpsPermissionState = 'prompt' | 'granted' | 'denied' | 'unknown';

export interface GpsFixPayload {
  lat: number;
  lng: number;
  acc: number | null;
  spd: number | null;
  time: number;
  isFresh?: boolean;
}

export interface GpsControllerDeps {
  isSecureContext: () => boolean;
  getGeolocation: () => Geolocation | undefined;
  getPermissions: () => Permissions | undefined;
  isBatterySaver: () => boolean;
  hasActiveFix: () => boolean;
  isActive: () => boolean;
  isDemoMode: () => boolean;
  getLastFixTime: () => number | null;
  now: () => number;
  isUserPaused?: () => boolean;
  setUserPaused?: (paused: boolean) => void;
  onStart: () => void;
  onFix: (fix: GpsFixPayload) => void;
  onStop: () => void;
  onStateChange: (error: string | null, perm: GpsPermissionState) => void;
  onBlocked: (fromUserGesture: boolean) => void;
  onToast: (msg: string) => void;
}

export interface GpsController {
  start: (fromUserGesture?: boolean, forceLowAcc?: boolean, phaseOverride?: 'coarse' | 'fine') => void;
  stop: (userInitiated?: boolean) => void;
  handleAction: () => void;
  restartIfWatching: () => void;
  onVisibilityVisible: () => void;
  initPermissionMonitor: () => void;
  getError: () => string | null;
  getPermission: () => GpsPermissionState;
  isWatching: () => boolean;
  destroy: () => void;
}

const STALE_FIX_MS = 20_000;
const WARMUP_FRESH_MS = 30_000;

/**
 * Pure, framework-free GPS lifecycle manager handling permission monitoring,
 * instant cached warm-up, high-to-low accuracy fallback, tunnel-safe transient errors,
 * and epoch guards against stale browser callbacks.
 */
export function createGpsController(deps: GpsControllerDeps): GpsController {
  let watchId: number | null = null;
  let gpsError: string | null = null;
  let gpsPerm: GpsPermissionState = 'unknown';
  let retriedLowAcc = false;
  let watchPhase: 'coarse' | 'fine' = 'coarse';
  let epoch = 0;
  let destroyed = false;
  let permStatus: PermissionStatus | null = null;

  const setError = (err: string | null): void => {
    if (gpsError === err) return;
    gpsError = err;
    deps.onStateChange(gpsError, gpsPerm);
  };

  const clearWatchOnly = (): void => {
    if (watchId === null) return;
    const geo = deps.getGeolocation();
    if (geo) {
      try {
        geo.clearWatch(watchId);
      } catch {
        // Ignore cleanup errors from detached WebViews.
      }
    }
    watchId = null;
  };

  const emitFix = (pos: GeolocationPosition, callEpoch: number, fromWarmup = false): void => {
    if (callEpoch !== epoch) return;
    const isFresh =
      typeof pos.timestamp === 'number' &&
      Number.isFinite(pos.timestamp) &&
      Date.now() - pos.timestamp < WARMUP_FRESH_MS;
    const shouldUpgradeToFine =
      watchPhase === 'coarse' && !deps.isBatterySaver() && !retriedLowAcc;
    const stateChanged = gpsError !== null || gpsPerm !== 'granted';
    gpsError = null;
    gpsPerm = 'granted';
    retriedLowAcc = false;
    if (stateChanged) {
      deps.onStateChange(null, gpsPerm);
    }
    // Cached warm-up fixes older than 30s (maximumAge: 600_000) must not masquerade
    // as a brand-new live fix that falsely triggers auto-stop or skips fine lock.
    if (!fromWarmup || isFresh) {
      deps.onFix({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        acc: pos.coords.accuracy ?? null,
        spd: pos.coords.speed,
        time: deps.now(),
        isFresh,
      });
    }
    // Phase 2: once we have a fast cell/Wi-Fi lock, silently upgrade to high-accuracy GPS.
    if (shouldUpgradeToFine && watchId !== null) {
      start(false, false, 'fine');
    }
  };

  const handleDenied = (callEpoch: number, fromUserGesture: boolean): void => {
    if (callEpoch !== epoch) return;
    clearWatchOnly();
    const stateChanged = gpsPerm !== 'denied' || gpsError !== 'Location blocked';
    gpsPerm = 'denied';
    gpsError = 'Location blocked';
    deps.onStop();
    if (stateChanged) deps.onStateChange(gpsError, gpsPerm);
    deps.onToast('Location blocked · tap GPS pill to allow');
    deps.onBlocked(fromUserGesture);
  };

  const start = (
    fromUserGesture = false,
    forceLowAcc = false,
    phaseOverride?: 'coarse' | 'fine',
  ): void => {
    if (!deps.isSecureContext()) {
      clearWatchOnly();
      deps.onStop();
      setError('HTTPS required');
      deps.onToast('Live location requires HTTPS');
      return;
    }
    const geo = deps.getGeolocation();
    if (!geo) {
      clearWatchOnly();
      deps.onStop();
      setError('GPS unsupported');
      deps.onToast('GPS not supported on this device');
      return;
    }

    clearWatchOnly();
    const callEpoch = ++epoch;
    const prevErr = gpsError;
    gpsError = null;
    if (fromUserGesture) deps.setUserPaused?.(false);
    if (!forceLowAcc) retriedLowAcc = false;
    const phase: 'coarse' | 'fine' = deps.isBatterySaver() || forceLowAcc
      ? 'coarse'
      : phaseOverride ?? (deps.hasActiveFix() ? 'fine' : 'coarse');
    watchPhase = phase;
    const useHighAcc = phase === 'fine';
    const watchOpts: PositionOptions = {
      enableHighAccuracy: useHighAcc,
      maximumAge: useHighAcc ? 15_000 : 60_000,
      timeout: useHighAcc ? 30_000 : 15_000,
    };

    deps.onStart();
    if (prevErr !== null || phaseOverride !== 'fine') {
      deps.onStateChange(null, gpsPerm);
    }

    const onWatchErr = (err: GeolocationPositionError): void => {
      if (callEpoch !== epoch) return;
      if (err.code === 1) {
        handleDenied(callEpoch, fromUserGesture);
        return;
      }
      if (err.code === 3 || err.code === 2) {
        // Retry once with cell/Wi-Fi location before first lock (much faster indoors & on platforms).
        if (useHighAcc && !retriedLowAcc && !deps.hasActiveFix()) {
          retriedLowAcc = true;
          start(false, true);
          return;
        }
        if (deps.hasActiveFix()) {
          // Keep watchPosition alive through tunnels/underpasses/buildings.
          if (err.code === 3) setError(null);
          return;
        }
        clearWatchOnly();
        deps.onStop();
        if (err.code === 3) {
          setError('GPS timed out');
          deps.onToast('GPS timed out · tap Retry');
        } else {
          setError('No GPS signal');
          deps.onToast('No GPS signal · tap Retry');
        }
      }
    };

    // Fast cached/network warm-up whenever we don't have a fix yet so users see nearby stops immediately
    // without waiting for a cold satellite lock. Never kills watchPosition on timeout.
    if ((fromUserGesture || !deps.hasActiveFix()) && typeof geo.getCurrentPosition === 'function') {
      try {
        geo.getCurrentPosition(
          (pos) => emitFix(pos, callEpoch, true),
          (err) => {
            if (callEpoch === epoch && err.code === 1) {
              handleDenied(callEpoch, fromUserGesture);
            }
          },
          { enableHighAccuracy: false, maximumAge: 600_000, timeout: 8_000 },
        );
      } catch {
        // Fall through to watchPosition.
      }
    }

    try {
      watchId = geo.watchPosition((pos) => emitFix(pos, callEpoch), onWatchErr, watchOpts);
    } catch {
      deps.onStop();
      setError('GPS error');
      deps.onToast('Could not start GPS');
    }
  };

  const stop = (userInitiated = false): void => {
    epoch++;
    clearWatchOnly();
    const hadError = gpsError !== null;
    gpsError = null;
    retriedLowAcc = false;
    if (userInitiated) deps.setUserPaused?.(true);
    deps.onStop();
    if (hadError) deps.onStateChange(null, gpsPerm);
  };

  const handleAction = (): void => {
    if (deps.isActive() && !gpsError) {
      stop(true);
      deps.onToast('GPS stopped');
      return;
    }
    if (gpsPerm === 'denied' || gpsError === 'Location blocked') {
      deps.onBlocked(true);
      return;
    }
    start(true);
  };

  const restartIfWatching = (): void => {
    if (watchId === null) return;
    start(false);
  };

  const onVisibilityVisible = (): void => {
    if (!deps.isActive() || watchId === null) return;
    const geo = deps.getGeolocation();
    if (!geo || typeof geo.getCurrentPosition !== 'function') return;
    const lastFix = deps.getLastFixTime();
    if (lastFix !== null && deps.now() - lastFix < STALE_FIX_MS) return;
    const callEpoch = epoch;
    try {
      geo.getCurrentPosition(
        (pos) => emitFix(pos, callEpoch),
        (err) => {
          if (callEpoch === epoch && err.code === 1) {
            handleDenied(callEpoch, false);
          }
        },
        { enableHighAccuracy: false, maximumAge: 30_000, timeout: 10_000 },
      );
    } catch {
      // Ignore refresh errors on wake.
    }
  };

  const initPermissionMonitor = (): void => {
    const perms = deps.getPermissions();
    if (!perms || typeof perms.query !== 'function') return;
    void perms
      .query({ name: 'geolocation' as PermissionName })
      .then((status) => {
        if (destroyed) return;
        permStatus = status;
        gpsPerm = status.state;
        deps.onStateChange(gpsError, gpsPerm);
        if (status.state === 'granted' && !deps.isActive() && !deps.isDemoMode() && !deps.isUserPaused?.()) {
          start(false);
        }
        status.onchange = () => {
          if (destroyed) return;
          gpsPerm = status.state;
          if (status.state === 'granted') {
            gpsError = null;
            deps.onStateChange(null, gpsPerm);
            if (!deps.isActive() && !deps.isDemoMode() && !deps.isUserPaused?.()) start(false);
          } else if (status.state === 'denied') {
            clearWatchOnly();
            deps.onStop();
            setError('Location blocked');
          } else {
            deps.onStateChange(gpsError, gpsPerm);
          }
        };
      })
      .catch(() => {
        // Ignore unsupported Permissions API implementations.
      });
  };

  const destroy = (): void => {
    destroyed = true;
    epoch++;
    clearWatchOnly();
    if (permStatus) {
      permStatus.onchange = null;
      permStatus = null;
    }
  };

  return {
    start,
    stop,
    handleAction,
    restartIfWatching,
    onVisibilityVisible,
    initPermissionMonitor,
    getError: () => gpsError,
    getPermission: () => gpsPerm,
    isWatching: () => watchId !== null,
    destroy,
  };
}
