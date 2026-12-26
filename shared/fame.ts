/** How well known things are. Everything here is "obscurity": 0 = everybody knows it … 1 = hardly anybody. It decides what is asked when. */
import type { City, Territory } from './types.ts';
import { FAMOUS_CITIES } from './famous.ts';
import type { Rng } from './rng.ts';
import { distanceKm } from './geo.ts';
import { normalize } from './text.ts';
import { remember, type Ctx } from './games/common.ts';

const log = (x: number | undefined, fallback: number) => Math.log10(Math.max(1, x ?? fallback));
/** Where the figures mislead: about as well known in Europe as that other country, which is not in this list itself. */
const KNOWN_LIKE: Record<string, string> = Object.fromEntries(`HRV GRC|ISL DNK|TWN HUN|PRK HUN|VAT BGR|MCO SRB|LUX SVK|JAM CUB|CYP SRB|MLT SRB|EST SRB|LTU SRB|SVN SRB
LVA JOR|ALB JOR|BIH JOR|LBN JOR|GEO JOR|MNE PAN|MKD PAN|XKX PAN|MDA PAN|ARM PAN|AND PAN|LIE PAN|SMR PAN|MDV PAN|BHS PAN|HTI PAN|RWA PAN|NAM PAN
AGO GHA|COD GHA|TZA GHA|KAZ BOL|BGD VEN|MMR NPL|SDN NPL|GTM PRY|PNG LAO`.split(/[|\n]/).map(s => s.split(' ') as [string, string]));
/** People, land and above all wealth say well enough who is widely known; the tiers were made by hand and count on top. Dependent territories come last. */
const fameOf = (t: Territory, people?: number) => (t.kind === 'country'
  ? 0.6 * log(t.stats.population?.value, 1e4) + 0.5 * log(t.areaKm2, 1) + 1.4 * log(t.stats.gdp?.value, 1e8) - (t.tier === 3 ? 12 : 1.5 * t.tier)
  : log(t.stats.population?.value, people ?? 1e4) + 0.5 * log(t.areaKm2, 1));

/** Ids by rank, 0..1. */
function ranked<T>(list: T[], obscure: (x: T) => number, id: (x: T) => string): Map<string, number> {
  const order = list.map(x => ({ id: id(x), o: obscure(x) })).sort((a, b) => a.o - b.o);
  return new Map(order.map((x, i) => [x.id, i / Math.max(1, order.length - 1)]));
}
const poolRanks = (ctx: Ctx) => remember(ctx, 'fame', () => {
  const people = new Map<string, number>();
  for (const c of ctx.cities) if (c.sub) people.set(c.sub, (people.get(c.sub) ?? 0) + c.pop);
  return ranked(ctx.pool, t => -fameOf(ctx.countries.get(KNOWN_LIKE[t.id] ?? '') ?? t, people.get(t.id)), t => t.id);
});
/** Every country of the world from 0, the best known, to 1, whatever region is played. */
export const countryRanks = (ctx: Ctx) => remember(ctx, 'fame of countries', () => ranked([...ctx.countries.values()], t => -fameOf(ctx.countries.get(KNOWN_LIKE[t.id] ?? '') ?? t), t => t.id));

const FAMOUS = FAMOUS_CITIES.trim().split(/[|\n]/).map(s => ({ country: s.slice(0, 3), name: s.slice(4).trim() }));
/** City id → place in the list. Several towns may share a name; the biggest is meant. */
const famous = (ctx: Ctx) => remember(ctx, 'famous', () => {
  const places = new Map(FAMOUS.map((f, i) => [`${f.country} ${f.name}`, i])), out = new Map<string, number>();
  for (const c of ctx.allCities) {
    const key = `${c.country} ${c.name}`, place = places.get(key);
    if (place !== undefined) { out.set(c.id, place); places.delete(key); }
  }
  return out;
});

/** The list first, in its order. The rest by size and by how well known its country is, a capital slightly ahead. */
export function worldObscurity(ctx: Ctx, c: City): number {
  const place = famous(ctx).get(c.id);
  // Capitals a little later than the list says, or they would be almost half of the first ones.
  if (place !== undefined) return 0.45 * Math.min(1, (place * (c.capitalOf.includes(c.country) ? 1.35 : 1)) / FAMOUS.length);
  // 20 million people: 0, 100,000: 1.
  const small = Math.max(0, Math.min(1, (7.3 - Math.log10(Math.max(1, c.pop))) / 2.3));
  return 0.5 + 0.25 * (countryRanks(ctx).get(c.country) ?? 1) + 0.25 * small - (c.capitalOf.includes(c.country) ? 0.05 : 0);
}
/** On the map of one country its own famous cities come first, the rest by size. */
const homeRanks = (ctx: Ctx) => remember(ctx, 'fame of cities', () => {
  const n = Math.log(ctx.cities.length + 1), order = [...ctx.cities].sort((a, b) => b.pop - a.pop);
  return ranked(order.map((c, i) => {
    const place = famous(ctx).get(c.id), size = Math.log(i + 1) / n;
    return { c, o: place !== undefined ? 0.4 * (place / FAMOUS.length) + 0.2 * size : 0.25 + 0.75 * size - (c.capitalOf.length ? 0.08 : 0) };
  }), x => x.o, x => x.c.id);
});
export const cityObscurity = (ctx: Ctx, c: City): number => (ctx.region.kind === 'country' ? homeRanks(ctx).get(c.id) : undefined) ?? worldObscurity(ctx, c);

