/**
 * Builds the finer map geometry in public/data/geo that is loaded when the player zooms in. Run after `npm run data`:
 *   npx tsx scripts/build-detail.ts
 * The first run downloads about 1.3 GB and takes several minutes; intermediate results stay in .cache/detail.
 */
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { City, SubdivisionData, Territory, WorldData } from '../shared/types';
import { cutCell, grid, net, type Net } from './data/cells';
import { SUB_COUNTRIES } from './data/config';
import { box, cached, collection, DEEP_ERROR, fineWorld, Owners, SMALL_KM2, type Feature } from './data/fine';
import { fineSubs } from './data/finesubs';
import { buildTopology, distanceKm, innerPoint, lineKm, mainBox, polyArea, run, sharedBorders, toPolys, type Topo } from './data/geo';
import { SUB_OPTIONS } from './data/subs';
import { OUT, readJson, writeOut } from './data/util';

type Box = [number, number, number, number];
// `npm run data` first: the areas in world.json and sub/*.json set the precision.
const MID_ERROR = 300;
/** Width of the largest cells in degrees. */
const MID_SIZE = 22.5;
/** Natural Earth draws these subdivisions too roughly even for the coarse map (Busan's centre lies in the next province, Oslo holds Bærum and Jakarta holds Bekasi). */
const COARSE_TOO = new Set(['KOR', 'NOR', 'IDN']);
/** Subdivisions that are also shipped whole. */
const SMALL_SUB_KM2 = 1000;
/** Optional: `world`, `small-sub` and/or country codes, to build only those. */
const args = process.argv.slice(2);
const world = readJson<WorldData>(path.join(OUT, 'world.json')).countries;

async function topology(features: Feature[], commands: string): Promise<Topo> {
  const out = await run(`-i a.json name=territories ${commands} -filter-fields id -o t.json format=topojson no-quantization id-field=id drop-table`, { 'a.json': collection(features) });
  return JSON.parse(String(out['t.json']));
}
/** Coarser copy: islands stay when they are not tiny for the map scale or for their territory. */
const MID = `-each "whole=this.area" -explode -filter "this.area > 1.5e6 || this.area > whole / 200" -simplify dp variable interval="Math.max(15, Math.min(${MID_ERROR}, Math.sqrt(whole) / 200))" keep-shapes -clean -dissolve2 id`;

/** 26 country maps repeat much of the world's coasts, so the large parts are kept a little coarser there to save space. */
const SUB_ERROR = 90;
const SUB_DEEP = `-clean -simplify dp variable interval="this.area > 1e10 ? ${SUB_ERROR} : 0" keep-shapes -clean`;

interface Level { minZoom: number; maxError: number; net: Net; unit: (b: Box) => number; size: number }
/** `only`: cells without any of these territories are left out. */
function writeCells(dir: string, levels: Level[], only?: Set<string>): number {
  fs.rmSync(path.join(OUT, dir), { recursive: true, force: true });
  let total = 0, count = 0, worst = 0;
  const index = levels.map((l, i) => ({
    minZoom: l.minZoom, maxError: l.maxError,
    cells: grid(l.net, { size: l.size, maxPoints: 12_000, minSize: 0.02 }).flatMap((b) => {
      const c = cutCell(l.net, b, l.unit(b));
      if (!c || (only && !c.topo.objects.territories!.geometries.some((g) => only.has(g.id!)))) return [];
      const file = `${dir}/${i}-${count++}.json`, s = JSON.stringify(c.topo), gz = gzipSync(s).length;
      fs.mkdirSync(path.join(OUT, dir), { recursive: true });
      fs.writeFileSync(path.join(OUT, file), s);
      total += gz; worst = Math.max(worst, gz);
      return [{ file, bbox: c.bbox }];
    }),
  }));
  writeOut(`${dir}/index.json`, { levels: index });
  console.log(`  ${dir}: ${index.map((l) => l.cells.length).join(' + ')} cells, ${(total / 1e6).toFixed(1)} MB gzipped, largest ${(worst / 1024).toFixed(0)} kB`);
  return total;
}
const levels = (mid: Topo, deep: Topo, spots: Box[], deepError: number): Level[] => [
  { minZoom: 5.5, maxError: MID_ERROR, net: net(mid), unit: () => 1e-4, size: MID_SIZE },
  // Metre precision only where a small territory needs it.
  { minZoom: 8, maxError: deepError, net: net(deep), unit: (b) => (spots.some((s) => s[0] <= b[2] && s[2] >= b[0] && s[1] <= b[3] && s[3] >= b[1]) ? 1e-5 : 5e-5), size: MID_SIZE / 2 },
];
const wide = (t: Territory): Box => (t.bbox[0] <= t.bbox[2] ? t.bbox : [-180, t.bbox[1], 180, t.bbox[3]]);
/** Nunavut holds the islets along the shores of Hudson Bay; strips of tidal land make it touch these two on the map only. Hiroshima and Ehime share an islet. */
const NOT_TOUCHING = new Set(['CA-NU|CA-ON', 'CA-NU|CA-QC', 'JP-34|JP-38']);
/** Natural Earth misses real neighbours (Oslo's shape kept Akershus and Buskerud apart) and has some that ended with a border change. */
function neighbours(country: string, deep: Topo, ids: Set<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [pair, arcs] of sharedBorders(deep)) {
    const [a, b] = pair.split('|') as [string, string];
    if (!ids.has(a) || !ids.has(b) || NOT_TOUCHING.has(pair) || arcs.reduce((s, l) => s + lineKm(l), 0) < 0.3) continue;
    for (const [x, y] of [[a, b], [b, a]] as const) out.set(x, [...(out.get(x) ?? []), y].sort());
  }
  if (!out.size) throw new Error(`${country}: no subdivision has a neighbour`);
  return out;
}
/** On the coarse map a small territory can lie beside its real place (Monaco by a kilometre), so its position is taken from the fine one. */
function place(territories: Territory[], features: Feature[]): void {
  for (const t of territories) {
    if (t.areaKm2 >= SMALL_KM2) continue;
    const polys = toPolys(features.find((f) => f.properties.id === t.id)!.geometry);
    const center = innerPoint(polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a))), moved = distanceKm(center, t.center);
    if (moved > Math.max(1, Math.sqrt(t.areaKm2) / 3)) console.log(`  ${t.id} centre moved ${moved.toFixed(1)} km`);
    t.center = center;
    t.bbox = mainBox({ id: t.id, polys });
  }
}
async function writeSmall(file: string, features: Feature[], ids: Set<string>): Promise<void> {
  const list = features.filter((f) => ids.has(f.properties.id)).map((f) => ({ ...f, id: f.properties.id }));
  if (!list.length) return;
  const s = (await run('-i a.json name=territories -o t.json format=topojson quantization=3.6e7 id-field=id drop-table', { 'a.json': collection(list) }))['t.json']!;
  fs.writeFileSync(path.join(OUT, file), s);
  console.log(`  ${file}: ${list.length} shapes, ${(gzipSync(s).length / 1024).toFixed(0)} kB gzipped`);
}

