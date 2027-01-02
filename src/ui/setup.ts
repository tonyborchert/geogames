import { DEFAULT_CONFIG, DEFAULT_SURVIVAL, decodeConfig, encodeConfig, gamesFor, validateConfig } from '@shared/config.ts';
import { MINIGAMES } from '@shared/minigames.ts';
import { MINIGAME_IDS, type GameConfig, type GameMode, type MinigameId, type Profile, type SessionView, type Tier } from '@shared/types.ts';
import { itemCount, learnCount } from '@shared/playable.ts';
import { NAME_GAMES, regionInfo, REGIONS } from './catalog.ts';
import { read, write } from './store.ts';

export interface Setup { config: GameConfig; names: string[] }
/** The two games the app offers; each keeps its own setup. */
export type PlayMode = 'survival' | 'versus';
export type Setups = Record<PlayMode, Setup>;
/** Other modes exist in old links and profiles. */
export const playMode = (m: GameMode): PlayMode => (m === 'versus' ? 'versus' : 'survival');

/** Whether Street View works right now, or what it lacks. App keeps this up to date before anything renders. */
export type Street = 'ok' | 'server' | 'key';
let street: Street = 'server';
export const setStreet = (s: Street) => { street = s; };
const STREET_TAG = { server: 'Needs a server', key: 'Needs a Google key' };

// ───────── what a config really samples ─────────

const fitsKind = (game: MinigameId, regionId: string) => MINIGAMES[game].regionKinds.includes(regionInfo(regionId).kind);
/** Whether the data has anything to ask. */
export const fits = (game: MinigameId, regionId: string, tier: Tier) => fitsKind(game, regionId) && itemCount(regionId, game, tier) > 0 && (game !== 'streetview' || street === 'ok');
/** Games asked in this region: chosen and possible there. */
export const activeGames = (c: GameConfig, regionId: string) => gamesFor(c, regionId).filter((g) => fits(g, regionId, c.tier));

/** Why a game cannot be played in a region, as a tag; null when it can. */
export function whyNot(game: MinigameId, regionId: string, tier: Tier): string | null {
  if (fits(game, regionId, tier)) return null;
  const { kind } = regionInfo(regionId);
  if (!fitsKind(game, regionId)) return 'Not inside a country';
  if (kind !== 'country') for (const t of [2, 3] as const) if (t > tier && !itemCount(regionId, game, tier) && itemCount(regionId, game, t)) return t === 2 ? 'Needs all countries' : 'Needs territories';
  if (game === 'streetview' && street !== 'ok') return STREET_TAG[street];
  if (game === 'flag-name') return 'No flags';
  if (game === 'outline-name') return 'Too few outlines';
  if (game === 'country-path' || game === 'city-path') return 'Too few borders';
  if (game === 'stat-guess' || game === 'stat-match') return 'Too few figures';
  return 'Too few places';
}

const FEW = 5;
/** Regions where the well-known countries alone are so few that questions repeat at once. */
export const smallPools = (c: GameConfig) => (c.tier > 1 ? [] : c.regions.flatMap((r) => {
  const count = itemCount(r, 'territory-name', 1);
  return regionInfo(r).kind !== 'country' && count <= FEW && itemCount(r, 'territory-name', 2) > count ? [{ id: r, name: regionInfo(r).name, count }] : [];
}));
export const usedGames = (c: GameConfig) => MINIGAME_IDS.filter((g) => c.regions.some((r) => activeGames(c, r).includes(g)));