/** Two cities of one name nearer than this are one place to the player (Kansas City). */
const SAME_PLACE_KM = 100;
/** Other well-known cities of the region that a player may think of when reading this city's name. */
export function namesakes(ctx: Ctx, c: City): City[] {
  const byName = remember(ctx, 'namesakes', () => {
    const map = new Map<string, City[]>();
    for (const x of ctx.cities) {
      if (x.pop < 1e5 && !famous(ctx).has(x.id)) continue;
      for (const n of new Set([x.name, ...x.aliases].map(normalize))) map.set(n, [...(map.get(n) ?? []), x]);
    }
    return map;
  });
  return (byName.get(normalize(c.name)) ?? []).filter(x => x !== c && distanceKm(x.at, c.at) > SAME_PLACE_KM);
}
/** Whether a name alone says which city is meant: no namesake, or none that comes near this one (London, not Birmingham). */
export const isClear = (ctx: Ctx, c: City): boolean => namesakes(ctx, c).every(x => {
  const place = famous(ctx).get(c.id);
  return place !== undefined && !famous(ctx).has(x.id) && (place < 50 || c.pop >= 10 * x.pop);
});

/** Cities worth asking about, best known first; more of them with each difficulty. */
export const knownCities = (ctx: Ctx, difficulty: 1 | 2 | 3): City[] => remember(ctx, `known/${difficulty}`, () => {
  const order = ctx.cities.map(c => ({ c, o: cityObscurity(ctx, c) })).sort((a, b) => a.o - b.o);
  if (ctx.region.kind === 'country') return order.slice(0, { 1: 25, 2: 50, 3: 100 }[difficulty]).map(x => x.c);
  const limit = { 1: 0.5, 2: 0.62, 3: 0.72 }[difficulty], perCountry = { 1: 2, 2: 3, 3: 5 }[difficulty], atLeast = { 1: 25, 2: 50, 3: 80 }[difficulty];
  const count = new Map<string, number>(), out: City[] = [];
  for (const { c, o } of order) {
    if (o > limit && out.length >= atLeast) break;
    // Otherwise the later ones would mostly be Chinese and Indian.
    if (c.pop < 1e5 && o >= 0.45 && !c.capitalOf.length && out.length >= atLeast) continue;
    const n = o < 0.45 ? 0 : (count.get(c.country) ?? 0) + 1;
    if (n > perCountry) continue;
    count.set(c.country, n);
    out.push(c);
  }
  return out;
});

/** Ids of the territories an item key is about, countries and subdivisions alike: Berlin stands for Germany and for Berlin. */
export function subjects(ctx: Ctx, key: string): string[] {
  const out: string[] = [];
  for (const id of key.split(/[|,]/)) {
    const city = ctx.cityById.get(id);
    if (city) {
      if (city.sub) out.push(city.sub);
      // On one country's own map every question would be about that country.
      if (ctx.region.kind !== 'country' || !city.sub) out.push(city.country);
    } else if (ctx.all.has(id)) out.push(id);
  }
  return out;
}

/** Mean over the places in an item key. Any key: ids of territories and cities are recognised, the rest is skipped. */
export function obscurity(ctx: Ctx, key: string): number {
  const all: number[] = [];
  for (const id of key.split(/[|,]/)) {
    const city = ctx.cityById.get(id);
    if (city) all.push(cityObscurity(ctx, city));
    else if (ctx.all.has(id)) all.push(poolRanks(ctx).get(id) ?? 1);
  }
  return all.length ? all.reduce((s, x) => s + x, 0) / all.length : 0.5;
}

/** Item keys by rank, from 0, the easiest, to 1. `extra` adds what is hard about a question besides its places. */
export const byFame = (ctx: Ctx, keys: string[], extra: (key: string) => number = () => 0): Map<string, number> => ranked(keys, k => obscurity(ctx, k) + extra(k), k => k);

/** Some easier ones stay in the mix, down to this share of what has been reached, or everybody would hit a wall at the same question. */
const EASIEST = 0.2;
/** Where on a scale from easy to hard to pick from, given how far a game has climbed (`heat` 0..1). */
export const aim = (heat: number, rng: Rng) => heat * (EASIEST + (1 - EASIEST) * rng.next());
/** One of a list sorted from easy to hard. */
export function pickNear<T>(sorted: T[], heat: number, rng: Rng): T | undefined {
  const n = sorted.length, width = Math.min(n, Math.max(4, Math.round(n * 0.06)));
  const from = Math.max(0, Math.min(n - width, Math.round(aim(heat, rng) * (n - 1) - width / 2)));
  return n ? sorted[from + rng.int(width)] : undefined;
}
