/**
 * Fine outlines of all territories in one topology:
 * coasts from OpenStreetMap, land borders from geoBoundaries (US State Department lines), microstates from OpenStreetMap.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { LngLat, Territory } from '../../shared/types';
import { naturalEarth, unitId } from './countries';
import { innerPoint, polyArea, run, toPolys, type Poly, type Ring } from './geo';
import { readPolygons, thin } from './shp';
import { CACHE, download, downloadJson, readJson, ROOT, unzip } from './util';

type Box = [number, number, number, number];
export interface Feature { type: 'Feature'; id?: string; properties: any; geometry: any }
/** South of this, Natural Earth's outline is used: nobody zooms into Antarctica, and it is the same as on the coarse map. */
const SOUTH = -60;
const WORK = path.join(ROOT, '.cache/detail');
export const box = (r: Ring): Box => {
  let a = 999, b = 999, c = -999, d = -999;
  for (const [x, y] of r) { if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
  return [a, b, c, d];
};
const near = (a: Box, b: Box, pad = 0) => a[0] - pad <= b[2] && b[0] - pad <= a[2] && a[1] - pad <= b[3] && b[1] - pad <= a[3];
export const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features });
export const feature = (id: string, polys: Poly[], properties: any = {}): Feature => ({ type: 'Feature', properties: { id, ...properties }, geometry: { type: 'MultiPolygon', coordinates: polys } });
const say = (s: string) => console.log(`  ${s}`);

/** Largest deviation from the source, in metres. */
export const DEEP_ERROR = 60;
/** Territories that are also shipped whole, so that they can fill a screen on their own. */
export const SMALL_KM2 = 3000;
const smallError = (km2: number) => Math.max(1.5, Math.min(DEEP_ERROR, Math.sqrt(km2) / 0.6));

const GB = 'https://github.com/wmgeolab/geoBoundaries/raw/main/releaseData/CGAZ/';
/** OpenStreetMap relations of places whose border is finer than the geoBoundaries line, or missing there. */
const MICRO: Record<string, string> = { 36989: 'VAT', 54624: 'SMR', 1124039: 'MCO', 1155955: 'LIE', 9407: 'AND', 1278736: 'GIB', 1867188: 'MAC', 913110: 'HKG', 1231790: 'SXM', 1891583: 'MAF', 1154756: 'ESP~', 1154757: 'ESP~' };
/** Small places inside a big country that are shown on their own: Ceuta, Melilla, Lakshadweep. `ESP~` keeps their border fine until it joins Spain. */
const FINE_SPOTS: { box: Box; error: number }[] = [{ box: [-5.39, 35.86, -5.26, 35.93], error: 5 }, { box: [-2.98, 35.25, -2.91, 35.33], error: 5 }, { box: [71.7, 8.2, 74, 12.6], error: 8 }];
/** States that geoBoundaries joins with their overseas parts; islands are told apart with Natural Earth. */
const JOINED = new Set(['FRA', 'GBR', 'USA', 'NLD', 'DNK', 'FIN', 'AUS', 'NZL', 'NOR']);
/** Disputed areas, as in docs/DATA.md; null = left out. */
const DISPUTED: Record<string, string | null> = {
  Abyei: 'SDN', 'Aksai Chin': 'CHN', Demchok: 'IND', Dragonja: 'HRV', 'Dramana-Shakatoe': 'BTN', 'Falkland Islands (UK)': 'FLK', 'Gaza Strip': 'PSE', Kalapani: 'IND', 'Isla Brasilera': 'BRA', 'Siachen-Saltoro': 'IND', Koualou: 'BFA',
  'Liancourt Rocks': null, "No Man's Land": 'ISR', 'Paracel Is': null, 'Sanafir & Tiran Is.': 'SAU', Senkakus: null, 'Spratly Is': null, 'West Bank': 'PSE', 'Western Sahara': 'ESH',
};

