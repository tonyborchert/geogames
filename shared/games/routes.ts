import type { City, Territory } from '../types.ts';
import { distanceKm } from '../geo.ts';
import { connection, shortestRoute, stepsFrom } from '../path.ts';
import { landmassOf } from '../landmass.ts';
import { hashString } from '../rng.ts';
import { capitalOf } from './names.ts';
import { bigCities } from './places.ts';
import { clamp01, formatKm, remember, type Ctx, type Difficulty, type GameDef } from './common.ts';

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

/**
 * Territories split into the parts one can walk within, see landmass.ts. By plain adjacency Russia links China to Poland, but only
 * through Kaliningrad. Puzzles are built on this stricter net; a player's own route counts by plain adjacency.
 * Only a country's main part and the one with its capital take part. Subdivisions have no such data and stay whole.
 */
interface Net { parts(id: string): string[]; next(part: string): string[]; owner(part: string): string }
const landNet = (ctx: Ctx): Net => remember(ctx, 'landNet', () => {
  if (ctx.region.kind === 'country') return { parts: id => [id], next: neighborsIn(ctx.all), owner: id => id };
  const links = new Map<string, Set<string>>(), owner = new Map<string, string>(), parts = new Map<string, string[]>();
  for (const t of ctx.all.values()) {
    const capital = capitalOf(ctx, t);
    parts.set(t.id, [...new Set([t.id, capital ? landmassOf(t.id, capital.at) : t.id])]);
    for (const p of parts.get(t.id)!) { owner.set(p, t.id); links.set(p, new Set()); }
  }
  for (const [key, points] of Object.entries(ctx.borders)) {
    const [a, b] = key.split('|') as [string, string];
    for (const at of points) {
      const x = landmassOf(a, at), y = landmassOf(b, at);
      if (links.has(x) && links.has(y)) { links.get(x)!.add(y); links.get(y)!.add(x); }
    }
  }
  return { parts: id => parts.get(id) ?? [], next: p => [...(links.get(p) ?? [])], owner: p => owner.get(p) ?? p };
});

/** Named ids that count, or null when one of them does not exist. Naming an end is harmless. */
function named(ids: string[], all: Map<string, Territory>, from: string, to: string): string[] | null {
  return ids.every(id => all.has(id)) ? ids.filter(id => id !== from && id !== to) : null;
}
const between = (n: number, ctx: Ctx) => `${n} ${n === 1 ? ctx.region.unit : ctx.region.unitPlural}`;

/**
 * Pairs of territories that make a good puzzle. Both ends lie in the region; where that gives too few
 * (South Asia, Central Asia), one end may lie just outside, and as a last resort the longest of the shorter puzzles fill up.
 */
function endPairs(ctx: Ctx, difficulty: Difficulty): [string, string][] {
  return remember(ctx, `pairs/${difficulty}`, () => findEndPairs(ctx, difficulty));
}

function findEndPairs(ctx: Ctx, difficulty: Difficulty): [string, string][] {
  const [lo, hi] = BETWEEN[difficulty], ENOUGH = 12;
  const inside: [string, string][] = [], outside: [string, string][] = [], short: { pair: [string, string]; steps: number }[] = [];
  const inPool = new Set(ctx.pool.map(t => t.id));
  const ends = [...ctx.all.values()].filter(t => t.tier <= ctx.config.tier);
  const net = landNet(ctx), known = (part: string) => (ctx.all.get(net.owner(part))?.tier ?? 9) <= knownTier(ctx);
  const nextKnown = (part: string) => net.next(part).filter(known);
  for (const from of ctx.pool) {
    const any = stepsFrom([from.id], neighborsIn(ctx.all)), usual = stepsFrom(net.parts(from.id), nextKnown);
    for (const to of ends) {
      const steps = any.get(to.id);
      if (steps === undefined || steps < 2 || steps > hi + 1 || !net.parts(to.id).some(p => usual.get(p) === steps)) continue;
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
  return list;
}

export const countryPath: GameDef = {
  // Which end comes first is as good as random, but always the same.
  every: (ctx, difficulty) => remember(ctx, `country-path/${difficulty}`, () =>
    endPairs(ctx, difficulty).map(([a, b]) => (hashString(a + b) % 2 ? `${a}|${b}` : `${b}|${a}`))),
  make(ctx, key) {
    const [from, to] = key.split('|').map(id => ctx.all.get(id));
    if (!from || !to) return null;
    const neighborsOf = neighborsIn(ctx.all);
    const best = bestPath(from.id, to.id, ctx), steps = stepsFrom([from.id], neighborsOf).get(to.id);
    // Not a fair puzzle if jumping over an exclave would beat the best answer.
    if (!best?.length || best.length + 1 !== steps) return null;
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

/** Territories between the ends of a fewest-steps path over connected land, preferring well-known ones among equally short paths. */
function bestPath(from: string, to: string, ctx: Ctx): string[] | null {
  const net = landNet(ctx), toGoal = stepsFrom(net.parts(to), net.next);
  const length = Math.min(...net.parts(from).map(p => toGoal.get(p) ?? Infinity));
  if (!Number.isFinite(length)) return null;
  // Walk down the distance field, keeping the cheapest (by tier) predecessor at every step.
  let layer = new Map(net.parts(from).filter(p => toGoal.get(p) === length).map(p => [p, { cost: 0, path: [] as string[] }]));
  for (let left = length - 1; left > 0; left--) {
    const next: typeof layer = new Map();
    for (const [part, s] of layer) {
      for (const n of net.next(part)) {
        const t = ctx.all.get(net.owner(n));
        if (!t || toGoal.get(n) !== left) continue;
        const cost = s.cost + 10 ** t.tier;
        if (cost < (next.get(n)?.cost ?? Infinity)) next.set(n, { cost, path: [...s.path, t.id] });
      }
    }
    layer = next;
  }
  return [...layer.values()].sort((a, b) => a.cost - b.cost)[0]?.path ?? null;
}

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
        if (!route) {
          const touching = connection(ids, from.country, to.country, neighborsIn(ctx.countries)).connected;
          return { score: 0, detail: touching ? 'Not connected: one of these countries has a part cut off from the rest' : 'Not connected' };
        }
        const unused = ids.filter(id => !route.ids.includes(id)).length;
        const score = clamp01(1 - 2.5 * (route.lengthKm / best.lengthKm - 1) - UNUSED_PENALTY * unused);
        const detail = `${formatKm(route.lengthKm)}, best is ${formatKm(best.lengthKm)}${unused ? `, ${unused} not needed` : ''}`;
        return { score, detail, line: route.line };
      },
    };
  },
};
