import {
  CORRECT_THRESHOLD, type Answer, type AnswerResult, type City, type GameConfig, type LngLat, type MinigameId, type PlayerInfo,
  type PlayerState, type Question, type Region, type Reveal, type SessionView, type Territory,
} from './types.ts';
import { parseAnswer } from './answer.ts';
import { gamesFor } from './config.ts';
import type { GameData } from './data.ts';
import { MINIGAMES } from './minigames.ts';
import { createRng, hashString, type Rng } from './rng.ts';
import { spreadKm, type Ctx, type Difficulty, type Round } from './games/common.ts';
import { GAMES } from './games/index.ts';
import { atPano } from './games/places.ts';

export interface SessionDeps {
  data: GameData;
  now(): number;
  seed: number;
  resolvePano?(near: LngLat): Promise<{ pano: string; at: LngLat } | null>;
}

export const ENERGY = { max: 100, drain: 1, growth: 1.06, maxDrain: 5, gain: 30, loss: 15, paceSeconds: 25 };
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
type Player = Omit<PlayerState, 'answered'>;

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
  private recent = new Map<MinigameId, string[]>();
  private learn = { queue: [] as Item[], current: null as Item | null, total: 0, mastered: 0, missed: new Set<string>() };
  /** Raised whenever pending async work becomes outdated. */
  private generation = 0;
  private pano: { since: number; giveUp(): void } | null = null;

  constructor(config: GameConfig, players: PlayerInfo[], deps: SessionDeps) {
    this.config = structuredClone(config);
    this.deps = deps;
    this.rng = createRng(deps.seed);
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
      const pairs = await this.prepare();
      if (gen !== this.generation) return;
      if (!pairs.length) throw new Error('None of the chosen games can be played in the chosen regions.');
      this.pairs = pairs;
      if (this.config.mode === 'learn') this.buildLearnQueue();
    } catch (e) {
      if (gen === this.generation) this.fail(e);
      return;
    }
    await this.ask();
  }

  submit(playerId: string, answer: Answer): void {
    this.settle();
    const p = this.player(playerId);
    if (this.phase !== 'question' || !p || !this.round || this.answers.has(playerId)) return;
    const clean = parseAnswer(answer);
    if (!clean) return;
    const grade = clean.type === 'skip' ? { score: 0, detail: 'Skipped' } : this.round.grade(clean);
    if (!grade) return;
    this.answers.set(playerId, { answer: clean, ...grade, correct: grade.score >= CORRECT_THRESHOLD });
    const solved = this.config.mode !== 'versus' && grade.score >= SOLVED;
    if (solved || this.allAnswered()) this.finishRound();
    this.emit();
  }

  next(playerId: string): void {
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
    if (this.player(p.id)) this.setConnected(p.id, true);
    else { this.join(p); this.emit(); }
  }

  setConnected(playerId: string, on: boolean): void {
    this.settle();
    const p = this.player(playerId);
    if (!p || p.connected === on) return;
    p.connected = on;
    if (!on && this.phase === 'question' && this.allAnswered()) this.finishRound();
    if (!on) this.advanceIfReady();
    this.emit();
  }

  tick(): void {
    if (this.settle()) this.emit();
    if (this.pano && this.deps.now() - this.pano.since >= PANO_TIMEOUT_MS) this.pano.giveUp();
  }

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
      players: this.players.map(p => ({ ...p, answered: shown && this.answers.has(p.id) })),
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
    this.players.push({ id, name, color, ...(avatar && { avatar }), connected: true, score: 0, correct: 0, ready: this.phase === 'reveal', wins: 0 });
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

  /** Applies everything time alone decides. Returns whether the phase changed. */
  private settle(): boolean {
    if (this.phase !== 'question') return false;
    const now = this.deps.now();
    const timeUp = this.deadline !== null && now >= this.deadline;
    const drained = this.config.mode === 'survival' && this.energyNow(now) <= 0;
    if (timeUp || drained) this.finishRound();
    return timeUp || drained;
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
      if (correct) learn.mastered++;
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
        const key = this.pickKey(pair, difficulty);
        const round = key === null ? null : GAMES[pair.game].make(pair.ctx, key, this.rng, difficulty);
        if (key !== null && round) return { item: { ...pair, key }, round };
      }
    }
    throw new Error('Could not come up with a question for these settings.');
  }

  private pickKey({ ctx, game }: Pair, difficulty: Difficulty): string | null {
    const def = GAMES[game];
    const used = this.recent.get(game) ?? [];
    let key: string | null = null;
    if (def.items) {
      const items = def.items(ctx, difficulty);
      const n = Math.floor(items.length * 0.7);
      const skip = new Set(n ? used.slice(-n) : []);
      const fresh = items.filter(k => !skip.has(k));
      key = fresh.length ? this.rng.pick(fresh) : null;
    } else {
      for (let i = 0; i < 6; i++) {
        key = def.draw!(ctx, this.rng, difficulty);
        if (key === null || !used.slice(-30).includes(key)) break;
      }
    }
    if (key !== null) this.recent.set(game, [...used.slice(-499), key]);
    return key;
  }

  private buildLearnQueue() {
    const { difficulty, tier } = this.config;
    const seen = new Set<string>(), items: Item[] = [];
    for (const { ctx, game } of this.pairs) {
      for (const key of learnDeck(ctx, game, difficulty, tier)) {
        // Overlapping regions share items; asking each once is enough.
        if (seen.has(`${game}:${key}`)) continue;
        seen.add(`${game}:${key}`);
        items.push({ ctx, game, key });
      }
    }
    this.learn = { queue: this.rng.shuffle(items), current: null, total: items.length, mastered: 0, missed: new Set() };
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

  private async prepare(): Promise<Pair[]> {
    const { data } = this.deps, { config } = this;
    const [world, cities, borders] = await Promise.all([data.world(), data.cities(), data.borders()]);
    const regions = config.regions.map(id => world.regions.find(r => r.id === id)).filter(r => r !== undefined);
    const shared = {
      config, allCities: cities, borders, statDefs: world.statDefs,
      countries: new Map(world.countries.map(t => [t.id, t])), cityById: new Map(cities.map(c => [c.id, c])),
    };
    const contexts = await Promise.all(regions.map(async region =>
      buildCtx(region, shared, region.kind === 'country' ? (await data.sub(region.country!)).territories : world.countries)));
    return contexts.flatMap(ctx => gamesFor(config, ctx.region.id).filter(game => isPlayable(ctx, game, config.difficulty)).map(game => ({ ctx, game })));
  }

  private emit() { this.onChange?.(); }
}

