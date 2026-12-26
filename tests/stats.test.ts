import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/config.ts';
import { GameData } from '../shared/data.ts';
import { closeness, drawMatch, formatStat, formatStats, scaleOf, solveChance, statGuess, statMatch, unitOf, type Statistics } from '../shared/games/stats.ts';
import type { Ctx } from '../shared/games/common.ts';
import { createRng } from '../shared/rng.ts';
import { buildCtx } from '../shared/session.ts';
import type { Tier } from '../shared/types.ts';
import { readScaled } from '../src/minigames/scaled.ts';

const people = { unit: 'people' }, km2 = { unit: 'km²' }, money = { unit: 'US$' }, years = { unit: 'years' }, share = { unit: '%' };

describe('figures', () => {
  it('are told in two meaningful digits, whole and in words', () => {
    expect([formatStat(83_577_140, people), formatStat(1_450_935_791, people), formatStat(357_588, km2), formatStat(61_110, money), formatStat(81.29, years), formatStat(32.66, share), formatStat(8.97e6, people), formatStat(0.49, km2)])
      .toEqual(['84 million', '1.5 billion', '360,000 km²', '$61,000', '81 years', '33%', '9 million', '0.49 km²']);
  });
  it('are told alike within a column and never look the same when they differ', () => {
    expect(formatStats([9.1e6, 1.4e6, 84e6], people)).toEqual(['9.1 million', '1.4 million', '84 million']);
    expect(formatStats([74.7, 74.9, 79], years)).toEqual(['74.7 years', '74.9 years', '79.0 years']);
    expect(formatStats([9_187_430, 9_051_029, null], people)).toEqual(['9.19 million', '9.05 million', '–']);
    const rng = createRng(1);
    for (let i = 0; i < 300; i++) {
      const values = Array.from({ length: 4 }, () => Math.exp(rng.next() * 20) * (rng.next() < 0.3 ? 1.001 : 1)), near = [...values, values[0]! * 1.0004];
      expect(new Set(formatStats(near, people)).size).toBe(5);
    }
  });
  it('have a scale that leaves one to three digits to type', () => {
    expect([84e6, 393_349, 1.45e9, 764, 999_700].map(v => scaleOf(v, people))).toEqual([1e6, 1e3, 1e9, 1, 1e6]);
    expect([scaleOf(29e12, money), scaleOf(81, years), scaleOf(33, share)]).toEqual([1e12, 1, 1]);
    expect([unitOf(people, 1e6), unitOf(people), unitOf(km2, 1e3), unitOf(money, 1e3), unitOf(share)]).toEqual([
      { before: '', after: 'million' }, { before: '', after: 'people' }, { before: '', after: 'thousand km²' }, { before: '$', after: 'thousand' }, { before: '', after: '%' }]);
    expect([formatStat(357_588, km2, 1e3), formatStat(61_110, money, 1e3), formatStat(1_402_000, people, 1e6), formatStat(764, people, 1), formatStat(81.29, years, 1)]).toEqual(['358 thousand km²', '$61 thousand', '1.4 million', '764', '81 years']);
  });
  it.each([
    ['84', 1e6, 84e6], ['340', 1e6, 340e6], ['1.4', 1e6, 1.4e6], ['1,4', 1e6, 1.4e6], ['84000000', 1e6, 84e6], ['84m', 1e6, 84e6], ['84 million', 1e6, 84e6], ['1.4 billion', 1e6, 1.4e9],
    ['800000', 1e6, 8e5], ['1400', 1e6, 1.4e9], ['1400000000', 1e9, 1.4e9], ['357', 1e3, 357e3], ['357 588', 1e3, 357_588], ['$61k', 1e3, 61e3], ['81,3', 1, 81.3], ['764', 1, 764], ['million', 1e6, null], ['', 1, null],
  ] as const)('typed "%s" beside a scale of %d is %d', (text, scale, value) => {
    expect(readScaled(text, scale, 1)?.value ?? null).toBe(value);
  });
});