export interface Part { id: string | null; poly: Poly; box: Box }
const CELL = 0.25, ROW = 0.05;
/** Finds the owner of a point: the part it lies in, or the closest one within `km`. Edges are indexed, because there are millions. */
export class Owners {
  private boxes = new Map<number, Part[]>();
  private rows = new Map<Part, Map<number, number[]>>();
  private edges = new Map<number, { part: Part; seg: number[] }[]>();
  constructor(parts: Part[]) {
    for (const p of parts) {
      for (let x = Math.floor(p.box[0]); x <= p.box[2]; x++) for (let y = Math.floor(p.box[1]); y <= p.box[3]; y++) push(this.boxes, x * 1000 + y, p);
      const rows = new Map<number, number[]>();
      this.rows.set(p, rows);
      for (const r of p.poly) for (let i = 1; i < r.length; i++) {
        const [ax, ay] = r[i - 1]!, [bx, by] = r[i]!;
        for (let k = Math.floor(Math.min(ay, by) / ROW); k <= Math.floor(Math.max(ay, by) / ROW); k++) (rows.get(k) ?? rows.set(k, []).get(k)!).push(ax, ay, bx, by);
        // Long straight edges are registered along their length.
        const n = Math.ceil(Math.max(Math.abs(ax - bx), Math.abs(ay - by)) / CELL) + 1;
        let last = NaN;
        for (let j = 0; j <= n; j++) { const k = cell(ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n); if (k !== last) push(this.edges, (last = k), { part: p, seg: [ax, ay, bx, by] }); }
      }
    }
  }
  inside(p: LngLat): Part | undefined {
    return this.boxes.get(Math.floor(p[0]) * 1000 + Math.floor(p[1]))?.find((q) => {
      if (p[0] < q.box[0] || p[0] > q.box[2] || p[1] < q.box[1] || p[1] > q.box[3]) return false;
      const e = this.rows.get(q)!.get(Math.floor(p[1] / ROW));
      let c = false;
      if (e) for (let i = 0; i < e.length; i += 4) if (e[i + 1]! > p[1] !== e[i + 3]! > p[1] && p[0] < ((e[i + 2]! - e[i]!) * (p[1] - e[i + 1]!)) / (e[i + 3]! - e[i + 1]!) + e[i]!) c = !c;
      return c;
    });
  }
  at(p: LngLat, km = 60): Part | undefined {
    const hit = this.inside(p);
    if (hit) return hit;
    const k = Math.max(0.05, Math.cos((p[1] * Math.PI) / 180)), lim = km / 111.2;
    let best: Part | undefined, bestD = lim;
    for (let ring = 0; (ring - 1) * CELL * k <= bestD; ring++) {
      for (let i = -ring; i <= ring; i++) for (let j = -ring; j <= ring; j += Math.abs(i) === ring ? 1 : Math.max(1, 2 * ring)) {
        for (const { part, seg: [ax, ay, bx, by] } of this.edges.get(cell(p[0] + i * CELL, p[1] + j * CELL)) ?? []) {
          const x = (ax! - p[0]) * k, y = ay! - p[1], dx = (bx! - ax!) * k, dy = by! - ay!, l = dx * dx + dy * dy;
          const t = l ? Math.max(0, Math.min(1, -(x * dx + y * dy) / l)) : 0, d = Math.hypot(x + t * dx, y + t * dy);
          if (d < bestD) { bestD = d; best = part; }
        }
      }
    }
    return best;
  }
}
const cell = (x: number, y: number) => Math.floor(x / CELL) * 10_000 + Math.floor(y / CELL);
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

