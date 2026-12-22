// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildBusNetwork,
  busesAtStop,
  busesNear,
  directionLines,
  hasHoles,
  linesLengthM,
  placesAlong,
  searchBuses,
  searchStops,
  stopsAlong,
  stopsNear,
  toPlane,
  type BusFile,
  type BusStop,
} from '../src/core/bus';
import { buildIndex } from '../src/core/networkIndex';
import network from '../src/data/network.json';
import type { NetworkData } from '../src/data/types';
import { mountBus } from '../src/ui/bus';

const file = JSON.parse(readFileSync('public/bus.json', 'utf8')) as BusFile;
const net = buildBusNetwork(file);
const idx = buildIndex(network as NetworkData);
const goregaon = idx.stationMap.get('r_goregaon')!;

const outside = (ps: { x: number; y: number }[]): number =>
  ps.filter((p) => Math.abs(p.x) > 40_000 || Math.abs(p.y) > 50_000).length;

describe('Bus data', () => {
  it('has a drawable path with both ends named for every direction', () => {
    let slips = 0;
    expect(net.routes.length).toBeGreaterThan(400);
    for (const r of net.routes) {
      for (const d of r.directions) {
        expect(d.from && d.to).toBeTruthy();
        const lines = directionLines(net, d);
        expect(linesLengthM(lines)).toBeGreaterThan(300);
        for (const l of lines) {
          for (let i = 0; i < l.length; i += 2) {
            // Inside greater Mumbai, so a decoding slip cannot go unnoticed.
            if (Math.abs(l[i]) > 40_000 || Math.abs(l[i + 1]) > 50_000) slips += 1;
          }
        }
      }
    }
    expect(slips).toBe(0);
  });

  it('puts every stop beside a bus road', () => {
    expect(outside(net.stops)).toBe(0);
    expect(net.stops.length).toBeGreaterThan(1000);
    const sample = net.stops.filter((_, i) => i % 25 === 0);
    for (const s of sample) expect(busesAtStop(net, s).length, s.name).toBeGreaterThan(0);
  });

  it('lists the stops of a direction in driving order, once per name', () => {
    const line = [Float32Array.from([0, 0, 1000, 0, 1000, 1000])];
    const at = (name: string, x: number, y: number): BusStop => ({ name, x, y });
    const tiny = { ...net, stops: [at('Last', 1010, 900), at('Far', 500, 300), at('Second', 700, 10), at('First', 100, 12), at('Second', 720, -12)] };
    expect(stopsAlong(tiny, line).map((s) => s.name)).toEqual(['First', 'Second', 'Last']);
    expect(stopsNear(tiny, { x: 710, y: 0 }, 1000, 2).map((s) => s.stop.name)).toEqual(['Second', 'Far']);
    expect(searchStops(tiny, 'sec').map((s) => s.name)).toEqual(['Second']);
  });

  it('still opens a saved file from before stops were added', () => {
    expect(buildBusNetwork({ asOf: file.asOf, segs: file.segs, routes: file.routes }).stops).toEqual([]);
  });

  it('bridges short holes and reports long ones', () => {
    const tiny = { ...net, segs: [[0, 0, 100, 0], [220, 0, 300, 0], [900, 0, 990, 0]].map((s) => Float32Array.from(s)) };
    const short = directionLines(tiny, { from: 'a', to: 'b', segs: [1, 2] });
    expect([...short[1].slice(0, 2)]).toEqual([100, 0]);
    expect(hasHoles(short)).toBe(false);
    expect(hasHoles(directionLines(tiny, { from: 'a', to: 'b', segs: [1, 2, 3] }))).toBe(true);
    expect([...directionLines(tiny, { from: 'b', to: 'a', segs: [-1] })[0]]).toEqual([100, 0, 0, 0]);
  });

  it('keeps nearly all paths joined up in driving order', () => {
    let joins = 0;
    let broken = 0;
    for (const r of net.routes) {
      for (const d of r.directions) {
        const lines = directionLines(net, d);
        for (let i = 1; i < lines.length; i += 1) {
          const a = lines[i - 1];
          const b = lines[i];
          joins += 1;
          if (Math.hypot(a[a.length - 2] - b[0], a[a.length - 1] - b[1]) > 100) broken += 1;
        }
      }
    }
    expect(broken / joins).toBeLessThan(0.05);
  });

  it('finds buses by number, by letterless number and by place', () => {
    expect(searchBuses(net, '343')[0].number).toBe('343');
    expect(searchBuses(net, '219').map((r) => r.number)).toContain('A-219');
    expect(searchBuses(net, 'a219')[0].number).toBe('A-219');
    expect(searchBuses(net, 'goregaon').map((r) => r.number)).toContain('343');
    expect(searchBuses(net, '')).toEqual([]);
    expect(searchBuses(net, 'zzzz')).toEqual([]);
  });

  it('knows bus 343 passes Goregaon, and which stations a bus reaches first', () => {
    const p = toPlane(goregaon.lat, goregaon.lng);
    expect(busesNear(net, p, 350).map((n) => n.route.number)).toContain('343');
    expect(busesNear(net, toPlane(19.0, 72.5), 300)).toEqual([]);
    const lines = [Float32Array.from([0, 0, 100, 0]), Float32Array.from([100, 0, 200, 0])];
    const places = [{ x: 190, y: 5, id: 'b' }, { x: 10, y: 5, id: 'a' }, { x: 50, y: 900, id: 'far' }];
    expect(placesAlong(lines, places, 50).map((s) => s.id)).toEqual(['a', 'b']);
  });
});