describe('closeness', () => {
  it('has no cliff: the closer, the better, at every strictness', () => {
    for (const strictness of [0, 0.5, 1]) for (const [truth, def, step] of [[84e6, people, 1.1], [50, share, 0]] as const) {
      const guesses = Array.from({ length: 30 }, (_, i) => (step ? truth * step ** i : truth + i * 1.6)), scores = guesses.map(g => closeness(g, truth, def, 60, strictness));
      expect(scores[0]).toBe(1);
      for (let i = 1; i < scores.length; i++) { expect(scores[i]!).toBeLessThanOrEqual(scores[i - 1]!); expect(scores[i - 1]! - scores[i]!).toBeLessThan(0.3); }
    }
  });
  it('gets stricter, and is as strict upwards as downwards', () => {
    expect(closeness(120e6, 84e6, people, 1, 0)).toBeGreaterThan(closeness(120e6, 84e6, people, 1, 1) + 0.1);
    expect(closeness(80e6, 40e6, people, 1, 0.5)).toBeCloseTo(closeness(20e6, 40e6, people, 1, 0.5), 5);
    expect(closeness(170e6, 84e6, people, 1, 0)).toBeGreaterThan(0.5);
    for (const far of [9e6, 4e6, 800e6]) expect(closeness(far, 84e6, people, 1, 0)).toBeLessThan(0.08); // nine times off is a miss, even at the start
  });
  it('takes the nearest whole number in the scale as exact, as nobody has to type more', () => {
    expect([1e6, 1.4e6, 1.45e6].map(g => closeness(g, 1.45e6, people, 1, 1, 1e6))).toEqual([1, 1, 1]);
    expect([358e3, 357e3].map(g => closeness(g, 357_588, km2, 1, 1, 1e3) > 0.95)).toEqual([true, true]);
  });
});

const contexts: Ctx[] = [];
beforeAll(async () => {
  const data = new GameData(async p => JSON.parse(readFileSync(new URL(`../public/data/${p}`, import.meta.url), 'utf8')) as unknown);
  const [world, allCities] = await Promise.all([data.world(), data.cities()]);
  const shared = { allCities, statDefs: world.statDefs, countries: new Map(world.countries.map(t => [t.id, t])), cityById: new Map(allCities.map(c => [c.id, c])) };
  for (const tier of [1, 3] as Tier[]) for (const region of world.regions) {
    if (region.kind === 'country' && tier === 3) continue;
    const territories = region.kind === 'country' ? (await data.sub(region.country!)).territories : world.countries;
    contexts.push(buildCtx(region, { ...shared, config: { ...DEFAULT_CONFIG, mode: 'casual', tier } }, territories));
  }
});
const HELPFUL = ['population', 'area', 'gdpPerCapita', 'lifeExpectancy'], MIDDLE = ['gdp', 'internet', 'urban'];
const rounds = (ctx: Ctx, climb: number, count: number, mode?: Statistics) => {
  const rng = createRng(8);
  return Array.from({ length: count }, () => {
    const key = drawMatch(ctx, rng, climb, mode);
    if (!key) return null;
    const [stats, places] = key.split('|').map(x => x.split(',')) as [string[], string[]];
    return { key, stats, places, chance: solveChance(ctx, stats.map(id => ctx.statDefs.find(d => d.id === id)!), places.map(id => ctx.all.get(id)!)) };
  });
};
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

describe('Figures', () => {
  it('begins with the helpful statistics and ends with the hardest ones', () => {
    const ctx = contexts.find(c => c.region.id === 'world')!, kinds = (d: 1 | 2 | 3) => new Set(statGuess.every!(ctx, d).map(k => k.split('|')[1]!));
    expect([...kinds(1)].sort()).toEqual([...HELPFUL].sort());
    expect([...kinds(2)].sort()).toEqual([...HELPFUL, ...MIDDLE].sort());
    expect(kinds(3).size).toBe(11);
    expect(statGuess.extra!(ctx, 'DEU|population', 3)).toBeLessThan(statGuess.extra!(ctx, 'DEU|gdp', 3));
    expect(statGuess.extra!(ctx, 'DEU|gdp', 3)).toBeLessThan(statGuess.extra!(ctx, 'DEU|co2PerCapita', 3));
  });
  it('sends the scale, in which the answer lies between 1 and 999', () => {
    for (const ctx of contexts.filter(c => ['world', 'DEU'].includes(c.region.id))) for (const key of statGuess.every!(ctx, 3)) {
      const r = statGuess.make(ctx, key, createRng(1), 1)!, q = r.question, s = r.solution;
      if (q.game !== 'stat-guess' || s.type !== 'number') throw new Error(key);
      expect(s.value / q.scale!, key).toBeLessThan(1000);
      if (q.scale! > 1) expect(s.value / q.scale!, key).toBeGreaterThan(0.99);
      expect(r.grade({ type: 'number', value: s.value })?.score, key).toBe(1);
    }
  });
});

