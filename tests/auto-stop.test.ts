import { describe, expect, it } from 'vitest';
import { stepAutoStopOnExit, type ExitWatchState } from '../src/core/autoStop';

describe('stepAutoStopOnExit', () => {
  // Lower Oshiwara Metro approx.
  const destLat = 19.146;
  const destLng = 72.833;
  // ~450 m north of destination
  const awayLat = 19.15;
  const awayLng = 72.833;

  const base = {
    key: 'trip1|dest',
    isFinalLeg: true,
    isLiveGps: true,
    freshPosition: true,
    atDestStation: false,
    destLat,
    destLng,
  };

  it('never triggers on interchange legs', () => {
    let state: ExitWatchState | null = null;
    for (let i = 0; i < 4; i++) {
      const res = stepAutoStopOnExit(state, {
        ...base,
        isFinalLeg: false,
        fixLat: i === 0 ? destLat : awayLat,
        fixLng: destLng,
        fixAcc: 15,
      });
      expect(res.shouldAutoStop).toBe(false);
      state = res.next;
    }
    expect(state).toBeNull();
  });

  it('does not trigger while still approaching (before arrival latched)', () => {
    const r1 = stepAutoStopOnExit(null, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: 15 });
    const r2 = stepAutoStopOnExit(r1.next, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: 15 });
    expect(r1.shouldAutoStop).toBe(false);
    expect(r2.shouldAutoStop).toBe(false);
    expect(r2.next?.arrived).toBe(false);
  });

  it('latches arrival then stops on 2 consecutive good fixes > 280 m away', () => {
    const arrive = stepAutoStopOnExit(null, { ...base, fixLat: destLat, fixLng: destLng, fixAcc: 20 });
    expect(arrive.next?.arrived).toBe(true);
    expect(arrive.shouldAutoStop).toBe(false);

    const exit1 = stepAutoStopOnExit(arrive.next, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: 20 });
    expect(exit1.shouldAutoStop).toBe(false);
    expect(exit1.next?.awayCount).toBe(1);

    const exit2 = stepAutoStopOnExit(exit1.next, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: 20 });
    expect(exit2.shouldAutoStop).toBe(true);
    expect(exit2.next).toBeNull();
  });

  it('ignores low-accuracy fixes without advancing or resetting awayCount', () => {
    const arrive = stepAutoStopOnExit(null, { ...base, fixLat: destLat, fixLng: destLng, fixAcc: 15 });
    const exit1 = stepAutoStopOnExit(arrive.next, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: 15 });
    const badAcc = stepAutoStopOnExit(exit1.next, { ...base, fixLat: destLat, fixLng: destLng, fixAcc: 120 });
    expect(badAcc.shouldAutoStop).toBe(false);
    expect(badAcc.next?.awayCount).toBe(1);
    const nullAcc = stepAutoStopOnExit(badAcc.next, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: null });
    expect(nullAcc.shouldAutoStop).toBe(false);
    expect(nullAcc.next?.awayCount).toBe(1);
  });

  it('resets awayCount when rider steps back inside station radius', () => {
    const arrive = stepAutoStopOnExit(null, { ...base, fixLat: destLat, fixLng: destLng, fixAcc: 15 });
    const exit1 = stepAutoStopOnExit(arrive.next, { ...base, fixLat: awayLat, fixLng: awayLng, fixAcc: 15 });
    const back = stepAutoStopOnExit(exit1.next, { ...base, fixLat: destLat, fixLng: destLng, fixAcc: 15 });
    expect(back.shouldAutoStop).toBe(false);
    expect(back.next?.awayCount).toBe(0);
  });

  it('ignores demo, manual, and non-fresh cached fixes', () => {
    const r1 = stepAutoStopOnExit(null, { ...base, isLiveGps: false, fixLat: destLat, fixLng: destLng, fixAcc: 10 });
    const r2 = stepAutoStopOnExit(null, { ...base, freshPosition: false, fixLat: destLat, fixLng: destLng, fixAcc: 10 });
    expect(r1.next).toBeNull();
    expect(r2.next).toBeNull();
  });
});
