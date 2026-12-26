// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_SURVIVAL, encodeConfig } from '../shared/config.ts';
import { MINIGAMES } from '../shared/minigames.ts';
import { MINIGAME_IDS, type GameConfig, type SessionView } from '../shared/types.ts';
import { App } from '../src/App.tsx';
import { Game, verdict } from '../src/screens/Game.tsx';
import { answerLabel } from '../src/screens/Review.tsx';
import { REGIONS } from '../src/ui/catalog.ts';
import { EnergyBar } from '../src/ui/EnergyBar.tsx';
import { Facts, Marks, SetupForm } from '../src/ui/SetupForm.tsx';
import { activeGames, blocker, fits, lessonState, loadLearnView, loadProfiles, loadSetups, nextLesson, parseShare, PRESETS, recordRun, repairConfig, restartLesson, saveLesson, saveLearnView, setStreet, shareLink, smallPools, toggleRegion, whyNot } from '../src/ui/setup.ts';

vi.mock('../src/map/index.ts', () => ({ MinigameStage: () => <button aria-disabled="true">Answered</button>, googlePanoResolver: () => undefined }));
// Whatever key this machine has, the tests decide. `keys` records what the session was given.
const maps = vi.hoisted(() => ({ keys: [] as (string | null)[], changed: new Set<() => void>() }));
vi.mock('../src/map/google.ts', () => ({
  getMapsKey: () => maps.keys.at(-1) ?? null, streetViewReady: () => !!maps.keys.at(-1), setMapsKey() {},
  setSessionMapsKey: (k: string | null) => { maps.keys.push(k); maps.changed.forEach((f) => f()); },
  subscribeStreetView: (f: () => void) => { maps.changed.add(f); return () => maps.changed.delete(f); },
}));

const cfg = (o: Partial<GameConfig> = {}): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), ...o });
let latest: GameConfig;
function Harness({ start }: { start: GameConfig }) {
  const [c, set] = useState(start);
  latest = c;
  return <><SetupForm modes config={c} onChange={set} names={['', '']} onNames={() => {}} /><Marks config={c} onChange={set} /></>;
}
const more = () => fireEvent.click(screen.getByRole('button', { name: 'More options' }));
const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });
beforeEach(() => {
  maps.keys.length = 0;
  localStorage.clear();
  location.hash = '';
  vi.stubGlobal('scrollTo', () => {});
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
});
afterEach(() => { cleanup(); setStreet('server'); vi.unstubAllGlobals(); });

test('region catalogue matches the data', () => {
  const file = new URL('../public/data/world.json', import.meta.url);
  if (!existsSync(file)) return;
  const { regions } = JSON.parse(readFileSync(file, 'utf8')) as { regions: { id: string; name: string; kind: string; unitPlural: string }[] };
  expect(REGIONS.map((r) => [r.id, r.name, r.kind, r.units]).sort()).toEqual(regions.map((r) => [r.id, r.name, r.kind, r.unitPlural]).sort());
});

test('options that do not apply are hidden; survival has neither time nor rounds', () => {
  render(<Harness start={cfg({ regions: ['DEU'], minigames: ['stat-guess'], mode: 'versus' })} />);
  expect(screen.queryByRole('group', { name: 'Difficulty' })).toBeNull(); // folded away
  more();
  for (const name of ['Countries', 'Answers', 'Borders', 'Cities']) expect(screen.queryByRole('group', { name })).toBeNull();
  for (const name of ['Difficulty', 'Time', 'Players']) expect(screen.getByRole('group', { name })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Rounds'), { target: { value: '500' } });
  fireEvent.blur(screen.getByLabelText('Rounds'));
  expect(latest.rounds).toBe(100);
  fireEvent.click(box('Europe'));
  fireEvent.click(box('Flags'));
  for (const name of ['Countries', 'Answers']) expect(screen.getByRole('group', { name })).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: 'Survival' }));
  expect(screen.queryByRole('group', { name: 'Time' })).toBeNull();
  expect(screen.queryByLabelText('Rounds')).toBeNull();
});

