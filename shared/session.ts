import {
  CORRECT_THRESHOLD, type Answer, type AnswerResult, type City, type GameConfig, type LngLat, type MinigameId, type PlayerInfo,
  type PlayerState, type Question, type Region, type Reveal, type SessionView, type Territory, type Tier,
} from './types.ts';
import { parseAnswer } from './answer.ts';
import { DEFAULT_CONFIG, gamesFor } from './config.ts';
import type { GameData } from './data.ts';
import { MINIGAMES, usualSeconds } from './minigames.ts';
import { distanceKm } from './geo.ts';
import { createRng, hashString, type Rng } from './rng.ts';
import { energyShare, PATH_GAMES, pointsFor, SPEED_BONUS, speedOf, verdictOf } from './scoring.ts';
import { aim, byFame, obscurity, subjects } from './fame.ts';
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
 * Survival never lets go: only right answers keep one above water. T is the time a question usually takes (usualSeconds), QUICK that of a typed name.
 * Lost by thinking: `cost * (T / QUICK) ^ (stake / √pace) * pace * level` in the time T. `pace` is 1 + n / double, n being the usual time of
 * all questions so far in quick ones: at `double` it goes twice as fast. That slow minigames have more at stake wears off with it, or late
 * in a run a single one would take the whole bar. `level` follows the bar as it was when the question came, from
 * `calm` when empty to 1 at `start` and above that when fuller: a full bar runs out fast, a nearly empty one leaves a chance.
 * Lost by a miss on top: `loss`.
 * Won: `1 - exp(-refill * (T / QUICK) ^ stake * boost * share)` of what is missing up to `top`, `share` being what the answer's closeness
 * and quickness earn (scoring.ts). Steps towards the goal of a path game take their part of it at once. So low bars recover fast, and nobody gets far above the start.
 */
export const ENERGY = { max: 100, top: 80, start: 60, cost: 24, double: 26, calm: 0.45, stake: 0.4, loss: 7, refill: 0.6 };
/** The hardest difficulty starts as fast as others are after this many quick questions. */
const EXTREME_STRAIN = 15;
const QUICK = 5.5;
const stakes = (r: Round) => (usualSeconds(r.question, r.solution) / QUICK) ** ENERGY.stake;
/** How long the solution shows (ms) before the next question comes by itself, in every mode. */
export const REVEAL_MS = {
  /** Right, in survival and Learn: time for the plus to run in. */
  right: 1600,
  other: 2200,
  /** More to look at: routes, Match up, several players in versus. */
  long: 3200,
  /** On top after the question that ended a survival run: nothing follows. */
  end: 500,
};
const LONG_LOOK = new Set<MinigameId>(['country-path', 'city-path', 'stat-match']);
/** In every mode: Next means nothing this soon after the solution appeared, or a key pressed a moment too late would swallow it. */
export const REVEAL_LEAST_MS = 300;
/**
 * The boost multiplies what the next right answer wins, in energy and points, by 1 up to 1 + `most`. A right answer adds `right` and, the
 * quicker, up to `quick` on top. While a question is open it cools: by the share `cool` in the usual time. A miss ends it.
 */
export const BOOST = { most: 1, right: 0.04, quick: 0.12, cool: 0.25 };
/**
 * How far the climb from easy to hard has come at question n (from 0) where there is no end (survival, casual). Things most people have
 * at least heard of last until question 40; only then come dependent territories, microstates and cities known to few.
 */
