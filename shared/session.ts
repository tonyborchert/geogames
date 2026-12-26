import {
  CORRECT_THRESHOLD, type Answer, type AnswerResult, type City, type GameConfig, type LngLat, type MinigameId, type PlayerInfo,
  type PlayerState, type Question, type Region, type Reveal, type SessionView, type Territory, type Tier,
} from './types.ts';
import { parseAnswer } from './answer.ts';
import { DEFAULT_CONFIG, gamesFor } from './config.ts';
import type { GameData } from './data.ts';
import { MINIGAMES } from './minigames.ts';
import { createRng, hashString, type Rng } from './rng.ts';
import { drawKey, remember, spreadKm, type Ctx, type Difficulty, type Round } from './games/common.ts';
import { GAMES } from './games/index.ts';
import { atPano } from './games/places.ts';

export interface SessionDeps {
  data: GameData;
  now(): number;
  seed: number;
  resolvePano?(near: LngLat): Promise<{ pano: string; at: LngLat } | null>;
  /** Learn mode: what earlier games with this data already mastered, as given by masteredKeys(). It is not asked again. */
  mastered?: string[];
}

export const ENERGY = { max: 100, drain: 1.2, growth: 1.04, maxDrain: 5, gain: 24, loss: 8, paceSeconds: 25 };
/** Survival gets one step harder after this many rounds. */
const RAMP_ROUNDS = 6;
/** In team modes this score ends the round for everyone. */
const SOLVED = 0.95;
/** Learn mode asks this many puzzles per region for games without natural items, and at most MAX_ITEMS where there are. */
const DECK_SIZE = 10;
const MAX_ITEMS = 100;
const MAX_ITEMS_GAMES: MinigameId[] = ['city-locate'];
/** Street View lookups may hang; after this the satellite view is used instead. */
const PANO_TIMEOUT_MS = 8000;

interface Pair { ctx: Ctx; game: MinigameId }
interface Item extends Pair { key: string }
const masteredKey = (i: Item) => `${i.game}:${i.key}`;
/** `played`: has given an answer other than a skip. `left`: removed for good, kept only for the score table. */
interface Player extends Omit<PlayerState, 'answered'> { played: boolean; left: boolean }
/** How many players who left stay in the score table. */
const MAX_DEPARTED = 20;

export class GameSession {
  onChange: (() => void) | null = null;

  private config: GameConfig;
  private deps: SessionDeps;
  private rng: Rng;
  private players: Player[] = [];
  private phase: SessionView['phase'] = 'loading';
  private started = false;
  private error: string | undefined;
  private pairs: Pair[] = [];
  private roundNo = 0;
  private round: Round | null = null;
  private question: Question | null = null;
  private answers = new Map<string, AnswerResult>();
  private reveal: Reveal | null = null;
  private deadline: number | null = null;
  private streak = 0;
  private bestStreak = 0;
  private energy = ENERGY.max;
  private energyAt = 0;
  private lastDelta = 0;
  /** How often each question was asked, and which one came last. */
  private asked = new Map<string, number>();
  private last = '';
  private learn = { queue: [] as Item[], current: null as Item | null, total: 0, mastered: 0, missed: new Set<string>() };
  private mastered: Set<string>;
  /** Raised whenever pending async work becomes outdated. */
  private generation = 0;
  private pano: { since: number; giveUp(): void } | null = null;

  constructor(config: GameConfig, players: PlayerInfo[], deps: SessionDeps) {
    this.config = structuredClone(config);
    this.deps = deps;
    this.rng = createRng(deps.seed);
    this.mastered = new Set(deps.mastered);
    for (const p of players) this.join(p);
  }

  // ───────────── Commands ─────────────