test('only Survival and Versus can be chosen', () => {
  render(<Harness start={cfg()} />);
  expect(within(screen.getByRole('group', { name: 'Mode' })).getAllByRole('radio').map((r) => r.closest('label')!.textContent)).toEqual(['Survival', 'Versus']);
});

test('games that need the wide world are off for one country, with a short reason', () => {
  render(<Harness start={cfg({ regions: ['DEU'], minigames: ['line-city'] })} />);
  expect(box('On the line').disabled).toBe(true);
  expect(screen.getByText('Not inside a country', { selector: '#g-line-city' })).toBeTruthy();
  expect(blocker(latest)).toBe('Not playable here');
  expect(screen.getByText('Not playable here')).toBeTruthy();
});

test('every minigame has a tile with a name of at most twelve characters, and no description', () => {
  render(<Harness start={cfg()} />);
  for (const { name, blurb } of Object.values(MINIGAMES)) {
    expect(name.length, name).toBeLessThanOrEqual(12);
    expect(box(name)).toBeTruthy();
    expect(screen.queryByText(blurb)).toBeNull();
  }
});

test('search finds places, Enter toggles the first', () => {
  render(<Harness start={cfg()} />);
  const search = screen.getByLabelText('Search places');
  fireEvent.change(search, { target: { value: 'carib' } });
  expect(screen.queryByRole('checkbox', { name: 'Africa' })).toBeNull();
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(latest.regions).toEqual(['world', 'caribbean']);
});

test('different games per place', () => {
  render(<Harness start={cfg({ regions: ['europe', 'DEU'], minigames: ['territory-name', 'line-city'] })} />);
  more();
  fireEvent.click(screen.getByRole('switch', { name: 'Different games per place' }));
  expect(latest.perRegion).toEqual({ europe: ['territory-name', 'line-city'], DEU: ['territory-name'] });
  fireEvent.click(box(`${MINIGAMES['territory-name'].name} in Europe`));
  expect(activeGames(latest, 'europe')).toEqual(['line-city']);
  expect(activeGames(latest, 'DEU')).toEqual(['territory-name']);
  expect(toggleRegion(latest, 'DEU', true).perRegion).not.toHaveProperty('DEU');
  fireEvent.change(screen.getByLabelText('Search places'), { target: { value: 'germany' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /^Germany/ }));
  fireEvent.change(screen.getByLabelText('Search places'), { target: { value: '' } });
  fireEvent.click(box('Europe'));
  expect(latest.regions).toEqual([]);
  expect((screen.getByRole('switch') as HTMLInputElement).checked).toBe(true); // also without any place
  fireEvent.click(screen.getByRole('switch'));
  expect(latest.perRegion).toEqual({});
});

test('what the data cannot offer is marked, not dropped silently', () => {
  expect(fits('country-path', 'caribbean', 3)).toBe(false);
  expect(whyNot('country-path', 'caribbean', 3)).toBe('Too few borders');
  expect(whyNot('stat-match', 'west-africa', 1)).toBe('Needs all countries');
  expect(whyNot('stat-match', 'west-africa', 2)).toBeNull();
  const c = cfg({ regions: ['europe', 'caribbean'], minigames: ['country-path', 'territory-name'] });
  expect(activeGames(c, 'caribbean')).toEqual(['territory-name']);
  expect(blocker(cfg({ regions: ['caribbean'], minigames: ['country-path'] }))).toBe('Not playable here');
  render(<Harness start={c} />);
  expect(screen.getByText('Not in Caribbean', { selector: '#g-country-path' })).toBeTruthy();
  more();
  fireEvent.click(screen.getByRole('switch'));
  expect(box('Border hop in Caribbean: Too few borders').disabled).toBe(true);
});

test('Street View is only offered when it works, says what is missing, and is never lost', () => {
  const c = cfg({ regions: ['europe'], minigames: ['streetview', 'flag-name'] });
  const { unmount } = render(<Harness start={c} />);
  expect(box('Where am I?').disabled).toBe(true);
  expect(screen.getByRole('link', { name: 'Needs a server' }).getAttribute('href')).toBe('#/settings');
  expect(activeGames(c, 'europe')).toEqual(['flag-name']);
  fireEvent.click(box('Capitals'));
  expect(latest.minigames).toContain('streetview');
  unmount();
  setStreet('key');
  expect(whyNot('streetview', 'europe', 1)).toBe('Needs a Google key');
  setStreet('ok');
  render(<Harness start={c} />);
  expect(box('Where am I?')).toMatchObject({ disabled: false, checked: true });
});

