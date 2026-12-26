import { DEFAULT_CONFIG, decodeConfig, encodeConfig, gamesFor, validateConfig } from '@shared/config.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type GameConfig, type MinigameId, type Profile, type SessionView, type Tier } from '@shared/types.ts';
import { itemCount } from '@shared/playable.ts';
import { modeName, NAME_GAMES, regionInfo } from './catalog.ts';
import { read, write } from './store.ts';

export interface Setup { config: GameConfig; names: string[] }

// ───────── what a config really samples ─────────

const fitsKind = (game: MinigameId, regionId: string) => MINIGAMES[game].regionKinds.includes(regionInfo(regionId).kind);
/** Whether the data has anything to ask. */
export const fits = (game: MinigameId, regionId: string, tier: Tier) => fitsKind(game, regionId) && itemCount(regionId, game, tier) > 0;
/** Games asked in this region: chosen and possible there. */
export const activeGames = (c: GameConfig, regionId: string) => gamesFor(c, regionId).filter((g) => fits(g, regionId, c.tier));

/** Why a game cannot be played in a region, in a few words; null when it can. */
export function whyNot(game: MinigameId, regionId: string, tier: Tier): string | null {
  if (fits(game, regionId, tier)) return null;
  const { kind, units } = regionInfo(regionId);
  if (!fitsKind(game, regionId)) return 'needs the world or an area';
  if (kind !== 'country') for (const t of [2, 3] as const) if (t > tier && itemCount(regionId, game, t) > 0) return t === 2 ? 'needs “All countries”' : 'needs “+ Territories”';
  if (game === 'flag-name') return `no flags for its ${units}`;
  if (game === 'country-path' || game === 'city-path') return 'too few land borders';
  if (game === 'stat-guess' || game === 'stat-match') return `too few figures for its ${units}`;
  return 'too few places';
}
/** Chosen games that cannot be asked somewhere, e.g. "Flags in Germany (no flags for its Bundesländer)". */
export function leftOut(c: GameConfig): string[] {
  const groups = new Map<string, { game: MinigameId; why: string; where: string[] }>();
  for (const r of c.regions) for (const game of gamesFor(c, r)) {
    const why = whyNot(game, r, c.tier);
    if (!why) continue;
    const key = `${game}|${why}`;
    const g = groups.get(key) ?? { game, why, where: [] };
    g.where.push(regionInfo(r).name);
    groups.set(key, g);
  }
  return [...groups.values()].map(({ game, why, where }) => `${MINIGAMES[game].name} in ${list(where, 3)} (${why})`);
}

const FEW = 5;
/** Regions where the well-known countries alone are so few that questions repeat at once. */
export const smallPools = (c: GameConfig) => (c.tier > 1 ? [] : c.regions.flatMap((r) => {
  const count = itemCount(r, 'territory-name', 1);
  return regionInfo(r).kind !== 'country' && count <= FEW && itemCount(r, 'territory-name', 2) > count ? [{ id: r, name: regionInfo(r).name, count }] : [];
}));
/** Roughly how many items learn mode asks; the world already contains the areas, so those are not counted twice. */
export function learnTotal(c: GameConfig): number {
  const world = c.regions.includes('world') ? activeGames(c, 'world') : [];
  return c.regions.reduce((n, r) => n + activeGames(c, r).filter((g) => regionInfo(r).kind !== 'area' || !world.includes(g)).reduce((m, g) => m + itemCount(r, g, c.tier), 0), 0);
}
export const usedGames = (c: GameConfig) => MINIGAME_IDS.filter((g) => c.regions.some((r) => activeGames(c, r).includes(g)));

export function relevant(c: GameConfig) {
  const used = usedGames(c);
  const timed = c.mode === 'survival' || c.mode === 'versus';
  return {
    tier: c.regions.some((r) => regionInfo(r).kind !== 'country'),
    answer: used.some((g) => NAME_GAMES.includes(g)), mapAnswer: used.includes('flag-name'),
    borders: used.includes('territory-click'), cities: used.includes('city-locate'),
    timed, rounds: c.mode === 'versus',
  };
}

