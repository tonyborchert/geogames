/** First-level subdivisions of the countries in config.ts. */
import type { Territory } from '../../shared/types';
import { SAME_CITY, SUB_COUNTRIES } from './config';
import { EXPECTED, IDN_NEW, GEOMETRY_IS_COARSE, LANGS, NOT_ALIASES, NUTS, QIDS, STRIP, STRIP_DE, SUB_ALIASES, SUB_AREA, SUB_CAPITALS, SUB_NAMES, SUB_POPULATION, subId } from './subconfig';
import { buildTopology, distanceKm, innerPoint, inShape, mainBox, outlineKm, polyArea, shapeArea, sharedBorders, toPolys, type Shape, type Topo } from './geo';
import { dropAmbiguousAliases, naturalEarth } from './countries';
import { aliasList, downloadJson, key, round } from './util';
import { loadItems, sparql } from './wikidata';
import type { Place } from './cities';

export interface SubBuild { country: string; territories: Territory[]; shapes: Shape[]; simplified: Topo; flags: Map<string, string>; capitals: Map<string, string>; newPlaces: Place[] }

/** Indonesia has 38 provinces since 2022; Natural Earth has 33. Regencies are grouped by the old province they lie in, then the new ones are cut out. */
async function indonesia(old: { id: string; geometry: any }[]) {
  const meta = await downloadJson('gb/idn-adm2-meta.json', 'https://www.geoboundaries.org/api/current/gbOpen/IDN/ADM2/');
  const regencies = await downloadJson('gb/idn-adm2.geojson', meta.simplifiedGeometryGeoJSON);
  const shapes: Shape[] = old.map((o) => ({ id: o.id, polys: toPolys(o.geometry) }));
  const isNew = new Map(Object.entries(IDN_NEW).flatMap(([id, names]) => names.map((n) => [n, id] as const)));
  const seen = new Set<string>();
  const out = regencies.features.map((f: any) => {
    const name = f.properties.shapeName as string;
    if (isNew.has(name)) { seen.add(name); return { id: isNew.get(name)!, geometry: f.geometry }; }
    const biggest = toPolys(f.geometry).reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));
    const p = innerPoint(biggest);
    const id = shapes.find((s) => inShape(p, s))?.id ?? shapes.map((s) => ({ id: s.id, d: outlineKm(p, s) })).sort((a, b) => a.d - b.d)[0]!.id;
    return { id, geometry: f.geometry };
  });
  for (const n of isNew.keys()) if (!seen.has(n)) throw new Error(`Indonesian regency not found: ${n}`);
  return out;
}

