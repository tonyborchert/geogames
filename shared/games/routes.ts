import type { City, Territory } from '../types.ts';
import { distanceKm } from '../geo.ts';
import { connection, fewestSteps, hopsFrom, missingSteps } from '../path.ts';
import { shortestRoute } from '../land.ts';
import { countryOf, landmassOf, mainPart } from '../landmass.ts';
import { hashString } from '../rng.ts';
import { byFame, pickNear, worldObscurity } from '../fame.ts';
import { capitalOf } from './names.ts';
import { bigCities } from './places.ts';
import { clamp01, formatKm, remember, type Ctx, type Difficulty, type GameDef } from './common.ts';

/** How many territories lie between the two ends. More than five is no fun, and Short trip, where the length counts too, stops at four. */
const BETWEEN: Record<Difficulty, [number, number]> = { 1: [2, 3], 2: [2, 4], 3: [3, 5] }, MOST_ON_TRIP = 4;

/**
 * Which territories count: every one in the data, of any tier, may be named and used, inside the region or not.
 * Puzzles however are only picked when the best answer needs nothing more obscure than a sovereign state
 * (or the configured tier), so Western Sahara is allowed but never required in a normal game.
 * Separate parts of a territory count separately, see landmass.ts: Russia links China to Poland only by way of another country.
 */
const neighborsIn = (all: Map<string, Territory>, maxTier = 3) => (id: string) =>
  (all.get(id)?.neighbors ?? []).filter(n => (all.get(n)?.tier ?? 9) <= maxTier);
const knownTier = (ctx: Ctx) => Math.max(2, ctx.config.tier);

/** Named ids that count, or null when one of them does not exist. Naming an end is harmless. */
function named(ids: string[], all: Map<string, Territory>, from: string, to: string): string[] | null {
  return ids.every(id => all.has(id)) ? ids.filter(id => id !== from && id !== to) : null;
}
/** Linked at all, however long the way: right. Not linked: less than that, but more with every step closer. */
const LINKED = 0.5, ALMOST = 0.49, ASTRAY = 0.04;
/** The ends are not joined yet: what share of the places needed has been found, a little less for each that leads nowhere. */
function partly(ids: string[], from: string, to: string, neighborsOf: (id: string) => readonly string[]) {
  const all = missingSteps([], from, to, neighborsOf), found = all - missingSteps(ids, from, to, neighborsOf);
  if (!(found > 0)) return { score: 0, detail: '' };
  return { score: Math.max(0, (ALMOST * found) / all - ASTRAY * (ids.length - found)), detail: `${found} of ${all}` };
}
/**
 * Pairs of territories that make a good puzzle. Both ends lie in the region; where that gives too few
 * (South Asia, Central Asia), one end may lie just outside, and as a last resort the longest of the shorter puzzles fill up.
 */
function endPairs(ctx: Ctx, difficulty: Difficulty): [string, string][] {
  return remember(ctx, `pairs/${difficulty}`, () => findEndPairs(ctx, difficulty));
}

/** "FRA|POL" → how many borders lie between them, for the pairs found so far. */
const stepsOf = (ctx: Ctx) => remember(ctx, 'steps', () => new Map<string, number>());
/** Short routes first. */
const lengthExtra = (ctx: Ctx, key: string) => 0.08 * (stepsOf(ctx).get(key) ?? 4);
const rankedPairs = (ctx: Ctx, difficulty: Difficulty) => remember(ctx, `ranked pairs/${difficulty}`, () => {
  const pairs = new Map(endPairs(ctx, difficulty).map(p => [p.join('|'), p]));
  return [...byFame(ctx, [...pairs.keys()], k => lengthExtra(ctx, k)).keys()].map(k => pairs.get(k)!);
});

function findEndPairs(ctx: Ctx, difficulty: Difficulty): [string, string][] {
  const [lo, hi] = BETWEEN[difficulty], ENOUGH = 12;
  const inside: [string, string][] = [], outside: [string, string][] = [], short: { pair: [string, string]; steps: number }[] = [];
  const inPool = new Set(ctx.pool.map(t => t.id)), found = stepsOf(ctx);
  const ends = [...ctx.all.values()].filter(t => t.tier <= ctx.config.tier);
  // Malaysia and Indonesia have no main part to start from or to reach.
  for (const from of ctx.pool) {
    if (!mainPart(from.id)) continue;
    const any = hopsFrom(from.id, neighborsIn(ctx.all), hi + 1), usual = hopsFrom(from.id, neighborsIn(ctx.all, knownTier(ctx)), hi + 1);
    for (const to of ends) {
      const steps = any.get(to.id);
      if (steps === undefined || steps < 2 || steps > hi + 1 || usual.get(to.id) !== steps || !mainPart(to.id)) continue;
      const both = inPool.has(to.id);
      if (both && from.id > to.id) continue;
      const pair: [string, string] = [from.id, to.id];
      found.set(pair.join('|'), steps); found.set(`${to.id}|${from.id}`, steps);
      if (steps > lo) (both ? inside : outside).push(pair);
      else if (both) short.push({ pair, steps });
    }
  }
  const km = ([a, b]: [string, string]) => distanceKm(ctx.all.get(a)!.center, ctx.all.get(b)!.center);
  const nearby = outside.map(pair => ({ pair, km: km(pair) })).sort((a, b) => a.km - b.km).slice(0, 30).map(x => x.pair);
  const list = inside.length >= ENOUGH ? inside : [...inside, ...nearby];
  if (list.length < ENOUGH) list.push(...short.sort((a, b) => b.steps - a.steps).slice(0, ENOUGH - list.length).map(x => x.pair));
  return list;
}

