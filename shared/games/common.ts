import type { Answer, AnswerResult, BorderPoints, Choice, City, GameConfig, LngLat, Question, Region, Solution, StatDef, Territory } from '../types.ts';
import type { LandFile } from '../land.ts';
import { distanceKm, fromVec, toVec } from '../geo.ts';
import { normalize } from '../text.ts';
import type { Rng } from '../rng.ts';

export type Difficulty = 1 | 2 | 3;
type WithoutMeta<Q> = Q extends unknown ? Omit<Q, 'id' | 'regionId'> : never;
export type QuestionBody = WithoutMeta<Question>;
export type Grade = Omit<AnswerResult, 'answer' | 'correct'>;

/** One generated question with everything needed to judge it. Stays inside the session. */
export interface Round {
  question: QuestionBody;
  solution: Solution;
  /** What it was about, e.g. "France"; listed among the misses in learn mode. */
  label: string;
  /** null when the answer does not fit this question (wrong type, unknown id): it is then ignored. */
  grade(answer: Answer): Grade | null;
}

/** Everything about one region the games need, prepared once per session. */
export interface Ctx {
  config: GameConfig;
  region: Region;
  /** Territories asked about: in the region and within the configured tier. */
  pool: Territory[];
  /** Every territory of the same kind, any tier: country-path accepts all of these, and names are checked against them. */
  all: Map<string, Territory>;
  countries: Map<string, Territory>;
  /** Cities inside the pool's territories, biggest first. */
  cities: City[];
  allCities: City[];
  cityById: Map<string, City>;
  borders: BorderPoints;
  /** The land that ways may use. Only there when "Short trip" is in the setup. */
  land?: LandFile;
  statDefs: StatDef[];
  /** Rough diameter of the region. */
  sizeKm: number;
  /** Results worth keeping, shared by all sessions with the same region and tier; so never store what depends on other settings. */
  memo: Map<string, unknown>;
}

export function remember<T>(ctx: Ctx, key: string, make: () => T): T {
  if (!ctx.memo.has(key)) ctx.memo.set(key, make());
  return ctx.memo.get(key) as T;
}

/**
 * A minigame. An item key such as "FRA" or "FRA|POL" fully determines what is asked, so learn mode can ask it again.
 * Exactly one of: `items`, natural items that learn mode asks completely (every flag); `every`, all possible questions, too many
 * for that; `draw`, which invents a key where listing them makes no sense.
 */
export interface GameDef {
  items?(ctx: Ctx, difficulty: Difficulty): string[];
  every?(ctx: Ctx, difficulty: Difficulty): string[];
  /** `heat` 0..1: how far the game has climbed from famous to obscure. */
  draw?(ctx: Ctx, rng: Rng, difficulty: Difficulty, heat: number): string | null;
  /** What makes a key hard besides how little known its places are; about -0.3 … 0.5. */
  extra?(ctx: Ctx, key: string, difficulty: Difficulty): number;
  /**
   * `strictness` 0..1 rises with the climb: how close an answer has to be for the same score. All graded games mean the same by a score:
   * 1 exact, 0.9 as good as that, 0.5 good, 0.15 fair, below 0.08 a wild guess (see scoring.ts).
   */
  make(ctx: Ctx, key: string, rng: Rng, difficulty: Difficulty, strictness?: number): Round | null;
}

/** Any question of a game, or null when there is none. */
export function drawKey(def: GameDef, ctx: Ctx, rng: Rng, difficulty: Difficulty): string | null {
  if (def.draw) return def.draw(ctx, rng, difficulty, rng.next());
  const list = (def.items ?? def.every)!(ctx, difficulty);
  return list.length ? rng.pick(list) : null;
}

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const namesOf = (x: { name: string; aliases: string[] }) => [x.name, ...x.aliases];

export function formatKm(km: number): string {
  return `${(km < 10 ? Math.round(km * 10) / 10 : Math.round(km)).toLocaleString('en-US')} km`;
}

/** Distance at which the score has dropped to 1/e: `worldKm` for the whole world, less for smaller regions. */
export const scaleKm = (ctx: Ctx, worldKm: number) => Math.max(25, worldKm * Math.min(1, ctx.sizeKm / 15000) ** 0.8);