test('small pools are pointed out with a way to widen them', () => {
  const c = cfg({ regions: ['pacific-islands'], minigames: ['territory-name'] });
  expect(smallPools(c)).toEqual([{ id: 'pacific-islands', name: 'Pacific Islands', count: 2 }]);
  expect(smallPools({ ...c, tier: 2 })).toEqual([]);
  const change = vi.fn();
  render(<Marks config={c} onChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use all' }));
  expect(change).toHaveBeenCalledWith({ ...c, tier: 2 });
});

test('a guest sees what will be played', () => {
  render(<Facts config={cfg({ mode: 'versus', regions: ['europe'], minigames: ['flag-name'], rounds: 7, timeLimit: null })} />);
  expect(screen.getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Versus', 'Europe', 'Well-known', 'Easy', '7 rounds', 'No limit', 'Flags']);
});

test('profiles are applied with one tap and keep the mode', () => {
  render(<Harness start={cfg({ mode: 'versus' })} />);
  const chip = screen.getByRole('button', { name: 'US states' });
  fireEvent.click(chip);
  expect(latest).toMatchObject({ mode: 'versus', regions: ['USA'] });
  expect(chip.getAttribute('aria-pressed')).toBe('true');
});

test('a setup is restored field by field', () => {
  expect(repairConfig({ ...cfg({ mode: 'learn', tier: 3 }), regions: [] })).toEqual(cfg({ mode: 'learn', tier: 3, regions: [] }));
  expect(repairConfig({ ...cfg({ regions: ['DEU'], rounds: 7 }), tier: 9, options: { answerMode: 'choice', borders: 'x' } }))
    .toEqual(cfg({ regions: ['DEU'], rounds: 7, options: { ...DEFAULT_CONFIG.options, answerMode: 'choice' } }));
  expect(repairConfig({ ...cfg(), minigames: [] }).minigames).toEqual([]);
  expect(repairConfig('junk')).toEqual(DEFAULT_CONFIG);
});

test('Survival starts from its own default; each mode keeps its own setup', () => {
  expect(loadSetups().survival.config).toEqual(DEFAULT_SURVIVAL);
  localStorage.setItem('geogames.setups', JSON.stringify({ survival: { config: cfg({ mode: 'survival', regions: ['asia'] }), names: ['Anna'] }, versus: { config: cfg({ mode: 'versus', regions: ['DEU'] }), names: [''] } }));
  const s = loadSetups();
  expect([s.survival.config.regions, s.versus.config.regions]).toEqual([['asia'], ['DEU']]);
  expect(s.versus.names).toHaveLength(2); // somebody to play against
});

test('the single setup of earlier versions is taken over by both modes', () => {
  localStorage.setItem('geogames.setup', JSON.stringify({ config: cfg({ mode: 'casual', regions: ['europe'], minigames: ['flag-name'], rounds: 7 }), names: ['Anna', 'Ben'] }));
  const { survival, versus } = loadSetups();
  expect(survival).toMatchObject({ names: ['Anna', 'Ben'], config: { mode: 'survival', regions: ['europe'], minigames: ['flag-name'] } });
  expect(versus).toMatchObject({ names: ['Anna', 'Ben'], config: { mode: 'versus', regions: ['europe'], rounds: 7 } });
});

test('learning is remembered per place, minigame and set of countries', () => {
  const l = { place: 'europe', game: 'flag-name', tier: 1 } as const;
  saveLesson(l, ['flag-name:FRA'], 10);
  expect(lessonState(l)).toEqual({ known: ['flag-name:FRA'], total: 10, done: false });
  for (const other of [{ ...l, tier: 2 as const }, { ...l, place: 'asia' }, { ...l, game: 'capital-name' as const }]) expect(lessonState(other).known).toEqual([]);
  saveLesson(l, Array.from({ length: 10 }, (_, i) => `k${i}`), 10);
  expect(lessonState(l)).toEqual({ known: [], total: 10, done: true });
  restartLesson(l);
  expect(lessonState(l).done).toBe(true); // finished once stays finished
});

test('Learn shows one tile per minigame with progress, and changes place quickly', async () => {
  saveLesson({ place: 'europe', game: 'flag-name', tier: 1 }, ['flag-name:FRA', 'flag-name:DEU'], 28);
  saveLesson({ place: 'europe', game: 'capital-name', tier: 1 }, ['a'], 1);
  saveLearnView({ ...loadLearnView(), places: ['europe', 'world'], last: { place: 'europe', game: 'flag-name', tier: 1 } });
  render(<App />);
  expect(screen.getByRole('button', { name: 'Continue Flags, Europe, 2 of 28' })).toBeTruthy();
  await open('#/learn');
  expect(screen.getByRole('button', { name: 'Flags, 2 of 28' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Capitals, 1 of 1, finished' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Where am I/ })).toBeNull();
  fireEvent.click(within(screen.getByRole('group', { name: 'Recent places' })).getByRole('button', { name: 'World' }));
  expect(screen.getByRole('button', { name: /^Flags, 0 of/ })).toBeTruthy();
}, 10_000);

test('partial credit is not called a miss', () => {
  expect(verdict({ correct: false, score: 0.397 }).word).toBe('Close');
  expect(verdict({ correct: false, score: 0.003 }).word).toBe('Far off');
  expect(verdict({ correct: false, score: 0 }).word).toBe('Missed');
  expect(verdict({ correct: true, score: 0.6 }).word).toBe('Correct');
});

test('presets are playable, links survive a round trip', () => {
  for (const p of PRESETS) {
    expect(blocker(p.config), p.name).toBeNull();
    expect(parseShare(shareLink(p.name, p.config))).toEqual({ name: p.name, config: p.config });
  }
  expect(parseShare(encodeConfig(cfg()))?.config).toEqual(cfg());
  expect(parseShare('https://example.com/?c=nonsense')).toBeNull();
});

test('broken storage does not break anything', () => {
  for (const k of ['setup', 'setups', 'learned', 'learnView']) localStorage.setItem(`geogames.${k}`, '{oops');
  localStorage.setItem('geogames.profiles', JSON.stringify([null, 3, { id: 'a', name: 'x', config: { mode: 'nope' } }, { id: 'b', name: 'ok', config: cfg() }]));
  expect(loadSetups().survival.config).toEqual(DEFAULT_SURVIVAL);
  expect(loadLearnView().places).toEqual(['world']);
  expect(loadProfiles().map((p) => p.id)).toEqual(['b']);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(recordRun(cfg(), 5)).toBeNull();
  expect(recordRun(cfg(), 3)).toBe(5); // kept in memory
  vi.restoreAllMocks();
});

const open = async (hash: string) => { await act(async () => { location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); }); };

test('Settings: profiles can be duplicated, renamed, deleted, restored and imported', async () => {
  render(<App />);
  await open('#/profiles'); // the old address
  expect(location.hash).toBe('#/settings');
  fireEvent.click(screen.getByRole('button', { name: 'Duplicate Deutschland' }));
  fireEvent.click(screen.getByRole('button', { name: 'Rename Deutschland copy' }));
  const dialog = screen.getByRole('dialog', { hidden: true });
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Mine' } });
  fireEvent.submit(within(dialog).getByLabelText('Name').closest('form')!);
  expect(loadProfiles().map((p) => p.name)).toEqual(['Mine']);
  fireEvent.click(screen.getByRole('button', { name: 'Delete Mine' }));
  expect(loadProfiles()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(loadProfiles().map((p) => p.name)).toEqual(['Mine']);
  fireEvent.change(screen.getByLabelText('Import link'), { target: { value: shareLink('Gift', PRESETS[0]!.config) } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(loadProfiles().map((p) => p.name)).toEqual(['Mine', 'Gift']);
});

test('without a server nothing online is shown; with one it is', async () => {
  render(<App />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect(screen.queryByText(/online|room/i)).toBeNull();
  await open('#/customize/versus');
  expect(screen.queryByText(/online|room/i)).toBeNull();
  await open('#/online');
  await waitFor(() => expect(location.hash).toBe('#/'));
  cleanup();
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(String(url).endsWith('/health') ? { ok: true, app: 'geogames', v: 1, streetview: false } : {})))));
  render(<App />);
  await act(() => new Promise((r) => setTimeout(r, 50)));
  fireEvent.click(screen.getByRole('button', { name: 'Versus' }));
  expect(await screen.findByRole('button', { name: 'Online', hidden: true })).toBeTruthy();
});

test('the server of this site lends its key for Street View; one from a link is not asked before joining', async () => {
  const KEY = 'test-key-that-is-not-real', asked: string[] = [];
  const answer = (url: string) => { asked.push(url); return Promise.resolve(new Response(JSON.stringify(url.endsWith('/health') ? { ok: true, app: 'geogames', v: 1, streetview: false } : { key: KEY }))); };
  vi.stubGlobal('fetch', vi.fn((u: string | URL) => answer(String(u))));
  render(<App />);
  await open('#/customize/survival');
  await waitFor(() => expect(box('Where am I?').disabled).toBe(false)); // a local game goes by the key, not by the health answer
  expect(maps.keys.at(-1)).toBe(KEY);
  expect(JSON.stringify(localStorage)).not.toContain(KEY);
  cleanup();
  asked.length = 0; maps.keys.length = 0;
  history.replaceState(null, '', '/?server=https%3A%2F%2Fplay.example.org#/customize/survival');
  render(<App />);
  await waitFor(() => expect(asked.some((u) => u.startsWith('https://play.example.org'))).toBe(true));
  await act(() => new Promise((ok) => setTimeout(ok, 100)));
  expect(asked.filter((u) => u.includes('/api/maps'))).toEqual([]);
  expect(box('Where am I?').disabled).toBe(true);
  history.replaceState(null, '', '/');
});

test('Enter advances once, but not with the press that answered', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
  const next = vi.fn();
  const view = {
    config: cfg({ mode: 'learn' }), phase: 'reveal', round: 1, totalRounds: null, msLeft: null, streak: 1, bestStreak: 1,
    players: [{ id: 'p1', name: 'You', color: '#ffffff', connected: true, score: 1000, correct: 1, answered: true, ready: false, wins: 0 }],
    reveal: { solution: { type: 'territory', id: 'PER', name: 'Peru' }, results: { p1: { answer: { type: 'text', text: 'Peru' }, score: 1, correct: true, detail: 'Peru' } } },
  } satisfies SessionView;
  const client = { meId: 'p1', viewTime: 0, getView: () => view, subscribe: () => () => {}, submit() {}, next, finish() {}, dispose() {} };
  render(<Game client={client} view={view} data={null as never} canFinish onQuit={() => {}} resultActions={null} />);
  fireEvent.keyDown(window, { key: 'Enter' });
  expect(next).not.toHaveBeenCalled();
  const answered = await screen.findByRole('button', { name: 'Answered' });
  vi.advanceTimersByTime(500);
  fireEvent.keyDown(window, { key: 'Enter', repeat: true });
  expect(next).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole('button', { name: 'Leave' }), { key: 'Enter' });
  expect(next).not.toHaveBeenCalled();
  fireEvent.keyDown(answered, { key: 'Enter' }); // still focused after answering
  expect(next).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.game')?.textContent).toContain('The answer is Peru.');
  vi.useRealTimers();
});

test('old addresses lead to the new screens', async () => {
  render(<App />);
  for (const [from, to] of [['#/duel', '#/customize/versus'], ['#/setup', '#/customize/survival']] as const) { await open(from); expect(location.hash).toBe(to); }
  await open(`#/setup?c=${encodeConfig(cfg({ mode: 'versus', regions: ['asia'] }))}&n=Gift`);
  expect(location.hash).toBe('#/customize/versus');
  expect(loadSetups().versus.config.regions).toEqual(['asia']);
  expect(screen.getByRole('button', { name: 'Save “Gift”' })).toBeTruthy();
});

test('Home has two modes, each with Customize, and Learn; nothing to read', () => {
  render(<App />);
  expect(screen.getByRole('main').textContent).toBe('SurvivalCustomizeVersusCustomizeLearn');
});

const player = { id: 'p1', name: 'You', color: '#ffffff', connected: true, score: 1000, correct: 4, answered: false, ready: false, wins: 0 };
const survival = (o: Partial<SessionView> = {}): SessionView => ({
  config: cfg({ mode: 'survival' }), phase: 'question', round: 5, totalRounds: null, msLeft: null, streak: 4, bestStreak: 4, players: [player],
  question: { id: 'q5', game: 'territory-name', regionId: 'world' } as never,
  energy: { value: 60, max: 100, drainPerSec: 3, lastDelta: 12, boost: { level: 1, factor: 1.25, progress: 0.2 } }, last: { questionId: 'q4', score: 1, correct: true, delta: 12 }, ...o,
});
const fake = (view: SessionView) => ({ meId: 'p1', viewTime: performance.now(), getView: () => view, subscribe: () => () => {}, submit: vi.fn(), next() {}, finish: vi.fn(), dispose() {} });
const game = (view: SessionView, pause = vi.fn(), client = fake(view)) => <Game client={client} view={view} data={null as never} canFinish={false} pause={pause} onQuit={() => {}} resultActions={null} />;

test('survival: only the bar, the boost and the count; leaving asks without a pause', async () => {
  const pause = vi.fn();
  render(game(survival(), pause));
  await screen.findByRole('button', { name: 'Answered' });
  const hud = within(document.querySelector<HTMLElement>('.hud')!);
  expect(hud.getByRole('meter', { name: 'Energy' })).toBeTruthy();
  expect(hud.getByLabelText('4 correct')).toBeTruthy();
  expect(hud.getByText('×1.25')).toBeTruthy();
  for (const gone of ['Next', 'Menu', 'Finish']) expect(screen.queryByRole('button', { name: gone })).toBeNull();
  expect(screen.queryByRole('timer')).toBeNull();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByRole('dialog', { hidden: true }).textContent).toBe('Leave?LeaveContinue');
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  fireEvent(document, new Event('visibilitychange'));
  Reflect.deleteProperty(document, 'visibilityState');
  expect(pause).not.toHaveBeenCalledWith(true);
  expect(document.querySelector('.veil')).toBeNull();
});

test('survival: a press meant for the last question does not answer the next one', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const { rerender } = render(game(survival()));
  await screen.findByRole('button', { name: 'Answered' });
  const heard = vi.fn();
  const listen = (e: KeyboardEvent) => { heard(e.key); };
  window.addEventListener('keydown', listen);
  const press = (key: string, repeat = false) => { heard.mockClear(); fireEvent.keyDown(document.body, { key, repeat }); return heard.mock.calls.length > 0; };
  vi.advanceTimersByTime(1000);
  expect([press('Enter'), press('1'), press('Enter', true)]).toEqual([true, true, false]);
  rerender(game(survival({ question: { id: 'q6', game: 'territory-name', regionId: 'world' } as never })));
  expect([press('Enter'), press('1'), press('x')]).toEqual([false, false, true]);
  vi.advanceTimersByTime(400);
  expect([press('Enter'), press('1')]).toEqual([true, true]);
  window.removeEventListener('keydown', listen);
  vi.useRealTimers();
});

