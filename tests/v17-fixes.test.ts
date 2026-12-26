import { afterEach, describe, expect, it } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { fareBreakdown, nightNote } from '../src/core/everyday';
import { lastTrainStrip } from '../src/core/lastTrain';
import { setMetroFaresForTest, type RawMetroFares } from '../src/core/metroFares';
import { buildIndex } from '../src/core/networkIndex';
import { planRoute } from '../src/core/router';
import fares from '../public/metro-fares.json';

const idx = buildIndex(network as NetworkData);
const at = (h: number, m = 0): Date => new Date(2026, 11, 23, h, m);

describe('one fare on every screen', () => {
  afterEach(() => setMetroFaresForTest(null));
  const plan = planRoute(idx, 'm1_andheri', 'm1_airportroad', { trainSpeed: 'fast', rideMode: 'metro' })!;

  it('uses the official pair fare once loaded, and says so', () => {
    setMetroFaresForTest(fares as unknown as RawMetroFares);
    const f = fareBreakdown(idx, plan);
    expect(f).toMatchObject({ metroSingle: 20, metroReturn: 40, metroOfficial: true, summary: 'Metro ₹20 · official' });
  });

  it('marks the fare as an estimate until then', () => {
    const f = fareBreakdown(idx, plan);
    expect(f.metroOfficial).toBe(false);
    expect(f.summary).toMatch(/^Est\./);
  });
});

describe('late-night advice matches the network in use', () => {
  it('never tells a metro rider about locals', () => {
    for (const d of [at(22), at(23, 10), at(23, 50), at(0, 30), at(4, 30)]) {
      expect(nightNote(d, null, 'metro')).not.toMatch(/local|Western|Central/i);
      expect(nightNote(d, 'L1')).not.toMatch(/local|Western|Central/i);
    }
  });
  it('drops lines that have finished, then points to the morning', () => {
    expect(nightNote(at(23, 10), null, 'metro')).toMatch(/Metro 1 ~11:25 PM/);
    expect(nightNote(at(23, 10), null, 'metro')).not.toMatch(/Metro 3/);
    expect(nightNote(at(23, 50), null, 'metro')).toMatch(/5:30 AM/);
  });
  it('keeps the suburban advice for local riders', () => {
    expect(nightNote(at(23), null, 'local')).toMatch(/Western and Central/);
  });
});

describe('route last-train strip', () => {
  it('counts down to the line that finishes first', () => {
    expect(lastTrainStrip(at(22, 40), ['L1', 'L2A'])).toBe('Last Metro 2A ~11:00 PM · 20m left');
  });
  it('stays quiet in the daytime and after the last train says so', () => {
    expect(lastTrainStrip(at(14), ['L1'])).toBeNull();
    expect(lastTrainStrip(at(23, 40), ['L1'])).toBe('Metro 1 last trains are leaving now');
    expect(lastTrainStrip(at(23, 50), ['L1'])).toMatch(/likely gone/);
    expect(nightNote(at(23, 40), null, 'metro')).toMatch(/leaving now/);
  });
});
