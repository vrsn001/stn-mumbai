import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getExactMetroFare,
  getExactMetroTripFare,
  isMetroFaresLoaded,
  setMetroFaresForTest,
  type RawMetroFares,
} from '../src/core/metroFares';

const FARES_PATH = path.resolve(import.meta.dirname, '..', 'public', 'metro-fares.json');
const payload = JSON.parse(fs.readFileSync(FARES_PATH, 'utf8')) as RawMetroFares;

afterEach(() => {
  setMetroFaresForTest(null);
});

describe('exact official Metro token fares', () => {
  it('validates the generated public/metro-fares.json dataset', () => {
    expect(payload.asOf).toBe('2026-12-07');
    expect(payload.stations.length).toBeGreaterThanOrEqual(80);
    expect(payload.fares).toEqual([10, 20, 30, 40, 50, 60, 70]);
    expect(Object.keys(payload.pairs).length).toBeGreaterThanOrEqual(500);

    // Every pair key should be stored canonically as "min:max" with valid indices
    for (const [key, fi] of Object.entries(payload.pairs)) {
      const [a, b] = key.split(':').map(Number);
      expect(Number.isInteger(a)).toBe(true);
      expect(Number.isInteger(b)).toBe(true);
      expect(a).toBeLessThan(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(payload.stations.length);
      expect(fi).toBeGreaterThanOrEqual(0);
      expect(fi).toBeLessThan(payload.fares.length);
    }
  });

  it('returns the known L1 Versova -> Ghatkopar fare and preserves symmetry', () => {
    setMetroFaresForTest(payload);
    expect(isMetroFaresLoaded()).toBe(true);

    const vg = getExactMetroFare('m1_versova', 'm1_ghatkopar');
    const gv = getExactMetroFare('m1_ghatkopar', 'm1_versova');
    expect(vg).toBe(40);
    expect(gv).toBe(vg);

    // Check symmetry across all operator networks (L1, L2A, L3, NM1)
    const samples: Array<[string, string]> = [
      ['m1_andheri', 'm1_sakinaka'],
      ['m2a_dahisareast', 'm2a_andheriwest'],
      ['m3_cuffeparade', 'm3_aareyjvlr'],
      ['n1_belapurterminal', 'n1_pendhar'],
    ];
    for (const [a, b] of samples) {
      const ab = getExactMetroFare(a, b);
      const ba = getExactMetroFare(b, a);
      expect(ab).not.toBeNull();
      expect(ab).toBeGreaterThanOrEqual(10);
      expect(ba).toBe(ab);
    }

    // Same station returns null
    expect(getExactMetroFare('m1_versova', 'm1_versova')).toBeNull();
  });

  it('sums consecutive Metro ride legs and returns null if any pair is missing', () => {
    setMetroFaresForTest(payload);

    const f1 = getExactMetroFare('m1_versova', 'm1_marolnaka')!;
    const f2 = getExactMetroFare('m3_marolnaka', 'm3_csmt')!;
    expect(f1).toBeGreaterThan(0);
    expect(f2).toBeGreaterThan(0);

    expect(
      getExactMetroTripFare([
        { fromId: 'm1_versova', toId: 'm1_marolnaka' },
        { fromId: 'm3_marolnaka', toId: 'm3_csmt' },
      ]),
    ).toBe(f1 + f2);

    // Missing pair or empty legs returns null
    expect(getExactMetroTripFare([])).toBeNull();
    expect(
      getExactMetroTripFare([
        { fromId: 'm1_versova', toId: 'm1_marolnaka' },
        { fromId: 'm4_gaimukh', toId: 'm4_majiwada' },
      ]),
    ).toBeNull();
  });

  it('returns null when cleared / unloaded', () => {
    setMetroFaresForTest(null);
    expect(isMetroFaresLoaded()).toBe(false);
    expect(getExactMetroFare('m1_versova', 'm1_ghatkopar')).toBeNull();
    expect(
      getExactMetroTripFare([{ fromId: 'm1_versova', toId: 'm1_ghatkopar' }]),
    ).toBeNull();
  });
});