describe('Bus page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers a retry, then searches, opens, flips and closes a bus', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true, json: async () => file });
    vi.stubGlobal('fetch', fetchMock);
    const el = document.createElement('section');
    document.body.append(el);
    const bus = mountBus(el, idx, { onRequestGps: vi.fn() });
    bus.render({ coord: null });
    await vi.waitFor(() => expect(el.querySelector('[data-bus="retry"]')).not.toBeNull());
    el.querySelector<HTMLButtonElement>('[data-bus="retry"]')!.click();
    await vi.waitFor(() => expect(el.querySelector('[data-bus="gps"]')).not.toBeNull());

    const input = el.querySelector<HTMLInputElement>('.bus-input')!;
    input.value = '343';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    el.querySelector<HTMLButtonElement>('[data-bus-number="343"]')!.click();
    const ends = (): string | null | undefined => el.querySelector('.bus-ends.big span')?.textContent;
    const first = ends();
    el.querySelector<HTMLButtonElement>('[data-bus="flip"]')!.click();
    expect(ends()).not.toBe(first);
    el.querySelector<HTMLButtonElement>('[data-bus="clear"]')!.click();
    expect(input.value).toBe('');

    bus.render({ coord: { lat: goregaon.lat, lng: goregaon.lng } });
    expect([...el.querySelectorAll('.bus-title')].map((t) => t.textContent)).toEqual(['Stops near you', 'Buses near you']);
    const stop = el.querySelector<HTMLButtonElement>('[data-bus-stop]')!;
    const name = stop.querySelector('.bus-ends')!.textContent;
    stop.click();
    expect(el.querySelector('.bus-stop-name')?.textContent).toBe(name);
    expect(el.querySelectorAll('[data-bus-number]').length).toBeGreaterThan(0);
    // Opening a bus from its stop, then a stop from the bus, closes back to the bus.
    el.querySelector<HTMLButtonElement>('[data-bus-number]')!.click();
    expect(el.querySelector('.bus-no.big')).not.toBeNull();
    el.querySelector<HTMLButtonElement>('.bus-stops [data-bus-stop]')!.click();
    el.querySelector<HTMLButtonElement>('[data-bus="stop-close"]')!.click();
    expect(el.querySelector('.bus-no.big')).not.toBeNull();
    bus.destroy();
  });
});
