import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameData } from '../shared/data.ts';
import { distanceKm } from '../shared/geo.ts';
import { MINIGAMES, usualSeconds } from '../shared/minigames.ts';
import { createRng } from '../shared/rng.ts';
import { matchesEntity, search } from '../shared/text.ts';
import { searchPlaces } from '../shared/places.ts';
import { landmassOf, mainPart } from '../shared/landmass.ts';
import { shortestRoute } from '../shared/land.ts';
import { byFame, cityObscurity, countryRanks, knownCities, namesakes, obscurity, subjects, worldObscurity } from '../shared/fame.ts';
import { look, outlineTable, usable } from '../scripts/outlines.ts';
import { OUTLINES } from '../shared/outlines.table.ts';
import { buildCtx, climb, GameSession, isPlayable, learnDeck } from '../shared/session.ts';
import { drawKey, flagTwin, type Ctx, type Difficulty } from '../shared/games/common.ts';
import { GAMES } from '../shared/games/index.ts';
import { MINIGAME_IDS, type Answer, type AnswerMode, type GameConfig, type MinigameId, type Tier } from '../shared/types.ts';
import { playableTable } from '../scripts/build-playable.ts';
import { DEFAULT_SURVIVAL, quickDuel } from '../shared/config.ts';
import { itemCount, learnCount } from '../shared/playable.ts';
import { LEARN, PLAYABLE } from '../shared/playable.table.ts';
import { config, panos, players, rightAnswer, go, secret } from './fixtures/engine.ts';
import { destination, sectorScore } from '../shared/geo.ts';
import { FAMOUS_CITIES } from '../shared/famous.ts';

const file = (p: string) => new URL(`../public/data/${p}`, import.meta.url);
const ready = existsSync(file('world.json'));
const contexts: Ctx[] = [];