describe('Match up', () => {
  it('has three helpful statistics where there are that many, and three to four places', () => {
    for (const ctx of contexts) for (const climb of [0, 0.5, 1]) for (const r of rounds(ctx, climb, 12)) {
      if (!r) continue;
      const helpful = r.stats.filter(s => HELPFUL.includes(s)).length;
      expect(r.stats.length, `${ctx.region.id} ${r.key}`).toBe(ctx.region.kind === 'country' ? 2 : 3);
      expect(helpful).toBeGreaterThanOrEqual(2);
      expect(r.stats.every(s => HELPFUL.includes(s) || MIDDLE.includes(s))).toBe(true);
      if (climb < 0.5) expect([r.places.length, helpful]).toEqual([3, r.stats.length]);
      expect(r.places.length === 3 || r.places.length === 4).toBe(true);
      expect(new Set(r.places).size).toBe(r.places.length);
    }
  });
  it('gives a round at every point of the climb wherever it gives one at all, in a moment', () => {
    const t0 = performance.now();
    let draws = 0;
    for (const ctx of contexts) { const found = Array.from({ length: 41 }, (_, i) => rounds(ctx, i / 40, 2)).flat(); draws += found.length; expect([0, found.length], ctx.region.id).toContain(found.filter(Boolean).length); }
    expect((performance.now() - t0) / draws).toBeLessThan(5);
  });
  it.each(['world', 'europe', 'middle-east', 'DEU', 'USA'])('is solved by nine in ten at first and by little more than half in the end: %s', (id) => {
    const ctx = contexts.find(c => c.region.id === id)!, [early, middle, late] = [0, 0.5, 1].map(climb => mean(rounds(ctx, climb, 60).map(r => r!.chance))) as [number, number, number];
    expect(early).toBeGreaterThan(0.84);
    expect(middle).toBeLessThan(early);
    expect(late).toBeLessThan(middle);
    expect(late).toBeGreaterThan(0.5);
    expect(late).toBeLessThan(0.68);
  });
  it('varies', () => {
    const all = rounds(contexts.find(c => c.region.id === 'world')!, 0.4, 80).map(r => r!), places = all.flatMap(r => r.places), often = Math.max(...places.map(p => places.filter(x => x === p).length));
    expect(new Set(all.map(r => r.key)).size).toBeGreaterThan(75);
    expect(often).toBeLessThan(24);
  });
  it('could show as few statistics as needed: one where it is enough, another only where it helps', () => {
    for (const id of ['world', 'africa', 'DEU']) {
      const ctx = contexts.find(c => c.region.id === id)!, at = (climb: number) => rounds(ctx, climb, 40, 'as needed').map(r => r!);
      expect(mean(at(0).map(r => r.stats.length))).toBeLessThan(1.6);
      expect(mean(at(1).map(r => r.stats.length))).toBeGreaterThan(mean(at(0).map(r => r.stats.length)));
      for (const r of [...at(0.5), ...at(1)].filter(x => x.stats.length > 1)) {
        const places = r.places.map(p => ctx.all.get(p)!), defs = r.stats.map(s => ctx.statDefs.find(d => d.id === s)!);
        // Whichever is left out, fewer would solve it.
        for (const d of defs) expect(solveChance(ctx, defs.filter(x => x !== d), places), r.key).toBeLessThan(r.chance + 0.03);
      }
    }
  });
  it('gives a share for each right row, and a round for its key', () => {
    const ctx = contexts.find(c => c.region.id === 'world')!, key = rounds(ctx, 1, 20).find(r => r!.places.length === 4)!.key, round = statMatch.make(ctx, key, createRng(1), 3)!;
    if (round.solution.type !== 'match') throw new Error();
    const [a, b, c, d] = Object.entries(round.solution.assign) as [string, string][];
    expect(round.grade({ type: 'match', assign: Object.fromEntries([a!, b!, c!, d!]) })).toMatchObject({ score: 1, detail: '4 of 4 right' });
    expect(round.grade({ type: 'match', assign: { [a![0]]: b![1], [b![0]]: a![1], [c![0]]: c![1], [d![0]]: d![1] } })).toMatchObject({ score: 0.5, detail: '2 of 4 right' });
    expect(round.grade({ type: 'match', assign: Object.fromEntries([a!, b!, c!, d!].map(([row]) => [row, a![1]])) })?.score).toBe(0);
  });
});