/** Kilometres off at which a pin still scores 1/e: `worldKm` at medium strictness, a third more at first, half in the end. */
export const pinScale = (ctx: Ctx, worldKm: number, strictness: number) => scaleKm(ctx, worldKm) * (1.3 - 0.8 * strictness);
export function gradePoint(answer: Answer, at: LngLat, scale: number): Grade | null {
  if (answer.type !== 'point') return null;
  const km = distanceKm(answer.at, at);
  return { score: Math.exp(-km / scale), detail: formatKm(km), at: answer.at };
}

export function centroid(points: LngLat[]): LngLat {
  const sum: [number, number, number] = [0, 0, 0];
  for (const p of points) toVec(p).forEach((x, i) => { sum[i]! += x; });
  return fromVec(sum);
}

/** Twice the distance within which 95 % of the points lie from their middle. */
export function spreadKm(points: LngLat[]): number {
  if (!points.length) return 0;
  const mid = centroid(points);
  const d = points.map(p => distanceKm(mid, p)).sort((a, b) => a - b);
  return 2 * d[Math.floor((d.length - 1) * 0.95)]!;
}

/**
 * Flags that cannot fairly be told apart (Salzburg, Vorarlberg and Vienna share one): naming any of them is right,
 * and they never appear together as choices.
 */
const TWIN_FLAGS = [['TCD', 'ROU'], ['IDN', 'MCO'], ['AT-5', 'AT-8', 'AT-9']];
export const flagTwin = (a: string, b: string) => a !== b && TWIN_FLAGS.some(t => t.includes(a) && t.includes(b));

const LOOKALIKE_FLAGS = [
  'TCD ROU MDA AND', 'IDN MCO POL SGP', 'IRL CIV ITA IND NER', 'NLD LUX HRV PRY FRA', 'AUS NZL FJI TUV', 'NOR ISL DNK SWE FIN FRO ALA',
  'VEN COL ECU', 'SVK SVN RUS SRB HRV CZE', 'SEN MLI GIN CMR BEN', 'JOR PSE KWT ARE SDN', 'IRQ SYR EGY YEM', 'HND NIC SLV GTM ARG', 'QAT BHR',
  'USA LBR MYS', 'AUT LVA PER', 'BEL DEU', 'EST BWA', 'TUR TUN', 'GHA BOL ETH LTU', 'HUN BGR IRN TJK', 'CUB PRI', 'JPN BGD PLW', 'THA CRI',
].map(s => s.split(' '));

/** Three wrong options (fewer in tiny pools) plus the right one, sorted by label so that position says nothing. */
export function choices(ctx: Ctx, target: Territory, candidates: Territory[], rng: Rng, difficulty: Difficulty, toChoice: (t: Territory) => Choice, flags = false): Choice[] {
  const right = toChoice(target);
  const seen = new Set([normalize(right.label)]);
  const near = candidates.filter(t => t.id !== target.id && !flagTwin(t.id, target.id))
    .map(t => ({ t, km: distanceKm(t.center, target.center) - (target.neighbors.includes(t.id) ? 1e5 : 0) }))
    .sort((a, b) => a.km - b.km).map(x => x.t);
  const alike = flags && difficulty > 1 ? near.filter(t => LOOKALIKE_FLAGS.some(g => g.includes(t.id) && g.includes(target.id))) : [];
  // Easy: anywhere in the region. Medium: one of three from around the corner. Hard: all from around the corner.
  const close = rng.shuffle(near.slice(0, difficulty === 3 ? 6 : 10));
  const ordered = [
    ...rng.shuffle(alike).slice(0, difficulty === 3 ? 3 : 2),
    ...(difficulty === 1 ? [] : close.slice(0, difficulty === 3 ? 3 : 1)),
    ...rng.shuffle(near),
  ];
  const out = [right];
  for (const t of ordered) {
    if (out.length === 4) break;
    const c = toChoice(t), n = normalize(c.label);
    if (seen.has(n)) continue;
    seen.add(n);
    out.push(c);
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, 'en'));
}