const fine = await fineWorld(world);
const smallSpots = world.filter((t) => t.areaKm2 < SMALL_KM2);
if (!args.length || args.includes('world')) {
  const deep = await cached('deep-topo', () => topology(fine, '-clean'));
  const mid = await cached('mid-topo', () => topology(fine, MID));
  writeCells('geo/detail', levels(mid, deep, smallSpots.map(wide), DEEP_ERROR));
  await writeSmall('geo/small.topo.json', fine, new Set(smallSpots.map((t) => t.id)));
}
if (!args.length || args.includes('world')) {
  const data = readJson<WorldData>(path.join(OUT, 'world.json'));
  place(data.countries, fine);
  writeOut('world.json', data);
}
let subTotal = 0;
const cities = readJson<City[]>(path.join(OUT, 'cities.json'));
for (const country of SUB_COUNTRIES) {
  if (args.length && !args.includes(country)) continue;
  const data = readJson<SubdivisionData>(path.join(OUT, `sub/${country}.json`)), { territories } = data;
  const { own, others } = await cached(`sub-${country}`, () => fineSubs(country, fine, territories, MID_SIZE));
  const all = [...own, ...others];
  const deep = await cached(`sub-${country}-deep`, () => topology(all, SUB_DEEP));
  const mid = await cached(`sub-${country}-mid`, () => topology(all, MID));
  // Natural Earth's lines put about a hundred cities on the wrong side of a border, such as St. Louis.
  const owners = new Owners(own.flatMap((f) => toPolys(f.geometry).map((poly) => ({ id: f.properties.id as string, poly, box: box(poly[0]!) }))));
  let moved = 0;
  for (const c of cities) {
    if (c.country !== country) continue;
    const id = owners.at(c.at, 5)?.id;
    if (id && id !== c.sub) { c.sub = id; moved++; }
  }
  console.log(`  ${country}: ${moved} cities put in another subdivision`);
  if (COARSE_TOO.has(country)) writeOut(`geo/sub-${country}.topo.json`, (await buildTopology(own.map((f) => ({ id: f.properties.id, geometry: f.geometry })), SUB_OPTIONS)).simplified);
  const touching = neighbours(country, deep, new Set(territories.map((t) => t.id)));
  for (const t of territories) t.neighbors = touching.get(t.id) ?? [];
  place(territories, own);
  writeOut(`sub/${country}.json`, data);
  const small = territories.filter((t) => t.areaKm2 < SMALL_KM2);
  subTotal += writeCells(`geo/detail-${country}`, levels(mid, deep, [...small, ...smallSpots].map(wide), SUB_ERROR), new Set(territories.map((t) => t.id)));
}
if (subTotal || !args.length) writeOut('cities.json', cities);
if (!args.length || args.includes('small-sub')) {
  // One file for all countries, so it is always made from all of them.
  const shapes: Feature[] = [], ids = new Set<string>();
  for (const country of SUB_COUNTRIES) {
    const { territories } = readJson<SubdivisionData>(path.join(OUT, `sub/${country}.json`));
    const small = new Set(territories.filter((t) => t.areaKm2 < SMALL_SUB_KM2).map((t) => t.id));
    if (!small.size) continue;
    const { own } = await cached(`sub-${country}`, () => fineSubs(country, fine, territories, MID_SIZE));
    shapes.push(...own.filter((f) => small.has(f.properties.id)));
    for (const id of small) ids.add(id);
  }
  await writeSmall('geo/small-sub.topo.json', shapes, ids);
}
if (subTotal) console.log(`subdivisions: ${(subTotal / 1e6).toFixed(1)} MB gzipped`);
