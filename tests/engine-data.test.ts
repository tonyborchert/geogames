import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameData } from '../shared/data.ts';
import { distanceKm } from '../shared/geo.ts';
import { MINIGAMES } from '../shared/minigames.ts';
import { createRng } from '../shared/rng.ts';
import { matchesEntity, search } from '../shared/text.ts';
import { searchPlaces } from '../shared/places.ts';
import { landmassOf } from '../shared/landmass.ts';
import { shortestRoute } from '../shared/path.ts';
import { byFame, obscurity } from '../shared/fame.ts';
import { look, outlineTable, usable } from '../scripts/outlines.ts';
import { OUTLINES } from '../shared/outlines.table.ts';
import { buildCtx, GameSession, isPlayable, learnDeck } from '../shared/session.ts';
import { drawKey, flagTwin, type Ctx, type Difficulty } from '../shared/games/common.ts';
import { GAMES } from '../shared/games/index.ts';
import { MINIGAME_IDS, type Answer, type AnswerMode, type GameConfig, type MinigameId, type Tier } from '../shared/types.ts';
import { playableTable } from '../scripts/build-playable.ts';
import { DEFAULT_SURVIVAL, quickDuel } from '../shared/config.ts';
import { itemCount, learnCount } from '../shared/playable.ts';
import { LEARN, PLAYABLE } from '../shared/playable.table.ts';
import { config, panos, players, rightAnswer } from './fixtures/engine.ts';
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
        if (answerMode !== 'type' && !['flag-name', 'territory-name', 'outline-name', 'capital-name'].includes(game)) continue;
        for (let i = 0; i < (def.items ? Math.min(deck.length, 60) : 6); i++) {
          const t0 = performance.now();
          const key = def.items ? (deck.length <= 60 ? deck[i]! : rng.pick(def.items(ctx, difficulty))) : drawKey(def, ctx, rng, difficulty)!;
          const round = def.make(ctx, key, rng, difficulty);
          slowest = Math.max(slowest, performance.now() - t0);
          const what = `${where} ${key}`;
          expect(round, what).not.toBeNull();
          const { question: q, solution, grade } = round!;
          expect(JSON.stringify(q).replace('"territoryName":""', '').replace('"pano":""', ''), what).not.toMatch(/undefined|NaN|:""/);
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
      const s = new GameSession(config({ mode: 'learn', tier: 3, difficulty: 3, regions: regions.map(r => r.id) }), players(1), { data: fresh, now: () => 0, seed: 1, resolvePano: panos });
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

  it('the generated tables are up to date', async () => {
    expect(await outlineTable(data), 'shared/outlines.table.ts does not fit the data any more. Run: npm run playable').toEqual(OUTLINES);
    const now = await playableTable(data);
    for (const [fresh, table] of [[now.playable, PLAYABLE], [now.learn, LEARN]] as const) {
      const stale = Object.keys({ ...fresh, ...table }).filter(id => JSON.stringify(fresh[id]) !== JSON.stringify(table[id]));
      expect(stale, 'shared/playable.table.ts does not fit the data any more. Run: npm run playable').toEqual([]);
    }
  }, 60_000);

  it('outlines: shapes one can know, no dots and no plain boxes', async () => {
    const [easy, medium, hard] = OUTLINES.map(s => s.split(' ')) as [string[], string[], string[]];
    const all = [...easy, ...medium, ...hard];
    for (const id of ['ITA', 'NOR', 'GBR', 'JPN', 'IND', 'CHL', 'GRC', 'USA', 'US-FL', 'US-TX', 'US-MI']) expect(easy, id).toContain(id);
    for (const id of ['VAT', 'MCO', 'NRU', 'MDV', 'KIR', 'TUV', 'FSM', 'US-WY', 'US-CO']) expect(all, id).not.toContain(id);
    expect(new Set(all).size).toBe(all.length);
    const square: GeoJSON.Geometry = { type: 'Polygon', coordinates: [[[0, 0], [0, 4], [4, 4], [4, 0], [0, 0]]] };
    expect(usable(look(square))).toBe(false);
  });

  it('learning one place and one game: the count is exact, and made-up decks are neither tiny nor endless', async () => {
    const { regions } = await data.world();
    for (const { id } of regions) for (const game of MINIGAME_IDS) {
      const n = learnCount(id, game, 1);
      expect(n > 0, `${id} ${game}`).toBe(itemCount(id, game, 1) > 0);
      if (!n) continue;
      const s = new GameSession(config({ mode: 'learn', regions: [id], minigames: [game] }), players(1), { data, now: () => 0, seed: 1, resolvePano: panos });
      await s.start();
      expect(s.view().totalRounds, `${id} ${game}`).toBe(n);
      if (!GAMES[game].items) expect(n).toBeLessThanOrEqual(25);
    }
    for (const game of ['streetview', 'line-city', 'country-path', 'city-path', 'stat-guess', 'stat-match'] as const) expect(learnCount('europe', game, 1), game).toBeGreaterThanOrEqual(20);
  }, 60_000);

  /** Someone who needs `time` seconds and is right with the chance `right`, whatever is asked. */
  const survivor = async (seed: number, { time, right }: { time: number; right: number }, over = {}) => {
    const { countries } = await data.world(), cities = await data.cities();
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!, known = new Set(countries.map(t => t.id));
    const rng = createRng(seed * 7919);
    let t = 0, correct = 0, late = 0, full = 0;
    const s = new GameSession({ ...DEFAULT_SURVIVAL, ...over }, players(1), { data, now: () => t, seed });
    await s.start();
    const asked: number[] = [];
    while (s.view().phase === 'question' && asked.length < 1000) {
      const { question } = s.view(), { solution } = (s as unknown as { round: { solution: Parameters<typeof rightAnswer>[1] } }).round;
      const id = 'id' in solution && known.has(solution.id) ? solution.id : cities.find(c => ('id' in solution && c.id === solution.id) || ('at' in solution && c.at === solution.at))!.id;
      asked.push(obscurity(ctx, id));
      t += 1000 * time * (0.7 + 0.6 * rng.next());
      s.submit('p1', rng.next() < right ? rightAnswer(question!, solution, cities) : { type: 'skip' }, question!.id);
      s.tick();
      const { last, energy } = s.view();
      if (last?.questionId !== question!.id) break;
      if (last.correct) correct++;
      if (asked.length >= 8) { late++; if (energy!.value >= 97) full++; }
    }
    return { seconds: t / 1000, asked, correct, full: late ? full / late : 0 };
  };
  const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

  it('survival: a newcomer gets started, a good player is in danger, nobody goes on for ever', async () => {
    const people = { newcomer: { time: 8, right: 0.5 }, average: { time: 7, right: 0.75 }, good: { time: 5, right: 0.9 }, flawless: { time: 4, right: 1 }, guessing: { time: 0.7, right: 0.25 } };
    const table: Record<string, { seconds: number; correct: number; full: string }> = {};
    for (const [name, person] of Object.entries(people)) {
      const games = [];
      for (let seed = 1; seed <= 75; seed++) games.push(await survivor(seed, person));
      table[name] = { seconds: Math.round(median(games.map(g => g.seconds))), correct: median(games.map(g => g.correct)), full: median(games.map(g => g.full)).toFixed(2) };
    }
    console.log('survival, medians', JSON.stringify(table));
    const { newcomer, average, good, flawless, guessing } = table as Record<keyof typeof people, (typeof table)[string]>;
    expect(newcomer.correct).toBeGreaterThanOrEqual(3); expect(newcomer.seconds).toBeGreaterThanOrEqual(45); expect(newcomer.seconds).toBeLessThanOrEqual(65);
    expect(average.correct).toBeGreaterThanOrEqual(9); expect(average.correct).toBeLessThanOrEqual(12);
    expect(good.seconds).toBeGreaterThanOrEqual(120); expect(good.seconds).toBeLessThanOrEqual(180);
    expect(Number(good.full)).toBeLessThanOrEqual(0.25);
    expect(flawless.seconds).toBeGreaterThanOrEqual(240); expect(flawless.seconds).toBeLessThanOrEqual(305);
    expect(guessing.seconds).toBeLessThan(25);
  }, 60_000);

  it('no place comes back within 15 questions, whatever the minigame, and as late as possible in small pools', async () => {
    const run = async (over: Partial<GameConfig>, seed: number) => {
      const s = new GameSession(config({ mode: 'versus', rounds: 60, ...over }), players(1), { data, now: () => 0, seed, resolvePano: panos });
      await s.start();
      const last = new Map<string, number>();
      let gap = Infinity;
      for (let n = 1; n <= 60 && s.view().phase !== 'finished'; n++) {
        const { regionId } = s.view().question!;
        const ctx = contexts.find(c => c.region.id === regionId && c.config.tier === (c.region.kind === 'country' ? 1 : over.tier ?? 1))!;
        const { round } = s as unknown as { round: { question: Record<string, unknown>; solution: Record<string, unknown> } };
        const q = round.question, ids = [q.territoryId, round.solution.id, q.from, q.to].flatMap(x => (x && typeof x === 'object' ? [(x as { country: string }).country] : typeof x === 'string' ? [x] : []));
        const cities = ids.map(id => ctx.cityById.get(id)).filter(c => c !== undefined);
        if (q.game === 'city-locate') cities.push(ctx.allCities.find(c => c.at === round.solution.at)!);
        const about = new Set([...ids.filter(id => ctx.all.has(id)), ...cities.map(c => (ctx.region.kind === 'country' ? c.sub! : c.country))]);
        for (const id of about) { gap = Math.min(gap, n - (last.get(id) ?? -Infinity)); last.set(id, n); }
        s.submit('p1', { type: 'skip' }); if (s.view().phase === 'reveal') s.next('p1');
        while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0));
      }
      return gap;
    };
    const quick = DEFAULT_SURVIVAL.minigames;
    for (let seed = 1; seed <= 20; seed++) {
      expect(await run({ ...DEFAULT_SURVIVAL, difficulty: 1 }, seed), `survival ${seed}`).toBeGreaterThan(15);
      expect(await run({ minigames: quick }, seed), `versus ${seed}`).toBeGreaterThan(15);
      expect(await run({ minigames: quick, regions: ['europe', 'DEU'] }, seed), `two places ${seed}`).toBeGreaterThan(13);
      expect(await run({ minigames: ['flag-name', 'territory-name', 'territory-click', 'stat-guess', 'country-path'] }, seed), `puzzles ${seed}`).toBeGreaterThan(15);
      expect(await run({ minigames: quick, regions: ['DEU'] }, seed), `16 states ${seed}`).toBeGreaterThanOrEqual(12);
      expect(await run({ minigames: quick, regions: ['AUT'] }, seed), `9 states ${seed}`).toBeGreaterThanOrEqual(6);
    }
  }, 60_000);

  it('suggestions: what starts with the letters comes first, official long names stay out of it', async () => {
    const { countries } = await data.world(), cities = await data.cities();
    const names = (t: { name: string; aliases: string[] }) => [t.name, ...t.aliases];
    const country = (q: string) => search(q, countries, names, 7).map(t => t.name), city = (q: string) => search(q, cities, names, 7).map(t => t.name);
    expect(country('chi').slice(0, 2).sort()).toEqual(['Chile', 'China']);
    expect(country('chi')).toEqual(expect.not.arrayContaining(['Hong Kong'])); expect(country('chi')).not.toContain('Macau');
    expect(country('republ')).toHaveLength(3); // only where it is in the main name
    expect(country('republik ch')).toContain('Taiwan'); expect(country('vereinigte')).toContain('United Arab Emirates');
    expect(city('par')[0]).toBe('Paris');
    expect(city('par')).not.toContain('Asunción');
    expect(city('par').every(n => n.startsWith('Par'))).toBe(true);
    expect(country('gui').slice(0, 2)).toEqual(['Guinea', 'Guinea-Bissau']);
    expect(country('schwe')).toEqual(expect.arrayContaining(['Switzerland', 'Sweden']));
    expect(country('holl')).toEqual(['Netherlands']); expect(country('amer')).toContain('United States'); expect(country('brit')).toContain('United Kingdom');
  });

  it('places to play in are found by any name, German too', async () => {
    const { countries, regions } = await data.world();
    const ids = (q: string) => searchPlaces(q, regions, countries).map(h => h.id);
    for (const [q, id] of [['schweiz', 'CHE'], ['deutschland', 'DEU'], ['ger', 'DEU'], ['holland', 'NLD'], ['Südamerika', 'south-america'], ['suedamerika', 'south-america'], ['europa', 'europe'], ['naher osten', 'middle-east'],
      ['welt', 'world'], ['karibik', 'caribbean'], ['usa', 'USA'], ['swizerland', 'CHE']] as const) expect(ids(q)[0], q).toBe(id);
    expect(searchPlaces('portugal', regions, countries)).toEqual([{ id: 'europe', via: 'Portugal' }]);
    expect(searchPlaces('jamaika', regions, countries)[0]).toMatchObject({ id: 'caribbean', via: 'Jamaica' });
    expect(ids('ch').slice(0, 2)).toContain('CHN');
    expect(ids('xyzxyz')).toEqual([]); expect(ids('')).toEqual([]);
    expect(searchPlaces('germ', regions)).toEqual([{ id: 'DEU' }]);
  });

  it('only on the whole globe the question says which side to look at', async () => {
    const at = (region: string, game: MinigameId, key: string) => {
      const c = contexts.find(x => x.region.id === region)!;
      return (GAMES[game].make({ ...c, config: { ...c.config, options: { ...c.config.options, answerMode: 'map' } } }, key, createRng(1), 1)!.question as { view?: number }).view;
    };
    for (const game of ['territory-click', 'flag-name'] as const) {
      expect([at('world', game, 'BRA'), at('world', game, 'FRA'), at('world', game, 'JPN'), at('world', game, 'NZL')]).toEqual([0, 1, 2, 2]);
      expect(at('europe', game, 'FRA')).toBeUndefined();
    }
    const paris = (await data.cities()).find(c => c.capitalOf.includes('FRA'))!.id;
    expect(at('world', 'city-locate', paris)).toBe(1); expect(at('europe', 'city-locate', paris)).toBeUndefined();
  });

  it('naming the country is no answer to what its capital is', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!;
    for (const id of GAMES['capital-name'].items!(ctx, 1)) {
      const t = ctx.all.get(id)!, q = GAMES['capital-name'].make(ctx, id, createRng(1), 1)!, city = (q.solution as { name: string }).name;
      if (!city.startsWith(t.name) && city !== t.name) expect(q.grade({ type: 'text', text: t.name })!.score, t.name).toBe(0);
    }
  });

  it('survival gets harder all the way', async () => {
    const o: number[][] = Array.from({ length: 6 }, () => []);
    for (let seed = 1; seed <= 60; seed++) (await survivor(seed, { right: 1, time: 1 })).asked.slice(0, 48).forEach((a, i) => o[Math.floor(i / 8)]!.push(a));
    const mean = o.map(x => x.reduce((a, b) => a + b, 0) / x.length);
    console.log('survival, how little known by eights:', mean.map(x => x.toFixed(2)).join(' '));
    expect(mean[0]).toBeLessThan(0.15);
    for (let i = 1; i < 5; i++) expect(mean[i]).toBeGreaterThan(mean[i - 1]! + 0.03);
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!, rank = [...byFame(ctx, ctx.pool.map(t => t.id)).keys()];
    expect(rank.indexOf('FRA')).toBeLessThan(25); expect(rank.indexOf('TKL')).toBeGreaterThan(200);
  }, 60_000);

  it('whatever the table offers starts, whatever it does not is an error', async () => {
    const { regions } = await data.world();
    for (const { id } of regions) for (const game of MINIGAME_IDS) for (const tier of [1, 2, 3] as const) for (const difficulty of [1, 3] as const) {
      const s = new GameSession(config({ mode: 'versus', regions: [id], minigames: [game], tier, difficulty }), players(1), { data, now: () => 0, seed: 1, resolvePano: panos });
      await s.start();
      if (itemCount(id, game, tier)) expect(s.view().phase, `${id} ${game} ${tier} ${difficulty}`).toBe('question');
    }
    for (const [id, game] of [['caribbean', 'country-path'], ['DEU', 'city-path'], ['atlantis', 'flag-name'], ['constructor', 'flag-name']] as const) expect(itemCount(id, game, 1), id).toBe(0);
  }, 60_000);

  it('quick duels have enough to ask', () => {
    expect(quickDuel('territory-click', 'pacific-islands').tier).toBe(2);
    expect(quickDuel('territory-click', 'europe').tier).toBe(1);
    for (const ctx of contexts) for (const game of MINIGAME_IDS) {
      const n = (t: Tier) => itemCount(ctx.region.id, game, t), { tier } = quickDuel(game, ctx.region.id);
      expect(n(tier) >= 10 || n(tier) === Math.max(n(1), n(2), n(3)), `${ctx.region.id} ${game}`).toBe(true);
    }
  });

  it('border hop never needs an exclave', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 2)!;
    const make = (key: string) => GAMES['country-path'].make(ctx, key, createRng(1), 1);
    expect(make('CHN|DEU')).toBeNull(); // two by way of Kaliningrad, three on foot
    expect((make('CHN|SVK')!.solution as { ids: string[] }).ids).toEqual(['RUS', 'UKR']);
    for (const c of contexts.filter(x => x.region.kind !== 'country')) for (const difficulty of [1, 2, 3] as const) {
      for (const key of GAMES['country-path'].every!(c, difficulty)) {
        const [from, to] = key.split('|') as [string, string];
        expect(new Set([from, to])).not.toEqual(new Set(['RUS', 'DEU']));
      }
      for (const key of GAMES['country-path'].every!(c, difficulty).slice(0, 150)) {
        const r = GAMES['country-path'].make(c, key, createRng(1), difficulty);
        expect(r, key).not.toBeNull();
        const { ids } = r!.solution as { ids: string[] }, stops = [key.split('|')[0]!, ...ids, key.split('|')[1]!].join('>');
        expect(ids).toHaveLength((r!.question as { optimal: number }).optimal);
        expect(stops).not.toMatch(/RUS>(POL|LTU)|(POL|LTU)>RUS|AGO>COG|COG>AGO|ESP>MAR|MAR>ESP|AZE>TUR|TUR>AZE/);
      }
    }
    // A player may still use one: plain adjacency counts, and is not punished.
    const r = make('CHN|POL') ?? make('CHN|SVK')!;
    expect(r.grade({ type: 'path', ids: ['RUS', 'POL'] })!.score).toBe(1);
  });

  it('questions do not contain their answer', () => {
    for (const ctx of contexts) {
      for (const key of GAMES['capital-name'].items!(ctx, 1)) {
        const q = GAMES['capital-name'].make(ctx, key, createRng(1), 1)!, name = (q.solution as { name: string }).name;
        const { territoryName } = q.question as { territoryName: string };
        if (ctx.region.kind === 'country') expect(territoryName.includes(name), `${name} / ${territoryName}`).toBe(false);
        else expect(territoryName).not.toBe(name);
      }
      for (const key of GAMES['city-locate'].items!(ctx, 1)) {
        const q = GAMES['city-locate'].make(ctx, key, createRng(1), 1)!.question as { cityName: string; territoryName: string; isCapital: boolean };
        expect(q.territoryName).not.toBe(q.cityName);
        if (!q.territoryName) expect(q.isCapital).toBe(false);
      }
    }
    const names = (id: string) => { const c = contexts.find(x => x.region.id === id)!; return GAMES['capital-name'].items!(c, 1); };
    expect(names('RUS')).not.toContain('RU-OMS');
    expect(names('GBR')).not.toContain('GB-LND');
    expect(names('ZAF')).toContain('ZA-WC');
  });

  it('defensible capitals count, but only for their own country', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!;
    const score = (id: string, text: string) => GAMES['capital-name'].make(ctx, id, createRng(1), 1)!.grade({ type: 'text', text })!.score;
    for (const [id, ...ok] of [['IND', 'Delhi', 'New Delhi'], ['BOL', 'La Paz', 'Sucre'], ['ZAF', 'Cape Town', 'Pretoria', 'bloemfontain'], ['NLD', 'The Hague', 'Den Haag', 'Amsterdam'], ['LKA', 'Colombo'], ['MYS', 'Putrajaya']]) {
      for (const text of ok) expect(score(id!, text), `${text} for ${id}`).toBe(1);
    }
    const everyone = GAMES['capital-name'].items!(ctx, 1);
    for (const [text, own] of [['Delhi', 'IND'], ['La Paz', 'BOL'], ['Cape Town', 'ZAF'], ['The Hague', 'NLD'], ['Jerusalem', 'PSE ISR'], ['Malabo', 'GNQ'], ['Aden', 'YEM'], ['Colombo', 'LKA']] as const) {
      expect(everyone.filter(id => score(id, text) > 0 && !own.includes(id)), text).toEqual([]);
    }
  });

  it('no table of stats can be calculated from itself', () => {
    const rng = createRng(3);
    for (const ctx of contexts) for (const difficulty of [1, 2, 3] as const) for (let i = 0; i < 15; i++) {
      const stats = GAMES['stat-match'].draw!(ctx, rng, difficulty)?.split('|')[0]!.split(',') ?? [];
      for (const set of [['population', 'area', 'density'], ['gdp', 'population', 'gdpPerCapita']]) expect(set.every(x => stats.includes(x)), stats.join()).toBe(false);
    }
  });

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