/** Eurostat's yearly regional population, JSON-stat with one row per NUTS code and one column per year. */
const loadEurostat = () => downloadJson('eurostat/demo_r_pjanaggr3.json', 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_r_pjanaggr3?format=JSON&sex=T&age=TOTAL&unit=NR&sinceTimePeriod=2022');
function nutsPopulation(j: any, codes: string[]): { value: number; year: number } | undefined {
  const geo = j.dimension.geo.category.index, years = Object.keys(j.dimension.time.category.index).sort();
  const row = (c: string) => years.map((y, i) => ({ y: Number(y), v: j.value[geo[c] * years.length + i] as number | undefined }));
  // An item may carry codes of several editions and levels; "A+B" adds two regions up.
  for (const spec of codes) {
    const parts = spec.split('+');
    if (!parts.every((c) => c in geo)) continue;
    for (let i = years.length - 1; i >= 0; i--) {
      const v = parts.map((c) => row(c)[i]!.v);
      if (v.every((x) => x)) return { value: v.reduce<number>((a, b) => a + b!, 0), year: Number(years[i]) };
    }
  }
}

/** Precision of the coarse subdivision maps. */
export const SUB_OPTIONS = { interval: 'Math.max(25, Math.min(700, sz / 260))', minIslandKm2: 1, quantization: 1e5 };

interface Outline { country: string; shapes: Shape[]; simplified: Topo; shared: [string, string][]; props: Map<string, any[]> }

/** Outlines first: cities need them to know which subdivision they are in, and capitals need the cities. */
export async function subShapes(): Promise<Outline[]> {
  // Where the Great Lakes would hide the familiar outlines, the edition with lakes cut out is used.
  const [plain, lakes] = await Promise.all([naturalEarth('ne_10m_admin_1_states_provinces'), naturalEarth('ne_10m_admin_1_states_provinces_lakes')]);
  const out: Outline[] = [];
  for (const country of SUB_COUNTRIES) {
    const props = new Map<string, any[]>();
    let features: { id: string; geometry: any }[] = [];
    for (const f of (country === 'USA' || country === 'CAN' ? lakes : plain).features) {
      if (f.properties.adm0_a3 !== country) continue;
      const id = subId(country, f.properties);
      if (!id) continue;
      features.push({ id, geometry: f.geometry });
      props.set(id, [...(props.get(id) ?? []), f.properties]);
    }
    if (country === 'IDN') features = await indonesia(features);
    const { topo, shapes, simplified } = await buildTopology(features, SUB_OPTIONS);
    if (shapes.length !== EXPECTED[country]) throw new Error(`${country}: ${shapes.length} subdivisions, expected ${EXPECTED[country]}: ${shapes.map((s) => s.id)}`);
    out.push({ country, shapes, simplified, props, shared: [...sharedBorders(topo).keys()].map((k) => k.split('|') as [string, string]) });
  }
  return out;
}

export async function buildSubs(outlines: Outline[], places: Place[]): Promise<SubBuild[]> {
  const codes = await sparql('iso-codes', `SELECT ?i ?code ?end WHERE { ?i wdt:P300 ?code . FILTER(REGEX(?code,"^(DE|US|FR|ES|CA|MX|IT|BR|AR|AU|IN|CN|JP|CH|AT|NL|PL|TR|RU|ZA|ID|CO|SE|NO|KR)-")) OPTIONAL{?i wdt:P576 ?end} }`);
  const byCode = new Map<string, string>();
  for (const c of codes) if (!c.end) byCode.set(c.code!, c.i!);
  const nutsOf = new Map<string, string[]>();
  for (const r of await sparql('nuts-codes', 'SELECT ?i ?c WHERE { ?i wdt:P605 ?c. ?i wdt:P300 ?iso FILTER(REGEX(?iso,"^(DE|FR|ES|IT|AT|NL|PL|SE|NO|CH|TR)-")) }')) nutsOf.set(r.i!, [...(nutsOf.get(r.i!) ?? []), r.c!]);
  const euro = await loadEurostat();
  const out: SubBuild[] = [];
  const queue = [...outlines];
  // Two at a time keeps Wikidata happy.
  await Promise.all([0, 1].map(async () => { for (let o = queue.shift(); o; o = queue.shift()) out.push(await one(o, byCode, places, euro, nutsOf)); }));
  return out.sort((a, b) => a.country.localeCompare(b.country));
}

async function one({ country, shapes, simplified, shared, props }: Outline, byCode: Map<string, string>, places: Place[], euro: any, nutsOf: Map<string, string[]>): Promise<SubBuild> {
  const log = (m: string) => console.log(`  ${country}: ${m}`);
  const qid = new Map(shapes.map((s) => [s.id, QIDS[s.id] ?? byCode.get(s.id)]));
  for (const [id, q] of qid) if (!q) throw new Error(`No Wikidata item for ${id}`);
  const langs = LANGS[country]!;
  const { items, capitals: capItems } = await loadItems(country, [...qid.values()] as string[], langs);

  const flags = new Map<string, string>(), capitals = new Map<string, string>(), newPlaces: Place[] = [];
  const territories = shapes.map((shape): Territory => {
    const id = shape.id, item = items.get(qid.get(id)!)!;
    const label = item.labels.en ?? item.labels.mul ?? id;
    const name = SUB_NAMES[id] ?? label.replace(STRIP[country] ?? /$^/, '');
    const ne = props.get(id)?.length === 1 ? props.get(id)![0] : {};
    const others = [item.labels.de, ...langs.map((l) => item.labels[l]), item.labels.mul];
    const stripped = others.map((o) => o?.replace(STRIP_DE, '').replace(/^(del?|d') ?/, ''));
    const biggest = shape.polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));

    const geomArea = shapeArea(shape);
    // Sources differ on whether waters count. The stated figure closest to the drawn outline is the one that fits the map.
    const off = (a: number) => Math.abs(Math.log(a / geomArea));
    let areaKm2 = SUB_AREA[id] ?? [...item.areas].sort((a, b) => off(a) - off(b))[0] ?? 0;
    if (!SUB_AREA[id] && (!areaKm2 || off(areaKm2) > (GEOMETRY_IS_COARSE.has(country) ? 2 : 0.25))) {
      log(`area ${id} ${name}: stated ${Math.round(areaKm2)}, using outline ${Math.round(geomArea)}`);
      areaKm2 = geomArea;
    }
    areaKm2 = round(areaKm2, areaKm2 < 1000 ? 1 : 0);

    const stats: Territory['stats'] = { area: { value: areaKm2 } };
    const nuts = nutsPopulation(euro, NUTS[id] ?? nutsOf.get(qid.get(id)!) ?? []);
    const wd = id in SUB_POPULATION ? SUB_POPULATION[id] : item.population;
    if (nuts && wd && !NUTS[id] && Math.abs(Math.log(nuts.value / wd.value)) > 0.25) log(`population ${id} ${name}: Eurostat ${nuts.value}, Wikidata ${wd.value} (${wd.year})`);
    const pop = nuts ?? wd;
    if (pop) {
      stats.population = pop;
      stats.density = { value: round(pop.value / areaKm2, 2), ...(pop.year ? { year: pop.year } : {}) };
      if (!pop.year || pop.year < 2010) log(`old population ${id} ${name}: ${pop.value} (${pop.year})`);
    } else log(`no population ${id} ${name}`);
    if (item.flag) flags.set(id, item.flag);

    // Capital: Wikidata first, GeoNames' "seat of a first-order division" as the check.
    const wanted = SUB_CAPITALS[id];
    const inside = places.filter((p) => p.sub === id);
    const seats = inside.filter((p) => p.code === 'PPLC' || p.code === 'PPLA').sort((a, b) => b.pop - a.pop);
    if (wanted !== null) {
      let cap: Place | undefined;
      if (wanted) cap = inside.find((p) => p.id === wanted || p.name === wanted || p.ascii === wanted);
      else for (const q of item.capitals) {
        const c = capItems.get(q);
        if (!c) continue;
        const names = Object.values(c.labels).map(key);
        cap = places.find((p) => p.id === (SAME_CITY[c.geonames ?? ''] ?? c.geonames) && p.code !== 'PPLX')
          ?? places.filter((p) => p.country === country && c.at && distanceKm(p.at, c.at) < 25 && p.code !== 'PPLX' && (names.includes(key(p.name)) || names.includes(key(p.ascii)))).sort((a, b) => b.pop - a.pop)[0];
        if (!cap && c.at && c.geonames && !seats.length) {
          cap = { id: c.geonames, name: c.labels.en ?? c.labels.mul ?? q, ascii: '', at: c.at, code: 'PPLA', country, pop: c.pop ?? 0, sub: id };
          newPlaces.push(cap);
          log(`capital added from Wikidata: ${id} ${cap.name}`);
        }
        if (cap) break;
      }
      if (cap && seats.length && !seats.includes(cap)) log(`capital check ${id} ${name}: Wikidata ${cap.name}, GeoNames ${seats.map((s) => s.name)}`);
      if (!cap) { cap = seats[0]; log(`capital fallback ${id} ${name}: ${item.capitals.map((q) => capItems.get(q)?.labels.en)} -> ${cap?.name}`); }
      if (cap) capitals.set(id, cap.id);
    }
    return {
      id, kind: 'subdivision', parent: country, name,
      aliases: aliasList(name, [...(SUB_ALIASES[id] ?? []), label, ...stripped, ...others, ne.name, ne.name_de])  .filter((a) => !/^[A-Z]{2}\d+$/.test(a) && !NOT_ALIASES[id]?.includes(a)).slice(0, 12),
      tier: 1, regions: [country], center: innerPoint(biggest), bbox: mainBox(shape), areaKm2,
      ...(capitals.has(id) ? { capitalId: capitals.get(id)! } : {}),
      neighbors: shared.filter((p) => p.includes(id)).map(([a, b]) => (a === id ? b : a)).sort(), stats,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
  dropAmbiguousAliases(territories);
  return { country, territories, shapes, simplified, flags, capitals, newPlaces };
}
