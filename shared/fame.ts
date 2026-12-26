import type { City, Territory } from './types.ts';
import { capitalOf } from './games/names.ts';
import { remember, type Ctx } from './games/common.ts';

const log = (x: number | undefined, fallback: number) => Math.log10(Math.max(1, x ?? fallback));
/** People, land and wealth together say well enough who is widely known; the tiers were made by hand and count on top. */
const fameOf = (t: Territory, cities: Map<string, number>) =>
  log(t.stats.population?.value, cities.get(t.id) ?? 1e4) + 0.5 * log(t.areaKm2, 1) + (t.kind === 'country' ? 0.7 * log(t.stats.gdp?.value, 1e8) - 1.5 * t.tier : 0);

/** Territories of the pool from 0, the best known, to 1. */
const ranks = (ctx: Ctx) => remember(ctx, 'fame', () => {
  const people = new Map<string, number>();
  for (const c of ctx.cities) if (c.sub) people.set(c.sub, (people.get(c.sub) ?? 0) + c.pop);
  const order = ctx.pool.map(t => ({ id: t.id, fame: fameOf(t, people) })).sort((a, b) => b.fame - a.fame);
  return new Map(order.map((t, i) => [t.id, i / Math.max(1, order.length - 1)]));
});

function cityObscurity(ctx: Ctx, c: City): number {
  const home = ranks(ctx).get(ctx.region.kind === 'country' ? c.sub ?? '' : c.country) ?? 0.5;
  // 20 million people: 0, 100,000: 1.
  const small = Math.max(0, Math.min(1, (7.3 - Math.log10(Math.max(1, c.pop))) / 2.3));
  const t = ctx.all.get(c.country);
  return 0.6 * home + 0.4 * (t && capitalOf(ctx, t) === c ? Math.min(small, home) : small);
}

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

/** How little known the places in an item key are, 0..1. Any key: ids of territories and cities are recognised, the rest is skipped. */
export function obscurity(ctx: Ctx, key: string): number {
  const all: number[] = [];
  for (const id of key.split(/[|,]/)) {
    const city = ctx.cityById.get(id);
    if (city) all.push(cityObscurity(ctx, city));
    else if (ctx.all.has(id)) all.push(ranks(ctx).get(id) ?? 1);
  }
  return all.length ? all.reduce((s, x) => s + x, 0) / all.length : 0.5;
}

/** Item keys by rank, from 0, the best known, to 1. */
export function byFame(ctx: Ctx, keys: string[]): Map<string, number> {
  const order = keys.map(key => ({ key, o: obscurity(ctx, key) })).sort((a, b) => a.o - b.o);
  return new Map(order.map((x, i) => [x.key, i / Math.max(1, order.length - 1)]));
}
