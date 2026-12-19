import { describe, it, expect } from 'vitest';
import network from '../src/data/network.json';
import type { NetworkData, Station } from '../src/data/types';

const data = network as NetworkData;

const rad = (deg: number) => (deg * Math.PI) / 180;
function hav(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const p = rad(lat2 - lat1);
  const q = rad(lng2 - lng1);
  const h =
    Math.sin(p / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(q / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

function hasTransfer(a: string, b: string): boolean {
  return data.transfers.some(
    (t) => (t.from === a && t.to === b) || (t.from === b && t.to === a),
  );
}

describe('Mumbai network integrity', () => {
  it('has valid MMR bounding box and zero orphan station refs', () => {
    const ids = new Set(data.stations.map((s) => s.id));
    expect(data.stations.length).toBeGreaterThanOrEqual(222);
    const osmCount = data.stations.filter((s) => s.verified === 'osm').length;
    const approxCount = data.stations.filter((s) => s.verified === 'approx').length;
    expect(osmCount).toBeGreaterThanOrEqual(140);
    expect(approxCount).toBeLessThanOrEqual(5);

    for (const s of data.stations) {
      expect(s.lat).toBeGreaterThan(18.75);
      expect(s.lat).toBeLessThan(20.05);
      expect(s.lng).toBeGreaterThan(72.7);
      expect(s.lng).toBeLessThan(73.55);
      expect(['datameet', 'osm', 'approx']).toContain(s.verified);
      expect(Number.isFinite(s.mx)).toBe(true);
      expect(Number.isFinite(s.my)).toBe(true);
      if (s.lp !== undefined) {
        expect(['r', 'l', 't', 'b']).toContain(s.lp);
      }
    }

    for (const l of data.lines) {
      expect(l.stations.length).toBeGreaterThanOrEqual(2);
      for (const sid of l.stations) {
        expect(ids.has(sid)).toBe(true);
      }
      for (const fid of l.fastStops ?? []) {
        expect(l.stations).toContain(fid);
      }
    }

    for (const t of data.transfers) {
      expect(ids.has(t.from)).toBe(true);
      expect(ids.has(t.to)).toBe(true);
      expect(t.from).not.toBe(t.to);
      expect(t.walkMin).toBeGreaterThan(0);
    }
  });

  it('keeps consecutive station spacing under 15 km on every line', () => {
    const byId = new Map<string, Station>(data.stations.map((s) => [s.id, s]));
    for (const line of data.lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const a = byId.get(line.stations[i])!;
        const b = byId.get(line.stations[i + 1])!;
        const distM = hav(a.lat, a.lng, b.lat, b.lng);
        expect(distM, `${line.id}: ${a.id} -> ${b.id}`).toBeLessThan(15000);
        expect(distM, `${line.id}: ${a.id} -> ${b.id}`).toBeGreaterThan(50);
      }
    }
  });

  it('includes Dec 2026 updates: transfers, L2B Chembur, L4 upcoming, L9 partial, Monorail suspended, Fast WR/CR', () => {
    expect(hasTransfer('r_parel', 'r_prabhadevi')).toBe(true);
    expect(hasTransfer('r_kingscircle', 'r_matunga')).toBe(true);
    expect(hasTransfer('r_kingscircle', 'r_matungaroad')).toBe(true);
    expect(hasTransfer('n1_utsavchowk', 'r_kharghar')).toBe(true);
    expect(hasTransfer('m2b_chembur', 'r_chembur')).toBe(true);
    expect(hasTransfer('m2b_chembur', 'mo_chembur')).toBe(true);

    const l2b = data.lines.find((l) => l.id === 'L2B');
    expect(l2b?.status).toBe('partial');
    expect(l2b?.stations).toEqual([
      'm2b_chembur',
      'm2b_diamondgarden',
      'm2b_shivajichowk',
      'm2b_bsnlmetro',
      'm2b_mankhurd',
      'm2b_mandale',
    ]);

    const byId = new Map<string, Station>(data.stations.map((s) => [s.id, s]));
    const l4 = data.lines.find((l) => l.id === 'L4');
    expect(l4?.status).toBe('upcoming');
    expect(l4?.code).toBe('4');
    expect(l4?.color).toBe('#2e7d32');
    expect(l4?.stations.map((id) => byId.get(id)?.name)).toEqual([
      'Cadbury Junction',
      'Majiwada',
      'Kapurbawdi',
      'Manpada',
      'Tikuji-ni-wadi',
      'Dongripada',
      'Vijay Garden',
      'Kasarvadavali',
      'Gowniwada',
      'Gaimukh',
    ]);

    const l9 = data.lines.find((l) => l.id === 'L9');
    expect(l9?.status).toBe('partial');

    const mono = data.lines.find((l) => l.id === 'MONO');
    expect(mono?.status).toBe('suspended');

    const wr = data.lines.find((l) => l.id === 'WR');
    expect(wr?.fastSpeedKmh).toBe(52);
    expect(wr?.fastStops).toEqual([
      'r_churchgate',
      'r_mumbaicentral',
      'r_dadar',
      'r_bandra',
      'r_andheri',
      'r_borivali',
      'r_bhayandar',
      'r_vasairoad',
      'r_virar',
      'r_vaitarna',
      'r_saphale',
      'r_kelveroad',
      'r_palghar',
      'r_umroli',
      'r_boisar',
      'r_vangaon',
      'r_dahanuroad',
    ]);

    const cr = data.lines.find((l) => l.id === 'CR');
    expect(cr?.fastSpeedKmh).toBe(52);
    expect(cr?.fastStops).toEqual([
      'r_csmt',
      'r_byculla',
      'r_dadar',
      'r_kurla',
      'r_ghatkopar',
      'r_mulund',
      'r_thane',
      'r_dombivli',
      'r_kalyan',
    ]);

    const crk = data.lines.find((l) => l.id === 'CRK');
    expect(crk?.fastSpeedKmh).toBe(52);
    expect(crk?.fastStops).toEqual(crk?.stations);

    const crx = data.lines.find((l) => l.id === 'CRX');
    expect(crx?.fastSpeedKmh).toBe(52);
    expect(crx?.fastStops).toEqual(crx?.stations);
  });

  it('has unique octilinear schematic coordinates per station with minimum separation', () => {
    const coords = data.stations.map((s) => `${s.mx},${s.my}`);
    expect(new Set(coords).size).toBe(data.stations.length);

    for (const s of data.stations) {
      expect(Number.isInteger(s.mx)).toBe(true);
      expect(Number.isInteger(s.my)).toBe(true);
      expect(['r', 'l', 't', 'b']).toContain(s.lp);
    }

    for (let i = 0; i < data.stations.length; i++) {
      for (let j = i + 1; j < data.stations.length; j++) {
        const a = data.stations[i];
        const b = data.stations[j];
        const d = Math.hypot(a.mx - b.mx, a.my - b.my);
        expect(d, `collision ${a.id} (${a.mx},${a.my}) vs ${b.id} (${b.mx},${b.my})`).toBeGreaterThanOrEqual(18);
      }
    }

    const byId = new Map<string, Station>(data.stations.map((s) => [s.id, s]));
    for (const line of data.lines) {
      for (let i = 0; i < line.stations.length - 1; i++) {
        const a = byId.get(line.stations[i])!;
        const b = byId.get(line.stations[i + 1])!;
        const dx = Math.abs(b.mx - a.mx);
        const dy = Math.abs(b.my - a.my);
        const octilinear = dx === 0 || dy === 0 || dx === dy;
        expect(octilinear, `${line.id}: ${a.id}->${b.id} (${dx},${dy})`).toBe(true);
      }
    }
  });
});
