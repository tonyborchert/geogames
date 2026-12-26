import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameData } from '../shared/data.ts';
import { distanceKm } from '../shared/geo.ts';
import { MINIGAMES } from '../shared/minigames.ts';
import { createRng } from '../shared/rng.ts';
import { matchesEntity } from '../shared/text.ts';
import { landmassOf } from '../shared/landmass.ts';
import { shortestRoute } from '../shared/path.ts';
import { buildCtx, GameSession, isPlayable, learnDeck } from '../shared/session.ts';
import { flagTwin, type Ctx, type Difficulty } from '../shared/games/common.ts';
import { GAMES } from '../shared/games/index.ts';
import { MINIGAME_IDS, type Answer, type AnswerMode, type MinigameId, type Tier } from '../shared/types.ts';
import { config, players, rightAnswer } from './fixtures/engine.ts';
import { landmasses, pieceAt, placesByCountry } from './fixtures/landmass.ts';

const file = (p: string) => new URL(`../public/data/${p}`, import.meta.url);
const ready = existsSync(file('world.json'));
const contexts: Ctx[] = [];

/** Every region in every tier, with the real data. */
describe.runIf(ready)('real data', () => {
  const data = new GameData(async p => JSON.parse(readFileSync(file(p), 'utf8')));
  beforeAll(async () => {
    const [world, allCities, borders] = await Promise.all([data.world(), data.cities(), data.borders()]);
    const base = { allCities, borders, statDefs: world.statDefs, countries: new Map(world.countries.map(t => [t.id, t])), cityById: new Map(allCities.map(c => [c.id, c])) };
    for (const region of world.regions) {
      if (region.kind === 'country' && !existsSync(file(`sub/${region.country}.json`))) continue;
      const territories = region.kind === 'country' ? (await data.sub(region.country!)).territories : world.countries;
      for (const tier of region.kind === 'country' ? [1 as const] : ([1, 2, 3] as const)) {
        contexts.push(buildCtx(region, { ...base, config: config({ tier: tier as Tier, options: { answerMode: 'type', borders: true, cities: 'big' } }) }, territories));
      }
    }
  });

  const wrong: Partial<Record<string, (right: Answer) => Answer>> = {
    point: a => ({ type: 'point', at: [((a as { at: number[] }).at[0]! + 360) % 360 - 180, -(a as { at: number[] }).at[1]!] }),
    text: () => ({ type: 'text', text: 'Atlantis' }), path: () => ({ type: 'path', ids: [] }),
    number: a => ({ type: 'number', value: (a as { value: number }).value * 5 + 1000 }), match: () => ({ type: 'match', assign: {} }),
  };

  it.each(MINIGAME_IDS)('%s: every region and difficulty', (game: MinigameId) => {
    const rng = createRng(42);
    const missing: string[] = [];
    let slowest = 0;
    for (const base of contexts) for (const difficulty of [1, 2, 3] as Difficulty[]) {
      const where = `${game} ${base.region.id} tier ${base.config.tier} difficulty ${difficulty}`;
      if (!MINIGAMES[game].regionKinds.includes(base.region.kind)) continue;
      if (!isPlayable(base, game, difficulty)) { missing.push(where); continue; }
      const def = GAMES[game];
      const deck = learnDeck(base, game, difficulty, base.config.tier);
      expect(deck.length, where).toBeGreaterThan(0);
      expect(deck).toEqual(learnDeck(base, game, difficulty, base.config.tier));
      for (const answerMode of (['type', 'choice', 'map'] as AnswerMode[])) {
        const ctx: Ctx = { ...base, config: { ...base.config, options: { ...base.config.options, answerMode } } };
        if (answerMode !== 'type' && !['flag-name', 'territory-name', 'capital-name'].includes(game)) continue;
        for (let i = 0; i < (def.items ? Math.min(deck.length, 60) : 6); i++) {
          const t0 = performance.now();
          const key = def.items ? (deck.length <= 60 ? deck[i]! : rng.pick(def.items(ctx, difficulty))) : def.draw!(ctx, rng, difficulty)!;
          const round = def.make(ctx, key, rng, difficulty);
          slowest = Math.max(slowest, performance.now() - t0);
          const what = `${where} ${key}`;
          expect(round, what).not.toBeNull();
          const { question: q, solution, grade } = round!;
          expect(JSON.stringify(q), what).not.toMatch(/undefined|NaN|:""/);
          const right = rightAnswer(q, solution, ctx.allCities);
          expect(grade(right)?.score, `${what} ${JSON.stringify(right)}`).toBeCloseTo(1, 6);
          expect(grade(right)!.detail).toBeTruthy();
          if ('choices' in q && q.choices) {
            expect(new Set(q.choices.map(c => c.label)).size, what).toBe(q.choices.length);
            expect(q.choices.length, what).toBeGreaterThanOrEqual(Math.min(def.items!(ctx, difficulty).length, 3));
            for (const c of q.choices) expect(grade({ type: 'territory', id: c.id })!.score, what).toBe(c.id === (solution as { id: string }).id ? 1 : 0);
          } else {
            const bad = right.type === 'city' ? { type: 'city' as const, id: ctx.allCities.find(c => distanceKm(c.at, (q as { origin: [number, number] }).origin) < 400)!.id }
              : right.type === 'territory' ? { type: 'territory' as const, id: ctx.pool.find(t => t.id !== right.id && !flagTwin(t.id, right.id))!.id }
                : wrong[right.type]!(right);
            const g = grade(bad);
            expect(g, `${what} ${JSON.stringify(bad)}`).not.toBeNull();
            expect(g!.score, `${what} ${JSON.stringify(bad)}`).toBeLessThan(0.5);
          }
          if (solution.type === 'path') { expect(solution.ids.length, what).toBeGreaterThanOrEqual(1); expect(solution.ids.length, what).toBeLessThanOrEqual(12); }
        }
      }
    }
    console.log(`${game}: slowest ${slowest.toFixed(0)} ms; not playable: ${missing.join('; ') || 'none'}`);
    expect(slowest).toBeLessThan(1000);
  }, 120_000);

  it('separate landmasses: the table fits the map', async () => {
    const geo = await data.geo('world');
    const { borders, allCities } = contexts[0]!;
    const problems: string[] = [];
    for (const [country, places] of placesByCountry(borders, allCities)) {
      const shape = geo.features.find(f => f.id === country);
      if (!shape) continue;
      const pieces = landmasses(shape.geometry);
      // Each real piece must have exactly one name in the table, and the other way round.
      const nameOf = new Map<number, string>(), pieceOf = new Map<string, number>();
      for (const { at, what } of places) {
        const piece = pieceAt(pieces, at), name = landmassOf(country, at);
        if ((nameOf.get(piece) ?? name) !== name || (pieceOf.get(name) ?? piece) !== piece) problems.push(`${country} ${what} at ${at}: ${name}, piece ${piece} ${pieces[piece]!.box}`);
        else { nameOf.set(piece, name); pieceOf.set(name, piece); }
      }
    }
    expect(problems).toEqual([]);
  }, 60_000);

  it('routes never jump between separate parts of a country', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!;
    const capital = (id: string) => ctx.cityById.get(ctx.countries.get(id)!.capitalId!)!;
    const via = (a: string, b: string, only?: string[]) => shortestRoute(capital(a), capital(b), ctx.borders, only)?.ids;
    expect(via('AGO', 'COG', [])).toBeUndefined(); // only Cabinda touches Congo
    expect(via('GAB', 'AGO')).toContain('COD');
    expect(via('PRT', 'TUN')).not.toContain('MAR');
    expect(via('POL', 'RUS')!.length).toBeGreaterThan(0);
    expect(via('ESP', 'MAR', [])).toBeUndefined();
    const round = GAMES['city-path'].make(ctx, `${capital('GAB').id}|${capital('AGO').id}`, createRng(1), 1)!;
    expect(round.grade({ type: 'path', ids: ['COG'] })).toMatchObject({ score: 0, detail: expect.stringContaining('cut off') });
    expect(round.grade({ type: 'path', ids: ['COG', 'COD'] })!.score).toBeGreaterThan(0.9);
  });

  it('starting the biggest learn game leaves room for others, and the second time is cheap', async () => {
    const fresh = new GameData(async p => JSON.parse(readFileSync(file(p), 'utf8')));
    const { regions } = await fresh.world();
    // Loading and parsing files is not what this is about.
    await Promise.all([fresh.cities(), fresh.borders(), ...regions.filter(r => r.kind === 'country').map(r => fresh.sub(r.country!))]);
    const start = async () => {
      const s = new GameSession(config({ mode: 'learn', tier: 3, difficulty: 3, regions: regions.map(r => r.id) }), players(1), { data: fresh, now: () => 0, seed: 1 });
      let worst = 0, last = performance.now(), blocks = 0;
      const timer = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last); last = n; blocks++; }, 1);
      const t0 = performance.now();
      await s.start();
      await new Promise(r => setTimeout(r, 2));
      clearInterval(timer);
      expect(s.view().phase).toBe('question');
      return { worst, total: performance.now() - t0, blocks, items: s.view().totalRounds };
    };
    const first = await start(), second = await start();
    console.log('learn start', first, second);
    expect(second.items).toBe(first.items);
    expect(first.blocks).toBeGreaterThan(5);
    // About 45 ms outside vitest; a fixed limit would fail on a busy machine.
    expect(first.worst).toBeLessThan(first.total / 2);
    expect(second.total).toBeLessThan(first.total / 2);
  }, 60_000);

  it('identical flags are known as such', () => {
    for (const ctx of contexts.filter(c => c.config.tier === 3 && c.region.id === 'world' || c.region.kind === 'country')) {
      const byFile = new Map<string, string>();
      for (const t of ctx.pool) {
        if (!t.flag || !existsSync(file(t.flag))) continue;
        const svg = readFileSync(file(t.flag), 'utf8'), twin = byFile.get(svg);
        if (twin) expect(flagTwin(twin, t.id), `${twin} and ${t.id} share a flag`).toBe(true);
        byFile.set(svg, t.id);
      }
    }
  });

  it('no name is accepted for a different territory', () => {
    for (const ctx of contexts.filter(c => c.region.id === 'world' ? c.config.tier === 3 : c.region.kind === 'country')) {
      const all = [...ctx.all.values()].map(t => [t.name, ...t.aliases]);
      for (const a of all) {
        const others = all.filter(o => o !== a);
        expect(matchesEntity(a[0]!, a, others), a[0]).toBe(true);
        for (const b of others) if (b[0] !== a[0]) expect(matchesEntity(b[0]!, a, others), `${b[0]} for ${a[0]}`).toBe(false);
      }
    }
  }, 120_000);
});
