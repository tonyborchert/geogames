/**
 * Contracts shared by the data pipeline, the game engine, the server and the client.
 * Everything here is JSON-serialisable. Coordinates are always [lng, lat] in degrees; distances are km.
 */
export type LngLat = [number, number];

// ───────────────────────── Data files (public/data) ─────────────────────────

/** 1 = well-known countries, 2 = every sovereign country, 3 = dependent / disputed territories too. */
export type Tier = 1 | 2 | 3;

export type StatId =
  | 'population' | 'area' | 'density' | 'gdp' | 'gdpPerCapita' | 'lifeExpectancy'
  | 'birthRate' | 'urban' | 'internet' | 'forest' | 'co2PerCapita' | 'elevationMax';

export interface StatDef { id: StatId; label: string; unit: string; decimals: number; source: string }
export interface StatValue { value: number; year?: number }

export interface Territory {
  /** Countries: ISO alpha-3 (Kosovo = XKX). Subdivisions: ISO 3166-2, e.g. "DE-BY". Same id as the topojson feature id. */
  id: string;
  kind: 'country' | 'subdivision';
  /** Alpha-3 of the parent country, for subdivisions. */
  parent?: string;
  name: string;
  /** Alternative accepted names, including German and local ones. */
  aliases: string[];
  tier: Tier;
  /** Region ids this belongs to, always including 'world' for countries. */
  regions: string[];
  /** A point inside the largest polygon, for labels and camera. */
  center: LngLat;
  /** [west, south, east, north] of the main landmass; west > east when crossing the antimeridian. */
  bbox: [number, number, number, number];
  areaKm2: number;
  capitalId?: string;
  /** Land neighbours (same kind, same file). Symmetric. */
  neighbors: string[];
  /** Path relative to public/data, e.g. "flags/DEU.svg". Absent when no flag exists. */
  flag?: string;
  stats: Partial<Record<StatId, StatValue>>;
}

export interface City {
  id: string;
  name: string;
  aliases: string[];
  at: LngLat;
  pop: number;
  /** Alpha-3 of the country. */
  country: string;
  /** Territory id of the subdivision, only for countries that have a subdivision file. */
  sub?: string;
  /** Territory ids (country and/or subdivision) this is the capital of. */
  capitalOf: string[];
}

export interface Region {
  id: string;
  name: string;
  /** 'world' and 'area' use country territories; 'country' uses that country's subdivisions. */
  kind: 'world' | 'area' | 'country';
  /** Alpha-3, for kind 'country'. */
  country?: string;
  /** What one unit is called, e.g. "state", "Bundesland", "country". */
  unit: string;
  unitPlural: string;
  /** Initial camera. */
  center: LngLat;
  zoom: number;
}

/** public/data/world.json */
export interface WorldData { regions: Region[]; statDefs: StatDef[]; countries: Territory[] }
/** public/data/sub/<ALPHA3>.json */
export interface SubdivisionData { country: string; territories: Territory[] }
/**
 * public/data/cities.json — City[] sorted by population, descending.
 * public/data/geo/world.topo.json — TopoJSON, object "territories", feature id = Territory.id (all tiers).
 * public/data/geo/sub-<ALPHA3>.topo.json — same, for subdivisions.
 */

// ───────────────────────── Minigames ─────────────────────────

export const MINIGAME_IDS = [
  'streetview', 'flag-name', 'territory-name', 'outline-name', 'capital-name', 'city-locate', 'line-city',
  'territory-click', 'country-path', 'city-path', 'stat-guess', 'stat-match',
] as const;
export type MinigameId = (typeof MINIGAME_IDS)[number];

export interface MinigameMeta {
  id: MinigameId;
  name: string;
  blurb: string;
  /** Whether it makes sense for the given kind of region; the engine additionally checks the actual data. */
  regionKinds: Region['kind'][];
  /** Default seconds per question in timed play. */
  seconds: number;
  /** 1 easy and quick … 3 hard or slow. Decides when survival asks it; what it is worth follows from usualSeconds (shared/minigames.ts). */
  level: 1 | 2 | 3;
}

export type AnswerMode = 'type' | 'choice' | 'map';

// ───────────────────────── Game configuration ─────────────────────────

/** survival: draining energy, harder over time, the solution shown briefly between questions (moves on by itself). casual: no clock, endless. versus: fixed rounds, highest score wins. learn: every item until mastered, repeats misses. */
export type GameMode = 'survival' | 'casual' | 'versus' | 'learn';