/** Every region in every tier, with the real data. */
describe.runIf(ready)('real data', () => {
  const data = new GameData(async p => JSON.parse(readFileSync(file(p), 'utf8')));
  beforeAll(async () => {
    const [world, allCities, land] = await Promise.all([data.world(), data.cities(), data.land()]);
    const base = { allCities, land, statDefs: world.statDefs, countries: new Map(world.countries.map(t => [t.id, t])), cityById: new Map(allCities.map(c => [c.id, c])) };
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
          if (game === 'line-city') expect(grade(right)!.score, what).toBeGreaterThanOrEqual(0.8);
          else expect(grade(right)?.score, `${what} ${JSON.stringify(right)}`).toBeCloseTo(1, 6);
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

  it('routes never jump between separate parts of a country', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!;
    const capital = (id: string) => ctx.cityById.get(ctx.countries.get(id)!.capitalId!)!;
    const via = (a: string, b: string, only?: string[]) => shortestRoute(capital(a), capital(b), ctx.land!, only)?.ids;
    expect(via('AGO', 'COG', [])).toBeUndefined(); // only Cabinda touches Congo
    expect(via('GAB', 'AGO')).toContain('COD');
    expect(via('PRT', 'TUN')).not.toContain('MAR');
    expect(via('POL', 'RUS')!.length).toBeGreaterThan(0);
    expect(via('ESP', 'MAR', [])).toBeUndefined();
    const round = GAMES['city-path'].make(ctx, `${capital('GAB').id}|${capital('AGO').id}`, createRng(1), 1)!;
    expect(round.grade({ type: 'path', ids: ['COG'] })).toEqual({ score: expect.closeTo(0.245), detail: '1 of 2' });
    expect(round.grade({ type: 'path', ids: ['COG', 'COD'] })!.score).toBeGreaterThan(0.9);
  });

  it('starting the biggest learn game leaves room for others, and the second time is cheap', async () => {
    const fresh = new GameData(async p => JSON.parse(readFileSync(file(p), 'utf8')));
    const { regions } = await fresh.world();
    // Loading and parsing files is not what this is about.
    await Promise.all([fresh.cities(), fresh.land(), ...regions.filter(r => r.kind === 'country').map(r => fresh.sub(r.country!))]);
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

  /**
   * Someone who answers in `pace` times the usual time, give or take 30 %, and is right with the chance `right` at first and `later` once
   * the climb from easy to hard has come to `at`. A right pin is 60 to 340 km off and a right figure by some 15 %; a miss is a skip.
   * Reveals do not count as time.
   */
  const QUICK: MinigameId[] = ['flag-name', 'territory-name', 'outline-name', 'capital-name', 'city-locate', 'territory-click'];
  interface Person { pace: number; right: number; later: number; at: number }
  const PEOPLE = {
    newcomer: { pace: 1.15, right: 0.85, later: 0.35, at: 0.5 }, average: { pace: 1, right: 0.95, later: 0.6, at: 1 }, good: { pace: 0.72, right: 1, later: 0.75, at: 1 },
    flawless: { pace: 0.57, right: 1, later: 1, at: 1 }, guessing: { pace: 0.12, right: 0.25, later: 0.25, at: 1 },
  } satisfies Record<string, Person>;
  const survivor = async (seed: number, { pace, right, later, at }: Person, over = {}) => {
    const cities = await data.cities(), rng = createRng(seed * 7919);
    let t = 0, correct = 0, seconds = 0, middle = 0, high = 0;
    const s = new GameSession({ ...DEFAULT_SURVIVAL, ...over }, players(1), { data, now: () => t, seed, resolvePano: panos });
    const items = watch(s);
    await s.start();
    const asked: number[] = [], games: MinigameId[] = [], curve: [start: number, end: number, after: number][] = [];
    while (asked.length < 1000) {
      while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0));
      if (games.includes('streetview') || s.view().question?.game === 'streetview') await new Promise(r => setTimeout(r, 0));
      const { phase, question, energy } = s.view(), n = asked.length;
      if (phase !== 'question' || !question || !energy) break;
      const { solution } = secret(s), { ctx, key } = items[n]!;
      asked.push(obscurity(ctx, key)); games.push(question.game);
      const time = pace * usualSeconds(question, solution) * (0.7 + 0.6 * rng.next()), before = energy.value, used = Math.min(time, before / energy.drainPerSec);
      for (let i = 0.5; i < 20; i++) { const e = before - (i / 20) * used * energy.drainPerSec; if (e > 70) high += used / 20; else if (e >= 35 && e <= 65) middle += used / 20; }
      seconds += used; t += 1000 * time;
      const chance = right + (later - right) * Math.min(1, climb(n) / at), off = 0.15 * (2 * rng.next() - 1);
      const answer: Answer = solution.type === 'point' ? { type: 'point', at: destination(solution.at, 360 * rng.next(), 60 + 280 * rng.next()) }
        : solution.type === 'number' ? { type: 'number', value: solution.value * (1 + off) } : rightAnswer(question, solution, cities);
      s.submit('p1', rng.next() >= chance ? { type: 'skip' } : answer, question.id);
      s.tick();
      const end = before - time * energy.drainPerSec, { last, energy: after } = s.view();
      curve.push([before, Math.max(0, end), after!.value]);
      if (last?.questionId !== question.id) break;
      if (last.correct) correct++;
      go(s);
    }
    return { seconds, asked, games, curve, correct, middle: middle / seconds, high: high / seconds };
  };
  type Item = { ctx: Ctx; game: MinigameId; key: string };
  /** Everything a session makes up, in the order it is asked. */
  const watch = (s: GameSession): Item[] => {
    const items: Item[] = [], inner = s as unknown as { note(i: Item): void }, note = inner.note.bind(s);
    inner.note = i => { items.push(i); note(i); };
    return items;
  };
  const hardness = ({ ctx, game, key }: Item) => obscurity(ctx, key) + (GAMES[game].extra?.(ctx, key, 1) ?? 0);
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]!;

  type Curve = Awaited<ReturnType<typeof survivor>>['curve'];
  /**
   * `escapes`: share of the questions from the 8th on, without the last one, that end below 30. `cliff`: how often a question begun at 60 or
   * more is followed by the end within four.
   */
  const shape = (curves: Curve[]) => {
    const later = curves.flatMap(c => c.slice(7, -1)), tops = curves.flatMap(c => c.flatMap((q, i) => (q[0] >= 60 ? [i + 4 >= c.length] : [])));
    const share = (list: boolean[]) => Math.round((100 * list.filter(Boolean).length) / Math.max(1, list.length)) / 100;
    return { escapes: share(later.map(q => q[1] < 30)), cliff: share(tops) };
  };
  const runs = async (person: Person, n: number, over = {}) => {
    const all: Awaited<ReturnType<typeof survivor>>[] = [];
    for (let seed = 1; seed <= n; seed++) all.push(await survivor(seed, person, over));
    const of = (f: (r: (typeof all)[number]) => number) => Math.round(100 * median(all.map(f))) / 100;
    return { seconds: Math.round(of(r => r.seconds)), questions: of(r => r.asked.length), correct: of(r => r.correct), middle: of(r => r.middle), high: of(r => r.high), ...shape(all.map(r => r.curve)), typical: all.find(r => r.seconds === median(all.map(x => x.seconds)))!.curve.map(q => q.map(Math.round).join('>')).join(' ') };
  };

  it.each([['default', {}], ['quick minigames', { minigames: QUICK }]] as const)('survival, %s: tense from the first second, but nobody drowns at once or floats for ever', async (setup, over) => {
    const table = {} as Record<keyof typeof PEOPLE, Awaited<ReturnType<typeof runs>>>;
    for (const name of Object.keys(PEOPLE) as (keyof typeof PEOPLE)[]) table[name] = await runs(PEOPLE[name], 75, over);
    console.log(`survival, ${setup}, medians`, JSON.stringify(table));
    const { newcomer, average, good, flawless, guessing } = table;
    expect(newcomer.seconds).toBeGreaterThanOrEqual(28); expect(newcomer.seconds).toBeLessThanOrEqual(47);
    expect(average.seconds).toBeGreaterThanOrEqual(70); expect(average.seconds).toBeLessThanOrEqual(100);
    expect(good.seconds).toBeGreaterThanOrEqual(120); expect(good.seconds).toBeLessThanOrEqual(150);
    expect(flawless.seconds).toBeLessThanOrEqual(240);
    expect(guessing.seconds).toBeLessThan(20);
    // No plateau: between 35 and 65 % most of the time, hardly ever above 70 %, with narrow escapes, and no sudden end from high up.
    for (const player of [average, good]) { expect(player.high).toBeLessThan(0.1); expect(player.middle).toBeGreaterThan(0.55); expect(player.escapes).toBeGreaterThan(1 / 6); }
    // From high up it is no likelier to be over within four questions than from anywhere else in the run.
    expect(good.cliff).toBeLessThan(4 / good.questions);
  }, 120_000);

  it('survival: no minigame alone is a trap or a refuge', async () => {
    const rows: string[] = [];
    for (const game of MINIGAME_IDS) {
      const r = await runs(PEOPLE.average, 40, { minigames: [game] });
      rows.push(`${game} ${JSON.stringify({ ...r, typical: undefined })}`);
      expect(r.seconds, rows.at(-1)).toBeGreaterThanOrEqual(55); expect(r.seconds, rows.at(-1)).toBeLessThanOrEqual(130);
      expect(r.high, rows.at(-1)).toBeLessThan(0.1);
      const guess = await runs(PEOPLE.guessing, 15, { minigames: [game] });
      // One in four is what blind guessing gives with choices; nobody pins one scene in four within 340 km.
      expect(guess.seconds, `${game} guessing`).toBeLessThan(['streetview', 'line-city', 'country-path', 'city-path', 'stat-match'].includes(game) ? 45 : 20);
      const best = await runs(PEOPLE.flawless, 8, { minigames: [game] });
      rows.push(`  guessing ${guess.seconds} s, flawless ${best.seconds} s`);
      expect(best.seconds, `${game} flawless`).toBeLessThan(270);
    }
    console.log(`survival, average player, one minigame alone:\n${rows.join('\n')}`);
  }, 120_000);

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
        s.submit('p1', { type: 'skip' }); if (s.view().phase === 'reveal') go(s);
        while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0));
      }
      return gap;
    };
    const quick = QUICK;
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

  it('naming the country is no answer to what its capital is', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!;
    for (const id of GAMES['capital-name'].items!(ctx, 1)) {
      const t = ctx.all.get(id)!, q = GAMES['capital-name'].make(ctx, id, createRng(1), 1)!, city = (q.solution as { name: string }).name;
      if (!city.startsWith(t.name) && city !== t.name) expect(q.grade({ type: 'text', text: t.name })!.score, t.name).toBe(0);
    }
  });

  it('survival gets harder all the way', async () => {
    const o: number[][] = Array.from({ length: 6 }, () => []), levels: Record<1 | 2 | 3, number>[] = Array.from({ length: 40 }, () => ({ 1: 0, 2: 0, 3: 0 }));
    for (let seed = 1; seed <= 60; seed++) {
      (await survivor(seed, PEOPLE.flawless)).asked.slice(0, 48).forEach((a, i) => o[Math.floor(i / 8)]!.push(a));
      const all = await survivor(seed, PEOPLE.flawless, { minigames: MINIGAME_IDS.filter(g => ['territory-name', 'flag-name', 'outline-name', 'city-locate', 'stat-guess'].includes(g)) });
      all.games.slice(0, 40).forEach((g, i) => levels[i]![MINIGAMES[g].level]++);
      for (const x of all.asked.slice(0, 5)) expect(x).toBeLessThan(0.15);
    }
    const share = (from: number, to: number, l: 1 | 2 | 3) => levels.slice(from, to).reduce((n, x) => n + x[l], 0) / (60 * (to - from));
    expect(share(0, 2, 1)).toBe(1);
    expect(share(2, 12, 2)).toBeGreaterThan(0.25); expect(share(0, 5, 3)).toBe(0); expect(share(5, 12, 3)).toBeGreaterThan(0.15);
    expect(share(25, 40, 3)).toBeGreaterThan(0.3); expect(share(25, 40, 1)).toBeLessThan(0.3);
    // Only hard games chosen: they start with the best-known places.
    for (let seed = 1; seed <= 10; seed++) expect((await survivor(seed, PEOPLE.flawless, { minigames: ['outline-name'] })).asked[0]).toBeLessThan(0.2);
    const eights = o.map(mean);
    console.log('survival, how little known by eights:', eights.map(x => x.toFixed(2)).join(' '));
    expect(eights[0]).toBeLessThan(0.15);
    for (let i = 1; i < 4; i++) expect(eights[i]).toBeGreaterThan(eights[i - 1]! + 0.03);
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!, rank = [...byFame(ctx, ctx.pool.map(t => t.id)).keys()];
    expect(rank.indexOf('FRA')).toBeLessThan(25); expect(rank.indexOf('TKL')).toBeGreaterThan(200);
  }, 60_000);

  it.each(['survival', 'versus', 'learn'] as const)('%s: easy first, then harder, in every minigame', async mode => {
    const rows: string[] = [];
    for (const game of MINIGAME_IDS) for (const region of ['world', 'europe']) {
      const thirds: number[][] = [[], [], []];
      for (let seed = 1; seed <= 12; seed++) {
        const s = new GameSession(config({ mode, minigames: [game], regions: [region], tier: 2, rounds: 15 }), players(1), { data, now: () => 0, seed, resolvePano: panos });
        const watched = watch(s);
        await s.start();
        for (let i = 0; mode !== 'learn' && i < 30 && s.view().phase !== 'finished'; i++) {
          while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0));
          const { round } = s as unknown as { round: { solution: Parameters<typeof rightAnswer>[1] } };
          s.submit('p1', mode === 'survival' ? rightAnswer(s.view().question!, round.solution, await data.cities()) : { type: 'skip' });
          go(s);
        }
        const { current, queue } = (s as unknown as { learn: { current: Item; queue: Item[] } }).learn;
        const items = mode === 'learn' ? [current, ...queue] : watched;
        items.forEach((x, i) => thirds[Math.floor((3 * i) / items.length)]!.push(hardness(x)));
      }
      const [a, b, c] = thirds.map(mean) as [number, number, number];
      rows.push(`${region} ${game} ${[a, b, c].map(x => x.toFixed(2)).join(' ')}`);
      expect(b, rows.at(-1)).toBeGreaterThan(a); expect(c, rows.at(-1)).toBeGreaterThan(a);
      // With two places a question, the known ones of Europe are used up for a while.
      if (region === 'world' || !['country-path', 'city-path', 'stat-match'].includes(game)) expect(c, rows.at(-1)).toBeGreaterThan(b);
    }
    console.log(`${mode}, how little known by thirds:\n${rows.join('\n')}`);
  }, 60_000);

  it('survival: nothing obscure before question 40, and no endless routes', async () => {
    const world = contexts.find(c => c.region.id === 'world' && c.config.tier === 3)!, ranks = countryRanks(world);
    const longest: Record<string, number[]> = { 'country-path': [0, 0, 0], 'city-path': [0, 0, 0] };
    for (let seed = 1; seed <= 30; seed++) {
      const routes = seed % 3 === 0;
      const s = new GameSession({ ...DEFAULT_SURVIVAL, minigames: routes ? ['country-path', 'city-path'] : seed % 3 === 1 ? QUICK : [...MINIGAME_IDS] }, players(1), { data, now: () => 0, seed, resolvePano: panos });
      const items = watch(s);
      await s.start();
      for (let n = 1; n <= (routes ? 80 : 39); n++) {
        do await new Promise(r => setTimeout(r, 0)); while (s.view().phase === 'loading');
        const { question } = s.view(), { solution } = secret(s), { ctx, key, game } = items[n - 1]!, about = `${n} ${game} ${key}`;
        if (solution.type === 'path') { const i = n <= 19 ? 0 : n <= 46 ? 1 : 2; longest[game]![i] = Math.max(longest[game]![i]!, solution.ids.length); }
        // Cities stand for themselves: Hong Kong is known to everybody.
        if (n < 40 && !['city-locate', 'line-city', 'streetview'].includes(game)) for (const id of subjects(ctx, key).filter(x => ctx.all.has(x))) { expect(ctx.all.get(id)!.tier, about).toBeLessThan(3); expect(ranks.get(id), about).toBeLessThan(game === 'stat-match' || routes ? 0.8 : 0.72); }
        if (n < 40 && ['city-locate', 'capital-name', 'line-city'].includes(game)) for (const id of key.split('|')) { const c = ctx.cityById.get(id) ?? ctx.cityById.get(ctx.all.get(id)?.capitalId ?? ''); if (c) expect(worldObscurity(ctx, c), about).toBeLessThan(game === 'capital-name' ? 0.8 : 0.75); } // Nassau is the limit
        s.submit('p1', rightAnswer(question!, solution, await data.cities()));
        go(s);
      }
    }
    expect(longest).toEqual({ 'country-path': [3, 4, 5], 'city-path': [3, 4, 4] });
  }, 60_000);

  it('the first cities are world-famous, not mostly capitals, and not neighbours', async () => {
    let capitals = 0, all = 0;
    const names = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const s = new GameSession(config({ mode: 'versus', rounds: 10, minigames: ['city-locate'], tier: 2 }), players(1), { data, now: () => 0, seed });
      const items = watch(s);
      await s.start();
      for (let i = 0; i < 9; i++) { s.submit('p1', { type: 'skip' }); go(s); }
      const cities = items.map(i => i.ctx.cityById.get(i.key)!);
      cities.slice(0, 5).forEach(c => { all++; names.add(c.name); if (c.capitalOf.includes(c.country)) capitals++; expect(cityObscurity(items[0]!.ctx, c), c.name).toBeLessThan(0.3); });
      cities.forEach((c, i) => cities.slice(0, i).forEach(o => expect(distanceKm(c.at, o.at), `${c.name} ${o.name}`).toBeGreaterThan(150)));
    }
    console.log('first cities:', [...names].join(', '), `(${Math.round((100 * capitals) / all)}% capitals)`);
    expect(capitals / all).toBeLessThan(0.36);
    // Fame, not size.
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 2)!, order = knownCities(ctx, 3).map(c => c.name);
    for (const known of ['Venice', 'San Francisco', 'Barcelona', 'Munich', 'Las Vegas']) for (const big of ['Surat', 'Shijiazhuang', 'Foshan', 'Kano']) expect(order.indexOf(known), `${known} ${big}`).toBeLessThan(order.includes(big) ? order.indexOf(big) : order.length);
    for (const f of FAMOUS_CITIES.trim().split(/[|\n]/)) expect(ctx.allCities.some(c => c.country === f.slice(0, 3) && c.name === f.slice(4).trim()), f).toBe(true);
  });

  it('a city is only asked if its name says which one', () => {
    const at = (id: string) => contexts.find(c => c.region.id === id && c.config.tier === (c.region.kind === 'country' ? 1 : 3))!;
    const asked = (id: string) => GAMES['city-locate'].items!(at(id), 3).map(x => at(id).cityById.get(x)!);
    const world = asked('world').map(c => c.name);
    for (const n of ['Birmingham', 'Córdoba', 'Valencia', 'San José', 'Santiago', 'Hyderabad', 'Cartagena', 'Tripoli', 'León']) expect(world, n).not.toContain(n);
    for (const n of ['Paris', 'London', 'Athens', 'Alexandria', 'Vancouver', 'Kansas City']) expect(world, n).toContain(n);
    expect(asked('europe').map(c => c.name)).toEqual(expect.arrayContaining(['Birmingham', 'Córdoba', 'Valencia']));
    expect(asked('USA').map(c => `${c.name} ${c.sub}`).filter(n => /^(Columbus|Aurora|Arlington) /.test(n))).toEqual([]);
    // London cannot be left out, so London in Canada is no miss; the middle of nowhere is.
    const ctx = at('world'), london = asked('world').find(c => c.name === 'London')!, other = namesakes(ctx, london)[0]!;
    const { grade } = GAMES['city-locate'].make(ctx, london.id, createRng(1), 1)!;
    expect(grade({ type: 'point', at: other.at })).toMatchObject({ score: 1, detail: expect.stringContaining('other London') });
    expect(grade({ type: 'point', at: [other.at[0], other.at[1] + 30] })!.score).toBeLessThan(0.1);
    expect(grade({ type: 'point', at: london.at })).toMatchObject({ score: 1 });
  });

  it('on the line: known cities close to it, over land', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 1)!, rng = createRng(5);
    for (const difficulty of [1, 2, 3] as const) for (let i = 0; i < 40; i++) {
      const key = GAMES['line-city'].draw!(ctx, rng, difficulty, i / 40)!, { question } = GAMES['line-city'].make(ctx, key, rng, difficulty)!;
      if (question.game !== 'line-city') throw new Error();
      const near = knownCities(ctx, 3).filter(c => sectorScore(question, c.at).score > 0.65);
      expect(near.length, key).toBeGreaterThanOrEqual(3);
    }
  });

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

  it('border hop: separate parts of a country count separately', () => {
    const ctx = contexts.find(c => c.region.id === 'world' && c.config.tier === 2)!;
    const make = (key: string) => GAMES['country-path'].make(ctx, key, createRng(1), 1)!;
    const best = (key: string) => (make(key).solution as { ids: string[] }).ids, score = (key: string, ...ids: string[]) => make(key).grade({ type: 'path', ids })!.score;
    // Russia touches Poland only at Kaliningrad, Angola the Republic of the Congo only at Cabinda, Spain Morocco only at Ceuta and Melilla.
    expect(best('CHN|SVK')).toEqual(['RUS', 'UKR']);
    expect(best('KAZ|POL')).toHaveLength(2); expect(score('KAZ|POL', 'RUS')).toBeCloseTo(0.49 / 2); expect(score('KAZ|POL', 'RUS', 'BLR')).toBe(1);
    expect(best('CHN|DEU')).toHaveLength(3); expect(score('CHN|DEU', 'RUS', 'POL')).toBeCloseTo((0.49 * 2) / 3); expect(score('CHN|DEU', 'RUS', 'UKR', 'POL')).toBe(1);
    // Both parts of Russia: one country, but the way between them goes over others.
    expect(score('CHN|DEU', 'RUS', 'LVA', 'LTU', 'POL')).toBeCloseTo(3 / 4);
    expect(best('GAB|AGO')).toEqual(['COG', 'COD']); expect(score('GAB|AGO', 'COG')).toBeCloseTo(0.49 / 2);
    for (const c of contexts) for (const difficulty of [1, 2, 3] as const) {
      const keys = GAMES['country-path'].every!(c, difficulty);
      for (const key of keys) for (const id of key.split('|')) expect(mainPart(id), key).not.toBeNull();
      for (const key of keys.slice(0, 150)) {
        const r = GAMES['country-path'].make(c, key, createRng(1), difficulty);
        expect(r, key).not.toBeNull();
        const { ids } = r!.solution as { ids: string[] };
        expect(ids).toHaveLength((r!.question as { optimal: number }).optimal);
        expect(r!.grade({ type: 'path', ids })!.score, key).toBe(1);
        if (ids.length > 1) for (const id of ids) expect(r!.grade({ type: 'path', ids: ids.filter(x => x !== id) })!.score, `${key} without ${id}`).toBeLessThan(0.5);
      }
    }
    expect(mainPart('MYS')).toBeNull(); expect(mainPart('IDN')).toBeNull();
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
      const stats = GAMES['stat-match'].draw!(ctx, rng, difficulty, rng.next())?.split('|')[0]!.split(',') ?? [];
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
