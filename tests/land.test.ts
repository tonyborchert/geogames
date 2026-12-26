import { readFileSync } from 'node:fs';
import { feature } from 'topojson-client';
import { describe, expect, it } from 'vitest';
import { distanceKm } from '../shared/geo';
import { shortestRoute, type LandFile, type RouteEnd } from '../shared/land';
import { countryOf, landmassOf, mainPart, partNeighbors } from '../shared/landmass';
import { connection } from '../shared/path';
import { createRng } from '../shared/rng';
import type { City, LngLat, Territory } from '../shared/types';
import { along, Shapes } from './fixtures/shapes';

const read = <T>(file: string) => JSON.parse(readFileSync(new URL(`../public/data/${file}`, import.meta.url), 'utf8')) as T;
const land = read<LandFile>('land.json'), cities = read<City[]>('cities.json'), countries = read<{ countries: Territory[] }>('world.json').countries;
const byId = new Map(countries.map(t => [t.id, t])), cityById = new Map(cities.map(c => [c.id, c]));
const neighborsOf = (id: string) => byId.get(id)?.neighbors ?? [];
const city = (name: string, country?: string): City => cities.filter(c => c.name === name && (!country || c.country === country)).sort((a, b) => b.pop - a.pop)[0] ?? (() => { throw new Error(name); })();
const way = (from: string, to: string, allowed?: string[]) => shortestRoute(city(from), city(to), land, allowed);

/** Cities a game may ask about: capitals and big ones, some of every country. */
const pool = cities.filter(c => c.capitalOf.includes(c.country) || c.pop > 3e5);
const byCountry = [...new Set(pool.map(c => c.country))].map(id => pool.filter(c => c.country === id));
const rng = createRng(20);
/** Every country equally often, so that all regions are covered; mostly pairs within reach of a game. */
function pair(): [City, City] {
  for (;;) {
    const a = rng.pick(rng.pick(byCountry)), b = rng.pick(rng.pick(byCountry));
    if (a.country !== b.country && (distanceKm(a.at, b.at) < 6000 || rng.next() < 0.05)) return [a, b];
  }
}
const pairs = (n: number) => {
  const out: { a: City; b: City; route: NonNullable<ReturnType<typeof shortestRoute>> }[] = [];
  for (let tries = 0; out.length < n && tries < 50 * n; tries++) { const [a, b] = pair(), route = shortestRoute(a, b, land); if (route) out.push({ a, b, route }); }
  return out;
};
const lineKm = (line: LngLat[]) => line.reduce((s, p, i) => s + (i ? distanceKm(line[i - 1]!, p) : 0), 0);

