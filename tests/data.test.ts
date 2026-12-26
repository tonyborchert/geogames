/** Checks the files that ship in public/data. */
// @ts-expect-error jsdom ships no type declarations
import { JSDOM } from 'jsdom';
import { NAME_ON_FLAG } from '../scripts/data/flagconfig';
import fs from 'node:fs';
import path from 'node:path';
import { feature } from 'topojson-client';
import { describe, expect, it } from 'vitest';
import type { BorderPoints, City, LngLat, SubdivisionData, Territory, WorldData } from '../shared/types';
import { svgProblem } from '../scripts/data/flags';
import { distanceKm, inShape, outlineKm, toPolys, type Shape } from '../scripts/data/geo';
import { key } from '../scripts/data/util';

const DIR = path.resolve(import.meta.dirname, '../public/data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const world = read<WorldData>('world.json');
const cities = read<City[]>('cities.json');
const borders = read<BorderPoints>('borders.json');
const byId = new Map(world.countries.map((c) => [c.id, c]));
const cityById = new Map(cities.map((c) => [c.id, c]));
const subCountries = world.regions.filter((r) => r.kind === 'country').map((r) => r.country!);
const subs = new Map(subCountries.map((c) => [c, read<SubdivisionData>(`sub/${c}.json`)]));
const shapesOf = (file: string): Map<string, Shape> => {
  const t = read<any>(file);
  const fc = feature(t, t.objects.territories) as unknown as GeoJSON.FeatureCollection;
  return new Map(fc.features.map((f) => [String(f.id), { id: String(f.id), polys: toPolys(f.geometry) }]));
};
const files: { name: string; list: Territory[]; shapes: Map<string, Shape> }[] = [
  { name: 'world', list: world.countries, shapes: shapesOf('geo/world.topo.json') },
  ...subCountries.map((c) => ({ name: c, list: subs.get(c)!.territories, shapes: shapesOf(`geo/sub-${c}.topo.json`) })),
];
const isPoint = (p: LngLat) => p.length === 2 && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const members = (region: string, tier = 3) => world.countries.filter((c) => c.regions.includes(region) && c.tier <= tier).map((c) => c.id);
const neighbors = (id: string) => byId.get(id)!.neighbors;

describe('world.json', () => {
  it('has the 197 sovereign countries and sensible tiers', () => {
    const count = (t: number) => world.countries.filter((c) => c.tier === t).length;
    expect(count(1) + count(2)).toBe(197);
    expect(count(1)).toBeGreaterThanOrEqual(90);
    expect(count(1)).toBeLessThanOrEqual(115);
    expect(count(3)).toBeGreaterThanOrEqual(35);
    for (const id of ['VAT', 'PSE', 'XKX', 'TWN', 'SSD', 'TUV']) expect(byId.get(id)!.tier, id).toBeLessThan(3);
    for (const id of ['GUF', 'REU', 'GRL', 'PRI', 'ESH', 'HKG', 'MTQ', 'FRO']) expect(byId.get(id)!.tier, id).toBe(3);
  });

  it('offers every planned region, each with members', () => {
    const areas = 'europe north-america central-america caribbean south-america asia east-asia southeast-asia south-asia central-asia middle-east africa north-africa west-africa central-africa east-africa southern-africa oceania pacific-islands'.split(' ');
    const countries = 'DEU USA FRA ESP CAN MEX GBR ITA BRA ARG AUS IND CHN JPN CHE AUT NLD POL TUR RUS ZAF IDN COL SWE NOR KOR'.split(' ');
    expect(world.regions.map((r) => r.id).sort()).toEqual(['world', ...areas, ...countries].sort());
    for (const a of areas) expect(members(a, 2).length, a).toBeGreaterThanOrEqual(6);
    for (const r of world.regions) { expect(isPoint(r.center), r.id).toBe(true); expect(r.zoom).toBeGreaterThan(1); expect(r.zoom).toBeLessThan(8); }
    const known = new Set(world.regions.map((r) => r.id));
    for (const c of world.countries) { expect(c.regions[0]).toBe('world'); for (const r of c.regions) expect(known.has(r), `${c.id} ${r}`).toBe(true); }
    for (const c of world.countries) if (c.id !== 'ATA') expect(c.regions.length, c.id).toBeGreaterThan(1);
  });

  it('puts countries in the right areas', () => {
    expect(members('southeast-asia').sort()).toEqual('BRN IDN KHM LAO MMR MYS PHL SGP THA TLS VNM'.split(' '));
    expect(members('central-america').sort()).toEqual('BLZ CRI GTM HND NIC PAN SLV'.split(' '));
    expect(members('south-america', 2)).toHaveLength(12);
    expect(members('africa', 2)).toHaveLength(54);
    expect(members('caribbean', 2)).toHaveLength(13);
    expect(members('north-america', 2)).toHaveLength(23);
    expect(members('oceania', 2)).toHaveLength(14);
    expect(members('pacific-islands', 2)).toHaveLength(12);
    for (const id of ['SAU', 'IRN', 'ISR', 'PSE', 'TUR', 'EGY']) expect(members('middle-east'), id).toContain(id);
    for (const id of ['PAK', 'AFG', 'SDN', 'GRC']) expect(members('middle-east'), id).not.toContain(id);
    for (const id of ['CUB', 'JAM', 'PRI', 'CUW']) expect(members('caribbean')).toContain(id);
    for (const id of ['AUS', 'NZL', 'GUF', 'MUS']) expect(members('pacific-islands')).not.toContain(id);
  });

  it('gets well-known neighbours right', () => {
    expect(neighbors('DEU')).toEqual('AUT BEL CHE CZE DNK FRA LUX NLD POL'.split(' '));
    expect(neighbors('FRA')).toEqual('AND BEL CHE DEU ESP ITA LUX MCO'.split(' '));
    expect(neighbors('BRA')).toContain('GUF');
    expect(neighbors('CHN')).toEqual('AFG BTN HKG IND KAZ KGZ LAO MAC MMR MNG NPL PAK PRK RUS TJK VNM'.split(' '));
    expect(neighbors('PRK')).toEqual(['CHN', 'KOR', 'RUS']);
    expect(neighbors('ISR')).toEqual(['EGY', 'JOR', 'LBN', 'PSE', 'SYR']);
    expect(neighbors('BWA')).toContain('ZMB');
    expect(neighbors('MAR')).not.toContain('MRT');
    for (const id of ['JPN', 'ISL', 'AUS', 'CUB', 'CYP', 'LKA', 'PRI', 'REU']) expect(neighbors(id), id).toEqual([]);
  });

  it('accepts German, short and local names', () => {
    const has = (id: string, ...names: string[]) => { const t = byId.get(id)!; const k = [t.name, ...t.aliases].map(key); for (const n of names) expect(k, `${id} ${n}`).toContain(key(n)); };
    has('DEU', 'Deutschland'); has('USA', 'USA', 'Vereinigte Staaten', 'America'); has('GBR', 'UK', 'Großbritannien'); has('CZE', 'Tschechien', 'Czech Republic'); has('CIV', "Côte d'Ivoire", 'Elfenbeinküste');
    has('COD', 'Democratic Republic of the Congo', 'DR Kongo'); has('MMR', 'Burma'); has('NLD', 'Holland', 'Niederlande'); has('SWZ', 'Swaziland'); has('CHE', 'Schweiz', 'Suisse'); has('TUR', 'Türkiye', 'Türkei'); has('ESP', 'España');
  });

  it('defines stats that cover the countries, with years', () => {
    const sovereign = world.countries.filter((c) => c.tier < 3);
    for (const d of world.statDefs) {
      const have = sovereign.filter((c) => c.stats[d.id]);
      expect(have.length / sovereign.length, d.id).toBeGreaterThanOrEqual(0.8);
      if (d.id !== 'area') for (const c of have) expect(c.stats[d.id]!.year, `${c.id} ${d.id}`).toBeGreaterThanOrEqual(2014);
    }
    const v = (id: string, s: 'population' | 'area' | 'gdp' | 'lifeExpectancy') => byId.get(id)!.stats[s]!.value;
    expect(v('DEU', 'population')).toBeGreaterThan(80e6); expect(v('DEU', 'population')).toBeLessThan(88e6);
    expect(v('RUS', 'area')).toBeGreaterThan(17e6); expect(v('USA', 'gdp')).toBeGreaterThan(25e12); expect(v('JPN', 'lifeExpectancy')).toBeGreaterThan(80);
    expect(byId.get('TWN')!.stats.population!.value).toBeGreaterThan(22e6);
    expect(byId.get('VAT')!.stats.population!.value).toBeLessThan(2000);
    for (const c of world.countries) for (const s of ['urban', 'internet', 'forest'] as const) { const x = c.stats[s]?.value; if (x !== undefined) { expect(x, `${c.id} ${s}`).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(100); } }
  });
});

describe('subdivisions', () => {
  it('has the right number per country', () => {
    const want: Record<string, number> = { DEU: 16, USA: 51, FRA: 18, ESP: 19, CAN: 13, MEX: 32, GBR: 12, ITA: 20, BRA: 27, ARG: 24, AUS: 8, IND: 36, CHN: 31, JPN: 47, CHE: 26, AUT: 9, NLD: 12, POL: 16, TUR: 81, RUS: 83, ZAF: 9, IDN: 38, COL: 33, SWE: 21, NOR: 15, KOR: 16 };
    expect(Object.fromEntries([...subs].map(([c, s]) => [c, s.territories.length]))).toEqual(want);
  });

  it('knows names, capitals and neighbours', () => {
    const t = (c: string, id: string) => subs.get(c)!.territories.find((x) => x.id === id)!;
    const cap = (c: string, id: string) => cityById.get(t(c, id).capitalId!)!.name;
    expect(t('DEU', 'DE-BY').name).toBe('Bavaria');
    expect(t('DEU', 'DE-BY').aliases).toContain('Bayern');
    expect(t('DEU', 'DE-BY').neighbors).toEqual(['DE-BW', 'DE-HE', 'DE-SN', 'DE-TH']);
    expect(t('USA', 'US-HI').neighbors).toEqual([]);
    expect(t('USA', 'US-TN').neighbors).toHaveLength(8);
    expect(t('USA', 'US-DC').neighbors).toEqual(['US-MD', 'US-VA']);
    const caps: [string, string, string][] = [['DEU', 'DE-HE', 'Wiesbaden'], ['DEU', 'DE-NW', 'Düsseldorf'], ['USA', 'US-CA', 'Sacramento'], ['USA', 'US-NY', 'Albany'], ['CAN', 'CA-BC', 'Victoria'], ['AUS', 'AU-NSW', 'Sydney'], ['BRA', 'BR-SP', 'São Paulo'],
      ['AUT', 'AT-1', 'Eisenstadt'], ['CHE', 'CH-UR', 'Altdorf'], ['ITA', 'IT-52', 'Florence'], ['ESP', 'ES-AN', 'Seville'], ['FRA', 'FR-GES', 'Strasbourg'], ['IND', 'IN-KA', 'Bengaluru'], ['GBR', 'GB-SCT', 'Edinburgh'], ['RUS', 'RU-TA', 'Kazan'], ['MEX', 'MX-JAL', 'Guadalajara'], ['TUR', 'TR-31', 'Antakya']];
    for (const [c, id, name] of caps) expect(cap(c, id), id).toBe(name);
  });

  it('has a capital, population and area nearly everywhere', () => {
    for (const [c, s] of subs) {
      expect(s.country).toBe(c);
      for (const t of s.territories) {
        expect(t.kind).toBe('subdivision'); expect(t.parent).toBe(c); expect(t.regions).toEqual([c]);
        expect(t.stats.area!.value, t.id).toBeGreaterThan(0);
        if (!/^GB-UK[^I]|^KR-50$/.test(t.id)) expect(t.capitalId, `${t.id} ${t.name}`).toBeTruthy();
        if (!['ID-PS', 'ID-PT', 'ID-PA', 'ID-PB', 'ID-PE'].includes(t.id)) expect(t.stats.population?.value, `${t.id} ${t.name}`).toBeGreaterThan(5000);
        expect(/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(t.id), t.id).toBe(true);
        expect(/^Q\d+$/.test(t.name), t.id).toBe(false);
      }
    }
  });
});

describe.each(files.map((f) => [f.name, f] as const))('territories: %s', (_name, { list, shapes }) => {
  it('matches its topojson one to one', () => {
    expect([...shapes.keys()].sort()).toEqual(list.map((t) => t.id).sort());
    expect(new Set(list.map((t) => t.id)).size).toBe(list.length);
    for (const s of shapes.values()) {
      expect(s.polys.length, s.id).toBeGreaterThan(0);
      for (const p of s.polys) for (const r of p) {
        expect(r.length, s.id).toBeGreaterThanOrEqual(4);
        // A jump across the map means a polygon was torn at the antimeridian. Antarctica's bottom edge is the one long straight line.
        if (s.id !== 'ATA') for (let i = 1; i < r.length; i++) expect(Math.abs(r[i]![0] - r[i - 1]![0]) < 60, s.id).toBe(true);
      }
    }
  });
  it('has valid fields and a centre inside the shape', () => {
    const names = new Map<string, string>();
    for (const t of list) {
      expect(isPoint(t.center), t.id).toBe(true);
      const s = shapes.get(t.id)!;
      // Small places are off on the coarse map; data-detail.test.ts checks them against the fine one.
      if (t.areaKm2 >= 3000) expect(inShape(t.center, s) || outlineKm(t.center, s) < 1, `${t.id} centre`).toBe(true);
      const [w, so, e, n] = t.bbox;
      expect(n, t.id).toBeGreaterThan(so);
      const within = w <= e ? t.center[0] >= w && t.center[0] <= e : t.center[0] >= w || t.center[0] <= e;
      expect(within && t.center[1] >= so && t.center[1] <= n, `${t.id} box`).toBe(true);
      expect(t.areaKm2, t.id).toBeGreaterThan(0);
      for (const n2 of [t.name, ...t.aliases]) {
        expect(n2.trim(), t.id).not.toBe('');
        const k = key(n2);
        expect(names.get(k) ?? t.id, `"${n2}" is claimed twice`).toBe(t.id);
        names.set(k, t.id);
      }
    }
  });
  it('has symmetric neighbours', () => {
    const m = new Map(list.map((t) => [t.id, t]));
    for (const t of list) for (const n of t.neighbors) { expect(n).not.toBe(t.id); expect(m.get(n)?.neighbors, `${t.id} ${n}`).toContain(t.id); }
  });
});

describe('borders.json', () => {
  it('has exactly the neighbour pairs, with 1 to 40 points on the border', () => {
    const pairs = new Set(world.countries.flatMap((c) => c.neighbors.map((n) => [c.id, n].sort().join('|'))));
    expect(Object.keys(borders).sort()).toEqual([...pairs].sort());
    const { shapes } = files[0]!;
    for (const [k, pts] of Object.entries(borders)) {
      expect(pts.length, k).toBeGreaterThanOrEqual(1);
      expect(pts.length, k).toBeLessThanOrEqual(40);
      for (const p of pts) expect(isPoint(p), k).toBe(true);
      for (const id of k.split('|')) expect(outlineKm(pts[pts.length >> 1]!, shapes.get(id)!), `${k} ${id}`).toBeLessThan(8);
    }
  });
});

describe('cities.json', () => {
  it('is sorted, sized and well formed', () => {
    expect(cities.length).toBeGreaterThan(20_000); expect(cities.length).toBeLessThan(30_000);
    expect(new Set(cities.map((c) => c.id)).size).toBe(cities.length);
    for (let i = 1; i < cities.length; i++) expect(cities[i]!.pop).toBeLessThanOrEqual(cities[i - 1]!.pop);
    for (const c of cities) { if (!isPoint(c.at) || !c.name || !byId.has(c.country) || c.pop < 0) throw new Error(JSON.stringify(c)); }
  });

  it('knows every capital, inside or next to its territory', () => {
    for (const { list, shapes } of files) for (const t of list) {
      if (!t.capitalId) { expect(['ATA', 'TKL', 'KR-50'].includes(t.id) || t.id.startsWith('GB-UK'), t.id).toBe(true); continue; }
      const c = cityById.get(t.capitalId);
      expect(c, t.id).toBeTruthy();
      expect(c!.capitalOf, t.id).toContain(t.id);
      const s = shapes.get(t.id)!;
      // Some seats lie outside: Chandigarh for Punjab and Haryana, for example.
      expect(inShape(c!.at, s) || outlineKm(c!.at, s) < 12, `${c!.name} in ${t.name}`).toBe(true);
    }
    for (const c of cities) for (const id of c.capitalOf) {
      const t = byId.get(id) ?? [...subs.values()].flatMap((s) => s.territories).find((x) => x.id === id);
      expect(t?.capitalId, `${c.name} ${id}`).toBe(c.id);
    }
    const cap = (id: string) => cityById.get(byId.get(id)!.capitalId!)!.name;
    expect([cap('ZAF'), cap('NLD'), cap('AUS'), cap('BRA'), cap('KAZ'), cap('CHE'), cap('TZA'), cap('USA')]).toEqual(['Pretoria', 'Amsterdam', 'Canberra', 'Brasília', 'Astana', 'Bern', 'Dodoma', 'Washington, D.C.']);
  });

  it('assigns subdivisions consistently', () => {
    let missing = 0, total = 0;
    for (const c of cities) {
      const s = subs.get(c.country);
      if (!s) { expect(c.sub, c.name).toBeUndefined(); continue; }
      total++;
      if (!c.sub) { missing++; continue; }
      expect(s.territories.some((t) => t.id === c.sub), `${c.name} ${c.sub}`).toBe(true);
    }
    expect(missing / total).toBeLessThan(0.002);
    const sub = (name: string, country: string) => cities.find((c) => c.name === name && c.country === country)?.sub;
    // Close to a border: right only with the finer outlines of build-detail.ts.
    expect([sub('St. Louis', 'USA'), sub('Holzminden', 'DEU'), sub('Zelenograd', 'RUS'), sub('Uxbridge', 'GBR'), sub('Honda', 'COL')]).toEqual(['US-MO', 'DE-NI', 'RU-MOW', 'GB-UKI', 'CO-TOL']);
    expect(cities.filter((c) => c.name === 'Fort-de-France')).toHaveLength(1);
    expect([sub('Cologne', 'DEU'), sub('Chicago', 'USA'), sub('Lyon', 'FRA'), sub('Barcelona', 'ESP'), sub('Moscow', 'RUS'), sub('Naples', 'ITA')]).toEqual(['DE-NW', 'US-IL', 'FR-ARA', 'ES-CT', 'RU-MOW', 'IT-72']);
  });

  it('knows big cities by their German names and leaves out city districts', () => {
    const find = (name: string, country: string) => cities.find((c) => c.name === name && c.country === country)!;
    for (const [n, c, de] of [['Milan', 'ITA', 'Mailand'], ['Copenhagen', 'DNK', 'Kopenhagen'], ['Warsaw', 'POL', 'Warschau'], ['Munich', 'DEU', 'München'], ['Prague', 'CZE', 'Prag'], ['Kyiv', 'UKR', 'Kiew'], ['Venice', 'ITA', 'Venedig'], ['Cape Town', 'ZAF', 'Kapstadt']] as const)
      expect(find(n, c)?.aliases, n).toContain(de);
    for (const [n, c] of [['Brooklyn', 'USA'], ['Pudong', 'CHN'], ['Iztapalapa', 'MEX'], ['Wandsbek', 'DEU']] as const) expect(find(n, c), n).toBeUndefined();
    expect(distanceKm(find('Berlin', 'DEU').at, [13.405, 52.52])).toBeLessThan(10);
  });
});

describe('city quality', () => {
  it('has no administrative units, notes or umlaut debris among the names', () => {
    const bad = cities.filter((c) => /https?:|DUPLICATE|\/ .*\/ /.test(c.name) || (!['USA', 'CAN', 'PRK'].includes(c.country) && / (Province|District|County|Municipality|Department|Region)$/.test(c.name)));
    expect(bad.map((c) => c.name)).toEqual([]);
    const names = new Set(cities.map((c) => `${c.country}:${c.name}`));
    for (const n of ['TUR:Bingöl', 'TUR:Tokat', 'DEU:Lörrach', 'DEU:Itzehoe', 'DEU:Moers']) expect(names, n).toContain(n);
  });
  it('leaves out districts and places with a district\'s population', () => {
    const names = new Set(cities.map((c) => `${c.country}:${c.name}`));
    for (const n of ['USA:Meads', 'AGO:Hoji ya Henda', 'RUS:Port-Vladimir', 'FRA:Marseille 13', 'IND:Bilimora']) expect(names, n).not.toContain(n);
  });
});

/** Countries whose subdivisions all have a usable flag (or one that shows their name, NAME_ON_FLAG). The pending ones are still being fetched from Wikimedia Commons. */
const COMPLETE_FLAGS = ['ARG', 'AUS', 'AUT', 'BRA', 'CAN', 'CHE', 'COL', 'DEU', 'ESP', 'IDN', 'ITA', 'JPN', 'KOR', 'MEX', 'NLD', 'NOR', 'POL', 'RUS', 'SWE', 'USA'];
/** Hiroshima: no file with a stated licence. Jeonnam-Gwangju, merged in July 2026: Wikidata knows no flag yet. */
const NO_USABLE_FLAG = new Set(['JP-34', 'KR-46']);

describe('flags', () => {
  const all = files.flatMap((f) => f.list);
  it('exist, are images, and hold nothing active or external', () => {
    const used = new Set<string>();
    for (const t of all) {
      if (!t.flag) continue;
      expect(t.flag).toMatch(new RegExp(`^flags/${t.id}\\.(svg|png)$`));
      used.add(t.flag);
      const b = fs.readFileSync(path.join(DIR, t.flag));
      if (t.flag.endsWith('.svg')) expect(svgProblem(b.toString('utf8')), t.id).toBeNull();
      else expect(b.readUInt32BE(0), t.id).toBe(0x89504e47);
      expect(b.length, t.id).toBeLessThan(700_000);
    }
    const onDisk = fs.readdirSync(path.join(DIR, 'flags')).filter((f) => f !== 'credits.json').map((f) => `flags/${f}`);
    expect(onDisk.sort()).toEqual([...used].sort());
  });
  it('cover every sovereign country and the countries listed as complete', () => {
    for (const c of world.countries) if (c.tier < 3) expect(c.flag, c.id).toBeTruthy();
    const missing = (c: string) => subs.get(c)!.territories.filter((t) => !t.flag && !NAME_ON_FLAG.has(t.id) && !NO_USABLE_FLAG.has(t.id)).map((t) => t.id);
    for (const c of COMPLETE_FLAGS) expect(missing(c), c).toEqual([]);
  });
  it('never show the name they ask for', () => {
    expect(all.filter((t) => t.flag && NAME_ON_FLAG.has(t.id)).map((t) => t.id)).toEqual([]);
  });
  it('credits every subdivision flag with a licence', () => {
    const credits = read<Record<string, { file: string; licence: string }>>('flags/credits.json');
    const flagged = [...subs.values()].flatMap((s) => s.territories).filter((t) => t.flag).map((t) => t.id);
    expect(flagged.filter((id) => !credits[id]?.licence)).toEqual([]);
  });
  it('are well-formed SVG', () => {
    const { window } = new JSDOM('');
    const parser = new window.DOMParser();
    const broken = all.filter((t) => t.flag?.endsWith('.svg') && parser.parseFromString(fs.readFileSync(path.join(DIR, t.flag), 'utf8'), 'image/svg+xml').querySelector('parsererror'));
    expect(broken.map((t) => t.id)).toEqual([]);
  });
  it('refuses unsafe SVG', () => {
    const wrap = (s: string) => `<svg xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
    for (const bad of ['<script>1</script>', '<g onload="x()"/>', '<foreignObject/>', '<image href="data:image/png;base64,AA"/>', '<use href="https://x.test/a.svg#a"/>', '<a xlink:href="//x.test">a</a>', '<style>@import "x"</style>', '<rect fill="url(https://x.test/#a)"/>', '<svg:script/>'])
      expect(svgProblem(wrap(bad)), bad).not.toBeNull();
    expect(svgProblem(wrap('<defs><path id="a" d="M0 0"/></defs><use href="#a" fill="url(#g)"/>'))).toBeNull();
  });
});