export const list = (items: string[], max = Infinity): string => {
  const shown = items.length > max ? [...items.slice(0, max - 1), `${items.length - max + 1} more`] : items;
  return shown.length < 2 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
};
export const regionList = (c: GameConfig, max = 3) => list(c.regions.map((r) => regionInfo(r).name), max);
export const gameCount = (c: GameConfig) => {
  const used = usedGames(c);
  return used.length === 1 ? MINIGAMES[used[0]!].name : `${used.length} minigames`;
};
export const TIERS = [{ value: 1, label: 'Well-known countries' }, { value: 2, label: 'All countries' }, { value: 3, label: '+ Territories' }] as const;
export const DIFFICULTIES = [{ value: 1, label: 'Easy' }, { value: 2, label: 'Medium' }, { value: 3, label: 'Hard' }] as const;

/** One short line, e.g. for profile cards and results. */
export function shortLine(c: GameConfig): string {
  return [modeName(c.mode), regionList(c), gameCount(c), DIFFICULTIES[c.difficulty - 1]!.label.toLowerCase()].join(', ');
}

/** The running summary: plain sentences saying what will be sampled. */
export function describe(c: GameConfig): string[] {
  const used = usedGames(c), r = relevant(c), regions = c.regions.filter((id) => activeGames(c, id).length);
  if (!used.length) return [];
  const names = used.map((g) => MINIGAMES[g].name);
  const where = list(regions.map((id) => regionInfo(id).name), 6);
  const uneven = regions.some((id) => activeGames(c, id).length !== used.length);
  const out = [
    used.length === 1 ? `Every question is ${names[0]}, set in ${where}.`
      : `Each question draws one of ${used.length === MINIGAME_IDS.length ? `all ${used.length}` : used.length} minigames, set in ${where}.`,
  ];
  if (used.length > 1 && used.length <= 5) out.push(`${list(names)}.`);
  if (uneven && regions.length > 1) out.push('The games differ by region.');
  const inside = regions.map(regionInfo).filter((x) => x.kind === 'country');
  if (inside.length) out.push(`${list(inside.map((x) => `${x.name} is asked by its ${x.units}`), 4)}.`);
  if (r.tier) out.push(['Only well-known countries.', 'Every sovereign country, small ones too.', 'Every country plus dependent territories such as Greenland.'][c.tier - 1]!);
  const how = [c.mode === 'survival' ? `${DIFFICULTIES[c.difficulty - 1]!.label} to begin with, then harder` : `${DIFFICULTIES[c.difficulty - 1]!.label} difficulty`];
  if (r.answer) how.push(c.options.answerMode === 'type' || (c.options.answerMode === 'map' && !r.mapAnswer) ? 'names are typed'
    : c.options.answerMode === 'choice' ? 'names come with four choices' : 'flags are answered on the globe, other names typed');
  if (r.borders) how.push(c.options.borders ? 'borders shown' : 'borders hidden');
  if (r.cities) how.push(c.options.cities === 'capitals' ? 'only capitals to pin' : 'big cities to pin');
  out.push(`${how.join(', ')}.`);
  const clock = !r.timed ? '' : c.timeLimit === null ? 'no time limit' : c.timeLimit === 'auto' ? 'time fits each game' : `${c.timeLimit} seconds each`;
  out.push({
    survival: `Ends when the energy runs out; ${clock}.`, casual: 'No clock. Ends when you say so.',
    versus: `${c.rounds} ${c.rounds === 1 ? 'round' : 'rounds'}, ${clock}.`, learn: `About ${learnTotal(c).toLocaleString('en')} items. Ends when all are known. No clock.`,
  }[c.mode]);
  return out;
}

/** Why this cannot start, or null. */
export function blocker(c: GameConfig): string | null {
  if (!c.regions.length) return 'Choose at least one region.';
  if (usedGames(c).length) return null;
  if (!c.regions.some((r) => gamesFor(c, r).length)) return 'Choose at least one minigame.';
  const why = leftOut(c);
  return `Nothing to play: ${list(why, 2)}. Add a region or choose other games.`;
}