  /** Loads the data and asks the first question. After an 'error' it may be called again to retry. */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const gen = ++this.generation;
    this.phase = 'loading';
    this.error = undefined;
    try {
      const { pairs, items } = await this.prepare(gen);
      if (gen !== this.generation) return;
      if (!pairs.length) throw new Error('None of the chosen games can be played in the chosen regions.');
      this.pairs = pairs;
      const queue = this.rng.shuffle(items.filter(i => !this.mastered.has(masteredKey(i))));
      this.learn = { queue, current: null, total: items.length, mastered: items.length - queue.length, missed: new Set() };
      if (this.config.mode === 'learn' && !queue.length) { this.end(); this.emit(); return; } // nothing left to learn
    } catch (e) {
      if (gen === this.generation) this.fail(e);
      return;
    }
    await this.ask();
  }

  submit(playerId: string, answer: Answer): void {
    if (this.settle()) return; // too late; a listener may even have moved on to the next question
    const p = this.player(playerId);
    if (this.phase !== 'question' || !p || !this.round || this.answers.has(playerId)) return;
    const clean = parseAnswer(answer);
    if (!clean) return;
    const grade = clean.type === 'skip' ? { score: 0, detail: 'Skipped' } : this.round.grade(clean);
    if (!grade) return;
    this.answers.set(playerId, { answer: clean, ...grade, correct: grade.score >= CORRECT_THRESHOLD });
    if (clean.type !== 'skip') p.played = true;
    const solved = this.config.mode !== 'versus' && grade.score >= SOLVED;
    if (solved || this.allAnswered()) this.finishRound();
    this.emit();
  }

  next(playerId: string): void {
    if (this.settle()) return; // the answer has only just appeared
    const p = this.player(playerId);
    if (this.phase !== 'reveal' || !p?.connected || p.ready) return;
    p.ready = true;
    this.advanceIfReady();
    this.emit();
  }

  finish(): void {
    if (this.phase === 'finished' || this.phase === 'error') return;
    this.end();
    this.emit();
  }

  addPlayer(p: PlayerInfo): void {
    this.settle();
    const known = this.player(p.id);
    if (!known) { this.join(p); this.emit(); return; }
    known.left = false;
    this.setConnected(p.id, true);
  }

  /**
   * Someone left for good. Whoever has answered something stays in the score table (the best MAX_DEPARTED of them),
   * everybody else disappears. addPlayer with the same id brings a kept player back.
   */
  removePlayer(playerId: string): void {
    this.settle();
    const p = this.player(playerId);
    if (!p || p.left) return;
    p.connected = false;
    p.left = true;
    if (!p.played) this.drop(p);
    const departed = this.players.filter(x => x.left);
    if (departed.length > MAX_DEPARTED) this.drop(departed.reduce((low, x) => (x.score < low.score ? x : low)));
    this.afterLeaving();
    this.emit();
  }

  setConnected(playerId: string, on: boolean): void {
    this.settle();
    const p = this.player(playerId);
    if (!p || p.left || p.connected === on) return;
    p.connected = on;
    if (!on) this.afterLeaving();
    this.emit();
  }

  tick(): void {
    this.settle();
    if (this.pano && this.deps.now() - this.pano.since >= PANO_TIMEOUT_MS) this.pano.giveUp();
  }

  /** Learn mode: everything mastered so far, including what the session was started with. */
  masteredKeys(): string[] { return [...this.mastered]; }

  questionId(): string | null { return this.question?.id ?? null; }

  // ───────────── View ─────────────

  view(): SessionView {
    const { mode } = this.config, now = this.deps.now();
    const shown = this.phase === 'question' || this.phase === 'reveal';
    const { learn } = this;
    return {
      config: this.config,
      phase: this.phase,
      round: this.roundNo,
      totalRounds: mode === 'versus' ? this.config.rounds : mode === 'learn' ? learn.total : null,
      ...(shown && this.question && { question: this.question }),
      msLeft: this.phase === 'question' && this.deadline !== null ? Math.max(0, this.deadline - now) : null,
      ...(this.phase === 'reveal' && this.reveal && { reveal: this.reveal }),
      players: this.players.map(({ played: _, left: __, ...p }) => ({ ...p, answered: shown && this.answers.has(p.id) })),
      ...(mode === 'survival' && {
        energy: { value: this.energyNow(now), max: ENERGY.max, drainPerSec: this.drainPerSec(), lastDelta: this.lastDelta },
      }),
      // Names of misses would give a repeated question away, so they are listed only between questions.
      ...(mode === 'learn' && {
        learn: { mastered: learn.mastered, total: learn.total, missed: this.phase === 'question' || this.phase === 'loading' ? [] : [...learn.missed] },
      }),
      streak: this.streak,
      bestStreak: this.bestStreak,
      ...(this.error !== undefined && { error: this.error }),
    };
  }

  // ───────────── Players ─────────────

  private player(id: string) { return this.players.find(p => p.id === id); }

  private join(p: PlayerInfo) {
    if (this.player(p.id)) return;
    const { id, name, color, avatar } = p;
    // Someone joining during a reveal has nothing to read, so nobody waits for them.
    this.players.push({ id, name, color, ...(avatar && { avatar }), connected: true, score: 0, correct: 0, ready: this.phase === 'reveal', wins: 0, played: false, left: false });
  }

  private drop(p: Player) {
    this.players = this.players.filter(x => x !== p);
    this.answers.delete(p.id);
    if (this.reveal) {
      const { [p.id]: _, ...results } = this.reveal.results;
      this.reveal = { ...this.reveal, results };
    }
  }

  /** The others may have been waiting for whoever just left. */
  private afterLeaving() {
    if (this.phase === 'question' && this.allAnswered()) this.finishRound();
    else this.advanceIfReady();
  }

  private allAnswered() {
    const here = this.players.filter(p => p.connected);
    return here.length > 0 && here.every(p => this.answers.has(p.id));
  }

  private advanceIfReady() {
    const here = this.players.filter(p => p.connected);
    if (this.phase === 'reveal' && here.length && here.every(p => p.ready)) this.advance();
  }

  // ───────────── Clock ─────────────

  /** Slow games drain more gently in proportion to their length, so a two-minute puzzle costs about as much as a quick flag. */
  private drainPerSec() {
    const pace = this.question ? Math.min(1, ENERGY.paceSeconds / MINIGAMES[this.question.game].seconds) : 1;
    return pace * Math.min(ENERGY.maxDrain, ENERGY.drain * ENERGY.growth ** Math.max(0, this.roundNo - 1));
  }

  private energyNow(now: number) {
    if (this.phase !== 'question') return this.energy;
    // Never past the deadline: a late tick must not cost extra.
    const until = this.deadline === null ? now : Math.min(now, this.deadline);
    return Math.max(0, this.energy - (Math.max(0, until - this.energyAt) / 1000) * this.drainPerSec());
  }

  /** Applies everything time alone decides, and tells the listener if that ended the question. Returns whether it did. */
  private settle(): boolean {
    if (this.phase !== 'question') return false;
    const now = this.deps.now();
    const timeUp = this.deadline !== null && now >= this.deadline;
    const drained = this.config.mode === 'survival' && this.energyNow(now) <= 0;
    if (!timeUp && !drained) return false;
    this.finishRound();
    this.emit();
    return true;
  }

  // ───────────── Rounds ─────────────

  private finishRound() {
    const { mode } = this.config, round = this.round!;
    this.energy = this.energyNow(this.deps.now());
    const drained = mode === 'survival' && this.energy <= 0;
    this.phase = 'reveal';

    let best = 0;
    const results: Record<string, AnswerResult> = {};
    for (const p of this.players) {
      const r = this.answers.get(p.id) ?? { answer: { type: 'skip' }, score: 0, correct: false, detail: 'No answer' };
      results[p.id] = r;
      best = Math.max(best, r.score);
      p.score += Math.round(1000 * r.score);
      if (r.correct) p.correct++;
      p.ready = false;
    }
    if (best > 0 && this.players.length > 1) for (const p of this.players) if (results[p.id]!.score === best) p.wins++;
    this.reveal = { solution: round.solution, results };

    const correct = best >= CORRECT_THRESHOLD;
    this.streak = correct ? this.streak + 1 : 0;
    this.bestStreak = Math.max(this.bestStreak, this.streak);

    if (mode === 'survival') {
      this.lastDelta = drained ? 0 : correct ? Math.round(ENERGY.gain * best) : -ENERGY.loss;
      this.energy = Math.max(0, Math.min(ENERGY.max, this.energy + this.lastDelta));
    }
    if (mode === 'learn' && this.learn.current) {
      const { learn } = this, item = learn.current!;
      if (correct) { learn.mastered++; this.mastered.add(masteredKey(item)); }
      else {
        learn.missed.add(round.label);
        // Back in after a few others; right away only when nothing else is left.
        learn.queue.splice(3 + this.rng.int(4), 0, item);
      }
      learn.current = null;
    }
  }

  private advance() {
    const { mode, rounds } = this.config;
    const over = (mode === 'versus' && this.roundNo >= rounds)
      || (mode === 'survival' && this.energy <= 0)
      || (mode === 'learn' && !this.learn.queue.length);
    if (over) this.end();
    else void this.ask();
  }

  private end() {
    this.generation++;
    this.pano = null;
    if (this.phase === 'question') this.energy = this.energyNow(this.deps.now());
    this.phase = 'finished';
    this.round = this.question = this.reveal = this.deadline = null;
  }

  private fail(e: unknown) {
    this.end();
    this.phase = 'error';
    this.started = false;
    this.error = e instanceof Error ? e.message : String(e);
    this.emit();
  }

  /** Asks the next question. Synchronous unless a Street View panorama has to be looked up. */
  private async ask(): Promise<void> {
    const gen = ++this.generation;
    this.phase = 'loading';
    this.round = this.question = this.reveal = this.deadline = null;
    this.answers.clear();
    try {
      let made = this.pickRound();
      if (made.item.game === 'streetview' && this.deps.resolvePano) {
        this.emit();
        made = await this.findPano(made, gen);
        if (gen !== this.generation) return;
      }
      const { round, item } = made;
      this.roundNo++;
      this.round = round;
      // Unguessable across games, so that an answer to an earlier game never counts here.
      const id = `${this.roundNo}-${this.rng.int(2 ** 31).toString(36)}`;
      this.question = { id, regionId: item.ctx.region.id, ...round.question };
      for (const p of this.players) p.ready = false;
      const now = this.deps.now(), limit = this.secondsFor(item.game);
      this.deadline = limit === null ? null : now + limit * 1000;
      this.energyAt = now;
      this.phase = 'question';
      this.emit();
    } catch (e) {
      if (gen === this.generation) this.fail(e);
    }
  }

  private secondsFor(game: MinigameId): number | null {
    const { mode, timeLimit } = this.config;
    if (mode === 'casual' || mode === 'learn') return null;
    return timeLimit === 'auto' ? MINIGAMES[game].seconds : timeLimit;
  }

  private difficulty(): Difficulty {
    const { mode, difficulty } = this.config;
    return mode === 'survival' ? (Math.min(3, difficulty + Math.floor(this.roundNo / RAMP_ROUNDS)) as Difficulty) : difficulty;
  }

  private pickRound(): { item: Item; round: Round } {
    const difficulty = this.difficulty();
    if (this.config.mode === 'learn') {
      const { learn } = this;
      while (learn.queue.length) {
        const item = learn.queue.shift()!;
        const round = GAMES[item.game].make(item.ctx, item.key, this.rng, difficulty);
        if (round) { learn.current = item; return { item, round }; }
        learn.total--;
      }
    } else {
      for (let i = 0; i < 50; i++) {
        const pair = this.rng.pick(this.pairs);
        // Survival gets harder than what was checked at the start; if a region has nothing that hard, stay easier.
        const level = Math.max(1, difficulty - Math.floor(i / 20)) as Difficulty;
        const key = this.pickKey(pair, level);
        const round = key === null ? null : GAMES[pair.game].make(pair.ctx, key, this.rng, level);
        if (key !== null && round) return { item: { ...pair, key }, round };
      }
    }
    throw new Error('Could not come up with a question for these settings.');
  }

  /** One of the least asked questions, so nothing repeats before everything was asked; never the same one twice in a row if avoidable. */
  private pickKey({ ctx, game }: Pair, difficulty: Difficulty): string | null {
    const def = GAMES[game], list = def.items ?? def.every;
    const idOf = (key: string) => `${game}:${game === 'city-path' ? key.split('|').sort().join('|') : key}`;
    const usesOf = (key: string) => (this.asked.get(idOf(key)) ?? 0) + (idOf(key) === this.last ? 0.5 : 0);
    let best: string[] = [], least = Infinity;
    const consider = (key: string) => {
      const n = usesOf(key);
      if (n < least) [best, least] = [[key], n];
      else if (n === least) best.push(key);
    };
    if (list) list(ctx, difficulty).forEach(consider);
    else {
      for (let i = 0; i < 16 && least > 0; i++) {
        const key = def.draw!(ctx, this.rng, difficulty);
        if (key === null) break;
        consider(key);
      }
    }
    if (!best.length) return null;
    const key = this.rng.pick(best);
    this.last = idOf(key);
    this.asked.set(this.last, (this.asked.get(this.last) ?? 0) + 1);
    return key;
  }

  /** Swaps a satellite drop for a panorama if one is found nearby; keeps the satellite view on any problem. */
  private async findPano(made: { item: Item; round: Round }, gen: number): Promise<{ item: Item; round: Round }> {
    const timeout = new Promise<null>(resolve => { this.pano = { since: this.deps.now(), giveUp: () => resolve(null) }; });
    const attempts = this.config.mode === 'learn' ? 1 : 4;
    const lookup = async () => {
      let { key } = made.item;
      const { ctx } = made.item;
      for (let i = 0; i < attempts && gen === this.generation; i++) {
        const [, lng, lat] = key.split('|');
        const pano = await this.deps.resolvePano!([Number(lng), Number(lat)]);
        const round = pano && atPano(ctx, key, pano);
        if (round) return { item: { ...made.item, key }, round };
        if (gen !== this.generation) break;
        key = GAMES.streetview.draw!(ctx, this.rng, this.difficulty()) ?? key;
      }
      return null;
    };
    const found = await Promise.race([lookup().catch(() => null), timeout]);
    if (gen === this.generation) this.pano = null;
    return found ?? made;
  }

  /** What can be asked: playable pairs and, for learn mode, every item. Stops early, with nothing, once outdated. */
  private async prepare(gen: number): Promise<{ pairs: Pair[]; items: Item[] }> {
    const { data } = this.deps, { config } = this, { tier, difficulty } = config;
    const pairs: Pair[] = [], items: Item[] = [], seen = new Set<string>();
    const world = await data.world();
    const regions = config.regions.map(id => world.regions.find(r => r.id === id)).filter(r => r !== undefined);
    // All downloads at once; the work after them one region at a time.
    await Promise.all([data.cities(), data.borders(), ...regions.filter(r => r.kind === 'country').map(r => data.sub(r.country!))]);
    const breathe = pacer();
    for (const region of regions) {
      await breathe();
      const ctx: Ctx = { ...await regionCtx(data, region, tier), config };
      for (const game of gamesFor(config, region.id)) {
        await breathe();
        if (gen !== this.generation) return { pairs: [], items: [] };
        // City choice is the only option that changes which items there are.
        const key = `${game}/${difficulty}/${config.options.cities}`;
        if (!remember(ctx, `playable/${key}`, () => isPlayable(ctx, game, difficulty))) continue;
        pairs.push({ ctx, game });
        if (config.mode !== 'learn') continue;
        await breathe();
        for (const item of remember(ctx, `deck/${key}`, () => learnDeck(ctx, game, difficulty, tier))) {
          // Overlapping regions share items; asking each once is enough.
          if (seen.has(`${game}:${item}`)) continue;
          seen.add(`${game}:${item}`);
          items.push({ ctx, game, key: item });
        }
      }
    }
    return { pairs, items };
  }

  private emit() { this.onChange?.(); }
}

