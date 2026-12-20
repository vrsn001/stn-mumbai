import { describe, expect, it, vi } from 'vitest';
import { createGpsController, type GpsControllerDeps } from '../src/core/gpsController';

function makePos(lat = 19.0176, lng = 72.8428, acc = 12): GeolocationPosition {
  return {
    coords: {
      latitude: lat,
      longitude: lng,
      accuracy: acc,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: 8,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  };
}

function makeErr(code: number, message = 'err'): GeolocationPositionError {
  return {
    code,
    message,
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  };
}

function createHarness(overrides: Partial<GpsControllerDeps> = {}) {
  let nextWatchId = 1;
  let watchSuccess: PositionCallback | null = null;
  let watchError: PositionErrorCallback | null = null;
  let watchOpts: PositionOptions | undefined;
  let getSuccess: PositionCallback | null = null;
  let getError: PositionErrorCallback | null = null;
  let getOpts: PositionOptions | undefined;
  let active = false;
  let hasFix = false;
  let lastFixTime: number | null = null;
  let now = 100_000;

  const geo = {
    watchPosition: vi.fn((ok: PositionCallback, err: PositionErrorCallback, opts?: PositionOptions) => {
      watchSuccess = ok;
      watchError = err;
      watchOpts = opts;
      return nextWatchId++;
    }),
    getCurrentPosition: vi.fn((ok: PositionCallback, err: PositionErrorCallback, opts?: PositionOptions) => {
      getSuccess = ok;
      getError = err;
      getOpts = opts;
    }),
    clearWatch: vi.fn(),
  } as unknown as Geolocation;

  const onBlocked = vi.fn();
  const onToast = vi.fn();
  const onStateChange = vi.fn();
  const onFix = vi.fn((fix) => {
    hasFix = true;
    lastFixTime = fix.time;
  });
  const onStart = vi.fn(() => {
    active = true;
  });
  const onStop = vi.fn(() => {
    active = false;
  });

  const ctrl = createGpsController({
    isSecureContext: () => true,
    getGeolocation: () => geo,
    getPermissions: () => undefined,
    isBatterySaver: () => false,
    hasActiveFix: () => hasFix,
    isActive: () => active,
    isDemoMode: () => false,
    getLastFixTime: () => lastFixTime,
    now: () => now,
    onStart,
    onFix,
    onStop,
    onStateChange,
    onBlocked,
    onToast,
    ...overrides,
  });

  return {
    ctrl,
    geo,
    onBlocked,
    onToast,
    onStateChange,
    onFix,
    onStart,
    onStop,
    getWatchOpts: () => watchOpts,
    getGetOpts: () => getOpts,
    fireWatchFix: (p = makePos()) => watchSuccess?.(p),
    fireWatchErr: (code: number) => watchError?.(makeErr(code)),
    fireGetFix: (p = makePos()) => getSuccess?.(p),
    fireGetErr: (code: number) => getError?.(makeErr(code)),
    advanceNow: (ms: number) => {
      now += ms;
    },
    isActive: () => active,
  };
}

describe('createGpsController', () => {
  it('surfaces explicit errors when not HTTPS or geolocation is missing', () => {
    const insecure = createHarness({ isSecureContext: () => false });
    insecure.ctrl.start(true);
    expect(insecure.ctrl.getError()).toBe('HTTPS required');
    expect(insecure.onStop).toHaveBeenCalled();

    const unsupported = createHarness({ getGeolocation: () => undefined });
    unsupported.ctrl.start(true);
    expect(unsupported.ctrl.getError()).toBe('GPS unsupported');
    expect(unsupported.onStop).toHaveBeenCalled();
  });

  it('starts in fast coarse phase and silently upgrades to fine GPS on first fix', () => {
    const h = createHarness();
    h.ctrl.start(true);

    expect(h.getGetOpts()).toEqual({ enableHighAccuracy: false, maximumAge: 600_000, timeout: 8_000 });
    expect(h.getWatchOpts()).toEqual({ enableHighAccuracy: false, maximumAge: 60_000, timeout: 15_000 });

    h.fireGetErr(3); // warm-up timeout must NOT stop watchPosition
    expect(h.ctrl.isWatching()).toBe(true);
    expect(h.isActive()).toBe(true);
    expect(h.ctrl.getError()).toBeNull();

    // First coarse fix silently upgrades watchPosition to high-accuracy GPS
    h.fireWatchFix(makePos());
    expect(h.onFix).toHaveBeenCalledTimes(1);
    expect(h.getWatchOpts()).toEqual({ enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 });
  });

  it('falls back to low-accuracy once on TIMEOUT in fine phase before first fix, then surfaces error if that fails too', () => {
    const h = createHarness();
    h.ctrl.start(true, false, 'fine');

    // First high-accuracy timeout triggers silent low-accuracy retry
    h.fireWatchErr(3);
    expect(h.geo.watchPosition).toHaveBeenCalledTimes(2);
    expect(h.getWatchOpts()).toEqual({ enableHighAccuracy: false, maximumAge: 60_000, timeout: 15_000 });
    expect(h.ctrl.isWatching()).toBe(true);
    expect(h.ctrl.getError()).toBeNull();

    // Second timeout with still no fix stops cleanly and reports error
    h.fireWatchErr(3);
    expect(h.ctrl.isWatching()).toBe(false);
    expect(h.isActive()).toBe(false);
    expect(h.ctrl.getError()).toBe('GPS timed out');
  });

  it('falls back to low-accuracy once on POSITION_UNAVAILABLE before first fix', () => {
    const h = createHarness();
    h.ctrl.start(true, false, 'fine');

    h.fireWatchErr(2);
    expect(h.geo.watchPosition).toHaveBeenCalledTimes(2);
    expect(h.getWatchOpts()).toEqual({ enableHighAccuracy: false, maximumAge: 60_000, timeout: 15_000 });
    expect(h.ctrl.isWatching()).toBe(true);
    expect(h.ctrl.getError()).toBeNull();

    h.fireWatchErr(2);
    expect(h.ctrl.isWatching()).toBe(false);
    expect(h.ctrl.getError()).toBe('No GPS signal');
  });

  it('keeps watchPosition alive on transient TIMEOUT / POSITION_UNAVAILABLE after a fix exists', () => {
    const h = createHarness();
    h.ctrl.start(true);
    h.fireWatchFix(makePos());
    expect(h.onFix).toHaveBeenCalledTimes(1);

    h.fireWatchErr(3); // tunnel timeout
    h.fireWatchErr(2); // brief signal loss
    expect(h.ctrl.isWatching()).toBe(true);
    expect(h.isActive()).toBe(true);
    expect(h.ctrl.getError()).toBeNull();
  });

  it('handles PERMISSION_DENIED immediately and opens recovery help on user gesture', () => {
    const h = createHarness();
    h.ctrl.start(true);
    h.fireGetErr(1);

    expect(h.ctrl.isWatching()).toBe(false);
    expect(h.isActive()).toBe(false);
    expect(h.ctrl.getPermission()).toBe('denied');
    expect(h.ctrl.getError()).toBe('Location blocked');
    expect(h.onBlocked).toHaveBeenCalledWith(true);

    // Subsequent action opens help without restarting watch
    h.ctrl.handleAction();
    expect(h.onBlocked).toHaveBeenCalledTimes(2);
  });

  it('ignores stale callbacks after stop or restart via epoch guard', () => {
    const h = createHarness();
    h.ctrl.start(true);
    const staleGetErr = (h.geo.getCurrentPosition as ReturnType<typeof vi.fn>).mock.calls[0][1] as PositionErrorCallback;
    const staleWatchErr = (h.geo.watchPosition as ReturnType<typeof vi.fn>).mock.calls[0][1] as PositionErrorCallback;

    h.ctrl.start(true); // bumps epoch
    staleGetErr(makeErr(1));
    staleWatchErr(makeErr(3));

    expect(h.ctrl.isWatching()).toBe(true);
    expect(h.ctrl.getError()).toBeNull();
    expect(h.onBlocked).not.toHaveBeenCalled();
  });

  it('refreshes stale position when tab becomes visible again', () => {
    const h = createHarness();
    h.ctrl.start(false);
    h.fireWatchFix(makePos());
    const afterUpgradeCalls = (h.geo.getCurrentPosition as ReturnType<typeof vi.fn>).mock.calls.length;

    // Not stale yet (< 20s)
    h.advanceNow(10_000);
    h.ctrl.onVisibilityVisible();
    expect(h.geo.getCurrentPosition).toHaveBeenCalledTimes(afterUpgradeCalls);

    // Now stale (>= 20s)
    h.advanceNow(15_000);
    h.ctrl.onVisibilityVisible();
    expect(h.geo.getCurrentPosition).toHaveBeenCalledTimes(afterUpgradeCalls + 1);
  });

  it('auto-starts when permissions API reports granted and recovers on permission change', async () => {
    const status = { state: 'prompt' as PermissionState, onchange: null as (() => void) | null };
    const perms = { query: vi.fn().mockResolvedValue(status) } as unknown as Permissions;
    const h = createHarness({ getPermissions: () => perms });

    h.ctrl.initPermissionMonitor();
    await Promise.resolve();
    expect(h.ctrl.isWatching()).toBe(false);

    status.state = 'granted';
    status.onchange?.();
    expect(h.ctrl.isWatching()).toBe(true);
    expect(h.ctrl.getPermission()).toBe('granted');
  });

  it('respects manual GPS stop across refresh and does not auto-start when paused', async () => {
    const status = { state: 'granted' as PermissionState, onchange: null as (() => void) | null };
    const perms = { query: vi.fn().mockResolvedValue(status) } as unknown as Permissions;
    let paused = true;
    const h = createHarness({
      getPermissions: () => perms,
      isUserPaused: () => paused,
      setUserPaused: (v) => {
        paused = v;
      },
    });

    h.ctrl.initPermissionMonitor();
    await Promise.resolve();
    expect(h.ctrl.isWatching()).toBe(false);

    // Explicit user tap clears paused flag and starts watching
    h.ctrl.start(true);
    expect(paused).toBe(false);
    expect(h.ctrl.isWatching()).toBe(true);

    // Explicit user stop persists paused flag
    h.ctrl.stop(true);
    expect(paused).toBe(true);
    expect(h.ctrl.isWatching()).toBe(false);
  });
});
