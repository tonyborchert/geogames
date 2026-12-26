/** The finer map geometry that is loaded while zooming in. */
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { feature } from 'topojson-client';
import { describe, expect, it } from 'vitest';
import { distanceKm, inPoly, polyArea, toPolys, type Poly, type Topo } from '../scripts/data/geo';
import type { LngLat, SubdivisionData, Territory, WorldData } from '../shared/types';

const DATA = path.resolve(import.meta.dirname, '../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));
type Box = [number, number, number, number];
interface Index { levels: { minZoom: number; maxError: number; cells: { file: string; bbox: Box }[] }[] }

const world = read<WorldData>('world.json').countries;
const subs = fs.readdirSync(path.join(DATA, 'sub')).map((f) => read<SubdivisionData>(`sub/${f}`));
const maps = [
  { name: 'world', dir: 'geo/detail', coarse: 'geo/world.topo.json', own: world.filter((t) => t.id !== 'ATA') },
  ...subs.map((s) => ({ name: s.country, dir: `geo/detail-${s.country}`, coarse: `geo/sub-${s.country}.topo.json`, own: s.territories })),
];
const shapesOf = (t: Topo) => new Map((feature(t as never, t.objects.territories as never) as unknown as { features: { id: string; geometry: unknown }[] }).features.map((f) => [f.id, toPolys(f.geometry)] as const));
const area = (p: Poly[] = []) => p.reduce((a, q) => a + polyArea(q), 0);
/** Kilometres from a point to a set of outlines; zero inside. */
function away(p: LngLat, polys: Poly[]): number {
  if (polys.some((q) => inPoly(p, q))) return 0;
  const k = Math.cos((p[1] * Math.PI) / 180);
  let best = Infinity;
  for (const poly of polys) for (const r of poly) for (let i = 1; i < r.length; i++) {
    const ax = (r[i - 1]![0] - p[0]) * k, ay = r[i - 1]![1] - p[1], dx = (r[i]![0] - r[i - 1]![0]) * k, dy = r[i]![1] - r[i - 1]![1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best * 111.2;
}

describe.each(maps)('fine map of $name', ({ dir, coarse, own }) => {
  const index = read<Index>(`${dir}/index.json`);
  const levels = index.levels.map((l) => l.cells.map((c) => ({ ...c, topo: read<Topo>(c.file) })));

  it('has an index that fits the files, with small cells', () => {
    expect(index.levels.map((l) => l.minZoom)).toEqual([5.5, 8]);
    const listed = index.levels.flatMap((l) => l.cells.map((c) => path.basename(c.file)));
    expect(fs.readdirSync(path.join(DATA, dir)).filter((f) => f !== 'index.json').sort()).toEqual([...listed].sort());
    for (const { file, bbox: [w, s, e, n] } of index.levels.flatMap((l) => l.cells)) {
      expect(w < e && s < n && w >= -180 && e <= 180, file).toBe(true);
      expect(gzipSync(fs.readFileSync(path.join(DATA, file))).length, file).toBeLessThan(100 * 1024);
    }
  });

  it('knows exactly the territories of the coarse map', () => {
    const foreign = new Set(world.map((t) => t.id)), ids = new Set(own.map((t) => t.id));
    for (const cells of levels) {
      const seen = new Set(cells.flatMap((c) => c.topo.objects.territories!.geometries.map((g) => g.id!)));
      expect([...ids].filter((i) => !seen.has(i))).toEqual([]);
      expect([...seen].filter((i) => !ids.has(i) && !foreign.has(i))).toEqual([]);
    }
  });

  it('has neither gaps nor overlaps between neighbours', () => {
    for (const cells of levels) for (const { file, bbox, topo } of cells) {
      const uses = new Map<number, string[]>();
      const walk = (id: string, a: unknown): void => { if (typeof a === 'number') { const i = a < 0 ? ~a : a; uses.set(i, [...(uses.get(i) ?? []), `${id}${a < 0 ? '-' : '+'}`]); } else (a as unknown[] | undefined)?.forEach((x) => walk(id, x)); };
      for (const g of topo.objects.territories!.geometries) walk(g.id!, g.arcs);
      // A border belongs to the two neighbours, once in each direction; only then does nothing lie between or over them.
      for (const g of topo.objects.lines!.geometries) {
        const { a, b } = g.properties as { a: string; b?: string };
        for (const i of (g.arcs as number[][]).flat()) {
          const u = uses.get(i);
          if (!u) continue; // cut out along 180 degrees
          expect(u.map((x) => x.slice(0, -1)).sort(), file).toEqual(b ? [a, b].sort() : [a]);
          if (b) expect(u[0]!.slice(-1), file).not.toBe(u[1]!.slice(-1));
        }
      }
      const [w, s, e, n] = bbox, box = polyArea([[[w, s], [w, n], [e, n], [e, s], [w, s]]]);
      expect([...shapesOf(topo).values()].reduce((x, p) => x + area(p), 0), file).toBeLessThan(box * 1.001 + 0.05);
    }
  });

  it('continues across the edges of the cells', () => {
    for (const [l, cells] of levels.entries()) {
      const unit = l ? 5e-5 : 1e-4, ends: { at: LngLat; file: string; key: string }[] = [], grid = new Map<string, typeof ends>();
      const key = (x: number, y: number, i = 0, j = 0) => `${Math.floor(x / 0.01) + i} ${Math.floor(y / 0.01) + j}`;
      for (const { file, bbox: [w, s, e, n], topo } of cells) for (const f of (feature(topo as never, topo.objects.lines as never) as unknown as { features: { properties: { a: string; b?: string }; geometry: { coordinates: LngLat[][] } }[] }).features) {
        for (const line of f.geometry.coordinates) for (const at of [line[0]!, line.at(-1)!]) {
          const on = (v: number, edge: number) => Math.abs(v - edge) < unit * 0.6 && Math.abs(edge) !== 180;
          if (!on(at[0], w) && !on(at[0], e) && !on(at[1], s) && !on(at[1], n)) continue;
          const x = { at, file, key: `${f.properties.a}|${f.properties.b ?? ''}` };
          ends.push(x);
          (grid.get(key(...at)) ?? grid.set(key(...at), []).get(key(...at))!).push(x);
        }
      }
      // The tip of a bay can end exactly on the edge, so that one side has a coast and the other the border it leads to.
      const same = (x: string, y: string) => x.split('|').some((i) => i && y.split('|').includes(i));
      const loose = ends.filter(({ at, file, key: k }) => {
        const other = cells.filter((c) => c.file !== file && at[0] >= c.bbox[0] - unit && at[0] <= c.bbox[2] + unit && at[1] >= c.bbox[1] - unit && at[1] <= c.bbox[3] + unit);
        if (!other.length) return false; // the coarse map continues here
        for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) if (grid.get(key(...at, i, j))?.some((o) => o.file !== file && same(o.key, k) && Math.hypot(o.at[0] - at[0], o.at[1] - at[1]) < unit * 3)) return false;
        return true;
      });
      expect(loose.slice(0, 5)).toEqual([]);
    }
  });

  it('agrees with the coarse map', () => {
    const rough = shapesOf(read<Topo>(coarse)), wrong: string[] = [];
    for (const cells of levels) {
      const fine = new Map<string, Poly[]>();
      for (const c of cells) for (const [id, p] of shapesOf(c.topo)) fine.set(id, [...(fine.get(id) ?? []), ...p]);
      for (const t of own) {
        const f = fine.get(t.id)!, r = rough.get(t.id)!, ratio = area(f) / area(r);
        const size = Math.sqrt(t.areaKm2), off = (a: number) => Math.abs(Math.log(area(f) / a));
        // Some coarse outlines are poor (Turkish provinces are off by up to 25 %), so agreement with the stated area is as good.
        // Small shapes are caricatures on the coarse map: they are measured below.
        if (size > 100 && Math.min(off(area(r)), off(t.areaKm2)) > 0.12) wrong.push(`${t.id} area ${ratio.toFixed(2)}`);
        const d = away(t.center, f);
        if (d > Math.max(0.1, size / 10)) wrong.push(`${t.id} centre ${d.toFixed(1)} km outside`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

it('puts suburbs and islands into the right subdivision', () => {
  // Rough lines once gave Bærum to Oslo, Bekasi to Jakarta and Lanús to the city of Buenos Aires.
  const at: [string, string, LngLat][] = [['NOR', 'NO-32', [10.52, 59.89]], ['NOR', 'NO-03', [10.75, 59.91]], ['IDN', 'ID-JB', [106.99, -6.24]], ['IDN', 'ID-JK', [106.83, -6.2]], ['ARG', 'AR-B', [-58.39, -34.7]], ['ARG', 'AR-C', [-58.44, -34.6]], ['KOR', 'KR-28', [126.465, 37.26]], ['USA', 'US-MO', [-90.25, 38.63]], ['CHN', 'CN-SH', [121.47, 31.23]]];
  for (const [country, id, p] of at) {
    const cells = read<Index>(`geo/detail-${country}/index.json`).levels[1]!.cells.filter((c) => p[0] >= c.bbox[0] && p[0] < c.bbox[2] && p[1] >= c.bbox[1] && p[1] < c.bbox[3]);
    const hit = cells.flatMap((c) => [...shapesOf(read<Topo>(c.file))]).filter(([, polys]) => polys.some((q) => inPoly(p, q))).map(([i]) => i);
    expect(hit, `${country} ${p}`).toEqual([id]);
  }
});

it('lists the neighbours of subdivisions as they are drawn', () => {
  const near = (country: string, id: string) => subs.find((s) => s.country === country)!.territories.find((t) => t.id === id)!.neighbors;
  expect(near('NOR', 'NO-32')).toContain('NO-33');
  expect(near('NOR', 'NO-03')).not.toContain('NO-34');
  expect(near('IND', 'IN-OD')).not.toContain('IN-TS');
  expect(near('KOR', 'KR-27')).toContain('KR-48');
  expect(near('CAN', 'CA-NU')).toEqual(['CA-MB', 'CA-NL', 'CA-NT']);
  for (const { territories } of subs) for (const t of territories) for (const n of t.neighbors) expect(territories.find((x) => x.id === n)?.neighbors, `${t.id} ${n}`).toContain(t.id);
});

describe('small territories', () => {
  const file = 'geo/small.topo.json', shapes = shapesOf(read<Topo>(file)), small = world.filter((t) => t.areaKm2 < 3000);
  it('are shipped whole', () => expect([...shapes.keys()].sort()).toEqual(small.map((t) => t.id).sort()));
  it('have about the stated area and their centre inside', () => {
    const off = (t: Territory) => Math.abs(Math.log(area(shapes.get(t.id)) / t.areaKm2));
    expect(small.filter((t) => off(t) > 0.35).map((t) => `${t.id} ${area(shapes.get(t.id)).toFixed(2)} of ${t.areaKm2}`)).toEqual([]);
    expect(small.filter((t) => away(t.center, shapes.get(t.id)!) > 0).map((t) => t.id)).toEqual([]);
  });
  it('lie where they really are', () => {
    const at: Record<string, LngLat> = { MCO: [7.425, 43.738], VAT: [12.453, 41.903], GIB: [-5.349, 36.135], SMR: [12.458, 43.942], LIE: [9.55, 47.15], NRU: [166.93, -0.53] };
    for (const [id, p] of Object.entries(at)) { expect(away(p, shapes.get(id)!), id).toBe(0); expect(distanceKm(p, world.find((t) => t.id === id)!.center), id).toBeLessThan(6); }
  });
});

describe('small subdivisions', () => {
  const file = 'geo/small-sub.topo.json', shapes = shapesOf(read<Topo>(file)), small = subs.flatMap((s) => s.territories).filter((t) => t.areaKm2 < 1000);
  it('are shipped whole in one small file', () => {
    expect([...shapes.keys()].sort()).toEqual(small.map((t) => t.id).sort());
    for (const id of ['ES-CE', 'ES-ML', 'US-DC']) expect(shapes.has(id), id).toBe(true);
    expect(gzipSync(fs.readFileSync(path.join(DATA, file))).length).toBeLessThan(200 * 1024);
  });
  it('fill the picture: Ceuta and Melilla come without the islets along Morocco', () => {
    for (const id of ['ES-CE', 'ES-ML']) for (const poly of shapes.get(id)!) for (const p of poly[0]!) expect(distanceKm(p, small.find((t) => t.id === id)!.center), id).toBeLessThan(9);
    expect(small.find((t) => t.id === 'ES-CE')!.bbox[0]).toBeGreaterThan(-5.4);
  });
  it('have about the stated area and their centre inside', () => {
    expect(small.filter((t) => Math.abs(Math.log(area(shapes.get(t.id)) / t.areaKm2)) > 0.2).map((t) => `${t.id} ${area(shapes.get(t.id)).toFixed(1)} of ${t.areaKm2}`)).toEqual([]);
    expect(small.filter((t) => away(t.center, shapes.get(t.id)!) > 0).map((t) => t.id)).toEqual([]);
  });
});

it('keeps the finer geometry below 40 MB compressed', () => {
  const files = maps.flatMap((m) => fs.readdirSync(path.join(DATA, m.dir)).map((f) => path.join(DATA, m.dir, f)));
  expect(files.reduce((a, f) => a + gzipSync(fs.readFileSync(f)).length, 0)).toBeLessThan(40e6);
}, 60_000);
