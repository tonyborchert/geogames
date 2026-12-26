import {
  CORRECT_THRESHOLD, type Answer, type AnswerResult, type City, type GameConfig, type LngLat, type MinigameId, type PlayerInfo,
  type PlayerState, type Question, type Region, type Reveal, type SessionView, type Territory, type Tier,
} from './types.ts';
import { parseAnswer } from './answer.ts';
import { DEFAULT_CONFIG, gamesFor } from './config.ts';
import type { GameData } from './data.ts';
import { MINIGAMES } from './minigames.ts';
import { createRng, hashString, type Rng } from './rng.ts';
import { byFame, obscurity, subjects } from './fame.ts';
import { drawKey, remember, spreadKm, type Ctx, type Difficulty, type Round } from './games/common.ts';
import { GAMES } from './games/index.ts';
import { atPano, moveNearby } from './games/places.ts';

export interface SessionDeps {
  data: GameData;
  now(): number;
  seed: number;
  /** Finds a Street View scene near a point. Without it "Where am I?" is never asked. */
  resolvePano?(near: LngLat): Promise<{ pano: string; at: LngLat } | null>;
  /** Learn mode: what earlier games with this data already mastered, as given by masteredKeys(). It is not asked again. */
  mastered?: string[];
}

/**
 * Survival. Question number n starts at 0.
 * Lost per second: `drain + faster * n`; a full bar lasts 33 s at first, 7 s at question 50, and there is no end to it.
 * Lost by a miss: `loss + dearer * n`.
 * Won by a right answer: `gain + refill * missing`, times the boost and the score, but never more than `most` of what is missing:
 * low bars recover fast, and full ones cannot be hoarded.
 */
export const ENERGY = { max: 100, drain: 3, faster: 0.23, loss: 4, dearer: 0.35, gain: 10, refill: 0.55, most: 0.9, paceSeconds: 25 };
/** Right answers in a row multiply the energy won by the next one. */
export const BOOSTS = [{ from: 0, factor: 1 }, { from: 3, factor: 1.25 }, { from: 5, factor: 1.5 }, { from: 8, factor: 2 }];
/**
 * After `questions` survival asks for the least known places in the hardest variants the settings allow. Easier ones stay in the mix,
 * down to the share `easiest` of what has been reached, or everybody would hit a wall at the same question.
 */
export const RAMP = { questions: 30, easiest: 0.2 };
/** Survival keeps this many questions for the review; only a machine gets further. */
const MAX_HISTORY = 500;
/** A territory, and every city in it, stays away for this many questions in any minigame, if there are enough others. */
const REST = 15;
/** Made-up questions such as Street View scenes never run out, so what was asked is forgotten some day. */
const MAX_ASKED = 5000;
/** In team modes this score ends the round for everyone. */
const SOLVED = 0.95;
/** Learn mode asks this many puzzles per region for games without natural items; of big cities, the MAX_CITIES biggest. */
const DECK_SIZE = 25;
const MAX_CITIES = 100;
/** Street View lookups may hang; after this another game is asked instead. */
const PANO_TIMEOUT_MS = 8000;
const PANO_ATTEMPTS = 4;
/** After this many scenes that were not found or loaded for nobody, Street View is left alone. */
const MAX_PANO_TROUBLE = 3;
/** A player's scene may fail this often without counting. The game cannot check the claim. */
const MAX_FAILED = 3;
const NO_KEY = 'Street View is not available here. Choose another minigame, or add a Google Maps key.';
const NO_SCENE = 'No Street View scene could be loaded. Try again later, or choose another minigame.';

