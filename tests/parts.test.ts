import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countryOf, landmassOf, mainPart, partNeighbors, partsOf } from '../shared/landmass';
import { LINKS, PARTS } from '../shared/landmass.table';
import { connection, fewestSteps, hopsFrom } from '../shared/path';
import type { LngLat, Territory } from '../shared/types';

const read = <T>(file: string) => JSON.parse(readFileSync(new URL(`../public/data/${file}`, import.meta.url), 'utf8')) as T;
const countries = read<{ countries: Territory[] }>('world.json').countries;
const maps = [{ name: 'world', list: countries }, ...readdirSync(new URL('../public/data/sub', import.meta.url)).map(f => ({ name: f.slice(0, 3), list: read<{ territories: Territory[] }>(`sub/${f}`).territories }))];
const near = (list: Territory[]) => { const by = new Map(list.map(t => [t.id, t.neighbors])); return (id: string) => by.get(id) ?? []; };
const world = near(countries);

describe('separate parts of countries', () => {
  const linked = (ids: string[], from: string, to: string) => connection(ids, from, to, world).connected;

  it('only links what touches', () => {
    expect(linked(['RUS'], 'POL', 'KAZ')).toBe(false);
    expect(linked(['RUS', 'BLR'], 'POL', 'KAZ')).toBe(true);
    expect(linked([], 'AGO', 'COG')).toBe(false); // only Cabinda touches Congo
    expect(linked(['COD'], 'AGO', 'COG')).toBe(true);
    expect(linked([], 'AZE', 'TUR')).toBe(false); // only Nakhchivan
    expect(linked(['ARM'], 'AZE', 'TUR')).toBe(true);
    expect(linked([], 'ESP', 'MAR')).toBe(false);
    expect(linked([], 'GBR', 'IRL')).toBe(false);
    expect(linked(['HRV'], 'SVN', 'MNE')).toBe(false); // Dubrovnik lies behind Neum
    expect(linked(['HRV', 'BIH'], 'SVN', 'MNE')).toBe(true);
    expect(linked(['USA'], 'CAN', 'MEX')).toBe(true);
    expect(linked(['MYS'], 'THA', 'BRN')).toBe(false);
  });

  it('colours each part by itself', () => {
    const c = (ids: string[], from: string, to: string) => connection(ids, from, to, world).colorOf;
    const kaliningrad = c(['RUS'], 'POL', 'KAZ');
    expect([kaliningrad('RUS/1'), kaliningrad('RUS')]).toEqual(['from', 'to']);
    const alone = c(['RUS'], 'POL', 'ESP');
    expect([alone('RUS/1'), alone('RUS')]).toEqual(['from', 'none']);
    const america = c(['USA'], 'CAN', 'BRA');
    expect([america('USA/1'), america('USA')]).toEqual(['from', 'from']);
    // Start and end are main parts; their other parts have to be reached as well.
    expect(c([], 'USA', 'BRA')('USA/1')).toBe('none');
    expect(c(['CAN'], 'USA', 'BRA')('USA/1')).toBe('from');
    const ceuta = c(['ESP'], 'MAR', 'FRA');
    expect([ceuta('ESP/1'), ceuta('ESP/2'), ceuta('ESP')]).toEqual(['from', 'from', 'to']);
    const ireland = c(['GBR'], 'IRL', 'FRA');
    expect([ireland('GBR/1'), ireland('GBR')]).toEqual(['from', 'none']);
  });

  it('knows where places lie', () => {
    const at: [string, LngLat, string][] = [
      ['RUS', [20.5, 54.7], 'RUS/1'], ['RUS', [37.6, 55.75], 'RUS'], ['RUS', [-172, 65], 'RUS'], ['USA', [-149.9, 61.2], 'USA/1'], ['USA', [-152.4, 57.8], 'USA/1'],
      ['USA', [-157.8, 21.3], 'USA'], ['USA', [-73.9, 40.7], 'USA'], ['AGO', [12.2, -5.56], 'AGO/1'], ['AZE', [45.4, 39.2], 'AZE/1'], ['GBR', [-5.93, 54.6], 'GBR/1'], ['GBR', [-0.1, 51.5], 'GBR'],
      ['MYS', [101.7, 3.1], 'MYS/1'], ['ITA', [13.4, 38.1], 'ITA'], ['DNK', [12.6, 55.7], 'DNK'], ['ESP', [-15.4, 28.1], 'ESP'], ['DE-HB', [8.58, 53.55], 'DE-HB/1'], ['DE-HB', [8.8, 53.08], 'DE-HB'],
    ];
    for (const [id, p, part] of at) expect(landmassOf(id, p), `${id} ${p}`).toBe(part);
    expect(partsOf('RUS')).toEqual(['RUS', 'RUS/1']);
    expect(partsOf('FRA')).toEqual(['FRA']);
    expect(countryOf('DE-HB/1')).toBe('DE-HB');
    expect(countries.map(t => t.id).filter(id => !mainPart(id))).toEqual(['IDN', 'MYS']);
  });

  it('finds the fewest countries over parts that touch', () => {
    expect(fewestSteps('POL', 'KAZ', world)).toHaveLength(4); // through Belarus or Ukraine
    expect(fewestSteps('LTU', 'KAZ', world)!.slice(1)).toHaveLength(3);
    expect(fewestSteps('COG', 'NAM', world)).toEqual(['COG', 'COD', 'AGO', 'NAM']);
    expect(fewestSteps('FRA', 'MYS', world)).toBeNull();
    expect(fewestSteps('PRT', 'ITA', world)!.map(countryOf)).toEqual(['PRT', 'ESP', 'FRA', 'ITA']);
    // Among equally short ways the cheapest.
    const cost = (id: string) => (id === 'BLR' ? 10 : 1);
    expect(fewestSteps('POL', 'RUS', world, cost)).not.toContain('BLR');
    expect(hopsFrom('POL', world, 2).get('RUS')).toBe(2);
    expect(hopsFrom('POL', world, 1).has('RUS')).toBe(false);
  });

  it('counting a country once whichever parts are used makes no way shorter', () => {
    for (const { name, list } of maps) {
      const split = new Set(list.map(t => t.id).filter(id => PARTS[id])), next = near(list);
      for (const a of list) {
        const plain = hopsFrom(a.id, next), seen = new Set<string>();
        let layer = [{ part: a.id, used: [a.id] }];
        for (let n = 0; n < 7; n++) {
          const later: typeof layer = [];
          for (const { part, used } of layer) {
            const key = `${part} ${used}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (part === countryOf(part) && n < (plain.get(part) ?? 99)) throw new Error(`${name}: ${a.id} to ${part} in ${n}`);
            for (const p of partNeighbors(part, next)) {
              const id = countryOf(p);
              if (used.includes(id)) layer.push({ part: p, used });
              else later.push({ part: p, used: split.has(id) ? [...used, id].sort() : used });
            }
          }
          layer = later;
        }
      }
    }
  }, 60_000);

  it('every pair of neighbours touches somewhere', () => {
    for (const { name, list } of maps) for (const t of list) for (const n of t.neighbors) {
      expect(partsOf(t.id).flatMap(p => partNeighbors(p, () => [n])).length, `${name} ${t.id} ${n}`).toBeGreaterThan(0);
    }
    const ids = new Set(maps.flatMap(m => m.list.map(t => t.id)));
    for (const id of LINKS.split(/[ |]/).map(countryOf)) expect(ids.has(id), id).toBe(true);
  });

  // The globe draws a country from several files and cuts it at the edges of map cells; each outline must belong to one part.
  it('holds for all outlines the map draws', () => {
    type Topo = { arcs: LngLat[][]; transform?: { scale: LngLat; translate: LngLat }; objects: Record<string, { geometries: { id: string; type: string; arcs: never }[] }> };
    const boxes = Object.values(PARTS).flat(2);
    const neighbors = new Map(maps.flatMap(m => m.list.map(t => [t.id, t.neighbors])));
    const areaKm2 = (r: LngLat[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2) * 12_365 * Math.cos((r[0]![1] * Math.PI) / 180);
    const problems: string[] = [];
    let outlines = 0, borders = 0;
    const check = (file: string) => {
      const topo = read<Topo>(file), { scale: [kx, ky], translate: [dx, dy] } = topo.transform ?? { scale: [1, 1], translate: [0, 0] };
      const arcs = topo.arcs.map(a => { let x = 0, y = 0; return a.map((p): LngLat => (topo.transform ? [(x += p[0]) * kx + dx, (y += p[1]) * ky + dy] : p)); });
      const users = new Map<number, string[]>();
      for (const g of Object.values(topo.objects).flatMap(o => o.geometries)) {
        const polys: number[][][] = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
        for (const a of polys.flat(2)) users.set(a < 0 ? ~a : a, [...(users.get(a < 0 ? ~a : a) ?? []), g.id]);
        if (!PARTS[g.id]) continue;
        for (const [ring] of polys) {
          const points = ring!.flatMap(a => arcs[a < 0 ? ~a : a]!), counts = new Map<string, number>();
          for (const p of points) { const part = landmassOf(g.id, p); counts.set(part, (counts.get(part) ?? 0) + 1); }
          outlines++;
          // Of the islets in between it does not matter which part they go with.
          if (counts.size > 1 && areaKm2(points) > 1) problems.push(`${file} ${g.id} near ${points[0]}: ${[...counts].join(' ')}`);
        }
      }
      for (const [i, [a, b]] of users) {
        if (!b || (!PARTS[a!] && !PARTS[b]) || !neighbors.get(a!)?.includes(b)) continue;
        const line = arcs[i]!, km = line.slice(1).reduce((s, p, k) => s + Math.hypot((p[0] - line[k]![0]) * Math.cos((p[1] * Math.PI) / 180), p[1] - line[k]![1]) * 111, 0), mid = line[line.length >> 1]!;
        if (km < 1) continue;
        borders++;
        const x = landmassOf(a!, mid), y = landmassOf(b, mid);
        if (!partNeighbors(x, () => [b]).includes(y)) problems.push(`${file}: ${x} and ${y} touch near ${mid} for ${km.toFixed(1)} km`);
      }
    };
    for (const { name } of maps) {
      const sub = name !== 'world';
      check(sub ? `geo/sub-${name}.topo.json` : 'geo/world.topo.json');
      const dir = sub ? `geo/detail-${name}` : 'geo/detail';
      for (const { cells } of read<{ levels: { cells: { file: string; bbox: number[] }[] }[] }>(`${dir}/index.json`).levels) for (const { file, bbox: b } of cells) {
        if (boxes.some(q => q[0]! <= b[2]! && q[2]! >= b[0]! && q[1]! <= b[3]! && q[3]! >= b[1]!)) check(file);
      }
    }
    check('geo/small.topo.json'); check('geo/small-sub.topo.json');
    console.log(`${outlines} outlines, ${borders} borders`);
    expect(problems).toEqual([]);
  }, 120_000);
});