export function relevant(c: GameConfig) {
  const used = usedGames(c);
  return {
    tier: c.regions.some((r) => regionInfo(r).kind !== 'country'),
    answer: used.some((g) => NAME_GAMES.includes(g)), mapAnswer: used.includes('flag-name'),
    borders: used.includes('territory-click'), cities: used.includes('city-locate'),
    timed: c.mode === 'versus', rounds: c.mode === 'versus',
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
export const TIERS = [{ value: 1, label: 'Well-known' }, { value: 2, label: 'All' }, { value: 3, label: '+ Territories' }] as const;
export const DIFFICULTIES = [{ value: 1, label: 'Easy' }, { value: 2, label: 'Medium' }, { value: 3, label: 'Hard' }, { value: 4, label: 'Extreme' }] as const;

/** One short line, e.g. for profiles and results. */
export const shortLine = (c: GameConfig) => [regionList(c), gameCount(c), DIFFICULTIES[c.difficulty - 1]!.label].filter(Boolean).join(' · ');

/** What keeps this from starting, or null. */
export function blocker(c: GameConfig): string | null {
  if (!c.regions.length) return 'Choose a place';
  if (usedGames(c).length) return null;
  return c.regions.some((r) => gamesFor(c, r).length) ? 'Not playable here' : 'Choose a minigame';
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

// ───────── remembered setups, profiles, bests ─────────

const isMap = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);

const DEFAULTS: Record<PlayMode, GameConfig> = { survival: DEFAULT_SURVIVAL, versus: { ...DEFAULT_CONFIG, mode: 'versus' } };
/** Versus on one device needs two. */
export const minPeople = (mode: PlayMode) => (mode === 'versus' ? 2 : 1);
function repairSetup(raw: unknown, mode: PlayMode): Setup {
  const s = (typeof raw === 'object' && raw !== null ? raw : {}) as { config?: unknown; names?: unknown };
  const names = Array.isArray(s.names) ? s.names.filter((n): n is string => typeof n === 'string').slice(0, 8) : [];
  while (names.length < minPeople(mode)) names.push('');
  return { config: { ...repairConfig(s.config, DEFAULTS[mode]), mode }, names };
}
/** What Survival used to start with; whoever still has just that never chose it, and gets every minigame like everybody new. */
const QUICK_SIX = ['flag-name', 'territory-name', 'outline-name', 'capital-name', 'city-locate', 'territory-click'].join();
/** Since `v` 2 a stored choice of minigames was made with all of them on offer. */
const STORED = 2;
function withAllGames(s: Setup, v: unknown): Setup {
  const { config: c } = s, same = c.minigames.join() === QUICK_SIX && !Object.keys(c.perRegion).length;
  return v !== STORED && same ? { ...s, config: { ...c, minigames: [...MINIGAME_IDS] } } : s;
}
/** Until the two modes had setups of their own there was one for all, under 'setup'; both start from it, unless it was never changed. */
export function loadSetups(): Setups {
  const s = read<(Partial<Setups> & { v?: number }) | null>('setups', null, isMap), old = read<{ config?: Partial<GameConfig> } | null>('setup', null, isMap);
  const all = old?.config?.minigames, untouched = Array.isArray(all) && all.length === 11 && String(old!.config!.regions) === 'world';
  return { survival: withAllGames(repairSetup(s?.survival ?? (untouched ? { ...old, config: null } : old), 'survival'), s?.v), versus: repairSetup(s?.versus ?? old, 'versus') };
}
/** Keeps every field that is valid by itself, so that one bad or empty field does not reset the others. */
export function repairConfig(raw: unknown, base: GameConfig = DEFAULT_CONFIG): GameConfig {
  let c = structuredClone(base);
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

// ───────── learn ─────────

/** One place, one minigame and one set of countries: what learn progress belongs to. */
export interface Lesson { place: string; game: MinigameId; tier: Tier }
export const lessonOf = (c: GameConfig): Lesson => ({ place: c.regions[0]!, game: c.minigames[0]!, tier: c.tier });
export const lessonConfig = (l: Lesson, answerMode: GameConfig['options']['answerMode'] = 'type'): GameConfig =>
  ({ ...structuredClone(DEFAULT_CONFIG), mode: 'learn', regions: [l.place], minigames: [l.game], tier: l.tier, options: { ...DEFAULT_CONFIG.options, answerMode } });

/** `done` stays when the lesson is started over. */
interface Learned { known: string[]; total: number; done?: boolean }
const lessonKey = ({ place, game, tier }: Lesson) => `${place}|${game}|${regionInfo(place).kind === 'country' ? 1 : tier}`;

function loadLearned(): Record<string, Learned> {
  const now = read<Record<string, Learned> | null>('learned', null, isMap);
  if (now) return Object.fromEntries(Object.entries(now).filter(([, l]) => Array.isArray(l?.known) && typeof l.total === 'number'));
  // Learning used to mix minigames; the known items name theirs. With several places it is unclear which one they belong to.
  const out: Record<string, Learned> = {};
  for (const p of read<{ key: string; known: string[] }[]>('learn', [], Array.isArray)) {
    const c = typeof p?.key === 'string' ? decodeConfig(p.key) : null;
    if (c?.regions.length !== 1 || !Array.isArray(p.known)) continue;
    for (const game of MINIGAME_IDS) {
      const l = { place: c.regions[0]!, game, tier: c.tier }, known = p.known.filter((k) => typeof k === 'string' && k.startsWith(`${game}:`));
      if (known.length) out[lessonKey(l)] = { known, total: Math.max(known.length, learnCount(l.place, game, l.tier)) };
    }
  }
  return out;
}
export interface LessonState { known: string[]; total: number; done: boolean }
const stateIn = (all: Record<string, Learned>, l: Lesson): LessonState => {
  const s = all[lessonKey(l)];
  return { known: s?.known ?? [], total: s?.total ?? learnCount(l.place, l.game, l.tier), done: !!s?.done };
};
export const lessonState = (l: Lesson) => stateIn(loadLearned(), l);
export function saveLesson(l: Lesson, known: string[], total: number): void {
  const all = loadLearned(), complete = known.length >= total;
  write('learned', { ...all, [lessonKey(l)]: { known: complete ? [] : known, total, done: complete || !!all[lessonKey(l)]?.done } });
}
export function restartLesson(l: Lesson): void { write('learned', { ...loadLearned(), [lessonKey(l)]: { ...lessonState(l), known: [] } }); }
/** The next minigame of the same place that is not finished yet. */
export function nextLesson(l: Lesson): Lesson | null {
  const all = loadLearned(), at = MINIGAME_IDS.indexOf(l.game);
  const game = [...MINIGAME_IDS.slice(at + 1), ...MINIGAME_IDS.slice(0, at)].find((g) => fits(g, l.place, l.tier) && !stateIn(all, { ...l, game: g }).done);
  return game ? { ...l, game } : null;
}
/** Finished and possible minigames per place. */
export function placeProgress(tier: Tier): Map<string, { done: number; of: number }> {
  const all = loadLearned();
  return new Map(REGIONS.map((r) => {
    const games = MINIGAME_IDS.filter((g) => fits(g, r.id, tier));
    return [r.id, { done: games.filter((game) => stateIn(all, { place: r.id, game, tier }).done).length, of: games.length }];
  }));
}

/** What the learn screen shows: `places` are the latest ones, the current one first. */
export interface LearnView { places: string[]; tier: Tier; answer: 'type' | 'choice'; last: Lesson | null }
const isPlace = (p: unknown): p is string => REGIONS.some((r) => r.id === p);
export function loadLearnView(): LearnView {
  const v = read<Partial<LearnView>>('learnView', {}, isMap);
  const places = Array.isArray(v.places) ? v.places.filter(isPlace).slice(0, 6) : [], l = v.last;
  return {
    places: places.length ? places : ['world'], tier: v.tier === 2 || v.tier === 3 ? v.tier : 1, answer: v.answer === 'choice' ? 'choice' : 'type',
    last: l && isPlace(l.place) && MINIGAME_IDS.includes(l.game) && [1, 2, 3].includes(l.tier) ? l : null,
  };
}
export const saveLearnView = (v: LearnView) => write('learnView', v);

export const saveSetups = (s: Setups) => write('setups', { ...s, v: STORED });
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
  preset('p-europe', 'Europe basics', { mode: 'survival', regions: ['europe'], minigames: ['flag-name', 'territory-name', 'capital-name', 'territory-click'], options: { answerMode: 'choice' } }),
  preset('p-capitals', 'World capitals', { mode: 'survival', regions: ['world'], minigames: ['capital-name', 'city-locate'], tier: 2 }),
  preset('p-deu', 'Deutschland', { mode: 'versus', regions: ['DEU'], minigames: ['territory-name', 'capital-name', 'city-locate', 'territory-click', 'stat-guess'], options: { cities: 'big' } }),
  preset('p-usa', 'US states', { mode: 'survival', regions: ['USA'], minigames: ['territory-name', 'territory-click', 'capital-name'] }),
  preset('p-islands', 'Island hopper', { mode: 'survival', regions: ['caribbean', 'pacific-islands'], minigames: ['flag-name', 'territory-name', 'territory-click', 'city-locate'], tier: 3, difficulty: 2 }),
  preset('p-paths', 'Path finder', { mode: 'survival', regions: ['europe', 'asia', 'africa', 'south-america'], minigames: ['country-path', 'city-path', 'line-city'], tier: 2 }),
];

const pageUrl = () => `${location.origin}${location.pathname}`;
export const shareLink = (name: string, c: GameConfig) => `${pageUrl()}#/customize/${playMode(c.mode)}?c=${encodeConfig(c)}&n=${encodeURIComponent(name)}`;
/** Accepts a whole share link or only its code. */
export function parseShare(text: string): { name: string; config: GameConfig } | null {
  const t = text.trim();
  const q = new URLSearchParams(t.includes('c=') ? t.slice(t.indexOf('?', Math.max(0, t.indexOf('#'))) + 1) : '');
  const config = decodeConfig(q.get('c') ?? t);
  return config && { name: (q.get('n') ?? 'Shared').slice(0, 40), config };
}

/** What counts as a better run, per mode. */
export interface Run { value: number; label: string }
export function runOf(v: SessionView): Run | null {
  const top = Math.max(0, ...v.players.map((p) => p.score));
  switch (v.config.mode) {
    case 'survival': case 'versus': return { value: top, label: 'points' };
    case 'casual': return { value: v.bestStreak, label: 'in a row' };
    case 'learn': return null;
  }
}
/** Survival has no clock and no rounds. The number marks the present scoring; earlier bests stay stored but cannot be compared with. */
const bestKey = (c: GameConfig) => `4_${encodeConfig({ ...c, regions: [...c.regions].sort(), ...(c.mode === 'survival' && { timeLimit: 'auto', rounds: 10 }) })}`;
type Bests = Record<string, number>;
const loadBests = () => read<Bests>('best', {}, (v) => !!v && typeof v === 'object' && !Array.isArray(v));
export const bestFor = (c: GameConfig): number | null => { const v = loadBests()[bestKey(c)]; return typeof v === 'number' ? v : null; };
/** Stores the run when it beats the best; returns the best before it. */
export function recordRun(c: GameConfig, value: number): number | null {
  const before = bestFor(c);
  if (value > (before ?? 0)) write('best', { ...loadBests(), [bestKey(c)]: value });
  return before;
}