test('the energy bar shows wins, losses, the low state and the charge of the boost', async () => {
  const props = { value: 60, max: 100, drainPerSec: 0, since: 0, boost: { level: 0, factor: 1, progress: 0.5 } }, onLow = vi.fn();
  const { rerender, container } = render(<EnergyBar {...props} onLow={onLow} />);
  const bar = container.querySelector<HTMLElement>('.energy')!;
  await waitFor(() => expect(bar.dataset.level).toBe('high'));
  rerender(<EnergyBar {...props} last={{ questionId: 'a', correct: true, delta: 0 }} onLow={onLow} />); // right on a full bar still counts
  expect(bar.dataset.jump).toBe('up');
  rerender(<EnergyBar {...props} value={10} boost={{ level: 2, factor: 1.5, progress: 0.25 }} last={{ questionId: 'b', correct: false, delta: -50 }} onLow={onLow} />);
  expect(bar.dataset.jump).toBe('down');
  await waitFor(() => expect(bar.dataset.level).toBe('low'));
  expect(onLow).toHaveBeenCalledTimes(1);
  expect([...container.querySelectorAll<HTMLElement>('.energy-charge b')].map((b) => b.style.transform)).toEqual(['scaleX(1)', 'scaleX(1)', 'scaleX(0.25)']);
  expect(container.textContent).toContain('×1.5');
});

