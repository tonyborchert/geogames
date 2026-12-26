/**
 * Builds the finer map geometry in public/data/geo that is loaded when the player zooms in. Run after `npm run data`:
 *   npx tsx scripts/build-detail.ts
 * The first run downloads about 1.3 GB and takes several minutes; intermediate results stay in .cache/detail.
 */
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { SubdivisionData, Territory, WorldData } from '../shared/types';
import { cutCell, grid, net, type Net } from './data/cells';
import { SUB_COUNTRIES } from './data/config';
import { cached, collection, DEEP_ERROR, fineWorld, SMALL_KM2, type Feature } from './data/fine';
import { fineSubs } from './data/finesubs';
import { distanceKm, innerPoint, mainBox, polyArea, run, toPolys, type Topo } from './data/geo';
import { OUT, readJson, writeOut } from './data/util';

type Box = [number, number, number, number];
// `npm run data` first: the areas in world.json and sub/*.json set the precision.
const MID_ERROR = 300;
/** Width of the largest cells in degrees. */
const MID_SIZE = 22.5;
/** Optional: `world` and/or country codes, to build only those. */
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
  // On the coarse map a small territory can lie beside its real place (Monaco by a kilometre), so its position is taken from here.
  const file = path.join(OUT, 'world.json'), data = readJson<WorldData>(file);
  for (const t of data.countries) {
    if (t.areaKm2 >= SMALL_KM2) continue;
    const polys = toPolys(fine.find((f) => f.properties.id === t.id)!.geometry);
    const big = polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a)), center = innerPoint(big);
    const moved = distanceKm(center, t.center);
    if (moved > Math.max(1, Math.sqrt(t.areaKm2) / 3)) console.log(`  ${t.id} centre moved ${moved.toFixed(1)} km`);
    t.center = center;
    t.bbox = mainBox({ id: t.id, polys });
  }
  writeOut('world.json', data);
}
let subTotal = 0;
for (const country of SUB_COUNTRIES) {
  if (args.length && !args.includes(country)) continue;
  const { territories } = readJson<SubdivisionData>(path.join(OUT, `sub/${country}.json`));
  const { own, others } = await cached(`sub-${country}`, () => fineSubs(country, fine, territories, MID_SIZE));
  const all = [...own, ...others];
  const deep = await cached(`sub-${country}-deep`, () => topology(all, SUB_DEEP));
  const mid = await cached(`sub-${country}-mid`, () => topology(all, MID));
  const small = territories.filter((t) => t.areaKm2 < SMALL_KM2);
  subTotal += writeCells(`geo/detail-${country}`, levels(mid, deep, [...small, ...smallSpots].map(wide), SUB_ERROR), new Set(territories.map((t) => t.id)));
}
if (subTotal) console.log(`subdivisions: ${(subTotal / 1e6).toFixed(1)} MB gzipped`);
