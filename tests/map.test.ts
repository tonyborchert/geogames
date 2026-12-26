import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GameData } from '@shared/data';
import { destination, distanceKm, offLineKm, QUARTER_KM, sectorScore } from '@shared/geo';
import type { LngLat, Territory } from '@shared/types';
import { lineParts, partOf, unwrap } from '../src/map/bands.ts';
import { fanMesh } from '../src/map/fan.ts';
import { hitItem, hitTerritory, seamLines, SEEN_PX, type HitItem } from '../src/map/hit.ts';
import { islandAt, mainShape, partOfShape, spread } from '../src/map/outline.ts';
import { degPerPx, fitView, globeView, ortho, placeView, radiusPx, regionView, silhouette } from '../src/map/view.ts';
import { parseNumber } from '../src/minigames/number.ts';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';

describe('parseNumber', () => {
  const v = (s: string, o = {}) => parseNumber(s, o)?.value ?? null;
  it.each([
    ['1500000', 1.5e6], ['1,500,000', 1.5e6], ['1.500.000', 1.5e6], ['1 500 000', 1.5e6], ["1'500'000", 1.5e6], ['1\u202f500\u202f000', 1.5e6],
    ['1.5 million', 1.5e6], ['1,5 Mio.', 1.5e6], ['1.5m', 1.5e6], ['3k', 3000], ['3 K', 3000], ['2 thousand', 2000], ['4.2 bn', 4.2e9], ['4,2 Mrd', 4.2e9],
    ['1.2 trillion', 1.2e12], ['$45,000', 45000], ['US$ 1.3 billion', 1.3e9], ['12.5 %', 12.5], ['12,5%', 12.5], ['83 million people', 83e6],
    ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1,23,456', 123456], ['0,123', 0.123], ['1.5e6', 1.5e6], ['.5', 0.5], ['-3', -3], ['72.4 years', 72.4], ['1,234 km²', 1234],
  ])('%s → %d', (text, want) => expect(v(text, { decimals: 1 })).toBeCloseTo(want, 6));
  it.each(['', 'abc', 'million', '1.5.3', '1,2,3', '1 23', '5 bananas', '1.2.3,4', '--5', '1,5,000.2.1'])('rejects %j', (t) => expect(parseNumber(t)).toBeNull());
  it('reports both readings of one separator and three digits', () => {
    expect(parseNumber('45.123', { decimals: 1 })).toEqual({ value: 45.123, alternative: 45123 });
    expect(parseNumber('45,123', { decimals: 1 })).toEqual({ value: 45123, alternative: 45.123 });
    expect(parseNumber('45.123', { decimals: 0 })).toEqual({ value: 45123 });
    expect(parseNumber('1,234 million', { decimals: 0 })).toEqual({ value: 1234e6, alternative: 1.234e6 });
    expect(parseNumber('1.234 million', { decimals: 0 })).toEqual({ value: 1.234e6, alternative: 1234e6 });
  });
  it('takes a bare m as metres when the figure is in metres', () => {
    expect(v('8848 m', { unit: 'm' })).toBe(8848);
    expect(v('8 m')).toBe(8e6);
  });
});

