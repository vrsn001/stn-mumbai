import { beforeEach, describe, expect, it, vi } from 'vitest';
import raw from '../src/data/network.json';
import { changeGateNote, exitTip, gateLabel, gateStationIds, myGate, setMyGate, stationGates } from '../src/core/gates';

const network = raw as unknown as { stations: { id: string }[]; transfers: { from: string; to: string }[] };

describe('station gates', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
    });
  });

  it('only names real stations, with no gate listed twice', () => {
    const ids = new Set(network.stations.map((s) => s.id));
    for (const id of gateStationIds()) {
      expect(ids.has(id), id).toBe(true);
      const nos = stationGates(id).map((x) => x.no);
      expect(new Set(nos).size, id).toBe(nos.length);
    }
  });

  it('points changes at gates that are listed, and says nothing when unsure', () => {
    let known = 0;
    for (const t of network.transfers) {
      for (const [a, b] of [[t.from, t.to], [t.to, t.from]]) {
        const note = changeGateNote(a, b);
        if (!note) continue;
        known++;
        const named = stationGates(a).filter((x) => !x.closed).some((x) => note.split(/ or | /).includes(x.no));
        expect(named, `${a} > ${b}: ${note}`).toBe(true);
      }
    }
    expect(known).toBe(5);
    expect(changeGateNote('m1_ghatkopar', 'r_ghatkopar')).toBe('Leave by gate 2B/3');
    expect(changeGateNote('m1_andheri', 'r_andheri')).toBeNull();
  });

  it('remembers the gate a rider uses and shows it on arrival, but not when changing', () => {
    expect(exitTip('m2a_loweroshiwara')).toBeNull();
    setMyGate('m2a_loweroshiwara', ' B2 ');
    expect(myGate('m2a_loweroshiwara')).toBe('B2');
    expect(exitTip('m2a_loweroshiwara')).toBe('Your exit: gate B2');
    setMyGate('m1_ghatkopar', '1A');
    expect(exitTip('m1_ghatkopar', 'r_ghatkopar')).toBe('Leave by gate 2B/3');
    setMyGate('m2a_loweroshiwara', null);
    expect(myGate('m2a_loweroshiwara')).toBeNull();
    expect(gateLabel('West exit')).toBe('West exit');
    expect(gateLabel('5A')).toBe('gate 5A');
  });
});
