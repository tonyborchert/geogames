import { DEFAULT_CONFIG, decodeConfig, encodeConfig, gamesFor, validateConfig } from '@shared/config.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type GameConfig, type MinigameId, type Profile, type SessionView } from '@shared/types.ts';
import { modeName, NAME_GAMES, regionInfo } from './catalog.ts';
import { read, write } from './store.ts';

export interface Setup { config: GameConfig; names: string[] }

// ───────── what a config really samples ─────────

export const fits = (game: MinigameId, regionId: string) => MINIGAMES[game].regionKinds.includes(regionInfo(regionId).kind);
/** Games asked in this region: chosen and possible there. */
export const activeGames = (c: GameConfig, regionId: string) => gamesFor(c, regionId).filter((g) => fits(g, regionId));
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
    versus: `${c.rounds} ${c.rounds === 1 ? 'round' : 'rounds'}, ${clock}.`, learn: 'Ends when every item is known. No clock.',
  }[c.mode]);
  return out;
}

/** Why this cannot start, or null. */
export function blocker(c: GameConfig): string | null {
  if (!c.regions.length) return 'Choose at least one region.';
  if (usedGames(c).length) return null;
  if (!c.regions.some((r) => gamesFor(c, r).length)) return 'Choose at least one minigame.';
  return 'The chosen games need a world or area region. Add one, or choose other games.';
}

export function setPerRegion(c: GameConfig, on: boolean): GameConfig {
  return { ...c, perRegion: on ? Object.fromEntries(c.regions.map((r) => [r, activeGames(c, r)])) : {} };
}
export function toggleRegion(c: GameConfig, id: string, matrix: boolean): GameConfig {
  const on = !c.regions.includes(id);
  const regions = on ? [...c.regions, id] : c.regions.filter((r) => r !== id);
  const { [id]: _drop, ...rest } = c.perRegion;
  return { ...c, regions, perRegion: on && matrix ? { ...rest, [id]: c.minigames.filter((g) => fits(g, id)) } : rest };
}
export function toggleGame(c: GameConfig, game: MinigameId, regionId?: string): GameConfig {
  const flip = (l: MinigameId[]) => MINIGAME_IDS.filter((g) => (g === game ? !l.includes(g) : l.includes(g)));
  return regionId ? { ...c, perRegion: { ...c.perRegion, [regionId]: flip(gamesFor(c, regionId)) } } : { ...c, minigames: flip(c.minigames) };
}

// ───────── remembered setup, profiles, bests ─────────

export function loadSetup(): Setup {
  const s = read<{ config?: unknown; names?: unknown } | null>('setup', null);
  const names = Array.isArray(s?.names) ? s.names.filter((n): n is string => typeof n === 'string').slice(0, 8) : [];
  return { config: validateConfig(s?.config) ?? structuredClone(DEFAULT_CONFIG), names: names.length ? names : [''] };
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
/** `played`: rounds with a solution shown; ending a game early leaves the last question open. */
export function runOf(v: SessionView, played: number): Run | null {
  const top = Math.max(0, ...v.players.map((p) => p.score));
  switch (v.config.mode) {
    case 'survival': return { value: played, label: played === 1 ? 'round' : 'rounds' };
    case 'versus': return { value: top, label: 'points' };
    case 'casual': return { value: v.bestStreak, label: 'in a row' };
    case 'learn': return null;
  }
}
const bestKey = (c: GameConfig) => encodeConfig({ ...c, regions: [...c.regions].sort() });
type Bests = Record<string, number>;
const loadBests = () => read<Bests>('bests', {}, (v) => !!v && typeof v === 'object' && !Array.isArray(v));
export const bestFor = (c: GameConfig): number | null => { const v = loadBests()[bestKey(c)]; return typeof v === 'number' ? v : null; };
/** Stores the run when it beats the best; returns the best before it. */
export function recordRun(c: GameConfig, value: number): number | null {
  const before = bestFor(c);
  if (value > (before ?? 0)) write('bests', { ...loadBests(), [bestKey(c)]: value });
  return before;
}
