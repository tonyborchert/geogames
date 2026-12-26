import type { City, Territory } from '../types.ts';
import { distanceKm } from '../geo.ts';
import { connection, shortestRoute, stepsFrom } from '../path.ts';
import { capitalOf } from './names.ts';
import { bigCities } from './places.ts';
import { clamp01, formatKm, type Ctx, type Difficulty, type GameDef } from './common.ts';

/** How many territories lie between the two ends. */
const BETWEEN: Record<Difficulty, [number, number]> = { 1: [2, 3], 2: [2, 5], 3: [4, 8] };

/**
 * Which territories count: every one in the data, of any tier, may be named and used, inside the region or not.
 * Puzzles however are only picked when the best answer needs nothing more obscure than a sovereign state
 * (or the configured tier), so Western Sahara is allowed but never required in a normal game.
 */
const neighborsIn = (all: Map<string, Territory>, maxTier = 3) => (id: string) =>
  (all.get(id)?.neighbors ?? []).filter(n => (all.get(n)?.tier ?? 9) <= maxTier);
const knownTier = (ctx: Ctx) => Math.max(2, ctx.config.tier);

/** Named ids that count, or null when one of them does not exist. Naming an end is harmless. */
function named(ids: string[], all: Map<string, Territory>, from: string, to: string): string[] | null {
  return ids.every(id => all.has(id)) ? ids.filter(id => id !== from && id !== to) : null;
}
const between = (n: number, ctx: Ctx) => `${n} ${n === 1 ? ctx.region.unit : ctx.region.unitPlural}`;

const pairCache = new WeakMap<Ctx, Map<Difficulty, [string, string][]>>();
/**
 * Pairs of territories that make a good puzzle. Both ends lie in the region; where that gives too few
 * (South Asia, Central Asia), one end may lie just outside, and as a last resort the longest of the shorter puzzles fill up.
 */
function endPairs(ctx: Ctx, difficulty: Difficulty): [string, string][] {
  let byDifficulty = pairCache.get(ctx);
  if (!byDifficulty) pairCache.set(ctx, (byDifficulty = new Map()));
  const known = byDifficulty.get(difficulty);
  if (known) return known;

  const [lo, hi] = BETWEEN[difficulty], ENOUGH = 12;
  const inside: [string, string][] = [], outside: [string, string][] = [], short: { pair: [string, string]; steps: number }[] = [];
  const inPool = new Set(ctx.pool.map(t => t.id));
  const ends = [...ctx.all.values()].filter(t => t.tier <= ctx.config.tier);
  for (const from of ctx.pool) {
    const any = stepsFrom(from.id, neighborsIn(ctx.all)), usual = stepsFrom(from.id, neighborsIn(ctx.all, knownTier(ctx)));
    for (const to of ends) {
      const steps = any.get(to.id);
      if (steps === undefined || steps < 2 || steps > hi + 1 || usual.get(to.id) !== steps) continue;
      const both = inPool.has(to.id);
      if (both && from.id > to.id) continue;
      const pair: [string, string] = [from.id, to.id];
      if (steps > lo) (both ? inside : outside).push(pair);
      else if (both) short.push({ pair, steps });
    }
  }
  const km = ([a, b]: [string, string]) => distanceKm(ctx.all.get(a)!.center, ctx.all.get(b)!.center);
  const nearby = outside.map(pair => ({ pair, km: km(pair) })).sort((a, b) => a.km - b.km).slice(0, 30).map(x => x.pair);
  const list = inside.length >= ENOUGH ? inside : [...inside, ...nearby];
  if (list.length < ENOUGH) list.push(...short.sort((a, b) => b.steps - a.steps).slice(0, ENOUGH - list.length).map(x => x.pair));
  byDifficulty.set(difficulty, list);
  return list;
}

export const countryPath: GameDef = {
  draw(ctx, rng, difficulty) {
    const pairs = endPairs(ctx, difficulty);
    return pairs.length ? rng.shuffle(rng.pick(pairs)).join('|') : null;
  },
  make(ctx, key) {
    const [from, to] = key.split('|').map(id => ctx.all.get(id));
    if (!from || !to) return null;
    const neighborsOf = neighborsIn(ctx.all);
    const best = bestPath(from.id, to.id, ctx);
    if (!best || best.length < 1) return null;
    const optimal = best.length;
    return {
      question: { game: 'country-path', from: from.id, to: to.id, optimal },
      solution: { type: 'path', ids: best },
      label: `${from.name} – ${to.name}`,
      grade(a) {
        const ids = a.type === 'path' ? named(a.ids, ctx.all, from.id, to.id) : null;
        if (!ids) return null;
        if (!connection(ids, from.id, to.id, neighborsOf).connected) return { score: 0, detail: 'Not connected' };
        return { score: optimal / ids.length, detail: ids.length === optimal ? `${between(optimal, ctx)}, the fewest possible` : `${between(ids.length, ctx)}, best is ${optimal}` };
      },
    };
  },
};