// ───────────── Regions and decks ─────────────

type Shared = Pick<Ctx, 'config' | 'allCities' | 'borders' | 'statDefs' | 'countries' | 'cityById'>;

export function buildCtx(region: Region, shared: Shared, territories: Territory[]): Ctx {
  const pool = region.kind === 'country' ? territories : territories.filter(t => t.regions.includes(region.id) && t.tier <= shared.config.tier);
  const ids = new Set(pool.map(t => t.id));
  const cities = shared.allCities.filter(c => (region.kind === 'country' ? c.country === region.country : ids.has(c.country)) && onThisSide(c, region.id));
  const places = cities.length >= 5 ? cities.map(c => c.at) : pool.map(t => t.center);
  return { ...shared, region, pool, all: new Map(territories.map(t => [t.id, t])), cities, sizeKm: spreadKm(places) };
}

/** Russia is listed under Europe and Asia, but each of its cities is only in one of them. */
const onThisSide = (c: City, regionId: string) =>
  c.country !== 'RUS' || (regionId === 'europe' ? c.at[0] < 60 : regionId === 'asia' ? c.at[0] >= 60 : true);

export function isPlayable(ctx: Ctx, game: MinigameId, difficulty: Difficulty): boolean {
  if (!ctx.pool.length || !MINIGAMES[game].regionKinds.includes(ctx.region.kind)) return false;
  const def = GAMES[game];
  if (def.items) return def.items(ctx, difficulty).length > 0;
  return def.draw!(ctx, createRng(1), difficulty) !== null;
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
    const key = def.draw!(ctx, rng, difficulty);
    if (key !== null) deck.add(key);
  }
  return [...deck];
}
