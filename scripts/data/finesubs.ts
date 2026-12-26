/** Fine outlines of a country's subdivisions: the country's own land from fine.ts, divided along geoBoundaries lines. */
import type { LngLat, Territory } from '../../shared/types';
import { box, cached, collection, DEEP_ERROR, feature, Owners, shapefile, type Feature, type Part } from './fine';
import { innerPoint, outlineKm, polyArea, run, toPolys, type Poly, type Shape } from './geo';
import { QIDS } from './subconfig';
import { subShapes } from './subs';
import { downloadJson } from './util';
import { sparql } from './wikidata';

/** Countries whose own geoBoundaries release is finer than the world set. For Italy, its ADM2 holds the regions. */
const NATIONAL: Record<string, string> = { ITA: 'ADM2', USA: 'ADM1' };
/** Countries for which geoBoundaries is hardly finer than Natural Earth, or lacks today's provinces: OpenStreetMap's boundaries, found by Wikidata's relation numbers. */
const FROM_OSM = new Set(['BRA', 'CHN', 'GBR', 'KOR', 'SWE', 'NOR', 'ARG', 'IDN', 'NLD']);
/** French overseas regions are territories of their own on the world map. */
const OVERSEAS: Record<string, Record<string, string>> = { FRA: { GUF: 'FR-973', MTQ: 'FR-972', GLP: 'FR-971', REU: 'FR-974', MYT: 'FR-976' } };

const outlines = () => cached('sub-shapes', async () => (await subShapes()).map((o) => ({ country: o.country, shapes: o.shapes })));

async function osmPieces(country: string): Promise<Feature[]> {
  const items = new Map(Object.entries(QIDS).map(([id, q]) => [q, id]));
  const rows = await sparql('osm-relations', `SELECT ?i ?code ?osm ?end WHERE { { ?i wdt:P300 ?code . FILTER(REGEX(?code,"^(BR|CN|KR|SE|NO|AR|ID|NL)-")) } UNION { VALUES ?i { ${[...items.keys()].map((q) => `wd:${q}`).join(' ')} } } OPTIONAL{?i wdt:P402 ?osm} OPTIONAL{?i wdt:P576 ?end} }`);
  const ids = (await outlines()).find((o) => o.country === country)!.shapes.map((s) => s.id);
  const relation = new Map(ids.map((id) => {
    const found = rows.filter((r) => (items.get(r.i!) ?? r.code) === id && r.osm && !r.end).map((r) => Number(r.osm)).sort((a, b) => a - b)[0];
    if (!found) throw new Error(`No OpenStreetMap relation for ${id}`);
    return [found, id] as const;
  }));
  const list = await downloadJson<any[]>(`fine/osm-${country}.json`, `https://nominatim.openstreetmap.org/lookup?osm_ids=${[...relation.keys()].map((k) => `R${k}`)}&format=jsonv2&polygon_geojson=1&polygon_threshold=0.0001&accept-language=en`);
  return list.map((x) => ({ type: 'Feature', properties: { id: relation.get(x.osm_id) }, geometry: x.geojson }));
}

/** Border data of a country; pieces with a known subdivision carry its `id`. */
async function pieces(country: string): Promise<Feature[]> {
  if (FROM_OSM.has(country)) return osmPieces(country);
  const level = NATIONAL[country];
  if (level) {
    const dir = level === 'ADM1' ? 'national' : 'a2';
    const meta = await downloadJson(`fine/${dir}/${country}-meta2.json`, `https://www.geoboundaries.org/api/current/gbOpen/${country}/${level}/`);
    return (await downloadJson(`fine/${dir}/${country}.json`, meta.gjDownloadURL)).features;
  }
  const all = await cached('adm1', async () => {
    const shp = await shapefile('geoBoundariesCGAZ_ADM1');
    const wanted = (await outlines()).map((o) => o.country);
    return JSON.parse(String((await run(`-i "${shp}" -filter "${JSON.stringify(wanted).replace(/"/g, "'")}.includes(shapeGroup)" -o a.json format=geojson precision=0.000001`, {}))['a.json'])).features as Feature[];
  });
  return all.filter((f) => f.properties.shapeGroup === country);
}

const toParts = (features: { id: string; polys: Poly[] }[]): Part[] => features.flatMap((f) => f.polys.map((poly) => ({ id: f.id, poly, box: box(poly[0]!) })));
const parse = (b: Buffer | undefined) => (JSON.parse(String(b)).features ?? []) as Feature[];