export interface GameConfig {
  mode: GameMode;
  /** Region ids. At least one. */
  regions: string[];
  /** Games for every region unless overridden. */
  minigames: MinigameId[];
  /** Per-region override of `minigames`. */
  perRegion: Record<string, MinigameId[]>;
  /** Highest territory tier for world/area regions. */
  tier: Tier;
  /** 1 easy (big cities, choices nearby are obvious), 2 medium, 3 hard, 4 extreme (the hardest from the first question on). Survival ramps up from here. */
  difficulty: 1 | 2 | 3 | 4;
  options: {
    /** How flag-name, territory-name, outline-name and capital-name are answered ('map' only applies to flag-name; the others fall back to 'type'). */
    answerMode: AnswerMode;
    /** Draw borders in territory-click. */
    borders: boolean;
    /** city-locate: only capitals, or big cities too. */
    cities: 'capitals' | 'big';
  };
  /** versus only. */
  rounds: number;
  /** Seconds per question; null = no limit; 'auto' = MinigameMeta.seconds. Ignored (null) for casual and learn. */
  timeLimit: number | 'auto' | null;
}

export interface Profile { id: string; name: string; config: GameConfig }

// ───────────────────────── Questions (never contain the answer) ─────────────────────────

interface QBase { id: string; regionId: string }
export interface Choice { id: string; label: string }

export type Question = QBase & (
  /** A Google Street View scene to look around in. `at` is where it was taken; clients must not show it before the reveal. */
  | { game: 'streetview'; at: LngLat; pano: string }
  | { game: 'flag-name'; flag: string; answerMode: AnswerMode; choices?: Choice[] }
  /** Highlight this territory on the globe. Clients must not label it. */
  | { game: 'territory-name'; territoryId: string; answerMode: 'type' | 'choice'; choices?: Choice[] }
  /** Only this shape, alone and filling the view: no neighbours, no coastlines, no position hint. The reveal shows it in place. */
  | { game: 'outline-name'; territoryId: string; answerMode: 'type' | 'choice'; choices?: Choice[] }
  /** Marked point; the player names the city. */
  | { game: 'capital-name'; at: LngLat; territoryName: string; answerMode: 'type' | 'choice'; choices?: Choice[] }
  | { game: 'city-locate'; cityName: string; territoryName: string; isCapital: boolean }
  /** A direction from a city: great circle from `origin`, `lengthKm` long (a quarter of the way round the earth). What counts is the angle off that direction as seen from the origin: best on the line, nothing at `halfAngle` degrees and beyond. */
  | { game: 'line-city'; originName: string; origin: LngLat; bearing: number; lengthKm: number; minKmFromOrigin: number; halfAngle: number }
  | { game: 'territory-click'; name: string; borders: boolean }
  | { game: 'country-path'; from: string; to: string; optimal: number }
  | { game: 'city-path'; from: { name: string; at: LngLat; country: string }; to: { name: string; at: LngLat; country: string } }
  /** `scale`: the figure is asked, entered and shown in units of it (84 with scale 1e6 = 84 million), so that the right one lies between 1 and 999. The answer's `value` is always the full number. */
  | { game: 'stat-guess'; territoryId: string; territoryName: string; stat: StatDef; year?: number; scale?: 1 | 1e3 | 1e6 | 1e9 | 1e12 }
  /** Rows are shuffled; the player assigns one option to each row. */
  | { game: 'stat-match'; stats: StatDef[]; rows: { rowId: string; values: (number | null)[] }[]; options: Choice[] }
);

export type Answer =
  | { type: 'point'; at: LngLat }          // streetview, city-locate
  | { type: 'text'; text: string }         // *-name with answerMode 'type'
  | { type: 'territory'; id: string }      // *-name with 'choice' or 'map' (capital-name choices use city ids), territory-click
  | { type: 'city'; id: string }           // line-city
  | { type: 'path'; ids: string[] }        // country-path, city-path: countries named, in order, excluding both ends
  | { type: 'number'; value: number }      // stat-guess
  | { type: 'match'; assign: Record<string, string> } // stat-match: rowId → option id
  /** `failed`: the Street View scene did not load, so the round must not count against the player. Only honoured for streetview. */
  | { type: 'skip'; failed?: true };

// ───────────────────────── Reveal ─────────────────────────

/** What the right answer was. Only sent once a round is over. */
export type Solution =
  | { type: 'point'; at: LngLat; label?: string }
  | { type: 'territory'; id: string; name: string }
  | { type: 'city'; id: string; name: string; at: LngLat }
  | { type: 'line'; example?: { name: string; at: LngLat; offLineKm: number } }
  | { type: 'path'; ids: string[]; lengthKm?: number; line?: LngLat[] }
  | { type: 'number'; value: number }
  | { type: 'match'; assign: Record<string, string> };

export type Verdict = 'perfect' | 'good' | 'fair' | 'miss';

export interface AnswerResult {
  answer: Answer;
  /** 0..1 */
  score: number;
  /** score ≥ CORRECT_THRESHOLD */
  correct: boolean;
  /** How the answer is to be shown; always set by the engine. perfect: gold, good: green, fair: neutral (gained a little or nothing), miss: red, energy was lost. Games with one right answer only know good and miss. */
  verdict?: Verdict;
  /** What this answer added to the player's score, everything included; always set by the engine. */
  points?: number;
  /** Right and quick, where a clock runs: 0..1, how quick compared with the usual time of the question, and how many of the `points` that brought. */
  speed?: number;
  bonus?: number;
  /** Short human text, e.g. "412 km away", "2 countries, best is 2". */
  detail: string;
  /** Extra geometry worth drawing. */
  at?: LngLat;
  line?: LngLat[];
}
export const CORRECT_THRESHOLD = 0.5;