describe('the shortest way over land', () => {
  it('goes round the water', () => {
    expect(way('Oslo', 'Helsinki')).toMatchObject({ ids: ['SWE'] });
    expect(way('Oslo', 'Helsinki')!.lengthKm).toBeGreaterThan(1500); // round the Gulf of Bothnia
    expect(way('Athens', 'Rome')!.lengthKm).toBeGreaterThan(1650); // round the Adriatic
    expect(way('Mumbai', 'Bangkok')!.lengthKm).toBeGreaterThan(3300); // round the Bay of Bengal
    expect(way('Cairo', 'Tunis')).toMatchObject({ ids: ['LBY'] });
    expect(way('Seoul', 'Beijing')).toMatchObject({ ids: ['PRK'] });
    expect(way('Lisbon', 'Madrid')!.lengthKm).toBeLessThan(510);
  });

  it('crosses the Bosphorus, the Suez Canal and Panama', () => {
    expect(way('Sofia', 'Ankara')).toMatchObject({ ids: [] });
    expect(way('Benghazi', 'Amman', ['EGY', 'ISR'])).toMatchObject({ ids: ['EGY', 'ISR'] });
    expect(way('Bogotá', 'San José', ['PAN'])).toMatchObject({ ids: ['PAN'] });
  });

  it('keeps separate parts apart', () => {
    expect(way('Warsaw', 'Moscow', [])).toBeNull(); // only Kaliningrad touches Poland
    expect(way('Warsaw', 'Moscow', ['BLR'])).toMatchObject({ ids: ['BLR'] });
    expect(way('Luanda', 'Brazzaville', [])).toBeNull(); // only Cabinda touches Congo
    expect(way('Luanda', 'Brazzaville')).toMatchObject({ ids: ['COD'] });
    expect(way('Madrid', 'Rabat')?.ids.length).toBeGreaterThan(10);
    expect(way('Baku', 'Ankara', [])).toBeNull();
    expect(way('Anchorage', 'Mexico City')).toMatchObject({ ids: ['CAN'] });
    expect(way('Kaliningrad', 'Minsk')).toMatchObject({ ids: ['LTU'] });
    expect(way('London', 'Dublin')).toBeNull();
  });

  it('knows islands that two countries share, and enclaves', () => {
    for (const [a, b] of [['Dublin', 'Belfast'], ['Port-au-Prince', 'Santo Domingo'], ['Kuching', 'Pontianak'], ['Port Moresby', 'Jayapura'], ['Dili', 'Kupang'], ['Maseru', 'Cape Town'], ['Rome', 'San Marino']] as const) {
      expect(way(a, b)?.ids, `${a} – ${b}`).toEqual([]);
    }
    expect(way('Durban', 'Bloemfontein')).toMatchObject({ ids: ['LSO'] });
    // Across Tierra del Fuego, from Ushuaia to the Chilean side.
    expect(shortestRoute(city('Ushuaia'), { at: [-70.37, -53.3], country: 'CHL' }, land)).toMatchObject({ ids: [] });
    expect(shortestRoute(city('Ushuaia'), city('Punta Arenas'), land)).toBeNull();
  });

  it('says when there is no way over land', () => {
    for (const [a, b] of [['Palermo', 'Vienna'], ['Messina', 'Vienna'], ['Copenhagen', 'Berlin'], ['Palma', 'Paris'], ['Tokyo', 'Seoul'], ['Kuala Lumpur', 'Jakarta'], ['George Town', 'Bangkok'], ['Lima', 'Lisbon'], ['Malabo', 'Yaoundé'], ['Havana', 'Mexico City']] as const) {
      expect(way(a, b), `${a} – ${b}`).toBeNull();
    }
  });

  it('runs across the date line', () => {
    const anadyr: RouteEnd = { at: [177.5, 64.73], country: 'RUS' }, uelen: RouteEnd = { at: [-169.81, 66.16], country: 'RUS' };
    const r = shortestRoute(anadyr, uelen, land)!;
    expect(r.lengthKm).toBeGreaterThanOrEqual(distanceKm(anadyr.at, uelen.at));
    expect(r.lengthKm).toBeLessThan(1000);
    for (const line of [r.line, shortestRoute(uelen, anadyr, land)!.line]) {
      expect(Math.abs(line[0]![0])).toBeLessThanOrEqual(180);
      line.forEach((p, i) => { if (i) expect(Math.abs(p[0] - line[i - 1]![0])).toBeLessThan(20); });
    }
  });

  const many = pairs(500);
  it('stays on the land of its countries, as the map draws it', () => {
    const shapes = (files: string[]) => new Shapes(files.flatMap(f => { const t = read<any>(f); return (feature(t, t.objects.territories) as unknown as { features: { id: string; geometry: unknown }[] }).features; }));
    const fine = shapes(read<{ levels: { cells: { file: string }[] }[] }>('geo/detail/index.json').levels[0]!.cells.map(c => c.file)), coarse = shapes(['geo/world.topo.json']);
    const problems: string[] = [];
    let samples = 0, off = 0;
    for (const { a, b, route } of many) {
      const ids = [a.country, ...route.ids, b.country], spots = [...along(route.line, 2)];
      spots.forEach((p, i) => {
        // The first and last kilometres belong to the city, which may lie on a spit that the simplified land leaves out.
        if (Math.min(i, spots.length - 1 - i) < 3) return;
        samples++;
        const km = fine.offKm(p, ids);
        if (km) off++;
        if (km > 3.5) problems.push(`${a.name} – ${b.name}: ${km.toFixed(1)} km off at ${p}`);
        // The coarse map has a few lagoons, 10 km across, that the finer one draws as land (Sabine Lake).
        const rough = coarse.offKm(p, ids);
        if (rough > 6) problems.push(`${a.name} – ${b.name}: ${rough.toFixed(1)} km off the coarse map at ${p}`);
      });
    }
    console.log(`${many.length} ways, ${samples} points, ${((100 * off) / samples).toFixed(2)} % off the finer outlines`);
    expect(many.length).toBe(500);
    expect(new Set(many.flatMap(m => [m.a.country, m.b.country])).size).toBeGreaterThan(140);
    expect(problems.slice(0, 40)).toEqual([]);
  }, 60_000);

  it('is never longer than a detour and never shorter than the great circle', () => {
    for (const { a, b, route } of many) {
      const name = `${a.name} – ${b.name}`, direct = distanceKm(a.at, b.at);
      expect(route.lengthKm, name).toBeGreaterThanOrEqual(direct - 1e-6);
      expect(Math.abs(lineKm(route.line) - route.lengthKm), name).toBeLessThan(0.01);
      expect(route.line[0], name).toEqual(a.at);
      // The way back is the way there.
      const back = shortestRoute(b, a, land)!;
      expect(back.lengthKm, name).toBeCloseTo(route.lengthKm, 6);
      expect([...back.ids].reverse(), name).toEqual(route.ids);
      // With just its own countries the same way, with fewer never a shorter one.
      const own = shortestRoute(a, b, land, route.ids)!;
      expect(own.ids, name).toEqual(route.ids);
      expect(own.lengthKm, name).toBeCloseTo(route.lengthKm, 6);
      if (route.ids.length) expect(shortestRoute(a, b, land, route.ids.filter(id => id !== rng.pick(route.ids)))?.lengthKm ?? Infinity, name).toBeGreaterThan(route.lengthKm - 1e-6);
      // Over any third city.
      const c = rng.pick(pool), first = shortestRoute(a, c, land), second = shortestRoute(c, b, land);
      if (first && second) expect(route.lengthKm, `${name} over ${c.name}`).toBeLessThanOrEqual(first.lengthKm + second.lengthKm + 1.001);
    }
  }, 60_000);

  it('is the shortest of all lines from corner to corner', () => {
    // Everything that sees each other, tried out one by one.
    for (const ids of [['SVN', 'HRV', 'BIH', 'MNE', 'ALB'], ['LSO', 'SWZ', 'ZAF'], ['HTI', 'DOM'], ['KOR', 'PRK'], ['PAN', 'CRI', 'NIC']]) {
      const net = sightlines(ids), ends = pool.filter(c => ids.includes(c.country));
      for (let i = 0; i < 12; i++) {
        const a = rng.pick(ends), b = rng.pick(ends), r = shortestRoute(a, b, land, ids), km = net(a.at, b.at);
        if (r && km && a !== b) expect(Math.abs(r.lengthKm - km), `${a.name} – ${b.name}`).toBeLessThan(6);
      }
    }
  }, 60_000);

  it('agrees with what counts as connected', () => {
    const ends = countries.flatMap(t => { const c = t.capitalId ? cityById.get(t.capitalId) : undefined; return c && t.neighbors.length && mainPart(t.id) && landmassOf(t.id, c.at) === t.id && !['Copenhagen', 'London', 'Malabo'].includes(c.name) ? [c] : []; }); // these three lie on islands
    let yes = 0;
    for (let i = 0; i < 3000; i++) {
      const a = rng.pick(ends), named = new Set<string>();
      // A random walk, so that ends are joined about half the time.
      let part = a.country;
      for (let k = 0; k < 8; k++) { const next = partNeighbors(part, neighborsOf); if (!next.length) break; part = rng.pick(next); if (rng.next() < 0.93) named.add(countryOf(part)); }
      const b = ends.find(c => c.country === countryOf(part));
      if (!b || b === a) continue;
      const joined = connection(named, a.country, b.country, neighborsOf).connected;
      if (joined) yes++;
      expect(!!shortestRoute(a, b, land, named), `${a.name} – ${b.name} with ${[...named]}`).toBe(joined);
    }
    expect(yes).toBeGreaterThan(500);
    // Sudan and Libya share a short border, then long straight ones follow.
    expect(way('Addis Ababa', 'Porto-Novo', ['SDN', 'LBY', 'NER'])).toMatchObject({ ids: ['SDN', 'LBY', 'NER'] });
  }, 60_000);

  it('is quick and small', () => {
    const times = many.map(({ a, b }) => { const t = performance.now(); shortestRoute(a, b, land); return performance.now() - t; }).sort((x, y) => x - y);
    const t = performance.now();
    way('Lisbon', 'Vladivostok');
    const long = performance.now() - t;
    console.log(`median ${times[times.length >> 1]!.toFixed(2)} ms, slowest ${times.at(-1)!.toFixed(0)} ms, Lisbon to Vladivostok ${long.toFixed(1)} ms`);
    expect(times[times.length >> 1]).toBeLessThan(10);
    expect(long).toBeLessThan(100);
  });
});

