/** Countries and territories: shapes, neighbours, names, stats. */
import type { BorderPoints, StatId, Territory } from '../../shared/types';
import { AREA, CRIMEA_POINT, DROP_ADM0, EXTRA_ALIASES, EXTRA_BORDERS, NAMES, REGION_MEMBERS, SOVEREIGN_EXTRA, TIER1, TIER3, UNIT_TO_ID, WB_INDICATORS } from './config';
import { buildTopology, innerPoint, inPoly, mainBox, polyArea, run, sampleBorder, shapeArea, sharedBorders, toPolys, type Shape, type Topo } from './geo';
import { loadItems, sparql } from './wikidata';
import { aliasList, downloadJson, key, round } from './util';

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
export const naturalEarth = (name: string) => downloadJson(`${name}.geojson`, `${NE}${name}.geojson`);
export const loadMledoze = () => downloadJson<any[]>('countries.json', 'https://raw.githubusercontent.com/mledoze/countries/master/countries.json');

/** Territory id of a Natural Earth map unit; null when it is left out. */
export const unitId = (p: any): string | null => (DROP_ADM0.has(p.ADM0_A3) ? null : p.GU_A3 in UNIT_TO_ID ? UNIT_TO_ID[p.GU_A3]! : p.ADM0_A3 in UNIT_TO_ID ? UNIT_TO_ID[p.ADM0_A3]! : p.ADM0_A3);

export interface CountryBuild { territories: Territory[]; borders: BorderPoints; shapes: Map<string, Shape>; simplified: Topo; iso2: Map<string, string> }

async function worldBank(): Promise<Map<string, Territory['stats']>> {
  const out = new Map<string, Territory['stats']>();
  await Promise.all(Object.entries(WB_INDICATORS).map(async ([stat, code]) => {
    const [, rows] = await downloadJson<[unknown, any[]]>(`wb/${code}.json`, `https://api.worldbank.org/v2/country/all/indicator/${code}?format=json&per_page=400&mrnev=1`);
    for (const r of rows) {
      // Older figures would be misleading next to current ones.
      if (typeof r.value !== 'number' || Number(r.date) < 2014) continue;
      const id = r.countryiso3code === 'XKX' || r.countryiso3code === 'KSV' ? 'XKX' : r.countryiso3code;
      const s = out.get(id) ?? out.set(id, {}).get(id)!;
      s[stat as StatId] = { value: round(r.value, 3), year: Number(r.date) };
    }
  }));
  return out;
}