export function setPerRegion(c: GameConfig, on: boolean): GameConfig {
  return { ...c, perRegion: on ? Object.fromEntries(c.regions.map((r) => [r, gamesFor(c, r).filter((g) => fitsKind(g, r))])) : {} };
}
export function toggleRegion(c: GameConfig, id: string, matrix: boolean): GameConfig {
  const on = !c.regions.includes(id);
  const regions = on ? [...c.regions, id] : c.regions.filter((r) => r !== id);
  const { [id]: _drop, ...rest } = c.perRegion;
  return { ...c, regions, perRegion: on && matrix ? { ...rest, [id]: c.minigames.filter((g) => fitsKind(g, id)) } : rest };
}
export function toggleGame(c: GameConfig, game: MinigameId, regionId?: string): GameConfig {
  const flip = (l: MinigameId[]) => MINIGAME_IDS.filter((g) => (g === game ? !l.includes(g) : l.includes(g)));
  return regionId ? { ...c, perRegion: { ...c.perRegion, [regionId]: flip(gamesFor(c, regionId)) } } : { ...c, minigames: flip(c.minigames) };
}

// ───────── remembered setup, profiles, bests ─────────

export function loadSetup(): Setup {
  const s = read<{ config?: unknown; names?: unknown } | null>('setup', null);
  const names = Array.isArray(s?.names) ? s.names.filter((n): n is string => typeof n === 'string').slice(0, 8) : [];
  return { config: repairConfig(s?.config), names: names.length ? names : [''] };
}
/** Keeps every field that is valid by itself, so that one bad or empty field does not reset the others. */
export function repairConfig(raw: unknown): GameConfig {
  let c = structuredClone(DEFAULT_CONFIG);
  if (typeof raw !== 'object' || raw === null) return c;
  const r = raw as Partial<Record<keyof GameConfig, unknown>>;
  const attempt = (patch: object) => { c = validateConfig({ ...c, ...patch }) ?? c; };
  for (const k of ['mode', 'regions', 'minigames', 'perRegion', 'tier', 'difficulty', 'rounds', 'timeLimit'] as const) if (k in r) attempt({ [k]: r[k] });
  if (typeof r.options === 'object' && r.options !== null) for (const [k, v] of Object.entries(r.options)) if (k in c.options) attempt({ options: { ...c.options, [k]: v } });
  // "Nothing chosen" cannot start, but it is a state the setup screen can be in.
  const empty = (x: unknown) => Array.isArray(x) && !x.length;
  if (empty(r.minigames)) c = { ...c, minigames: [] };
  if (empty(r.regions)) c = { ...c, regions: [], perRegion: {} };
  return c;
}

// ───────── learn progress ─────────

interface Progress { key: string; known: string[]; total: number }
const isProgress = (v: unknown) => Array.isArray(v) && v.every((p: Partial<Progress> | null) => typeof p?.key === 'string' && Array.isArray(p.known) && typeof p.total === 'number');
/** Same regions, games and tier: how names are answered does not change what is known. */
const learnKey = (c: GameConfig) => encodeConfig({
  ...DEFAULT_CONFIG, mode: 'learn', regions: [...c.regions].sort(), minigames: MINIGAME_IDS.filter((g) => c.minigames.includes(g)),
  perRegion: Object.fromEntries(Object.entries(c.perRegion).sort(([a], [b]) => (a < b ? -1 : 1))), tier: c.tier, difficulty: c.difficulty, options: { ...DEFAULT_CONFIG.options, cities: c.options.cities },
});
const loadProgress = () => read<Progress[]>('learn', [], isProgress);
export const learnProgress = (c: GameConfig): Progress | null => (c.regions.length ? (loadProgress().find((p) => p.key === learnKey(c)) ?? null) : null);
/** Forgets the progress when nothing or everything is known. */
export function saveLearn(c: GameConfig, known: string[], total: number): void {
  const key = learnKey(c), rest = loadProgress().filter((p) => p.key !== key);
  write('learn', known.length && known.length < total ? [{ key, known, total }, ...rest].slice(0, 20) : rest);
}
export const saveSetup = (s: Setup) => write('setup', s);
export const playerName = () => read('name', '', (v) => typeof v === 'string');
export const savePlayerName = (n: string) => write('name', n.slice(0, 24));

