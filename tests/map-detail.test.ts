import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Detail, overlaps, type Box, type DetailPaint } from '../src/map/detail.ts';

const data = (path: string) => readFileSync(new URL(`../public/data/${path}`, import.meta.url), 'utf8');
const index = JSON.parse(data('geo/detail/index.json')) as { levels: { minZoom: number; cells: { file: string; bbox: Box }[] }[] };
const PAINT: DetailPaint = { sea: 'blue', land: 'white', lines: 'grey', only: null, shelf: null };

/** Just enough of MapLibre: sources are ready when the test says so. */
function fakeMap() {
  const sources = new Map<string, unknown>(), opacity = new Map<string, number>(), loaded = new Set<string>();
  let listen: (e: { sourceId: string }) => void = () => {};
  const map = {
    on: (_: string, f: typeof listen) => { listen = f; }, isSourceLoaded: (id: string) => loaded.has(id), isMoving: () => false,
    addSource: (id: string, s: unknown) => sources.set(id, s), getSource: (id: string) => sources.get(id), removeSource: (id: string) => sources.delete(id),
    addLayer: () => {}, removeLayer: (id: string) => opacity.delete(id), setFilter: () => {}, setLayoutProperty: () => {}, setFeatureState: () => {},
    setPaintProperty: (id: string, p: string, v: number) => { if (p.endsWith('opacity')) opacity.set(id, v); },
  };
  const tile = (level?: number) => { for (const id of sources.keys()) if (level === undefined || id.includes(`/${level}-`)) { loaded.add(id); listen({ sourceId: id }); } };
  const on = (level: number) => [...opacity].filter(([id, v]) => v === 1 && id.endsWith(':land') && id.includes(`/${level}-`)).length;
  return { map: map as never, sources, tile, on };
}
let asked: string[];
beforeEach(() => { asked = []; vi.stubGlobal('fetch', async (url: string) => { asked.push(url); try { return new Response(data(url)); } catch { return new Response('', { status: 404 }); } }); });
afterEach(() => vi.unstubAllGlobals());
const settle = (f: () => void) => vi.waitFor(f, { timeout: 5000 });
const around = ([x, y]: [number, number], r: number): Box => [x - r, y - r, x + r, y + r];

test('cells are found across 180 degrees', () => {
  expect(overlaps([170, -20, 180, -10], [175, -20, 185, -10])).toBe(true);
  expect(overlaps([-180, -20, -170, -10], [175, -20, 185, -10])).toBe(true);
  expect(overlaps([-170, -20, -160, -10], [175, -20, 185, -10])).toBe(false);
});

test('nothing is loaded far out, and a finer level only takes over when it is complete', async () => {
  const f = fakeMap(), d = new Detail(f.map, (p) => p, () => {});
  d.use(undefined);
  d.setPaint(PAINT);
  d.look(3, around([10, 50], 20));
  expect(asked).toEqual([]);

  d.look(6, around([10, 50], 5));
  await settle(() => { expect(d.status.loading).toBe(0); expect(f.sources.size).toBeGreaterThan(0); });
  expect(f.on(0)).toBe(0); // loaded, but not drawn yet
  f.tile();
  const mid = f.on(0);
  expect(mid).toBeGreaterThan(0);

  d.look(9, around([10, 50], 1));
  await settle(() => { expect(d.status.loading).toBe(0); expect(f.sources.size).toBeGreaterThan(mid); });
  expect([f.on(0), f.on(1)]).toEqual([mid, 0]);
  f.tile(1);
  expect(f.on(0)).toBe(0);
  expect(f.on(1)).toBeGreaterThan(0);
});

test('hits use the outlines on screen, and only those', async () => {
  const f = fakeMap(), d = new Detail(f.map, (p) => p, () => {}), monaco: [number, number] = [7.42, 43.735];
  d.use(undefined);
  d.setPaint(PAINT);
  d.look(10, around(monaco, 0.3));
  await settle(() => { expect(d.status.loading).toBe(0); expect(f.sources.size).toBeGreaterThan(0); });
  expect(d.shapesAt(monaco, 0.01)).toBeNull();
  f.tile();
  expect([...d.shapesAt(monaco, 0.02)!.keys()]).toEqual(expect.arrayContaining(['FRA', 'MCO']));
  d.setPaint(null);
  expect(d.shapesAt(monaco, 0.02)).toBeNull();
});

test('a map without finer data keeps the coarse one', async () => {
  const f = fakeMap(), d = new Detail(f.map, (p) => p, () => {});
  d.use('XXX');
  d.look(9, around([10, 50], 1));
  await settle(() => expect(asked).toHaveLength(1));
  d.look(9.2, around([10, 50], 1));
  expect(d.shapesAt([10, 50], 1)).toBeNull();
  expect(asked).toEqual(['geo/detail-XXX/index.json']);
});

test('levels start before the coarse outlines look rough', () => expect(index.levels.map((l) => l.minZoom)).toEqual([5.5, 8]));
