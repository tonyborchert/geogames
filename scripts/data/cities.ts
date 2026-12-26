/** Cities from GeoNames. */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import type { City, LngLat, Territory } from '../../shared/types';
import { CAPITAL_OVERRIDES, CITY_ALIASES, CITY_FIX, CITY_NAMES, CITY_POP, KEEP_SUBURBS, NOT_CITIES, SAME_CITY, SUB_COUNTRIES } from './config';
import { distanceKm, inShape, outlineKm, type Shape } from './geo';
import { aliasList, CACHE, download, key, readJson, round, unzip } from './util';

const DUMP = 'https://download.geonames.org/export/dump/';
export interface Place { id: string; name: string; ascii: string; at: LngLat; code: string; country: string; pop: number; sub?: string }

export async function loadPlaces(iso2: Map<string, string>): Promise<Place[]> {
  const file = unzip(await download('cities15000.zip', DUMP + 'cities15000.zip'), 'cities15000.txt');
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
    const c = l.split('\t');
    const f = (i: number) => c[i] ?? '';
    return { id: f(0), name: f(1), ascii: f(2), at: [round(+f(5), 4), round(+f(4), 4)] as LngLat, code: f(7), country: iso2.get(f(8)) ?? f(8), pop: +f(14), ...CITY_FIX[f(0)] };
  }).filter((p) => !(p.id in SAME_CITY));
}