/** Runs a slow step once; delete .cache/detail to repeat it. */
export async function cached<T>(name: string, make: () => Promise<T>): Promise<T> {
  const file = path.join(WORK, `${name}.json`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(WORK, { recursive: true });
    const t = Date.now(), v = await make();
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(v));
    fs.renameSync(`${file}.tmp`, file);
    say(`${name}: ${((Date.now() - t) / 1000).toFixed(0)} s, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
  }
  return readJson<T>(file);
}

/** Downloads a zipped geoBoundaries shapefile and unpacks its parts. */
export async function shapefile(name: string): Promise<string> {
  const zip = await download(`fine/${name}.zip`, `${GB}${name}.zip`);
  for (const ext of ['dbf', 'shx', 'prj']) unzip(zip, `${name}.${ext}`);
  return unzip(zip, `${name}.shp`);
}

/** Border zones: every country's area without regard to the exact coast, gap-free, simplified as one topology. */
async function zones(world: Territory[]): Promise<Feature[]> {
  const shp = await shapefile('geoBoundariesCGAZ_ADM0');
  const raw = JSON.parse(String((await run(`-i "${shp}" -o a.json format=geojson precision=0.000001`, {}))['a.json'])).features as Feature[];
  const natural = await naturalEarth('ne_10m_admin_0_map_units');
  const units = new Owners(natural.features.flatMap((f: any) => toPolys(f.geometry).map((poly) => ({ id: unitId(f.properties), poly, box: box(poly[0]!) }))));
  const known = new Set(world.map((t) => t.id));
  const out = new Map<string, Poly[]>();
  const put = (id: string | null | undefined, p: Poly) => { if (id) (out.get(id) ?? out.set(id, []).get(id)!).push(p); };
  for (const f of raw) {
    const { shapeGroup, shapeName, shapeType } = f.properties;
    for (const p of toPolys(f.geometry)) {
      if (shapeType === 'DISP') { if (shapeName === 'CH-IN') { put(units.at(innerPoint(p))?.id, p); continue; } if (!(shapeName in DISPUTED)) throw new Error(`New disputed area: ${shapeName}`); put(DISPUTED[shapeName], p); }
      else if (JOINED.has(shapeGroup)) put(units.at(innerPoint(p), 100)?.id, p);
      else if (known.has(shapeGroup)) put(shapeGroup, p);
      else throw new Error(`Unknown country in geoBoundaries: ${shapeGroup}`);
    }
  }
  // Where the State Department's line differs from the choices made for the coarse map (docs/DATA.md).
  const ne = (code: string) => { const f = natural.features.find((x: any) => x.properties.GU_A3 === code); if (!f) throw new Error(`No Natural Earth unit ${code}`); return f as Feature; };
  const rect = (w: number, s: number, e: number, n: number): Feature => feature('', [[[[w, s], [w, n], [e, n], [e, s], [w, s]]]]);
  const kafia = JSON.parse(String((await run('-i s.json -clip bbox=23.4,8.6,25.3,10.5 -o o.json format=geojson geojson-type=FeatureCollection', { 's.json': ne('SDN') }))['o.json'])).features[0];
  for (const [from, to, area] of [['SDN', 'EGY', rect(33.3, 22, 38, 24)], ['SSD', 'SDN', kafia], ['ARG', 'CHL', ne('SPI')]] as [string, string, Feature][]) {
    const r = await run('-i a.json name=a -i b.json name=b -clip b target=a + name=moved -erase b target=a -o rest.json target=a format=geojson geojson-type=FeatureCollection -o moved.json target=moved format=geojson geojson-type=FeatureCollection', { 'a.json': collection([feature(from, out.get(from)!)]), 'b.json': collection([area]) });
    const polys = (k: string) => (JSON.parse(String(r[k])).features as Feature[]).flatMap((f) => toPolys(f.geometry));
    out.set(from, polys('rest.json'));
    for (const p of polys('moved.json')) put(to, p);
  }
  // geoBoundaries labels islets in the Congo River up to Brazzaville as Angola, 150 km from there.
  const malebo = (p: Poly) => { const [x, y] = p[0]![0]!; return x > 14 && x < 15.5 && y > -5.2 && polyArea(p) < 30; };
  for (const p of out.get('AGO')!.filter(malebo)) put('COG', p);
  out.set('AGO', out.get('AGO')!.filter((p) => !malebo(p)));
  // The southern Kuril Islands, held by Russia.
  const kuril = (p: Poly) => { const [x, y] = innerPoint(p); return x > 145.4 && y > 43.35 && polyArea(p) < 10_000; };
  for (const p of out.get('JPN')!.filter(kuril)) put('RUS', p);
  out.set('JPN', out.get('JPN')!.filter((p) => !kuril(p)));

  const micro = (await downloadJson<any[]>('fine/osm-small.json', `https://nominatim.openstreetmap.org/lookup?osm_ids=${Object.keys(MICRO).map((k) => `R${k}`).join(',')}&format=jsonv2&polygon_geojson=1&accept-language=en`)).map((x) => ({ type: 'Feature' as const, properties: { id: MICRO[x.osm_id]! }, geometry: x.geojson }));
  if (micro.length !== Object.keys(MICRO).length) throw new Error('OpenStreetMap relations are missing');
  // The microstates themselves may lie in a different place on the coarser line, so their old outline goes to the neighbours.
  const own = new Set(['VAT', 'SMR', 'MCO', 'LIE', 'AND', 'GIB']);
  const host: Record<string, string> = { VAT: 'ITA', SMR: 'ITA', MCO: 'FRA', LIE: 'CHE', AND: 'ESP', GIB: 'ESP' };
  for (const id of own) { for (const p of out.get(id) ?? []) put(host[id]!, p); out.delete(id); }
  const areas: Record<string, number> = { ...Object.fromEntries(world.map((t) => [t.id, t.areaKm2])), 'ESP~': 15 };
  const done = await run([
    '-i zones.json name=z -i micro.json name=m',
    '-dissolve2 id target=z', '-erase m target=z', '-merge-layers target=z,m force name=z', '-clean', '-dissolve2 id',
    `-simplify dp variable interval="Math.max(1.5, Math.min(${DEEP_ERROR}, Math.sqrt(AREAS[id] || 1e6) / 0.6))" keep-shapes`, `-each "id = id.replace('~', '')"`, '-clean', '-dissolve2 id', '-o out.json format=geojson',
  ].join(' ').replace('AREAS', JSON.stringify(areas).replace(/"/g, "'")), { 'zones.json': collection([...out].map(([id, polys]) => feature(id, polys))), 'micro.json': collection(micro) });
  return JSON.parse(String(done['out.json'])).features;
}

/** Land of the world, one feature per territory, all from one clean topology. */
export async function fineWorld(world: Territory[]): Promise<Feature[]> {
  const zone = (await cached('zones', () => zones(world))).filter((f) => f.properties.id !== 'ATA');
  return cached('world', async () => {
    const area = new Map(world.map((t) => [t.id, t.areaKm2]));
    const parts = zone.flatMap((f) => toPolys(f.geometry).map((poly) => ({ id: f.properties.id as string, poly, box: box(poly[0]!) })));
    const owners = new Owners(parts);
    const natural = await naturalEarth('ne_10m_admin_0_map_units');
    const units = new Owners(natural.features.flatMap((f: any) => toPolys(f.geometry).map((poly) => ({ id: unitId(f.properties), poly, box: box(poly[0]!) }))));
    // Mainland coasts near a small territory need its finer tolerance.
    const spots = parts.filter((p) => area.get(p.id)! < SMALL_KM2).map((p) => ({ box: p.box, error: smallError(area.get(p.id)!) })).concat(FINE_SPOTS);

    const zip = await download('fine/land-polygons-complete-4326.zip', 'https://osmdata.openstreetmap.de/download/land-polygons-complete-4326.zip');
    for (const ext of ['shx', 'prj']) unzip(zip, `land-polygons-complete-4326/land_polygons.${ext}`);
    const land = unzip(zip, 'land-polygons-complete-4326/land_polygons.shp');
    const islands = new Map<string, Poly[]>(), shared: Poly[] = [];
    let dropped = 0;
    for (const rings of readPolygons(land)) {
      const outer = rings[0]!;
      if (outer[0]![1] < SOUTH) continue;
      const km2 = polyArea([outer]);
      if (km2 < 0.004) continue;
      const b = box(outer), at = outer[0]!;
      const ids = new Set<string>();
      const steps = km2 < 1 ? 0 : Math.min(400, 40 + Math.floor(Math.sqrt(km2)));
      for (let i = 0; i < steps; i++) { const o = owners.inside(outer[Math.floor((i * (outer.length - 1)) / steps)]!); if (o) ids.add(o.id!); }
      if (ids.size > 1 || km2 > 1e6) {
        const local = spots.filter((s) => near(s.box, b));
        const p = rings.map((r) => thin(r, DEEP_ERROR, local)).filter((r) => r !== null);
        if (p.length) shared.push(p);
        continue;
      }
      let id: string | null | undefined = ids.size ? [...ids][0]! : owners.inside(at)?.id;
      if (!id) { const u = units.at(at, 40); id = u ? u.id : owners.at(at, 40)?.id; }
      if (!id) { dropped += km2; continue; }
      const size = area.get(id)!;
      if (km2 < Math.max(0.004, Math.min(0.08, size / 25_000))) continue;
      const p = rings.map((r) => thin(r, smallError(size), FINE_SPOTS.filter((s) => near(s.box, b)))).filter((r) => r !== null);
      if (p.length) (islands.get(id) ?? islands.set(id, []).get(id)!).push(p);
    }
    say(`${shared.length} land masses with borders, ${[...islands.values()].reduce((a, l) => a + l.length, 0)} islands, ${dropped.toFixed(0)} km2 without an owner`);

    const cut = await run('-i zones.json name=z -i land.json name=l -clean target=l -clip l target=z name=in + -erase z target=l name=rest -explode target=rest -o in.json target=in format=geojson -o rest.json target=rest format=geojson',
      { 'zones.json': collection(zone), 'land.json': collection([feature('land', shared)]) });
    const features = JSON.parse(String(cut['in.json'])).features as Feature[];
    // Coast slivers that the coarser border line does not cover go to the country they touch most.
    let filled = 0;
    for (const f of (JSON.parse(String(cut['rest.json'])).features ?? []) as Feature[]) for (const poly of toPolys(f.geometry)) {
      const r = poly[0]!, votes = new Map<string, number>();
      for (let i = 0; i < 12; i++) { const o = owners.at(r[Math.floor((i * (r.length - 1)) / 12)]!, 30); if (o?.id) votes.set(o.id, (votes.get(o.id) ?? 0) + 1); }
      const id = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
      const km2 = polyArea(poly);
      // Lagoons and wide estuaries count as land in OpenStreetMap; they stay water where the coarse map shows water.
      if (km2 > 250 && !units.inside(innerPoint(poly))) { say(`kept as water: ${km2.toFixed(0)} km2 at ${r[0]!.map((x) => x.toFixed(2))}`); continue; }
      if (!id) { say(`land without an owner: ${km2.toFixed(1)} km2 at ${r[0]}`); continue; }
      filled += km2;
      if (km2 > 300) say(`filled ${km2.toFixed(0)} km2 with ${id} at ${r[0]!.map((x) => x.toFixed(2))}`);
      features.push(feature(id, [poly]));
    }
    say(`${filled.toFixed(0)} km2 of coast filled`);
    for (const [id, polys] of islands) features.push(feature(id, polys));
    for (const f of natural.features) if (unitId(f.properties) === 'ATA') features.push(feature('ATA', toPolys(f.geometry)));
    const all = await run('-i a.json snap -clean -dissolve2 id -o out.json format=geojson precision=0.000001', { 'a.json': collection(features) });
    return JSON.parse(String(all['out.json'])).features as Feature[];
  });
}