export const newId = () => Math.random().toString(36).slice(2, 10);
export function loadProfiles(): Profile[] {
  const raw = read<unknown[]>('profiles', [], Array.isArray);
  return raw.flatMap((p) => {
    const { id, name, config } = (p ?? {}) as Partial<Record<keyof Profile, unknown>>;
    const ok = validateConfig(config);
    return ok && typeof id === 'string' && typeof name === 'string' ? [{ id, name, config: ok }] : [];
  });
}
export const saveProfiles = (p: Profile[]) => write('profiles', p);

const preset = (id: string, name: string, c: Partial<Omit<GameConfig, 'options'>> & { options?: Partial<GameConfig['options']> }): Profile =>
  ({ id, name, config: { ...structuredClone(DEFAULT_CONFIG), ...c, minigames: MINIGAME_IDS.filter((g) => c.minigames?.includes(g)), options: { ...DEFAULT_CONFIG.options, ...c.options } } });
export const PRESETS: Profile[] = [
  preset('p-europe', 'Europe basics', { mode: 'casual', regions: ['europe'], minigames: ['flag-name', 'territory-name', 'capital-name', 'territory-click'], options: { answerMode: 'choice' } }),
  preset('p-capitals', 'World capitals', { mode: 'learn', regions: ['world'], minigames: ['capital-name', 'city-locate'], tier: 2 }),
  preset('p-deu', 'Deutschland', { mode: 'versus', regions: ['DEU'], minigames: ['territory-name', 'capital-name', 'city-locate', 'territory-click', 'stat-guess'], options: { cities: 'big' } }),
  preset('p-usa', 'US states', { mode: 'learn', regions: ['USA'], minigames: ['territory-name', 'territory-click', 'capital-name'] }),
  preset('p-islands', 'Island hopper', { mode: 'survival', regions: ['caribbean', 'pacific-islands'], minigames: ['flag-name', 'territory-name', 'territory-click', 'city-locate'], tier: 3, difficulty: 2 }),
  preset('p-paths', 'Path finder', { mode: 'casual', regions: ['europe', 'asia', 'africa', 'south-america'], minigames: ['country-path', 'city-path', 'line-city'], tier: 2 }),
];

const pageUrl = () => `${location.origin}${location.pathname}`;
export const shareLink = (name: string, c: GameConfig) => `${pageUrl()}#/setup?c=${encodeConfig(c)}&n=${encodeURIComponent(name)}`;
/** Accepts a whole share link or only its code. */
export function parseShare(text: string): { name: string; config: GameConfig } | null {
  const t = text.trim();
  const q = new URLSearchParams(t.includes('c=') ? t.slice(t.indexOf('?', Math.max(0, t.indexOf('#'))) + 1) : '');
  const config = decodeConfig(q.get('c') ?? t);
  return config && { name: (q.get('n') ?? 'Shared setup').slice(0, 40), config };
}

/** What counts as a better run, per mode. */
export interface Run { value: number; label: string }
export function runOf(v: SessionView): Run | null {
  const top = Math.max(0, ...v.players.map((p) => p.score));
  switch (v.config.mode) {
    case 'survival': { const n = Math.max(0, ...v.players.map((p) => p.correct)); return { value: n, label: n === 1 ? 'correct answer' : 'correct answers' }; }
    case 'versus': return { value: top, label: 'points' };
    case 'casual': return { value: v.bestStreak, label: 'in a row' };
    case 'learn': return null;
  }
}
const bestKey = (c: GameConfig) => encodeConfig({ ...c, regions: [...c.regions].sort() });
type Bests = Record<string, number>;
const loadBests = () => read<Bests>('best', {}, (v) => !!v && typeof v === 'object' && !Array.isArray(v));
export const bestFor = (c: GameConfig): number | null => { const v = loadBests()[bestKey(c)]; return typeof v === 'number' ? v : null; };
/** Stores the run when it beats the best; returns the best before it. */
export function recordRun(c: GameConfig, value: number): number | null {
  const before = bestFor(c);
  if (value > (before ?? 0)) write('best', { ...loadBests(), [bestKey(c)]: value });
  return before;
}