/** `own`: the subdivisions; `others`: all land that can share a cell of `cell` degrees with them. */
export async function fineSubs(country: string, world: Feature[], territories: Territory[], cell: number): Promise<{ own: Feature[]; others: Feature[] }> {
  const shapes: Shape[] = (await outlines()).find((o) => o.country === country)!.shapes;
  const known = new Owners(toParts(shapes));
  const labelled: Feature[] = [];
  for (const f of await pieces(country)) {
    const polys = toPolys(f.geometry), big = polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));
    const rough = big.map((r) => { const step = Math.ceil(r.length / 1500); return r.filter((_, i) => i % step === 0 || i === r.length - 1); });
    const id = f.properties.id ?? known.at(innerPoint(rough), 60)?.id;
    if (id) labelled.push(feature(id, polys));
  }
  const area = Object.fromEntries(territories.map((t) => [t.id, t.areaKm2]));
  const zones = parse((await run(`-i a.json snap -clean -dissolve2 id -simplify dp variable interval="Math.max(3, Math.min(${DEEP_ERROR}, Math.sqrt(${JSON.stringify(area).replace(/"/g, "'")}[id]) / 0.6))" keep-shapes -clean -dissolve2 id -o o.json format=geojson`, { 'a.json': collection(labelled) }))['o.json']);

  const overseas = OVERSEAS[country] ?? {};
  if (country === 'USA' || country === 'CAN') {
    const shore = new Set(['USA', 'CAN']), wet = world.filter((f) => shore.has(f.properties.id));
    world = [...world.filter((f) => !shore.has(f.properties.id)), ...parse((await run('-i a.json -erase lakes.json -o o.json format=geojson geojson-type=FeatureCollection', { 'a.json': collection(wet), 'lakes.json': await lakes() }))['o.json'])];
  }
  const land = world.filter((f) => f.properties.id === country);
  const cut = await run('-i zones.json name=z -i land.json name=l -clip l target=z name=in + -erase z target=l name=rest -explode target=rest -o in.json target=in format=geojson geojson-type=FeatureCollection -o rest.json target=rest format=geojson geojson-type=FeatureCollection', { 'zones.json': collection(zones), 'land.json': collection(land) });
  const own = parse(cut['in.json']);
  const near = new Owners(toParts(zones.map((f) => ({ id: f.properties.id, polys: toPolys(f.geometry) }))));
  // Strips along the coast or border that the lines miss go to the nearest subdivision; where several are near, the strip is cut into squares first.
  const mixed: Poly[] = [];
  // Remote islands, such as the north-western Hawaiian ones, are far from any line.
  const nearest = (p: LngLat) => (near.at(p, 100) ?? near.at(p, 3000))?.id;
  let filled = 0;
  const vote = (p: Poly) => { const r = p[0]!, n = Math.min(40, r.length - 1), c = new Map<string, number>(); for (let i = 0; i < n; i++) { const id = nearest(r[Math.floor((i * (r.length - 1)) / n)]!); if (id) c.set(id, (c.get(id) ?? 0) + 1); } return [...c].sort((a, b) => b[1] - a[1]); };
  for (const p of parse(cut['rest.json']).flatMap((f) => toPolys(f.geometry))) {
    const votes = vote(p);
    if (!votes.length) throw new Error(`${country}: land far from every subdivision at ${p[0]![0]}`);
    filled += polyArea(p);
    // An island beyond every line has no known border, so it stays whole.
    const apart = votes.length > 1 && p[0]!.every((v) => !near.at(v, 0.15));
    if (votes.length === 1 || apart || polyArea(p) < 0.02) own.push(feature(votes[0]![0], [p])); else mixed.push(p);
  }
  // Large squares, split further only where the nearest subdivision changes, so that the dividing line is fine.
  const SQUARE = 0.02, FINEST = SQUARE / 16, seen = new Set<string>(), squares: Feature[] = [], asked = new Map<string, string>();
  const owner = (x: number, y: number) => { const k = `${Math.round(x * 2e4)} ${Math.round(y * 2e4)}`; let id = asked.get(k); if (!id) asked.set(k, (id = nearest([x, y])!)); return id; };
  const split = (w: number, s: number, size: number) => {
    const e = w + size, n = s + size, id = owner(w + size / 2, s + size / 2);
    if (size > FINEST * 1.01 && [owner(w, s), owner(w, n), owner(e, n), owner(e, s)].some((o) => o !== id)) for (const x of [w, w + size / 2]) for (const y of [s, s + size / 2]) split(x, y, size / 2);
    else squares.push(feature(id, [[[[w, s], [w, n], [e, n], [e, s], [w, s]]]]));
  };
  for (const p of mixed) for (const r of p) for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1]!, [bx, by] = r[i]!, n = Math.ceil(Math.max(Math.abs(ax - bx), Math.abs(ay - by)) / SQUARE * 2) + 1;
    for (let j = 0; j <= n; j++) for (const d of [-1, 0, 1]) for (const e of [-1, 0, 1]) {
      const x = Math.floor((ax + ((bx - ax) * j) / n) / SQUARE) + d, y = Math.floor((ay + ((by - ay) * j) / n) / SQUARE) + e, k = `${x} ${y}`;
      if (!seen.has(k)) { seen.add(k); split(x * SQUARE, y * SQUARE, SQUARE); }
    }
  }
  if (mixed.length) {
    const r = await run('-i m.json name=m -i s.json name=s -snap -dissolve2 id target=s -clip m target=s name=in + -erase s target=m name=out -explode target=out -o in.json target=in format=geojson geojson-type=FeatureCollection -o out.json target=out format=geojson geojson-type=FeatureCollection', { 'm.json': collection([feature('m', mixed)]), 's.json': collection(squares) });
    own.push(...parse(r['in.json']));
    // Wide gaps have a middle that the squares along the edge do not reach.
    const cores = parse(r['out.json']).flatMap((f) => toPolys(f.geometry)), whole: Poly[] = [], wide: Poly[] = [];
    for (const p of cores) (polyArea(p) > 5 && vote(p).length > 1 ? wide : whole).push(p);
    if (wide.length) {
      squares.length = 0;
      for (const p of wide) { const b = box(p[0]!); for (let x = Math.floor(b[0] / SQUARE); x * SQUARE < b[2]; x++) for (let y = Math.floor(b[1] / SQUARE); y * SQUARE < b[3]; y++) { const k = `core ${x} ${y}`; if (!seen.has(k)) { seen.add(k); split(x * SQUARE, y * SQUARE, SQUARE); } } }
      const c = await run('-i m.json name=m -i s.json name=s -snap -dissolve2 id target=s -clip m target=s -o in.json format=geojson geojson-type=FeatureCollection', { 'm.json': collection([feature('m', wide)]), 's.json': collection(squares) });
      own.push(...parse(c['in.json']));
      console.log(`  ${country}: ${wide.length} wide gaps divided`);
    }
    for (const p of whole) own.push(feature(nearest(innerPoint(p))!, [p]));
  }
  for (const f of world) { const id = overseas[f.properties.id]; if (id) own.push(feature(id, toPolys(f.geometry))); }
  const done = parse((await run('-i a.json snap -clean -dissolve2 id -o o.json format=geojson precision=0.000001', { 'a.json': collection(own) }))['o.json']);
  // Spain's islets off Morocco (Chafarinas, Alhucemas, Perejil) belong to neither city, yet both are the nearest subdivision.
  for (const f of done) {
    if (f.properties.id !== 'ES-CE' && f.properties.id !== 'ES-ML') continue;
    const polys = toPolys(f.geometry), main = polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));
    f.geometry = { type: 'MultiPolygon', coordinates: polys.filter((p) => p === main || outlineKm(p[0]![0]!, { id: '', polys: [main] }) < 1.5) };
  }
  if (done.length !== territories.length) throw new Error(`${country}: ${done.length} fine subdivisions, expected ${territories.length}`);
  console.log(`  ${country}: ${labelled.length} pieces, ${done.length} subdivisions, ${filled.toFixed(0)} km2 of edges filled (${mixed.length} pieces cut up)`);

  const used = new Set<string>(), at = (x: number) => Math.floor((x + 180) / cell);
  const tiles = (p: Poly) => { const b = box(p[0]!), l: string[] = []; for (let x = at(b[0] - 0.1); x <= at(b[2] + 0.1); x++) for (let y = at(b[1] - 0.1); y <= at(b[3] + 0.1); y++) l.push(`${x} ${y}`); return l; };
  for (const f of done) for (const p of toPolys(f.geometry)) for (const t of tiles(p)) used.add(t);
  const others = world.filter((f) => f.properties.id !== country && !overseas[f.properties.id]).flatMap((f) => { const polys = toPolys(f.geometry).filter((p) => tiles(p).some((t) => used.has(t))); return polys.length ? [feature(f.properties.id, polys)] : []; });
  return { own: done, others };
}

/** The lakes that Natural Earth's lake edition cuts out of the coarse maps: Superior, Michigan, Huron, Erie, Ontario, Great Bear, Great Slave, Winnipeg. */
const LAKES = [4039486, 1205149, 1205151, 4039900, 1206310, 2791372, 1834172, 1259563];
const lakes = () => cached('lakes', async () => {
  const found = await downloadJson<any[]>('fine/osm-lakes.json', `https://nominatim.openstreetmap.org/lookup?osm_ids=${LAKES.map((l) => `R${l}`)}&format=jsonv2&polygon_geojson=1&accept-language=en`);
  const list = found.filter((l) => toPolys(l.geojson).length);
  if (list.length !== LAKES.length) throw new Error(`Lakes without an outline: ${LAKES.filter((l) => !list.some((x) => x.osm_id === l))}`);
  return JSON.parse(String((await run(`-i a.json -clean -dissolve2 -simplify dp interval=${DEEP_ERROR} -clean -o o.json format=geojson geojson-type=FeatureCollection`, { 'a.json': collection(list.map((l) => ({ type: 'Feature', properties: {}, geometry: l.geojson }))) }))['o.json']));
});