// ───────────── Regions and decks ─────────────

/**
 * Lets other work run whenever this has kept the thread for a few milliseconds. Real time, not deps.now(): this is about
 * the computer, not the game.
 */
function pacer(): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < 10) return;
    await new Promise(resolve => { setTimeout(resolve, 0); });
    since = performance.now();
  };
}

type RegionCtx = Omit<Ctx, 'config'>;
/** Prepared work, kept as long as the data it comes from, so that only the first game with a region pays for it. */
const prepared = new WeakMap<GameData, Map<string, Promise<unknown>>>();

function cached<T>(data: GameData, key: string, make: () => Promise<T>): Promise<T> {
  let map = prepared.get(data);
  if (!map) prepared.set(data, (map = new Map()));
  let p = map.get(key) as Promise<T> | undefined;
  if (!p) {
    map.set(key, (p = make()));
    p.catch(() => map.delete(key));
  }
  return p;
}

const sharedCtx = (data: GameData) => cached(data, 'shared', async () => {
  const [world, allCities, borders] = await Promise.all([data.world(), data.cities(), data.borders()]);
  return {
    allCities, borders, statDefs: world.statDefs,
    countries: new Map(world.countries.map(t => [t.id, t])), cityById: new Map(allCities.map(c => [c.id, c])),
  };
});