interface AltName { lang: string; name: string; preferred: boolean; short: boolean }
/** Names in English, German and the country's own languages. The 200 MB source is reduced once and cached. */
export async function loadAltNames(places: Place[]): Promise<Map<string, AltName[]>> {
  const cached = path.join(CACHE, 'altnames-reduced.json');
  if (!fs.existsSync(cached)) {
    const zip = await download('alternateNamesV2.zip', DUMP + 'alternateNamesV2.zip');
    const info = fs.readFileSync(await download('countryInfo.txt', DUMP + 'countryInfo.txt'), 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
    const langs = new Map(info.map((c) => [c[1]!, new Set(['en', 'de', ...(c[15] ?? '').split(',').slice(0, 3).map((x) => x.split('-')[0]!)])]));
    const country = new Map(places.map((p) => [p.id, p.country]));
    const out: Record<string, AltName[]> = {};
    const p = spawn('unzip', ['-p', zip, 'alternateNamesV2.txt'], { stdio: ['ignore', 'pipe', 'inherit'] });
    for await (const line of readline.createInterface({ input: p.stdout })) {
      const [, id = '', lang, name = '', preferred, short, colloquial, historic] = line.split('\t');
      const at = country.get(id);
      if (!at || colloquial === '1' || historic === '1' || !lang || !(langs.get(at) ?? new Set(['en', 'de'])).has(lang)) continue;
      (out[id] ??= []).push({ lang, name, preferred: preferred === '1', short: short === '1' });
    }
    fs.writeFileSync(cached, JSON.stringify(out));
  }
  return new Map(Object.entries(readJson<Record<string, AltName[]>>(cached)));
}

/** Fills Place.sub by point in polygon, taking the nearest shape within 30 km for places the coastline cuts off. */
export function assignSubs(places: Place[], subs: Map<string, Shape[]>): void {
  for (const p of places) {
    const shapes = subs.get(p.country);
    if (!shapes) continue;
    p.sub = shapes.find((s) => inShape(p.at, s))?.id;
    if (p.sub) continue;
    const near = shapes.map((s) => ({ id: s.id, d: outlineKm(p.at, s) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 30) p.sub = near.id;
  }
}

const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLR', 'STLMT']);
/** Spelling without umlauts: "Bingoel" and "Bingol" are both Bingöl. */
const plain = (s: string) => key(s).replace(/([aou])e/g, '$1');
/** Entries that are notes or groups of neighbourhoods rather than towns. */
const JUNK = /DUPLICATE|https?:/;
const latin = (s: string) => /^[\p{Script=Latin}\p{M}\p{N}\p{P}\s’ʻʼ]+$/u.test(s);

export function buildCities(places: Place[], alt: Map<string, AltName[]>, countries: Territory[], subCapitals: Map<string, string>, minPop: number): City[] {
  const ids = new Set(countries.map((c) => c.id));
  const corrected = new Set<string>();
  for (const p of places) {
    const k = `${p.country}:${p.name}`;
    if (!CITY_POP[k]) continue;
    p.pop = CITY_POP[k];
    corrected.add(k);
  }
  const unused = Object.keys(CITY_POP).filter((k) => !corrected.has(k));
  if (unused.length) console.log(`  population corrections without a city: ${unused.join(', ')}`);
  const capitalOf = new Map<string, string[]>();
  const add = (city: string, t: string) => capitalOf.set(city, [...(capitalOf.get(city) ?? []), t]);
  for (const c of countries) {
    const here = places.filter((p) => p.country === c.id);
    const wanted = CAPITAL_OVERRIDES[c.id];
    const cap = wanted ? here.find((p) => p.name === wanted || p.ascii === wanted) : here.filter((p) => p.code === 'PPLC').sort((a, b) => b.pop - a.pop)[0];
    if (!cap) { console.log(`  no capital: ${c.id} ${c.name}${wanted ? ` (wanted ${wanted})` : ''}`); continue; }
    c.capitalId = cap.id;
    add(cap.id, c.id);
  }
  for (const [sub, city] of subCapitals) add(city, sub);

  const metropoles = places.filter((p) => p.pop >= 1_000_000 && !SKIP.has(p.code) && !NOT_CITIES.has(`${p.country}:${p.name}`));
  // Suburbs and districts of a metropolis: nobody is asked to find them, and they would crowd the list.
  const swallowed = (p: Place) => NOT_CITIES.has(`${p.country}:${p.name}`) || (!KEEP_SUBURBS.has(`${p.country}:${p.name}`) && metropoles.some((m) => m.country === p.country && m.pop > 6 * p.pop && Math.abs(m.at[1] - p.at[1]) < 0.2 && distanceKm(m.at, p.at) < 18));

  const out: City[] = [];
  for (const p of places) {
    const caps = capitalOf.get(p.id) ?? [];
    if (!caps.length && swallowed(p)) continue;
    if (!ids.has(p.country) || (!caps.length && (SKIP.has(p.code) || p.pop < minPop || JUNK.test(p.name) || (p.country === 'USA' && p.name.includes(' / ')) || /^(Marseille|Lyon|Paris) \d\d$/.test(p.name)))) continue;
    const names = alt.get(p.id) ?? [];
    const by = (lang: string) => names.filter((n) => n.lang === lang).sort((a, b) => +b.preferred - +a.preferred || +a.short - +b.short);
    const en = by('en');
    let name = p.name;
    if (en.length && !en.some((n) => plain(n.name) === plain(p.name)) && latin(en[0]!.name)) name = en[0]!.name;
    const umlaut = /[aou]e/.test(name) ? names.find((n) => n.lang !== 'en' && latin(n.name) && /[äöüÄÖÜ]/.test(n.name) && plain(n.name) === plain(name)) : undefined;
    if (umlaut) name = umlaut.name;
    const own = CITY_NAMES[`${p.country}:${p.name}`] ?? CITY_NAMES[`${p.country}:${name}`];
    const extra = CITY_ALIASES[`${p.country}:${p.name}`] ?? CITY_ALIASES[`${p.country}:${name}`] ?? [];
    const full = name;
    if (!caps.length && NOT_CITIES.has(`${p.country}:${name}`)) continue;
    if (own) name = own;
    else if (p.country === 'KOR' || p.country === 'JPN') name = name.replace(/-(si|shi)$/, '');
    else if (['PHL', 'MEX', 'BGD', 'IDN', 'CHN'].includes(p.country) && name !== 'Quezon City' && name !== 'Mexico City') name = name.replace(/ City$/, '');
    else if (p.country === 'RUS' || p.country === 'UKR' || p.country === 'BLR') name = name.replace(/['’ʼ]/g, '');
    // Units named after their main town; in North America these are the names of towns.
    if (!['USA', 'CAN', 'PRK'].includes(p.country)) name = name.replace(/ (Province|District|County|Municipality|Department|Region|Upazila)$/, '');
    if (!own) name = name.replace(/, .*$/, '');
    const small = p.pop < 100_000 && !caps.length;
    const local = names.filter((n) => n.lang !== 'en' && n.lang !== 'de' && latin(n.name)).sort((a, b) => +b.preferred - +a.preferred);
    const aliases = aliasList(name, [...extra, p.name, full, ...by('de').slice(0, 2).map((n) => n.name), ...en.slice(0, small ? 1 : 3).map((n) => n.name), ...local.slice(0, small ? 1 : 2).map((n) => n.name)])
      .filter((a) => latin(a)).slice(0, small ? 2 + extra.length : 7);
    out.push({ id: p.id, name, aliases, at: [round(p.at[0], 3), round(p.at[1], 3)], pop: p.pop, country: p.country, ...(p.sub && SUB_COUNTRIES.includes(p.country) ? { sub: p.sub } : {}), capitalOf: caps });
  }
  out.sort((a, b) => b.pop - a.pop);
  // The same town entered twice, once as a place and once as the seat of its unit.
  const seen = new Map<string, City[]>();
  return out.filter((c) => {
    const k = `${c.country}:${c.sub ?? ''}:${key(c.name)}`;
    const twins = seen.get(k) ?? [];
    seen.set(k, [...twins, c]);
    return c.capitalOf.length > 0 || !twins.some((t) => distanceKm(t.at, c.at) < (t.pop === c.pop ? 60 : 20));
  });
}