test('the end of survival: the count, the best, and every question to look at again', async () => {
  const result = (correct: boolean) => ({ p1: { answer: null, score: correct ? 1 : 0, correct, detail: '' } });
  const history = [
    { question: { id: 'q1', game: 'flag-name', regionId: 'world' }, reveal: { solution: { type: 'territory', id: 'PER', name: 'Peru' }, results: result(true) } },
    { question: { id: 'q2', game: 'capital-name', regionId: 'world' }, reveal: { solution: { type: 'city', id: 'x', name: 'Oslo' }, results: result(false) } },
  ] as never;
  const again = vi.fn(), v = survival({ config: cfg({ mode: 'survival', regions: ['oceania'] }), phase: 'finished', question: undefined, history });
  render(<Game client={fake(v)} view={v} data={null as never} canFinish onQuit={() => {}} again={again} resultActions={null} />);
  expect(screen.getByRole('heading', { name: 'New best' })).toBeTruthy();
  const list = within(screen.getByRole('region', { name: 'Review' }));
  expect(list.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['1. Flags: Peru, right', '2. Capitals: Oslo, wrong']);
  fireEvent.click(list.getAllByRole('button')[0]!);
  expect(screen.getByRole('dialog', { name: 'Question 1 of 2' })).toBeTruthy();
  fireEvent.keyDown(window, { key: 'ArrowRight' });
  expect(screen.getByRole('dialog', { name: 'Question 2 of 2' })).toBeTruthy();
  fireEvent(window, new PopStateEvent('popstate'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a route in the review is named by its ends', () => {
  const q = { game: 'country-path', from: 'FRA', to: 'POL' } as never, r = { solution: { type: 'path' }, results: {} } as never;
  expect(answerLabel(q, r, (id) => ({ FRA: 'France', POL: 'Poland' })[id]!)).toBe('France – Poland');
});

test('without a place, a minigame that cannot work anywhere is still off and says why', () => {
  render(<Harness start={cfg({ regions: [], minigames: ['streetview', 'flag-name'] })} />);
  expect(box('Where am I?').disabled).toBe(true);
  expect(box('Where am I?').checked).toBe(false);
  expect(document.querySelector('.tile')!.textContent).toContain('Needs a server');
  expect(box('Flags').checked).toBe(true);
});

test('nothing right is no record, and there is no best to show', () => {
  const v = survival({ config: cfg({ mode: 'survival', regions: ['caribbean'] }), phase: 'finished', question: undefined, players: [{ ...player, correct: 0, score: 0 }] });
  render(<Game client={fake(v)} view={v} data={null as never} canFinish={false} onQuit={() => {}} resultActions={null} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Out of energy');
  expect(document.querySelector('.score')!.textContent).not.toContain('Best');
  expect(recordRun(v.config, 3)).toBeNull();
});

test('a finished lesson leads to the next open one of its place', () => {
  const l = { place: 'europe', game: 'flag-name', tier: 1 } as const;
  expect(nextLesson(l)?.game).toBe('territory-name');
  saveLesson({ ...l, game: 'territory-name' }, ['a'], 1);
  expect(nextLesson(l)?.game).toBe('outline-name');
  for (const game of MINIGAME_IDS) saveLesson({ ...l, game }, ['a'], 1);
  expect(nextLesson(l)).toBeNull();
});

test('the list of players closes when the next question comes', async () => {
  const two = [player, { ...player, id: 'p2', name: 'Ben' }], v = survival({ config: cfg({ mode: 'versus' }), energy: undefined, last: undefined, players: two });
  const { rerender } = render(game(v));
  fireEvent.click(screen.getByRole('button', { name: 'Players' }));
  expect(document.querySelector('.standings')).toBeTruthy();
  rerender(game({ ...v, round: 6 }));
  expect(document.querySelector('.standings')).toBeNull();
});