/** Territories between the ends of a fewest-steps path, preferring well-known ones among equally short paths. */
function bestPath(from: string, to: string, ctx: Ctx): string[] | null {
  const toGoal = stepsFrom(to, neighborsIn(ctx.all));
  if (!toGoal.has(from)) return null;
  // Walk down the distance field, keeping the cheapest (by tier) predecessor at every step.
  let layer = new Map<string, { cost: number; path: string[] }>([[from, { cost: 0, path: [] }]]);
  for (let left = toGoal.get(from)! - 1; left > 0; left--) {
    const next: typeof layer = new Map();
    for (const [id, s] of layer) {
      for (const n of ctx.all.get(id)!.neighbors) {
        const t = ctx.all.get(n);
        if (!t || toGoal.get(n) !== left) continue;
        const cost = s.cost + 10 ** t.tier;
        if (cost < (next.get(n)?.cost ?? Infinity)) next.set(n, { cost, path: [...s.path, n] });
      }
    }
    layer = next;
  }
  return [...layer.values()].sort((a, b) => a.cost - b.cost)[0]?.path ?? null;
}

/** Borders of an exclave: "straight through the country" would jump over the gap, so no puzzle's best route may use them. */
const EXCLAVE_BORDERS = new Set(['LTU|RUS', 'POL|RUS', 'AZE|TUR']);
/** Taken off for each named country the route does not need; otherwise naming half the world would always win. */
const UNUSED_PENALTY = 0.1;

export const cityPath: GameDef = {
  draw(ctx, rng, difficulty) {
    const [lo, hi] = BETWEEN[difficulty];
    const pairs = endPairs(ctx, difficulty);
    const big = difficulty === 1 ? [] : bigCities(ctx.allCities, difficulty === 2 ? 1e6 : 4e5, difficulty === 2 ? 4 : 10);
    const cityIn = (id: string) => {
      const capital = capitalOf(ctx, ctx.all.get(id)!);
      const list = big.filter(c => c.country === id && c !== capital);
      return capital && (!list.length || rng.next() < 0.5) ? capital : list.length ? rng.pick(list) : undefined;
    };
    let fallback: string | null = null, longest = 0;
    for (let i = 0; pairs.length && i < 40 && !(fallback && i >= 12); i++) {
      const [from, to] = rng.shuffle(rng.pick(pairs)).map(cityIn);
      const ids = from && to && shortestRoute(from, to, ctx.borders)?.ids;
      if (!ids || !ids.length || ids.length > hi + 2 || ids.some(id => (ctx.all.get(id)?.tier ?? 9) > knownTier(ctx))) continue;
      const stops = [from.country, ...ids, to.country];
      if (stops.some((id, k) => k > 0 && EXCLAVE_BORDERS.has([stops[k - 1]!, id].sort().join('|')))) continue;
      const key = `${from.id}|${to.id}`;
      if (ids.length >= lo) return key;
      if (ids.length > longest) [fallback, longest] = [key, ids.length];
    }
    return fallback;
  },
  make(ctx, key) {
    const [from, to] = key.split('|').map(id => ctx.cityById.get(id));
    const best = from && to && shortestRoute(from, to, ctx.borders);
    if (!best || !best.ids.length) return null;
    const end = (c: City) => ({ name: c.name, at: c.at, country: c.country });
    return {
      question: { game: 'city-path', from: end(from), to: end(to) },
      solution: { type: 'path', ids: best.ids, lengthKm: best.lengthKm, line: best.line },
      label: `${from.name} – ${to.name}`,
      grade(a) {
        const ids = a.type === 'path' ? named(a.ids, ctx.countries, from.country, to.country) : null;
        if (!ids) return null;
        const route = shortestRoute(from, to, ctx.borders, ids);
        if (!route) return { score: 0, detail: 'Not connected' };
        const unused = ids.filter(id => !route.ids.includes(id)).length;
        const score = clamp01(1 - 2.5 * (route.lengthKm / best.lengthKm - 1) - UNUSED_PENALTY * unused);
        const detail = `${formatKm(route.lengthKm)}, best is ${formatKm(best.lengthKm)}${unused ? `, ${unused} not needed` : ''}`;
        return { score, detail, line: route.line };
      },
    };
  },
};