const regionCtx = (data: GameData, region: Region, tier: Tier): Promise<RegionCtx> => cached(data, `${region.id}/${tier}`, async () => {
  const shared = { ...await sharedCtx(data), config: { ...DEFAULT_CONFIG, tier } };
  const territories = region.kind === 'country' ? (await data.sub(region.country!)).territories : (await data.world()).countries;
  const { config: _, ...ctx } = buildCtx(region, shared, territories);
  return ctx;
});

type Shared = Pick<Ctx, 'config' | 'allCities' | 'borders' | 'statDefs' | 'countries' | 'cityById'>;

export function buildCtx(region: Region, shared: Shared, territories: Territory[]): Ctx {
  const pool = region.kind === 'country' ? territories : territories.filter(t => t.regions.includes(region.id) && t.tier <= shared.config.tier);
  const ids = new Set(pool.map(t => t.id));
  const cities = shared.allCities.filter(c => (region.kind === 'country' ? c.country === region.country : ids.has(c.country)) && onThisSide(c, region.id));
  const places = cities.length >= 5 ? cities.map(c => c.at) : pool.map(t => t.center);
  return { ...shared, region, pool, all: new Map(territories.map(t => [t.id, t])), cities, sizeKm: spreadKm(places), memo: new Map() };
}

/** Russia is listed under Europe and Asia, but each of its cities is only in one of them. */
const onThisSide = (c: City, regionId: string) =>
  c.country !== 'RUS' || (regionId === 'europe' ? c.at[0] < 60 : regionId === 'asia' ? c.at[0] >= 60 : true);

export function isPlayable(ctx: Ctx, game: MinigameId, difficulty: Difficulty): boolean {
  if (!ctx.pool.length || !MINIGAMES[game].regionKinds.includes(ctx.region.kind)) return false;
  const def = GAMES[game];
  return drawKey(def, ctx, createRng(1), difficulty) !== null;
}

/** All items of a learn game. Games without natural items get a fixed deck: the same one every time for the same settings. */
export function learnDeck(ctx: Ctx, game: MinigameId, difficulty: Difficulty, tier: number): string[] {
  const def = GAMES[game];
  if (def.items) {
    const items = def.items(ctx, difficulty);
    return MAX_ITEMS_GAMES.includes(game) ? items.slice(0, MAX_ITEMS) : items;
  }
  const rng = createRng(hashString([ctx.region.id, game, difficulty, tier].join('/')));
  const deck = new Set<string>();
  for (let i = 0; i < DECK_SIZE * 4 && deck.size < DECK_SIZE; i++) {
    const key = drawKey(def, ctx, rng, difficulty);
    if (key !== null) deck.add(key);
  }
  return [...deck];
}
