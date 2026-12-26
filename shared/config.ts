import { itemCount } from './playable.ts';
import { MINIGAME_IDS, type GameConfig, type GameMode, type MinigameId } from './types.ts';

/** Limits enforced by validateConfig. */
export const CONFIG_LIMITS = { regions: 80, rounds: [1, 100], timeLimit: [3, 900] } as const;

const MODES: GameMode[] = ['survival', 'casual', 'versus', 'learn'];
const ANSWER_MODES: GameConfig['options']['answerMode'][] = ['type', 'choice', 'map'];
const CITY_MODES: GameConfig['options']['cities'][] = ['capitals', 'big'];

export const DEFAULT_CONFIG: GameConfig = {
  mode: 'survival',
  regions: ['world'],
  minigames: [...MINIGAME_IDS],
  perRegion: {},
  tier: 1,
  difficulty: 1,
  options: { answerMode: 'type', borders: true, cities: 'capitals' },
  rounds: 10,
  timeLimit: 'auto',
};

/** What Survival starts with: quick games only, and room for the ramp up to small territories, big cities and a globe without border lines. */
export const DEFAULT_SURVIVAL: GameConfig = {
  ...DEFAULT_CONFIG,
  minigames: ['flag-name', 'territory-name', 'outline-name', 'capital-name', 'city-locate', 'territory-click'],
  tier: 3,
  options: { answerMode: 'type', borders: false, cities: 'big' },
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
// The pattern alone would let "constructor" and friends through.
const isRegionId = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z][A-Za-z0-9-]{1,31}$/.test(x) && !(x in {});
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
const oneOf = <T>(x: unknown, all: readonly T[]): x is T => all.includes(x as T);

function gameList(x: unknown): MinigameId[] | null {
  if (!Array.isArray(x) || x.length > MINIGAME_IDS.length || !x.every(g => oneOf(g, MINIGAME_IDS))) return null;
  return MINIGAME_IDS.filter(g => x.includes(g));
}

/** Games allowed for one region. */
export function gamesFor(config: GameConfig, regionId: string): MinigameId[] {
  return Object.hasOwn(config.perRegion, regionId) ? config.perRegion[regionId]! : config.minigames;
}

/**
 * Strict check of untrusted input; returns a fresh, normalised config or null. Never throws.
 * Whether a region id really exists is only known to the data, so the session ignores unknown ones.
 */
export function validateConfig(input: unknown): GameConfig | null {
  try {
    if (!isObject(input) || !isObject(input.options) || !isObject(input.perRegion)) return null;
    const { mode, regions, tier, difficulty, rounds, timeLimit } = input;
    const { answerMode, borders, cities } = input.options;
    const minigames = gameList(input.minigames);
    if (!minigames || !oneOf(mode, MODES)) return null;
    if (!Array.isArray(regions) || !regions.length || regions.length > CONFIG_LIMITS.regions || !regions.every(isRegionId)) return null;
    if (!oneOf(tier, [1, 2, 3] as const) || !oneOf(difficulty, [1, 2, 3] as const)) return null;
    if (!oneOf(answerMode, ANSWER_MODES) || !oneOf(cities, CITY_MODES) || typeof borders !== 'boolean') return null;
    if (!isInt(rounds, ...CONFIG_LIMITS.rounds)) return null;
    if (timeLimit !== null && timeLimit !== 'auto' && !isInt(timeLimit, ...CONFIG_LIMITS.timeLimit)) return null;

    const perRegion: Record<string, MinigameId[]> = {};
    const overrides = Object.keys(input.perRegion);
    if (overrides.length > CONFIG_LIMITS.regions) return null;
    for (const id of overrides) {
      const list = gameList(input.perRegion[id]);
      if (!isRegionId(id) || !list) return null;
      perRegion[id] = list;
    }
    const config: GameConfig = {
      mode, regions: [...new Set(regions as string[])], minigames, perRegion, tier, difficulty,
      options: { answerMode, borders, cities }, rounds, timeLimit,
    };
    return config.regions.some(r => gamesFor(config, r).length) ? config : null;
  } catch {
    return null;
  }
}

// Share links: fields joined by "_", lists by ".", each minigame one letter. All characters survive URLs unescaped.
// Links live for ever: a new minigame gets the next free letter, wherever it stands in MINIGAME_IDS.
const LETTER: Record<MinigameId, string> = {
  'streetview': 'a', 'flag-name': 'b', 'territory-name': 'c', 'capital-name': 'd', 'city-locate': 'e', 'line-city': 'f',
  'territory-click': 'g', 'country-path': 'h', 'city-path': 'i', 'stat-guess': 'j', 'stat-match': 'k', 'outline-name': 'l',
};
const letters = (games: MinigameId[]) => games.map(g => LETTER[g]).join('');
const fromLetters = (s: string) => [...s].map(c => MINIGAME_IDS.find(g => LETTER[g] === c));

export function encodeConfig(c: GameConfig): string {
  return [
    1, c.mode, c.regions.join('.'), letters(c.minigames),
    Object.entries(c.perRegion).map(([id, games]) => `${id}.${letters(games)}`).join('.'),
    c.tier, c.difficulty, c.options.answerMode, c.options.borders ? 1 : 0, c.options.cities, c.rounds, c.timeLimit ?? 'none',
  ].join('_');
}

export function decodeConfig(s: string): GameConfig | null {
  if (typeof s !== 'string' || s.length > 6000) return null;
  const f = s.split('_');
  if (f.length !== 12 || f[0] !== '1') return null;
  const [, mode, regions, games, overrides, tier, difficulty, answerMode, borders, cities, rounds, time] = f as string[];
  const pairs = overrides ? overrides.split('.') : [];
  if (pairs.length % 2) return null;
  const perRegion: [string, unknown][] = [];
  for (let i = 0; i < pairs.length; i += 2) perRegion.push([pairs[i]!, fromLetters(pairs[i + 1]!)]);
  return validateConfig({
    mode, regions: regions!.split('.'), minigames: fromLetters(games!), perRegion: Object.fromEntries(perRegion),
    tier: Number(tier), difficulty: Number(difficulty),
    options: { answerMode, borders: borders === '1' ? true : borders === '0' ? false : null, cities },
    rounds: Number(rounds), timeLimit: time === 'none' ? null : time === 'auto' ? 'auto' : Number(time),
  });
}

/**
 * One minigame, ten rounds, highest score wins. Uses the lowest tier with enough questions for that, so that a small region
 * does not go back and forth between two countries; where no tier has enough, the one with the most.
 */
export function quickDuel(game: MinigameId, regionId: string): GameConfig {
  const rounds = 10, tiers = ([1, 2, 3] as const).map(tier => ({ tier, items: itemCount(regionId, game, tier) }));
  const { tier } = tiers.find(t => t.items >= rounds) ?? tiers.reduce((best, t) => (t.items > best.items ? t : best));
  return { ...structuredClone(DEFAULT_CONFIG), mode: 'versus', regions: [regionId], minigames: [game], tier, rounds };
}