/** Shortest way by comparing every pair of corners: slow, simple, and independent of the search in shared/land.ts. Only for small areas: works on a flat map. */
function sightlines(ids: string[]): (a: LngLat, b: LngLat) => number | null {
  const at: LngLat[] = [];
  for (let i = 0, x = 0, y = 0; i < land.points.length; i += 2) at.push([(x += land.points[i]!) / 1000, (y += land.points[i + 1]!) / 1000]);
  const polys = ids.flatMap(id => { const out: number[][] = [], n = land.pieces[id]!; for (let i = 0, from = 0; i < n.length;) { const p: number[] = []; let v = from; for (let k = n[i++]!; k > 0; k--) p.push(v += n[i++]!); from = p[0]!; out.push(p); } return out; });
  // Gnomonic projection: great circles are straight.
  const all = polys.flat().map(i => at[i]!), mid: LngLat = [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length], rad = Math.PI / 180;
  const flat = ([lng, lat]: LngLat): LngLat => {
    const d = (lng - mid[0]) * rad, c = Math.sin(mid[1] * rad) * Math.sin(lat * rad) + Math.cos(mid[1] * rad) * Math.cos(lat * rad) * Math.cos(d);
    return [(Math.cos(lat * rad) * Math.sin(d)) / c, (Math.cos(mid[1] * rad) * Math.sin(lat * rad) - Math.sin(mid[1] * rad) * Math.cos(lat * rad) * Math.cos(d)) / c];
  };
  const sides = new Map<string, [number, number]>();
  for (const p of polys) p.forEach((a, i) => { const b = p[(i + 1) % p.length]!; if (!sides.delete(`${b} ${a}`)) sides.set(`${a} ${b}`, [a, b]); });
  const xy = new Map([...new Set(polys.flat())].map(i => [i, flat(at[i]!)])), shore = [...sides.values()].map(([a, b]) => [xy.get(a)!, xy.get(b)!] as const);
  const turn = (a: LngLat, b: LngLat, c: LngLat) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: LngLat) => polys.some(q => q.every((a, i) => turn(xy.get(a)!, xy.get(q[(i + 1) % q.length]!)!, p) >= -1e-12));
  const sees = (a: LngLat, b: LngLat) => {
    if (shore.some(([p, q]) => turn(a, b, p) * turn(a, b, q) < -1e-22 && turn(p, q, a) * turn(p, q, b) < -1e-22)) return false;
    return [0.1, 0.3, 0.5, 0.7, 0.9].every(t => inside([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
  };
  // Corners where the land turns inwards.
  const after = new Map([...sides.values()].map(([a, b]) => [a, b])), corners = [...sides.values()].filter(([a, b]) => { const c = after.get(b); return c !== undefined && turn(xy.get(a)!, xy.get(b)!, xy.get(c)!) < 0; }).map(([, b]) => ({ p: xy.get(b)!, at: at[b]! }));
  const links = corners.map(() => [] as [number, number][]);
  corners.forEach((c, i) => corners.forEach((d, j) => { if (i < j && sees(c.p, d.p)) { const km = distanceKm(c.at, d.at); links[i]!.push([j, km]); links[j]!.push([i, km]); } }));
  return (a, b) => {
    const A = flat(a), B = flat(b);
    if (!inside(A) || !inside(B)) return null;
    if (sees(A, B)) return distanceKm(a, b);
    const km = corners.map(c => (sees(A, c.p) ? distanceKm(a, c.at) : Infinity)), left = new Set(corners.map((_, i) => i));
    let best = Infinity;
    while (left.size) {
      const i = [...left].reduce((m, x) => (km[x]! < km[m]! ? x : m));
      if (!Number.isFinite(km[i]!)) break;
      left.delete(i);
      if (sees(corners[i]!.p, B)) best = Math.min(best, km[i]! + distanceKm(corners[i]!.at, b));
      for (const [j, d] of links[i]!) km[j] = Math.min(km[j]!, km[i]! + d);
    }
    return Number.isFinite(best) ? best : null;
  };
}