interface Pair { ctx: Ctx; game: MinigameId }
interface Item extends Pair { key: string }
interface Made { item: Item; round: Round }
/** The question after the current one. `pending` as long as its Street View scene is being looked up. */
interface Upcoming { made: Made | null; pending: Promise<void> | null }
const masteredKey = (i: Item) => `${i.game}:${i.key}`;
/** `played`: has given an answer other than a skip. `left`: removed for good, kept only for the score table. */
interface Player extends Omit<PlayerState, 'answered'> { played: boolean; left: boolean; failed: number }
/** How many players who left stay in the score table. */
const MAX_DEPARTED = 20;
const noAnswer = (): AnswerResult => ({ answer: { type: 'skip' }, score: 0, correct: false, detail: 'No answer' });
/** The player's Street View scene did not load. */
const hasFailed = (r: AnswerResult) => r.answer.type === 'skip' && r.answer.failed === true;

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
  private lastAnswer: SessionView['last'];
  private history: NonNullable<SessionView['history']> = [];
  /** How often each question was asked, and which one came last. */
  private asked = new Map<string, number>();
  private lastKey = '';
  /** Territory id → number of the last question about it. */
  private seen = new Map<string, number>();
  private learn = { queue: [] as Item[], current: null as Item | null, total: 0, mastered: 0, missed: new Set<string>() };
  private mastered: Set<string>;
  /** Raised whenever pending async work becomes outdated. */
  private generation = 0;
  private pano: { since: number; giveUp(): void } | null = null;
  private panoTrouble = 0;
  private upcoming: Upcoming | null = null;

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
      if (!pairs.length && !this.deps.resolvePano && this.config.regions.some(r => gamesFor(this.config, r).includes('streetview'))) throw new Error(NO_KEY);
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

  /** With `questionId`, an answer meant for an earlier question is ignored; in survival the next one is there at once. */
  submit(playerId: string, answer: Answer, questionId?: string): void {
    if (this.settle()) return; // too late; a listener may even have moved on to the next question
    if (questionId !== undefined && questionId !== this.question?.id) return;
    const p = this.player(playerId);
    if (this.phase !== 'question' || !p || !this.round || this.answers.has(playerId)) return;
    let clean = parseAnswer(answer);
    if (!clean) return;
    const failed = clean.type === 'skip' && clean.failed && this.round.question.game === 'streetview' && ++p.failed <= MAX_FAILED;
    if (clean.type === 'skip' && !failed) clean = { type: 'skip' };
    const grade = clean.type === 'skip' ? { score: 0, detail: failed ? 'Did not load' : 'Skipped' } : this.round.grade(clean);
    if (!grade) return;
    this.answers.set(playerId, { answer: clean, ...grade, correct: grade.score >= CORRECT_THRESHOLD });
    if (clean.type !== 'skip') p.played = true;
    const { mode } = this.config;
    const solved = mode !== 'versus' && grade.score >= (mode === 'survival' ? CORRECT_THRESHOLD : SOLVED);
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
      players: this.players.map(({ played: _, left: __, failed: ___, ...p }) => ({ ...p, answered: shown && this.answers.has(p.id) })),
      ...(mode === 'survival' && {
        energy: { value: this.energyNow(now), max: ENERGY.max, drainPerSec: this.drainPerSec(), lastDelta: this.lastDelta, boost: this.boost() },
        ...(this.lastAnswer && { last: this.lastAnswer }),
        ...(this.phase === 'finished' && { history: this.history }),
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
    this.players.push({ id, name, color, ...(avatar && { avatar }), connected: true, score: 0, correct: 0, ready: this.phase === 'reveal', wins: 0, played: false, left: false, failed: 0 });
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
    return pace * (ENERGY.drain + ENERGY.faster * Math.max(0, this.roundNo - 1));
  }

  private energyNow(now: number) {
    if (this.phase !== 'question') return this.energy;
    return Math.max(0, this.energy - (Math.max(0, now - this.energyAt) / 1000) * this.drainPerSec());
  }

  private boost() {
    const level = BOOSTS.findLastIndex(b => this.streak >= b.from), { from, factor } = BOOSTS[level]!, next = BOOSTS[level + 1];
    return { level, factor, progress: next ? (this.streak - from) / (next.from - from) : 1 };
  }

  private timeUp() { return this.deadline !== null && this.deps.now() >= this.deadline; }

  /** Applies everything time alone decides, and tells the listener if that ended the question. Returns whether it did. */
  private settle(): boolean {
    if (this.phase !== 'question') return false;
    const drained = this.config.mode === 'survival' && this.energyNow(this.deps.now()) <= 0;
    if (!this.timeUp() && !drained) return false;
    this.finishRound();
    this.emit();
    return true;
  }

  // ───────────── Rounds ─────────────

  private finishRound() {
    const { mode } = this.config, round = this.round!;
    this.energy = this.energyNow(this.deps.now());
    const drained = mode === 'survival' && this.energy <= 0;
    if (this.nothingSeen() && !drained && !this.timeUp()) return this.askInstead();
    this.phase = 'reveal';

    let best = 0;
    const results: Record<string, AnswerResult> = {};
    for (const p of this.players) {
      const r = this.answers.get(p.id) ?? noAnswer();
      results[p.id] = r;
      best = Math.max(best, r.score);
      p.score += Math.round(1000 * r.score);
      if (r.correct) p.correct++;
      p.ready = false;
    }
    if (best > 0 && this.players.length > 1) for (const p of this.players) if (results[p.id]!.score === best) p.wins++;
    this.reveal = { solution: round.solution, results };

    const correct = best >= CORRECT_THRESHOLD, { factor } = this.boost();
    this.streak = correct ? this.streak + 1 : 0;
    this.bestStreak = Math.max(this.bestStreak, this.streak);

    if (mode === 'survival') {
      const { max, gain, refill, most, loss, dearer } = ENERGY, before = this.energy, missing = max - before;
      const change = drained ? 0 : correct ? Math.min(most * missing, (gain + refill * missing) * best * factor) : -(loss + dearer * (this.roundNo - 1));
      this.energy = Math.max(0, Math.min(max, before + change));
      this.lastDelta = this.energy - before;
      this.lastAnswer = { questionId: this.question!.id, score: best, correct, delta: this.lastDelta };
      this.remember();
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
    if (mode === 'survival') this.advance();
  }

  /** Everybody who responded had a scene that did not load. */
  private nothingSeen() { return this.answers.size > 0 && [...this.answers.values()].every(hasFailed); }

  private remember() {
    if (!this.question || !this.reveal || this.nothingSeen()) return;
    this.history.push({ question: this.question, reveal: this.reveal });
    if (this.history.length > MAX_HISTORY) this.history.shift();
  }

  /** Nobody saw anything of this question: it never happened, and another one takes its place. */
  private askInstead() {
    this.roundNo--;
    const { learn } = this;
    if (learn.current) { learn.queue.push(learn.current); learn.current = null; }
    if (++this.panoTrouble >= MAX_PANO_TROUBLE) {
      if (!this.leaveStreetView()) return this.giveUp();
      // The one lined up may be a scene as well.
      if (this.upcoming?.pending || this.upcoming?.made?.item.game === 'streetview') this.upcoming = null;
    }
    void this.ask();
  }

  /** Plays on without Street View; false when there is nothing else. */
  private leaveStreetView(): boolean {
    const others = this.pairs.filter(p => p.game !== 'streetview'), { learn } = this;
    const queue = learn.queue.filter(i => i.game !== 'streetview');
    if (!others.length || (this.config.mode === 'learn' && !queue.length)) return false;
    this.pairs = others;
    learn.total -= learn.queue.length - queue.length;
    learn.queue = queue;
    return true;
  }

  /** No scene and no other game. Whatever was played so far still gets its result. */
  private giveUp() {
    if (!this.roundNo) return this.fail(new Error(NO_SCENE));
    this.end();
    this.error = NO_SCENE;
    this.emit();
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
    this.pano = this.upcoming = null;
    if (this.phase === 'question') {
      this.energy = this.energyNow(this.deps.now());
      if (this.config.mode === 'survival') {
        // Stopped by hand: the open question is part of the review, but counts for nothing.
        this.reveal = { solution: this.round!.solution, results: Object.fromEntries(this.players.map(p => [p.id, this.answers.get(p.id) ?? noAnswer()])) };
        this.remember();
      }
    }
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

  /** Asks the next question. Synchronous unless a Street View scene still has to be looked up. */
  private async ask(): Promise<void> {
    const gen = ++this.generation;
    this.phase = 'loading';
    this.round = this.question = this.reveal = this.deadline = null;
    this.answers.clear();
    try {
      const next = this.upcoming ?? this.lineUp();
      if (next.pending) {
        this.emit();
        await next.pending;
        if (gen !== this.generation) return;
      }
      this.upcoming = null;
      if (!next.made) return this.giveUp();
      const { round, item } = next.made;
      if (this.config.mode === 'learn') this.learn.current = item;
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
      if (this.config.mode === 'survival') this.lineUp();
      this.emit();
    } catch (e) {
      if (gen === this.generation) this.fail(e);
    }
  }

  /** Makes up the question after the current one. */
  private lineUp(): Upcoming {
    const made = this.pickRound(), next: Upcoming = { made, pending: null };
    this.upcoming = next;
    if (made.item.game !== 'streetview') return next;
    next.made = null;
    next.pending = this.findScene(made, () => this.upcoming === next).then(found => {
      if (this.upcoming !== next) return;
      next.made = found ?? this.withoutScene();
      next.pending = null;
    });
    return next;
  }

  /** Another game where no scene was found; null when there is none. */
  private withoutScene(): Made | null {
    const { learn, pairs } = this, forGood = ++this.panoTrouble >= MAX_PANO_TROUBLE;
    if (this.config.mode === 'learn') {
      // The place that cannot be shown now is out; it comes back in the next session.
      learn.total--;
      if (forGood) this.leaveStreetView();
      const other = learn.queue.findIndex(i => i.game !== 'streetview');
      if (other < 0) return null;
      learn.queue.unshift(...learn.queue.splice(other, 1));
      return this.pickRound();
    }
    if (!this.leaveStreetView()) return null;
    const made = this.pickRound();
    if (!forGood) this.pairs = pairs;
    return made;
  }

  private secondsFor(game: MinigameId): number | null {
    const { mode, timeLimit } = this.config;
    if (mode !== 'versus') return null;
    return timeLimit === 'auto' ? MINIGAMES[game].seconds : timeLimit;
  }

  /** Survival: 0 = the easiest there is, 1 = the hardest the settings allow. Rises with every question from where the settings start it. */
  private heat(): number {
    const start = (this.config.difficulty - 1) / 3;
    return Math.min(1, start + (1 - start) * (this.roundNo / RAMP.questions));
  }

  private pickRound(): Made {
    const { mode, difficulty, options } = this.config;
    if (mode === 'learn') {
      const { learn } = this;
      while (learn.queue.length) {
        const item = learn.queue.shift()!;
        const round = GAMES[item.game].make(item.ctx, item.key, this.rng, difficulty);
        if (round) return { item, round };
        learn.total--;
      }
    } else {
      const heat = mode === 'survival' ? this.heat() : null;
      const wanted = heat === null ? difficulty : (Math.min(3, 1 + Math.floor(heat * 3 + 1e-9)) as Difficulty);
      // Harder variants of the settings come in along the way.
      const config: GameConfig | null = heat === null ? null
        : { ...this.config, options: { ...options, borders: options.borders || heat < 0.5, cities: heat < 0.3 ? 'capitals' : options.cities } };
      // Survival gets harder than what was checked at the start; if there is nothing that hard, stay easier.
      for (const level of ([3, 2, 1] as const).filter(d => d <= wanted)) {
        let best: (Made & { wait: number }) | null = null, looked = 0;
        for (const { ctx, game } of this.rng.shuffle(this.pairs)) {
          const pair = config ? { game, ctx: { ...ctx, config } } : { game, ctx };
          const found = this.pickKey(pair, level, heat);
          if (!found || (best && found.wait >= best.wait)) continue;
          const round = GAMES[game].make(pair.ctx, found.key, this.rng, level);
          if (!round) continue;
          best = { item: { ...pair, key: found.key }, round, wait: found.wait };
          // Another minigame may have something about a place that has rested long enough.
          if (!best.wait || ++looked >= 12) break;
        }
        if (best) { this.note(best.item); return { item: best.item, round: best.round }; }
      }
    }
    throw new Error('Could not come up with a question for these settings.');
  }

  private noteId({ game, key }: Item) { return `${game}:${game === 'city-path' ? key.split('|').sort().join('|') : key}`; }

  private note(item: Item) {
    this.lastKey = this.noteId(item);
    this.asked.set(this.lastKey, (this.asked.get(this.lastKey) ?? 0) + 1);
    if (this.asked.size > MAX_ASKED) this.asked.delete(this.asked.keys().next().value!);
    for (const id of subjects(item.ctx, item.key)) this.seen.set(id, this.roundNo + 1);
  }

  /** How many more questions the places in it should rest. */
  private waitOf(ctx: Ctx, key: string): number {
    let latest = -Infinity;
    for (const id of subjects(ctx, key)) latest = Math.max(latest, this.seen.get(id) ?? -Infinity);
    return Math.max(0, latest + REST - this.roundNo);
  }

  /**
   * The best question of a game: about places that have rested, and one of the least asked, so nothing repeats before everything
   * was asked. With `heat`, about places as little known as that. `wait` > 0 means it comes too early.
   */
  private pickKey({ ctx, game }: Pair, difficulty: Difficulty, heat: number | null): { key: string; wait: number } | null {
    const def = GAMES[game], list = def.items ?? def.every;
    const usesOf = (key: string) => { const id = this.noteId({ ctx, game, key }); return (this.asked.get(id) ?? 0) + (id === this.lastKey ? 0.5 : 0); };
    let found: { key: string; wait: number; uses: number }[] = [];
    const consider = (key: string) => found.push({ key, wait: this.waitOf(ctx, key), uses: usesOf(key) });
    if (list) list(ctx, difficulty).forEach(consider);
    else {
      const enough = heat === null ? 1 : 4;
      for (let i = 0; i < 12 && found.filter(f => !f.wait && !f.uses).length < enough; i++) {
        const key = def.draw!(ctx, this.rng, difficulty);
        if (key === null) break;
        consider(key);
      }
    }
    if (!found.length) return null;
    const rested = () => {
      const least = Math.min(...found.map(f => f.wait));
      // In small pools always taking the longest rested would give the same order again and again.
      const slack = least ? Math.min(2, Math.floor(ctx.pool.length / 4)) : 0;
      found = found.filter(f => f.wait <= least + slack);
    };
    const fresh = () => { const least = Math.min(...found.map(f => f.uses)); found = found.filter(f => f.uses === least); };
    // Several questions belong to each place in these games: first ask them all, spread as well as possible.
    if (def.every) { fresh(); rested(); } else { rested(); fresh(); }
    if (heat !== null) {
      const target = heat * (RAMP.easiest + (1 - RAMP.easiest) * this.rng.next());
      const rank = list && remember(ctx, `ranks/${game}/${difficulty}/${ctx.config.options.cities}`, () => byFame(ctx, list(ctx, difficulty)));
      const off = new Map(found.map(f => [f, Math.abs((rank?.get(f.key) ?? obscurity(ctx, f.key)) - target)]));
      found = [...off.keys()].sort((a, b) => off.get(a)! - off.get(b)!).slice(0, rank ? Math.max(4, Math.round(rank.size * 0.06)) : 1);
    }
    return this.rng.pick(found);
  }

  /** Turns a spot into a real Street View scene nearby, trying other spots if there is none; null when nothing was found in time. */
  private async findScene(made: Made, wanted: () => boolean): Promise<Made | null> {
    const pano: NonNullable<typeof this.pano> = { since: this.deps.now(), giveUp() {} };
    const timeout = new Promise<null>(resolve => { pano.giveUp = () => resolve(null); });
    this.pano = pano;
    const { ctx, key: first } = made.item, learning = this.config.mode === 'learn';
    let late = false;
    const lookup = async () => {
      let key = first;
      for (let i = 0; i < PANO_ATTEMPTS && wanted() && !late; i++) {
        const [, lng, lat] = key.split('|');
        const found = await this.deps.resolvePano!([Number(lng), Number(lat)]);
        const round = found && atPano(ctx, key, found);
        if (round) {
          const item = learning ? made.item : { ...made.item, key };
          if (key !== first) this.note(item);
          return { item, round };
        }
        if (!wanted() || late) break;
        // Learning is about certain places, so it only looks elsewhere in the same town.
        if (learning) { key = moveNearby(ctx, first, this.rng); continue; }
        for (let j = 0; j < 5; j++) { key = GAMES.streetview.draw!(ctx, this.rng, this.config.difficulty) ?? key; if (!this.waitOf(ctx, key)) break; }
      }
      return null;
    };
    const found = await Promise.race([lookup().catch(() => null), timeout]);
    late = true;
    if (this.pano === pano) this.pano = null;
    return found;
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
        if (game === 'streetview' && !this.deps.resolvePano) continue;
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
    return game === 'city-locate' && ctx.config.options.cities === 'big' ? items.slice(0, MAX_CITIES) : items;
  }
  const rng = createRng(hashString([ctx.region.id, game, difficulty, tier].join('/')));
  if (def.every) return rng.shuffle(def.every(ctx, difficulty)).slice(0, DECK_SIZE);
  // One question per place or pair as long as there are new ones to be found, then more about the same.
  const deck = new Map<string, string>(), spare = new Set<string>();
  for (let misses = 0; misses < 15 && deck.size < DECK_SIZE;) {
    const key = def.draw!(ctx, rng, difficulty);
    if (key === null) break;
    const about = game === 'city-path' ? key.split('|').sort().join('|') : game === 'stat-match' ? key : key.split('|')[0]!;
    if (!deck.has(about)) { deck.set(about, key); misses = 0; } else { misses++; if (game !== 'city-path') spare.add(key); }
  }
  return [...new Set([...deck.values(), ...spare])].slice(0, DECK_SIZE);
}