export const countryPath: GameDef = {
  extra: lengthExtra,
  // Which end comes first is as good as random, but always the same.
  every: (ctx, difficulty) => remember(ctx, `country-path/${difficulty}`, () =>
    endPairs(ctx, difficulty).map(([a, b]) => (hashString(a + b) % 2 ? `${a}|${b}` : `${b}|${a}`))),
  make(ctx, key) {
    const [from, to] = key.split('|').map(id => ctx.all.get(id));
    if (!from || !to) return null;
    const neighborsOf = neighborsIn(ctx.all);
    // Among equally short ways the one through the best known countries.
    const way = fewestSteps(from.id, to.id, neighborsOf, id => 10 ** (ctx.all.get(id)?.tier ?? 9));
    const best = [...new Set((way ?? []).map(countryOf))].filter(id => id !== from.id && id !== to.id), optimal = best.length;
    if (!optimal) return null;
    return {
      question: { game: 'country-path', from: from.id, to: to.id, optimal },
      solution: { type: 'path', ids: best },
      label: `${from.name} – ${to.name}`,
      grade(a) {
        const ids = a.type === 'path' ? named(a.ids, ctx.all, from.id, to.id) : null;
        if (!ids) return null;
        if (!connection(ids, from.id, to.id, neighborsOf).connected) return partly(ids, from.id, to.id, neighborsOf);
        return { score: Math.max(LINKED, optimal / ids.length), detail: ids.length === optimal ? '' : `+${ids.length - optimal}` };
      },
    };
  },
};

/** Taken off for each named country the route does not need, and for a route twice as long as the shortest; never below LINKED. */
const UNUSED_PENALTY = 0.1, LONGER_PENALTY = 2;

export const cityPath: GameDef = {
  draw(ctx, rng, difficulty, heat) {
    const [lo, most] = BETWEEN[difficulty], hi = Math.min(most, MOST_ON_TRIP);
    const pairs = remember(ctx, `trips/${difficulty}`, () => rankedPairs(ctx, difficulty).filter(p => stepsOf(ctx).get(p.join('|'))! <= hi + 1));
    // The capital and other known cities; big ones too when it gets harder.
    const ends = remember(ctx, `route ends/${difficulty}`, () => {
      const big = difficulty === 1 ? [] : bigCities(ctx.allCities, difficulty === 2 ? 1e6 : 4e5, difficulty === 2 ? 4 : 10);
      const capitals = [...ctx.all.values()].map(t => capitalOf(ctx, t)).filter(c => c !== undefined);
      const map = new Map<string, { c: City; o: number }[]>();
      // Both ends lie on the main part of their country, so Anchorage and Kaliningrad never come up.
      const onMain = (c: City) => mainPart(c.country) !== null && landmassOf(c.country, c.at) === c.country;
      for (const c of new Set([...big, ...capitals, ...ctx.allCities.filter(x => worldObscurity(ctx, x) < 0.45)])) if (onMain(c)) map.set(c.country, [...(map.get(c.country) ?? []), { c, o: worldObscurity(ctx, c) }]);
      for (const list of map.values()) list.sort((a, b) => a.o - b.o);
      return map;
    });
    const cityIn = (id: string) => pickNear(ends.get(id) ?? [], heat, rng)?.c;
    let fallback: string | null = null, longest = 0;
    for (let i = 0; pairs.length && i < 40 && !(fallback && i >= 12); i++) {
      const [from, to] = rng.shuffle(pickNear(pairs, heat, rng)!).map(cityIn);
      const ids = from && to && shortestRoute(from, to, ctx.land!)?.ids;
      if (!ids || !ids.length || ids.length > hi || ids.some(id => (ctx.all.get(id)?.tier ?? 9) > knownTier(ctx))) continue;
      const key = `${from.id}|${to.id}`;
      if (ids.length >= lo) return key;
      if (ids.length > longest) [fallback, longest] = [key, ids.length];
    }
    // In small regions there may be nothing that long and not too long.
    return fallback ?? (difficulty > 1 ? cityPath.draw!(ctx, rng, (difficulty - 1) as Difficulty, heat) : null);
  },
  make(ctx, key) {
    const [from, to] = key.split('|').map(id => ctx.cityById.get(id));
    const best = from && to && shortestRoute(from, to, ctx.land!);
    if (!best || !best.ids.length) return null;
    const end = (c: City) => ({ name: c.name, at: c.at, country: c.country });
    return {
      question: { game: 'city-path', from: end(from), to: end(to) },
      solution: { type: 'path', ids: best.ids, lengthKm: best.lengthKm, line: best.line },
      label: `${from.name} – ${to.name}`,
      grade(a) {
        const ids = a.type === 'path' ? named(a.ids, ctx.countries, from.country, to.country) : null;
        if (!ids) return null;
        const route = shortestRoute(from, to, ctx.land!, ids);
        if (!route) return partly(ids, from.country, to.country, neighborsIn(ctx.countries));
        const unused = ids.filter(id => !route.ids.includes(id)).length;
        const score = Math.max(LINKED, clamp01(1 - LONGER_PENALTY * (route.lengthKm / best.lengthKm - 1) - UNUSED_PENALTY * unused));
        const longer = Math.round(route.lengthKm - best.lengthKm), detail = longer > 0 ? `+${formatKm(longer)}` : unused ? `+${unused}` : '';
        return { score, detail, line: route.line };
      },
    };
  },
};