describe('hit testing', () => {
  const box = (id: string, w: number, s: number, e: number, n: number, areaKm2: number, center: LngLat = [(w + e) / 2, (s + n) / 2]) =>
    hitItem({ id, center, areaKm2 } as Territory, { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
  const big = box('BIG', 0, 0, 10, 10, 1.2e6), next = box('NEXT', 10, 0, 20, 10, 1.2e6), tiny = box('TINY', 5, 5, 5.01, 5.01, 1), isle = box('ISLE', 30, 0, 30.1, 0.1, 100);
  const all = [big, next, tiny, isle], far = 0.1, near = 0.0002; // degrees per pixel: zoomed out and zoomed in
  const full = (at: LngLat, scale: number, target?: string, touch = false) => hitTerritory(at, all, { degPerPx: scale, touch, borders: true, target });
  const hit = (at: LngLat, scale: number, target?: string) => full(at, scale, target)?.id ?? null;
  it('finds the shape under the pointer', () => { expect(hit([2, 2], far)).toBe('BIG'); expect(hit([12, 2], far)).toBe('NEXT'); });
  it('lets a small place be hit within a few pixels, but only when it was asked for', () => {
    expect(hit([5.017, 5.005], 0.002, 'TINY')).toBe('TINY');
    expect(hit([5.017, 5.005], 0.002, 'BIG')).toBe('BIG');
    expect(hit([5.04, 5.005], 0.002, 'TINY')).toBe('BIG');
  });
  it('asks for a closer look instead of judging a click on something too small to see', () => {
    const from = 1; // one degree per pixel
    expect(full([5.9, 5.9], from, 'TINY')).toMatchObject({ far: true, zoomBy: 2.5 });
    expect(full([5.9, 5.9], from, 'BIG')).toMatchObject({ id: 'BIG', zoomBy: 0 });
    expect(full([5.9, 60], from, 'TINY')).toBeNull(); // nothing small around there
  });
  it('accepts near misses at any zoom and rejects open water', () => {
    expect(hit([-0.03, 5], 0.01)).toBe('BIG');
    expect(hit([-0.3, 5], 0.01)).toBeNull();
    expect(hit([-3, 5], 1)).toBe('BIG');
  });
  it('respects holes and the antimeridian', () => {
    const ring = hitItem({ id: 'R', center: [1, 1], areaKm2: 1e6 } as Territory, { type: 'Polygon', coordinates: [[[0, 0], [9, 0], [9, 9], [0, 9], [0, 0]], [[3, 3], [6, 3], [6, 6], [3, 6], [3, 3]]] });
    const o = { degPerPx: 0.01, touch: false, borders: true };
    expect(hitTerritory([4.5, 4.5], [ring], o)).toBeNull();
    const fiji = box('F', 178, -18, 182, -16, 1e5);
    expect(hitTerritory([-179, -17], [fiji], o)?.id).toBe('F');
    expect(hitTerritory([-177.95, -17], [fiji], o)?.id).toBe('F');
  });
});

describe('tapping the middle of a place, on the real map', () => {
  const data = new GameData(async (p) => JSON.parse(readFileSync(`public/data/${p}`, 'utf8')));
  const screens = [{ name: 'phone', w: 390, h: 640, H: 844, touch: true }, { name: 'small phone', w: 360, h: 440, H: 640, touch: true }, { name: 'desktop', w: 876, h: 712, H: 800, touch: false }]
    .flatMap((s) => [0, 2, 4].map((closer) => ({ ...s, closer })));
  it.each(screens)('never counts as another one, and always leads to it ($name, zoomed by $closer)', async ({ w, h, H, touch, closer }) => {
    const world = await data.world(), wrong: string[] = [];
    const small = JSON.parse(readFileSync('public/data/geo/small.topo.json', 'utf8')) as Topology;
    const fine = new Map(feature(small, small.objects.territories as GeometryCollection).features.map((f) => [String(f.id), f.geometry]));
    let asked = 0;
    for (const region of world.regions) {
      const all = region.country ? (await data.sub(region.country)).territories : world.countries;
      const geo = await data.geo(region.country ?? 'world'), byId = new Map(all.map((t) => [t.id, t]));
      const items = geo.features.flatMap((f): HitItem[] => { const t = byId.get(String(f.id)); return t && f.geometry ? [hitItem(t, f.geometry)] : []; });
      // As in the app: past zoom 5 the fine shapes of small places replace the coarse ones.
      const close = items.map((i) => { const g = region.country ? undefined : fine.get(i.id); return g ? hitItem(byId.get(i.id)!, g) : i; });
      const ids = new Set((region.country ? all : all.filter((t) => t.regions.includes(region.id))).map((t) => t.id));
      const start = Math.min(12, regionView(region, w, h, H).zoom + closer);
      for (const borders of [true, false]) for (const a of items) {
        if (!ids.has(a.id)) continue;
        const lat = a.center[1], first = degPerPx(start, lat), seen = a.sizeDeg / first >= SEEN_PX;
        const near = items.filter((b) => b !== a && Math.hypot((b.center[0] - a.center[0]) * Math.cos(lat * Math.PI / 180), b.center[1] - lat) < 40 * first).map((b) => b.id);
        // What cannot be seen cannot be aimed at, except by someone who was asked for it and knows where it is.
        for (const target of seen ? [a.id, ...near] : [a.id]) {
          asked++;
          let zoom = start, tight = 0, hit = null;
          for (let tries = 0; tries < 9; tries++) {
            const scale = degPerPx(zoom, lat), off = 0.5 * scale; // a tap lands on whole pixels
            hit = hitTerritory([a.center[0] + off, a.center[1] - off], zoom > 5 ? close : items, { degPerPx: scale, touch, borders, target });
            if (!hit?.zoomBy || (!hit.far && ++tight > 2)) break;
            zoom = Math.min(12, zoom + hit.zoomBy);
          }
          if (hit?.id !== a.id) wrong.push(`${region.id}: middle of ${a.id}, asked ${target}, counted ${hit?.id} (${borders ? 'borders' : 'no borders'}, zoom ${zoom.toFixed(1)}, ${(a.sizeDeg / degPerPx(zoom, lat)).toFixed(1)} px)`);
        }
      }
    }
    expect(asked).toBeGreaterThan(1500);
    expect(wrong).toEqual([]);
  }, 60000);
});

describe('the shape shown alone', () => {
  const data = new GameData(async (p) => JSON.parse(readFileSync(`public/data/${p}`, 'utf8')));
  const extent = async (which: string, id: string) => {
    const f = (await data.geo(which)).features.find((x) => x.id === id)!, { points } = mainShape(f.geometry!), lngs = points.map((p) => p[0]);
    return { west: Math.min(...lngs), east: Math.max(...lngs) };
  };
  it('leaves out far-flung parts but keeps archipelagos', async () => {
    expect((await extent('world', 'USA')).west).toBeGreaterThan(-130); // no Alaska or Hawaii
    expect((await extent('world', 'ESP')).west).toBeGreaterThan(-10); // no Canary Islands
    const indonesia = await extent('world', 'IDN');
    expect(indonesia.west).toBeLessThan(96);
    expect(indonesia.east).toBeGreaterThan(140);
    const hawaii = await extent('USA', 'US-HI');
    expect(hawaii.west).toBeLessThan(-159);
  });
});

describe('camera', () => {
  it('fits points inside the window', () => {
    const pts: LngLat[] = [[-10, 35], [30, 60], [5, 40]], w = 800, h = 600, v = fitView(pts, w, h);
    for (const p of pts) {
      const [x, y, z] = ortho(p, v.center), r = radiusPx(v.zoom, v.center[1]);
      expect(Math.abs(x * r)).toBeLessThan(w / 2); expect(Math.abs(y * r)).toBeLessThan(h / 2); expect(z).toBeGreaterThan(0);
    }
  });
  it('works across the antimeridian', () => expect(Math.abs(fitView([[170, -10], [-170, -10]], 800, 600).center[0])).toBeGreaterThan(179));
  it('keeps the first point visible when the others are behind the horizon', () => {
    const truth: LngLat = [116, 40], v = fitView([truth, [-60, -10], [20, 30]], 800, 600);
    expect(ortho(truth, v.center)[2]).toBeGreaterThan(0.5);
  });
  it('shows places from all over the world together when it can', () => {
    const pts: LngLat[] = [[96, 62], [30, 27], [35, -6], [-56, -33]], v = fitView(pts, 800, 600, 600, 4, undefined, true); // Russia, Egypt, Tanzania, Uruguay
    for (const p of pts) expect(ortho(p, v.center)[2]).toBeGreaterThan(0.25);
  });
  it('sizes the whole globe to the window at any latitude', () => {
    for (const lat of [0, 40, 70]) { const v = globeView([0, lat], 390, 500, 844); expect(silhouette(radiusPx(v.zoom, lat), 1.5 * 844)).toBeCloseTo(195 * 0.94, 3); }
    expect(degPerPx(0, 0)).toBeCloseTo(360 / 512, 9);
  });
});

describe('line geometry', () => {
  it.each([[[10, 50], 80, 45], [[175, -20], 60, 25], [[25, 60], 5, 45], [[-70, -50], 200, 30]] as [LngLat, number, number][])('the fan from %j at %d° covers the sector and a little edge, over the pole and 180° too', (origin, bearing, halfAngle) => {
    const { points, order } = fanMesh({ origin, bearing, lengthKm: QUARTER_KM, halfAngle }), at = (i: number) => [...points.slice(i * 5, i * 5 + 5)] as [number, number, number, number, number];
    expect(order.reduce((a, b) => Math.max(a, b))).toBe(points.length / 5 - 1);
    expect([...points].every(Number.isFinite)).toBe(true);
    let widest = 0, farthest = 0;
    for (let i = 0; i < points.length / 5; i += 5) {
      const [mx, my, x, y, z] = at(i), lat = Math.asin(z) * 180 / Math.PI, lng = Math.atan2(y, x) * 180 / Math.PI, p: LngLat = [lng, lat], km = distanceKm(origin, p);
      if (Math.abs(lat) < 89) { // both ways of saying where a corner lies agree
        expect(Math.abs((((mx * 360 - 180 - lng) % 360) + 540) % 360 - 180)).toBeLessThan(0.01);
        expect((2 * Math.atan(Math.exp(Math.PI * (1 - 2 * my))) * 180) / Math.PI - 90).toBeCloseTo(lat, 1);
      }
      farthest = Math.max(farthest, km);
      if (km > 500 && km < 9500) widest = Math.max(widest, sectorScore({ origin, bearing, lengthKm: 2e4, minKmFromOrigin: 0, halfAngle }, p).angle);
    }
    expect(widest).toBeGreaterThan(halfAngle); expect(widest).toBeLessThan(halfAngle + 3);
    expect(farthest).toBeGreaterThan(QUARTER_KM); expect(farthest).toBeLessThan(QUARTER_KM + 300);
  });
  it('cuts a growing line by its length, not by its points', () => {
    const coast: LngLat[] = [[0, 0], ...Array.from({ length: 50 }, (_, i): LngLat => [0.01 * (i + 1), 0]), [10.5, 0]];
    expect(partOf(coast, 0.5).at(-1)![0]).toBeCloseTo(5.25, 2);
    expect(partOf(coast, 0)).toEqual([]);
    expect(partOf(coast, 1)).toBe(coast);
    expect(partOf([[179, 0], [-179, 0]], 0.5).at(-1)![0]).toBeCloseTo(180, 5);
  });
  it('keeps lines continuous and cuts them at the poles', () => {
    expect(unwrap([[179, 0], [-179, 0], [-177, 0]])).toEqual([[179, 0], [181, 0], [183, 0]]);
    const over = Array.from({ length: 41 }, (_, i) => destination([20, 70], 0, i * 100));
    const parts = lineParts(over);
    expect(parts).toHaveLength(2);
    expect(parts.flat().every((p) => Math.abs(p[1]) < 85)).toBe(true);
    expect(distanceKm(over[0]!, over[40]!)).toBeGreaterThan(3900);
  });
});

it('finds the cut at 180° in an outline and nothing else', () => {
  const cut: GeoJSON.Geometry = { type: 'Polygon', coordinates: [[[170, 60], [180, 61], [180, 65], [180, 68], [170, 70], [170, 60]]] };
  expect(seamLines(cut)).toEqual([[[180, 61], [180, 65], [180, 68]]]);
  expect(seamLines({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] })).toEqual([]);
});

describe('close-ups', () => {
  const shapes = (file: string) => { const topo = JSON.parse(readFileSync(`public/data/geo/${file}.topo.json`, 'utf8')) as Topology; return Object.values(topo.objects).flatMap((o) => feature(topo, o as GeometryCollection).features).map((f) => [String(f.id), f.geometry] as const); };
  const all = new Map([...shapes('world'), ...shapes('small')]);
  const countries = (JSON.parse(readFileSync('public/data/world.json', 'utf8')) as { countries: Territory[] }).countries.filter((t) => all.has(t.id));
  it.each([['desktop', 1180, 640, 800, 60, 36], ['phone', 366, 560, 844, 48, 26]] as const)('show every country, however small, without any ring: %s', (_, w, h, H, least, island) => {
    const small = countries.flatMap((t) => {
      const main = mainShape(all.get(t.id)!), v = placeView(main.points, main.largest, w, h, H, t.areaKm2 > 5000 ? 1 : t.neighbors.length ? 1.2 : 3.5, 0.5), px = (p: LngLat[]) => spread(p) / degPerPx(v.zoom, v.center[1]);
      return v.zoom > 12.2 || px(main.points) < least || px(main.largest) < island ? [`${t.id} ${px(main.points).toFixed()} ${px(main.largest).toFixed()} at zoom ${v.zoom.toFixed(1)}`] : [];
    });
    expect(small).toEqual([]);
    expect(readFileSync('src/map/globe.ts', 'utf8')).not.toContain("type: 'circle'");
  });
  it('go to the island of the capital, and leave a far-off wrong answer out when the right one would vanish', () => {
    const kiribati = all.get('KIR')!, tarawa: LngLat = [172.98, 1.33], main = mainShape(kiribati), island = islandAt(kiribati, tarawa);
    const v = placeView([...main.points, tarawa], island, 1180, 640, 800, 3.5, 0.45);
    expect(distanceKm(v.center, tarawa)).toBeLessThan(60);
    const malta = mainShape(all.get('MLT')!), wide = placeView(malta.points, malta.largest, 1180, 640, 800, 3.5, 0.5, [[-55, -10]]), near = placeView(malta.points, malta.largest, 1180, 640, 800, 3.5, 0.5, [[14, 37.5]]);
    expect(distanceKm(wide.center, [14.4, 35.9])).toBeLessThan(50);
    expect(wide.zoom).toBeGreaterThan(near.zoom - 0.5);
  });
  it('split a country into the parts that hang together', () => {
    const russia = all.get('RUS')!, isKaliningrad = ([x, y]: LngLat) => x > 19 && x < 23 && y < 56;
    const inside = partOfShape(russia, isKaliningrad), rest = partOfShape(russia, (at) => !isKaliningrad(at));
    expect(inside.coordinates.length).toBeGreaterThan(0);
    expect(inside.coordinates.length + rest.coordinates.length).toBe((russia as GeoJSON.MultiPolygon).coordinates.length);
  });
});