export interface Reveal { solution: Solution; results: Record<string, AnswerResult> }

// ───────────────────────── Session (what the UI renders) ─────────────────────────

export interface PlayerInfo { id: string; name: string; color: string; avatar?: string }
export interface PlayerState extends PlayerInfo {
  connected: boolean;
  /** Sum of the `points` of all answers; a minigame is worth more the longer it usually takes. */
  score: number;
  correct: number;
  answered: boolean;
  ready: boolean;
  wins: number;
}

export interface SessionView {
  config: GameConfig;
  phase: 'loading' | 'question' | 'reveal' | 'finished' | 'error';
  /** 1-based number of the current question. */
  round: number;
  /** versus: rounds. learn: number of items. null when endless. */
  totalRounds: number | null;
  question?: Question;
  /** Milliseconds left at the moment this view was produced; null = untimed. Clients count down locally. */
  msLeft: number | null;
  /** Only during the reveal: how long it lasts in all, so that what was won can run in for that long. */
  revealMs?: number;
  reveal?: Reveal;
  /** Ordered as joined. In non-versus modes with several players the team shares the best answer of each round. */
  players: PlayerState[];
  /** survival only: how the previous question went, for the feedback on the bar during and after the brief reveal. */
  last?: { questionId: string; score: number; correct: boolean; verdict?: Verdict; delta: number; /** As in AnswerResult, and how much of `delta` it brought. */ speed?: number; bonus?: number };
  /** survival only, once finished: every question asked with its solution and answers, in order. */
  history?: { question: Question; reveal: Reveal }[];
  /** survival only. Drains at `drainPerSec` while phase === 'question'; stands still (0) during the reveal. Starts at 60, capped at `max`. */
  energy?: {
    value: number; max: number; drainPerSec: number; lastDelta: number;
    /** What the next right answer is multiplied by, 1 (none) to 2. Every right answer lifts it, a quick one more; it cools by `coolPerSec` while a question is open; a miss ends it. */
    boost: { factor: number; coolPerSec: number };
    /** Won in the middle of this question by getting closer (Border hop, Short trip); `n` counts up. */
    step?: { n: number; delta: number };
  };
  /** learn only. */
  learn?: { mastered: number; total: number; missed: string[] };
  /** Team stats for survival / casual / learn. */
  streak: number;
  bestStreak: number;
  error?: string;
}

/** Same surface whether the game runs in the browser or on a server. */
export interface GameClient {
  readonly meId: string;
  getView(): SessionView | null;
  subscribe(cb: () => void): () => void;
  submit(answer: Answer): void;
  /** Border hop and Short trip: the places named so far. Counts if nothing better follows, and in survival every step closer wins energy at once. */
  progress?(answer: Answer): void;
  /** Move on before the reveal ends by itself; ignored in its first 300 ms. Online it takes everyone connected. */
  next(): void;
  /** Ends an endless game and shows results. Online: host only. */
  finish(): void;
  /** Online, untimed questions: stop waiting for those who have not answered; they get no points for this round. */
  skipWaiting?(): void;
  dispose(): void;
}

// ───────────────────────── Network protocol (JSON over WebSocket at /ws) ─────────────────────────

export const PROTOCOL_VERSION = 2;

export interface RoomView {
  code: string;
  hostId: string;
  players: PlayerInfo[];
  config: GameConfig;
  inGame: boolean;
}

export type ClientMsg =
  /** `room` omitted → create one. `token` returned by an earlier 'joined' → resume that player. `instanceId` (Discord) → join or create the room for that activity instance. */
  | { t: 'join'; v: number; name: string; room?: string; token?: string; instanceId?: string; avatar?: string }
  | { t: 'config'; config: GameConfig }      // host
  | { t: 'start' }                           // host
  | { t: 'answer'; questionId: string; answer: Answer }
  /** See GameClient.progress. */
  | { t: 'progress'; questionId: string; answer: Answer }
  | { t: 'next' }
  | { t: 'finish' }                          // host
  /** Anyone who has answered, in an untimed question that has been open for a while: the others count as skipped. */
  | { t: 'skip-waiting' }
  | { t: 'lobby' }                           // host: back to lobby
  | { t: 'leave' }
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'joined'; meId: string; token: string; room: RoomView }
  | { t: 'room'; room: RoomView }
  | { t: 'view'; view: SessionView | null }
  | { t: 'error'; code: 'version' | 'no-room' | 'full' | 'bad-config' | 'not-host' | 'bad-message' | 'rate'; message: string }
  | { t: 'pong' };

/** GET /health */
export interface HealthResponse { ok: true; app: 'geogames'; v: number; streetview: boolean }