export const climb = (n: number) => (n < 20 ? 0.0175 * n : n < 40 ? 0.35 + 0.0125 * (n - 20) : Math.min(1, 0.6 + 0.01 * (n - 40)));
/** Versus climbs over its rounds, Learn over its deck: from where to where, by difficulty. */
const ROUNDS_CLIMB: Record<GameConfig['difficulty'], [number, number]> = { 1: [0, 0.55], 2: [0.15, 0.8], 3: [0.35, 1], 4: [0.8, 1] };
/** Learn: how far down a deck of made-up questions goes. */
const DECK_DEPTH: Record<Difficulty, number> = { 1: 0.6, 2: 0.8, 3: 1 };
/** Chance of a minigame of level 1, 2, 3 at question n (from 0). Two of level 1 to warm up, then also 2, from the sixth question on all. */
export function levelMix(n: number): [number, number, number] {
  if (n < 2) return [1, 0, 0];
  if (n < 5) return [0.6, 0.4, 0];
  const hard = Math.min(0.45, 0.25 + 0.02 * (n - 5)), easy = Math.max(0.2, 0.4 - 0.02 * (n - 5));
  return [easy, 1 - easy - hard, hard];
}
/** Each step of the configured difficulty starts this many questions further on. */
const HEAD_START = 6;
/** A versus game, however many rounds it has, goes through the mix of this many questions. */
const VERSUS_MIX = 20;
/** Cities closer than this to one asked lately have to rest as well. */
const NEAR_KM = 150;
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
const citiesIn = (ctx: Ctx, key: string) => key.split('|').map(id => ctx.cityById.get(id)).filter(c => c !== undefined);
/** Every question of a game from the easiest, 0, to the hardest, 1. */
const ranksOf = (ctx: Ctx, game: MinigameId, difficulty: Difficulty, keys: string[]) => remember(ctx, `ranks/${game}/${difficulty}/${ctx.config.options.cities}`, () => {
  const { extra } = GAMES[game];
  return byFame(ctx, keys, extra && (key => extra(ctx, key, difficulty)));
});
const masteredKey = (i: Item) => `${i.game}:${i.key}`;
/** `played`: has given an answer other than a skip. `left`: removed for good, kept only for the score table. */
interface Player extends Omit<PlayerState, 'answered'> { played: boolean; left: boolean; failed: number }
/** How many players who left stay in the score table. */
const MAX_DEPARTED = 20;
const noAnswer = (): AnswerResult => ({ answer: { type: 'skip' }, score: 0, correct: false, detail: '' });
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
  /** When the question appeared. */
  private askedAt = 0;
  /** Path games: what each player has named so far, and the share of the plus already won with it. */
  private paths = new Map<string, Answer>();
  private given = 0;
  private step: { n: number; delta: number } | null = null;
  /** The boost above 1 as it was when the question came. */
  private heatUp = 0;
  private streak = 0;
  private bestStreak = 0;
  private energy = ENERGY.start;
  private energyAt = 0;
  /** The usual time of all questions so far, in quick ones. */
  private strain: number;
  private lastDelta = 0;
  private revealedAt = 0;
  /** When the reveal ends by itself. */
  private revealUntil = Infinity;
  /** Stopped by hand during a question: its solution is still shown, then it is over. */
  private stopping = false;
  private lastAnswer: SessionView['last'];
  private history: NonNullable<SessionView['history']> = [];
  /** How often each question was asked, and which one came last. */
  private asked = new Map<string, number>();
  private lastKey = '';
  /** Territory id → number of the last question about it. */
  private seen = new Map<string, number>();
  private seenCities: { at: LngLat; no: number }[] = [];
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
    this.strain = config.difficulty === 4 ? EXTREME_STRAIN : 0;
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
      const queue = items.filter(i => !this.mastered.has(masteredKey(i)));
      this.learn = { queue, current: null, total: items.length, mastered: items.length - queue.length, missed: new Set() };
      if (this.config.mode === 'learn' && !queue.length) { this.end(); this.emit(); return; } // nothing left to learn
    } catch (e) {
      if (gen === this.generation) this.fail(e);
      return;
    }
    await this.ask();
  }

  /**
   * With `questionId`, an answer meant for an earlier question is ignored; in survival the next one is there at once. `took`: the seconds it
   * took, where that is not the time since the question appeared.
   */
  submit(playerId: string, answer: Answer, questionId?: string, took = (this.deps.now() - this.askedAt) / 1000): void {
    if (this.settle()) return; // too late; a listener may even have moved on to the next question
    if (questionId !== undefined && questionId !== this.question?.id) return;
    const p = this.player(playerId);
    if (this.phase !== 'question' || !p || !this.round || this.answers.has(playerId)) return;
    let clean = parseAnswer(answer);
    if (!clean) return;
    const failed = clean.type === 'skip' && clean.failed && this.round.question.game === 'streetview' && ++p.failed <= MAX_FAILED;
    // Whoever gives up on a path keeps what was found of it.
    if (clean.type === 'skip' && !failed) clean = this.paths.get(playerId) ?? { type: 'skip' };
    const grade = clean.type === 'skip' ? { score: 0, detail: failed ? 'Did not load' : '' } : this.round.grade(clean);
    if (!grade) return;
    const { mode, timeLimit } = this.config, correct = grade.score >= CORRECT_THRESHOLD;
    // Quickness counts only where there is a clock.
    const clocked = mode === 'survival' || (mode === 'versus' && timeLimit !== null);
    const speed = correct && clocked ? speedOf(took, usualSeconds(this.round.question, this.round.solution)) : 0;
    this.answers.set(playerId, { answer: clean, ...grade, correct, ...(speed > 0 && { speed }) });
    if (clean.type !== 'skip') p.played = true;
    const solved = mode !== 'versus' && grade.score >= (mode === 'survival' ? CORRECT_THRESHOLD : SOLVED);
    if (solved || this.allAnswered()) this.finishRound();
    this.emit();
  }

  /** Path games: the places named so far. They count if nothing better follows; in survival every step closer wins energy at once. */
  progress(playerId: string, answer: Answer, questionId?: string): void {
    if (this.settle()) return;
    const { round } = this;
    if (questionId !== undefined && questionId !== this.question?.id) return;
    if (this.phase !== 'question' || !round || !PATH_GAMES.has(round.question.game) || !this.player(playerId) || this.answers.has(playerId)) return;
    const clean = parseAnswer(answer), grade = clean?.type === 'path' ? round.grade(clean) : null;
    if (!clean || !grade) return;
    this.paths.set(playerId, clean);
    // A finished way is an answer and comes as one.
    if (this.config.mode !== 'survival' || grade.score >= CORRECT_THRESHOLD) return;
    const share = energyShare(round.question.game, grade.score), now = this.deps.now();
    if (share <= this.given) return;
    const before = this.energyNow(now), delta = this.winFrom(before, share - this.given, 1 + this.boostAbove(now));
    this.given = share;
    this.energy = before + delta;
    this.energyAt = now;
    this.step = { n: (this.step?.n ?? 0) + 1, delta };
    this.emit();
  }

  next(playerId: string): void {
    if (this.settle()) return; // the answer has only just appeared
    const p = this.player(playerId);
    if (this.phase !== 'reveal' || !p?.connected || p.ready || this.deps.now() - this.revealedAt < REVEAL_LEAST_MS) return;
    p.ready = true;
    this.advanceIfReady();
    this.emit();
  }

  finish(): void {
    const over = () => this.phase === 'finished' || this.phase === 'error', shown = () => this.phase === 'reveal';
    if (over()) return;
    // Whatever a late tick has left undone, the wish to stop is never lost. A solution that was up already leads straight to the results.
    if (shown() || this.phase !== 'question') this.end();
    else if (!this.settle()) { this.stopping = true; this.finishRound(); }
    // The time of the question had just run out: its solution still shows, but nothing comes after it.
    else if (shown()) this.stopping = true;
    else if (!over()) this.end();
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
      ...(this.phase === 'reveal' && this.reveal && { reveal: this.reveal, revealMs: this.revealUntil - this.revealedAt }),
      players: this.players.map(({ played: _, left: __, failed: ___, ...p }) => ({ ...p, answered: shown && this.answers.has(p.id) })),
      ...(mode === 'survival' && {
        energy: { value: this.energyNow(now), max: ENERGY.max, drainPerSec: this.drainPerSec(), lastDelta: this.lastDelta, boost: this.boost(now), ...(this.step && { step: this.step }) },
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

  /** The same from the start of a question to its end, so that every client can draw the bar by itself. */
  private drainPerSec() {
    if (this.phase !== 'question') return 0;
    const r = this.round!, { cost, double, calm, start } = ENERGY, level = calm + (1 - calm) * (this.energy / start), pace = 1 + this.strain / double;
    return (cost * stakes(r) ** (1 / Math.sqrt(pace)) * pace * level) / usualSeconds(r.question, r.solution);
  }

  private energyNow(now: number) {
    if (this.phase !== 'question') return this.energy;
    return Math.max(0, this.energy - (Math.max(0, now - this.energyAt) / 1000) * this.drainPerSec());
  }

  /** What the boost has above 1, and how much of that it loses per second. */
  private cooling() { return this.phase === 'question' ? (this.heatUp * BOOST.cool) / usualSeconds(this.round!.question, this.round!.solution) : 0; }
  private boostAbove(now: number) { return Math.max(0, this.heatUp - this.cooling() * Math.max(0, now - this.askedAt) / 1000); }
  private boost(now: number) { return { factor: 1 + this.boostAbove(now), coolPerSec: this.cooling() }; }
  /** The energy that a share of the usual plus wins at this height of the bar. */
  private winFrom(before: number, share: number, boost: number) { return Math.max(0, ENERGY.top - before) * (1 - Math.exp(-ENERGY.refill * stakes(this.round!) * boost * Math.max(0, share))); }

  private timeUp() { return this.deadline !== null && this.deps.now() >= this.deadline; }

  /** Applies everything time alone decides, and tells the listener if that ended the question or the reveal. Returns whether it did. */
  private settle(): boolean {
    if (this.phase === 'reveal' && this.deps.now() >= this.revealUntil) {
      this.advance();
      this.emit();
      return true;
    }
    if (this.phase !== 'question') return false;
    const drained = this.config.mode === 'survival' && this.energyNow(this.deps.now()) <= 0;
    if (!this.timeUp() && !drained) return false;
    this.finishRound();
    this.emit();
    return true;
  }

  // ───────────── Rounds ─────────────

  private finishRound() {
    const { mode } = this.config, round = this.round!, { game } = round.question;
    const ended = this.deps.now(), above = this.boostAbove(ended), survival = mode === 'survival', factor = survival ? 1 + above : 1;
    this.energy = this.energyNow(ended);
    const drained = mode === 'survival' && this.energy <= 0;
    if (this.nothingSeen() && !drained && !this.timeUp()) return this.stopping ? this.end() : this.askInstead();
    this.phase = 'reveal';
    this.revealedAt = ended;
    this.step = null;
    this.heatUp = above;

    let best = 0, speed = 0;
    const results: Record<string, AnswerResult> = {};
    for (const p of this.players) {
      const given = this.answers.get(p.id) ?? this.unfinished(p.id) ?? noAnswer(), base = pointsFor(round.question, given.score, round.solution) * factor;
      const points = Math.round(base * (1 + SPEED_BONUS * (given.speed ?? 0))), bonus = points - Math.round(base);
      const r: AnswerResult = { ...given, points, ...(bonus > 0 && { bonus }), verdict: verdictOf(game, given.score) };
      results[p.id] = r;
      if (r.score > best) [best, speed] = [r.score, r.speed ?? 0]; else if (r.score === best) speed = Math.max(speed, r.speed ?? 0);
      p.score += points;
      if (r.correct) p.correct++;
      p.ready = false;
    }
    if (best > 0 && this.players.length > 1) for (const p of this.players) if (results[p.id]!.score === best) p.wins++;
    this.reveal = { solution: round.solution, results };

    const correct = best >= CORRECT_THRESHOLD;
    const verdict = verdictOf(game, best), long = LONG_LOOK.has(game) || (mode === 'versus' && this.players.length > 1);
    // Right answers to the long ones need less time than others, but more than a flag.
    const quick = correct && (mode === 'survival' || mode === 'learn');
    this.revealUntil = this.revealedAt + (quick ? (long ? REVEAL_MS.other : REVEAL_MS.right) : long ? REVEAL_MS.long : REVEAL_MS.other);
    if (this.stopping) {
      // The open question is shown and is part of the review, but ends no row and costs nothing.
      this.lastAnswer = { questionId: this.question!.id, score: best, correct, verdict, delta: 0 };
      if (mode === 'survival') this.remember();
      return;
    }
    // A fair try leaves the row as it is.
    if (correct) this.streak++; else if (verdict === 'miss') this.streak = 0;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    if (correct) this.heatUp = Math.min(BOOST.most, above + BOOST.right + BOOST.quick * speed); else if (verdict === 'miss') this.heatUp = 0;

    if (mode === 'survival') {
      const before = this.energy, share = energyShare(game, best), { given } = this;
      const change = drained ? 0 : share < 0 ? share * ENERGY.loss : this.winFrom(before, share * (1 + SPEED_BONUS * speed) - given, factor);
      const bonus = speed > 0 && !drained ? change - this.winFrom(before, share - given, factor) : 0;
      this.energy = Math.max(0, Math.min(ENERGY.max, before + change));
      this.strain += usualSeconds(round.question, round.solution) / QUICK;
      this.lastDelta = this.energy - before;
      this.lastAnswer = { questionId: this.question!.id, score: best, correct, verdict, delta: this.lastDelta, ...(bonus > 0 && { speed, bonus }) };
      this.remember();
      if (this.energy <= 0) this.revealUntil += REVEAL_MS.end;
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

  /** A path that never got to its end still counts as far as it goes. */
  private unfinished(playerId: string): AnswerResult | null {
    const answer = this.paths.get(playerId), grade = answer && this.round!.grade(answer);
    return grade ? { answer, ...grade, correct: grade.score >= CORRECT_THRESHOLD } : null;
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
    const over = this.stopping || (mode === 'versus' && this.roundNo >= rounds)
      || (mode === 'survival' && this.energy <= 0)
      || (mode === 'learn' && !this.learn.queue.length);
    if (over) this.end();
    else void this.ask();
  }

  private end() {
    this.generation++;
    this.pano = this.upcoming = null;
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
    this.paths.clear();
    this.given = 0;
    this.step = null;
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
      this.energyAt = this.askedAt = now;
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

  /** How far a versus game is, 0..1. */
  private versusProgress() { return this.config.rounds > 1 ? Math.min(1, this.roundNo / (this.config.rounds - 1)) : 0; }

  /**
   * 0 = the easiest there is, 1 = the hardest the settings allow. Rises with every question from where the difficulty starts it.
   * It is also how strictly closeness is judged.
   */
  private heat(): number {
    const { mode, difficulty } = this.config, { learn } = this;
    const [from, to] = mode === 'versus' || mode === 'learn' ? ROUNDS_CLIMB[difficulty] : [(difficulty - 1) / 3, 1];
    const progress = mode === 'versus' ? this.versusProgress() : mode === 'learn' ? learn.mastered / Math.max(1, learn.total) : climb(this.roundNo);
    return from + (to - from) * progress;
  }

  /** How far into the data the questions may reach. The hardest difficulty has nothing of its own there, it only starts where the others end. */
  private get depth(): Difficulty { return Math.min(3, this.config.difficulty) as Difficulty; }

  private pickRound(): Made {
    const { mode, options } = this.config, { depth: difficulty } = this;
    if (mode === 'learn') {
      const { learn } = this;
      while (learn.queue.length) {
        const item = learn.queue.shift()!;
        const round = GAMES[item.game].make(item.ctx, item.key, this.rng, difficulty, this.heat());
        if (round) return { item, round };
        learn.total--;
      }
    } else {
      const heat = this.heat(), survival = mode === 'survival';
      const wanted = Math.min(survival ? 3 : difficulty, 1 + Math.floor(heat * 3 + 1e-9)) as Difficulty;
      // Border lines, if not wanted, still help at first.
      const config: GameConfig = survival && heat < 0.5 ? { ...this.config, options: { ...options, borders: true } } : this.config;
      // Survival gets harder than what was checked at the start; if there is nothing that hard, stay easier.
      for (const level of ([3, 2, 1] as const).filter(d => d <= wanted)) {
        let best: (Made & { wait: number }) | null = null, looked = 0;
        for (const { ctx, game } of this.inOrder()) {
          const pair = { game, ctx: { ...ctx, config } };
          const found = this.pickKey(pair, level, heat);
          if (!found || (best && found.wait >= best.wait)) continue;
          const round = GAMES[game].make(pair.ctx, found.key, this.rng, level, heat);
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

  /** Minigames in the order to try them. A level is drawn first; one that was not chosen is replaced by the next easier, or else the easiest. */
  private inOrder(): Pair[] {
    const order = this.rng.shuffle(this.pairs), n = this.config.mode === 'versus' ? this.versusProgress() * VERSUS_MIX : this.roundNo;
    const mix = levelMix(n + HEAD_START * (this.config.difficulty - 1)), x = this.rng.next();
    const wanted = x < mix[0] ? 1 : x < mix[0] + mix[1] ? 2 : 3;
    const far = ({ game }: Pair) => { const { level } = MINIGAMES[game]; return level <= wanted ? wanted - level : 2 + level; };
    const nearest = Math.min(...order.map(far));
    // The others follow for the case that this level has nothing to ask, or nothing that has rested.
    return [...order.filter(p => far(p) === nearest), ...order.filter(p => far(p) !== nearest).sort((a, b) => far(a) - far(b))];
  }

  private noteId({ game, key }: Item) { return `${game}:${game === 'city-path' ? key.split('|').sort().join('|') : key}`; }

  private note(item: Item) {
    this.lastKey = this.noteId(item);
    this.asked.set(this.lastKey, (this.asked.get(this.lastKey) ?? 0) + 1);
    if (this.asked.size > MAX_ASKED) this.asked.delete(this.asked.keys().next().value!);
    for (const id of subjects(item.ctx, item.key)) this.seen.set(id, this.roundNo + 1);
    for (const c of citiesIn(item.ctx, item.key)) this.seenCities.push({ at: c.at, no: this.roundNo + 1 });
    this.seenCities = this.seenCities.filter(c => c.no + REST > this.roundNo);
  }

  /** How many more questions the places in it should rest. */
  private waitOf(ctx: Ctx, key: string): number {
    let latest = -Infinity;
    for (const id of subjects(ctx, key)) latest = Math.max(latest, this.seen.get(id) ?? -Infinity);
    const near = Math.min(NEAR_KM, ctx.sizeKm * 0.06);
    for (const c of citiesIn(ctx, key)) for (const s of this.seenCities) if (s.no > latest && distanceKm(s.at, c.at) < near) latest = s.no;
    return Math.max(0, latest + REST - this.roundNo);
  }

  /**
   * The best question of a game: about places that have rested, and one of the least asked, so nothing repeats before everything
   * was asked. `heat` says how little known they should be. `wait` > 0 means it comes too early.
   */
  private pickKey({ ctx, game }: Pair, difficulty: Difficulty, heat: number): { key: string; wait: number } | null {
    const def = GAMES[game], list = def.items ?? def.every;
    const usesOf = (key: string) => { const id = this.noteId({ ctx, game, key }); return (this.asked.get(id) ?? 0) + (id === this.lastKey ? 0.5 : 0); };
    let found: { key: string; wait: number; uses: number }[] = [];
    const consider = (key: string) => found.push({ key, wait: this.waitOf(ctx, key), uses: usesOf(key) });
    if (list) list(ctx, difficulty).forEach(consider);
    else {
      for (let i = 0; i < 12 && !found.some(f => !f.wait && !f.uses); i++) {
        const key = def.draw!(ctx, this.rng, difficulty, heat);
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
    if (list) {
      const target = aim(heat, this.rng), rank = ranksOf(ctx, game, difficulty, list(ctx, difficulty));
      const off = new Map(found.map(f => [f, Math.abs(rank.get(f.key)! - target)]));
      found = [...off.keys()].sort((a, b) => off.get(a)! - off.get(b)!).slice(0, Math.max(4, Math.round(rank.size * 0.06)));
    }
    return this.rng.pick(found);
  }

  /** Turns a spot into a real Street View scene nearby, trying other spots if there is none; null when nothing was found in time. */
  private async findScene(made: Made, wanted: () => boolean): Promise<Made | null> {
    const pano: NonNullable<typeof this.pano> = { since: this.deps.now(), giveUp() {} };
    const timeout = new Promise<null>(resolve => { pano.giveUp = () => resolve(null); });
    this.pano = pano;
    const { ctx, key: first } = made.item, learning = this.config.mode === 'learn', heat = this.heat();
    let late = false;
    const lookup = async () => {
      let key = first;
      for (let i = 0; i < PANO_ATTEMPTS && wanted() && !late; i++) {
        const [, lng, lat] = key.split('|');
        const found = await this.deps.resolvePano!([Number(lng), Number(lat)]);
        const round = found && atPano(ctx, key, found, heat);
        if (round) {
          const item = learning ? made.item : { ...made.item, key };
          if (key !== first) this.note(item);
          return { item, round };
        }
        if (!wanted() || late) break;
        // Learning is about certain places, so it only looks elsewhere in the same town.
        if (learning) { key = moveNearby(ctx, first, this.rng); continue; }
        for (let j = 0; j < 5; j++) { key = GAMES.streetview.draw!(ctx, this.rng, this.depth, heat) ?? key; if (!this.waitOf(ctx, key)) break; }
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
    const { data } = this.deps, { config, depth: difficulty } = this, { tier } = config;
    const pairs: Pair[] = [], decks: { item: Item; at: number }[] = [], seen = new Set<string>();
    const world = await data.world();
    const regions = config.regions.map(id => world.regions.find(r => r.id === id)).filter(r => r !== undefined);
    // All downloads at once; the work after them one region at a time.
    const trips = regions.some(r => gamesFor(config, r.id).includes('city-path'));
    const [land] = await Promise.all([trips ? data.land() : undefined, data.cities(), ...regions.filter(r => r.kind === 'country').map(r => data.sub(r.country!))]);
    const breathe = pacer();
    for (const region of regions) {
      await breathe();
      const ctx: Ctx = { ...await regionCtx(data, region, tier), config, land };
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
        const deck = remember(ctx, `deck/${key}`, () => learnDeck(ctx, game, difficulty, tier));
        for (const [i, item] of deck.entries()) {
          // Overlapping regions share items; asking each once is enough.
          if (seen.has(`${game}:${item}`)) continue;
          seen.add(`${game}:${item}`);
          // From the best known on, but not in the same order every time.
          decks.push({ item: { ctx, game, key: item }, at: i / deck.length + 0.12 * this.rng.next() });
        }
      }
    }
    return { pairs, items: decks.sort((a, b) => a.at - b.at).map(d => d.item) };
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
  const [world, allCities] = await Promise.all([data.world(), data.cities()]);
  return {
    allCities, statDefs: world.statDefs,
    countries: new Map(world.countries.map(t => [t.id, t])), cityById: new Map(allCities.map(c => [c.id, c])),
  };
});

const regionCtx = (data: GameData, region: Region, tier: Tier): Promise<RegionCtx> => cached(data, `${region.id}/${tier}`, async () => {
  const shared = { ...await sharedCtx(data), config: { ...DEFAULT_CONFIG, tier } };
  const territories = region.kind === 'country' ? (await data.sub(region.country!)).territories : (await data.world()).countries;
  const { config: _, ...ctx } = buildCtx(region, shared, territories);
  return ctx;
});

type Shared = Pick<Ctx, 'config' | 'allCities' | 'land' | 'statDefs' | 'countries' | 'cityById'>;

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

/** All items of a learn game, from the best known to the least known. Games without natural items get a fixed deck: the same one every time for the same settings. */
export function learnDeck(ctx: Ctx, game: MinigameId, difficulty: Difficulty, tier: number): string[] {
  const def = GAMES[game], depth = DECK_DEPTH[difficulty], list = (def.items ?? def.every)?.(ctx, difficulty);
  if (list) {
    const order = [...ranksOf(ctx, game, difficulty, list).keys()];
    if (def.items) return game === 'city-locate' && ctx.config.options.cities === 'big' ? order.slice(0, MAX_CITIES) : order;
    // Some from everywhere down to the depth.
    const n = Math.min(DECK_SIZE, order.length), reach = Math.max(n, order.length * depth);
    return Array.from({ length: n }, (_, i) => order[Math.floor((i * reach) / n)]!);
  }
  const rng = createRng(hashString([ctx.region.id, game, difficulty, tier].join('/')));
  // One question per place or pair as long as there are new ones to be found, then more about the same.
  const deck = new Map<string, string>(), spare = new Set<string>();
  for (let misses = 0; misses < 15 && deck.size < DECK_SIZE;) {
    const key = def.draw!(ctx, rng, difficulty, depth * Math.min(1, (deck.size + misses) / DECK_SIZE));
    if (key === null) break;
    const about = game === 'city-path' ? key.split('|').sort().join('|') : game === 'stat-match' ? key : key.split('|')[0]!;
    if (!deck.has(about)) { deck.set(about, key); misses = 0; } else { misses++; if (game !== 'city-path') spare.add(key); }
  }
  return [...new Set([...deck.values(), ...spare])].slice(0, DECK_SIZE).map(key => ({ key, o: obscurity(ctx, key) + (def.extra?.(ctx, key, difficulty) ?? 0) })).sort((a, b) => a.o - b.o).map(x => x.key);
}