export async function buildCountries(): Promise<CountryBuild> {
  const [units, disputed, mledoze, wb] = await Promise.all([naturalEarth('ne_10m_admin_0_map_units'), naturalEarth('ne_10m_admin_0_disputed_areas'), loadMledoze(), worldBank()]);

  // Natural Earth draws these with the state in control; they are counted here to where the UN counts them.
  const area = (name: string, holder: string) => {
    const f = disputed.features.filter((d: any) => d.properties.BRK_NAME === name && d.properties.ADM0_A3 === holder);
    if (f.length !== 1) throw new Error(`Disputed area not found: ${name}`);
    return f[0];
  };
  const moves: Record<string, { to: string; area: any }> = { ISR: { to: 'SYR', area: area('Golan Heights', 'ISR') }, MAR: { to: 'ESH', area: area('W. Sahara', 'MAR') } };

  const features: { id: string; geometry: any }[] = [];
  const german = new Map<string, string[]>();
  for (const f of units.features) {
    const p = f.properties;
    const id = unitId(p);
    if (!id) continue;
    if (p.TYPE !== 'Overlay' && (p.GU_A3 === id || p.ADM0_A3 === id)) german.set(id, [...(german.get(id) ?? []), ...(p.TYPE === 'Geo unit' && p.GU_A3 !== id ? [] : [p.NAME_DE, p.NAME_EN])]);
    if (id === 'RUS') {
      const polys = toPolys(f.geometry);
      const crimea = polys.filter((q) => inPoly(CRIMEA_POINT, q));
      if (!crimea.length) throw new Error('Crimea is no longer a separate polygon of Russia');
      features.push({ id: 'UKR', geometry: { type: 'MultiPolygon', coordinates: crimea } }, { id, geometry: { type: 'MultiPolygon', coordinates: polys.filter((q) => !crimea.includes(q)) } });
    } else if (moves[id]) {
      const cut = await run('-i whole.json snap -erase part.json -o out.json format=geojson geojson-type=FeatureCollection', { 'whole.json': f, 'part.json': moves[id].area });
      features.push({ id, geometry: JSON.parse(String(cut['out.json'])).features[0].geometry }, { id: moves[id].to, geometry: moves[id].area.geometry });
    } else features.push({ id, geometry: f.geometry });
  }

  const { topo, shapes: list, simplified } = await buildTopology(features, { interval: 'Math.max(30, Math.min(2000, sz / 130))', minIslandKm2: 0.3, quantization: 1e6 });
  const shapes = new Map(list.map((s) => [s.id, s]));
  const known = new Map(mledoze.map((c) => [c.cca3 === 'UNK' ? 'XKX' : c.cca3, c]));
  const sovereign = new Set([...mledoze.filter((c) => c.unMember).map((c) => c.cca3), ...SOVEREIGN_EXTRA]);
  const wanted = [...sovereign, ...TIER3];
  for (const id of wanted) if (!shapes.has(id)) throw new Error(`No shape for ${id}`);
  for (const id of shapes.keys()) if (!wanted.includes(id)) throw new Error(`Shape without a territory: ${id}`);

  const shared = sharedBorders(topo);
  for (const [k, p] of Object.entries(EXTRA_BORDERS)) if (!shared.has(k)) shared.set(k, [[p, p]]);
  const borders: BorderPoints = {};
  for (const k of [...shared.keys()].sort()) borders[k] = sampleBorder(shared.get(k)!);

  // The World Bank has no figures for Taiwan, the Vatican and most dependent territories.
  const noPop = wanted.filter((id) => !wb.get(id)?.population && id !== 'ATA');
  const codes = await sparql('iso-alpha3', `SELECT ?i ?c WHERE { VALUES ?c { ${noPop.map((x) => `"${x}"`).join(' ')} } ?i wdt:P298 ?c }`);
  const { items } = await loadItems('world', [...new Set(codes.map((c) => c.i!))], []);
  for (const c of codes) {
    const p = items.get(c.i!)?.population;
    if (p?.year && p.year >= 2000) (wb.get(c.c!) ?? wb.set(c.c!, {}).get(c.c!)!).population = p;
  }

  const territories = wanted.map((id): Territory => {
    const c = known.get(id)!;
    const shape = shapes.get(id)!;
    const biggest = shape.polys.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a));
    const areaKm2 = AREA[id] ?? (c.area > 0 ? c.area : Math.round(shapeArea(shape)));
    const drawn = shapeArea(shape);
    if (Math.abs(Math.log(areaKm2 / drawn)) > 0.12) console.log(`  area ${id}: stated ${areaKm2}, outline ${Math.round(drawn)}`);
    const stats: Territory['stats'] = { ...wb.get(id), area: { value: areaKm2 } };
    if (id === 'ATA') delete stats.population;
    if (stats.population) stats.density = { value: round(stats.population.value / areaKm2, 2), year: stats.population.year };
    const name = NAMES[id] ?? c.name.common;
    const native = Object.entries<any>(c.name.native ?? {}).flatMap(([, n]) => [n.common]);
    const de = c.translations.deu;
    return {
      id, kind: 'country', name,
      aliases: aliasList(name, [...(EXTRA_ALIASES[id] ?? []), c.name.common, de?.common, ...(german.get(id) ?? []), ...native, c.name.official, de?.official,
        ...c.altSpellings.filter((s: string) => !/^\p{Lu}{1,3}$/u.test(s))]),
      tier: TIER1.includes(id) ? 1 : sovereign.has(id) ? 2 : 3,
      regions: ['world', ...Object.keys(REGION_MEMBERS).filter((r) => REGION_MEMBERS[r]!.includes(id))],
      center: innerPoint(biggest), bbox: mainBox(shape), areaKm2,
      neighbors: Object.keys(borders).filter((k) => k.includes(id)).map((k) => k.replace(id, '').replace('|', '')).sort(),
      stats,
    };
  });
  for (const id of TIER1) if (!sovereign.has(id)) throw new Error(`Tier 1 id ${id} is not sovereign`);
  dropAmbiguousAliases(territories);

  // Report differences with mledoze's border list so they can be judged by a person.
  for (const t of territories) {
    const m = (known.get(t.id)!.borders as string[]).map((x) => (x === 'UNK' ? 'XKX' : x));
    const extra = t.neighbors.filter((x) => !m.includes(x)), missing = m.filter((x) => !t.neighbors.includes(x));
    if (extra.length || missing.length) console.log(`  borders ${t.id}: only here [${extra}] only mledoze [${missing}]`);
  }
  return { territories, borders, shapes, simplified, iso2: new Map(mledoze.map((c) => [c.cca2, c.cca3 === 'UNK' ? 'XKX' : c.cca3])) };
}

/** An alias may not be another territory's name, nor shared by two territories. */
export function dropAmbiguousAliases(list: Territory[]): void {
  const names = new Map(list.map((t) => [key(t.name), t.id]));
  const count = new Map<string, number>();
  for (const t of list) for (const a of t.aliases) count.set(key(a), (count.get(key(a)) ?? 0) + 1);
  for (const t of list) t.aliases = t.aliases.filter((a) => {
    const ok = !(names.has(key(a)) && names.get(key(a)) !== t.id) && count.get(key(a)) === 1;
    if (!ok) console.log(`  ambiguous alias dropped: ${t.id} "${a}"`);
    return ok;
  });
}
