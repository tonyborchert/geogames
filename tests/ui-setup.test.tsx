// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_CONFIG, encodeConfig } from '../shared/config.ts';
import type { GameConfig, SessionView } from '../shared/types.ts';
import { App } from '../src/App.tsx';
import { Game, verdict } from '../src/screens/Game.tsx';
import { REGIONS } from '../src/ui/catalog.ts';
import { SetupForm, Summary } from '../src/ui/SetupForm.tsx';
import { activeGames, blocker, describe as inWords, fits, leftOut, learnProgress, loadProfiles, loadSetup, parseShare, PRESETS, recordRun, repairConfig, saveLearn, shareLink, smallPools, toggleRegion, whyNot } from '../src/ui/setup.ts';

vi.mock('../src/map/index.ts', () => ({ MinigameStage: () => <button aria-disabled="true">Answered</button>, googlePanoResolver: () => undefined }));

const cfg = (o: Partial<GameConfig> = {}): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), ...o });
let latest: GameConfig;
function Harness({ start }: { start: GameConfig }) {
  const [c, set] = useState(start);
  latest = c;
  return <><SetupForm config={c} onChange={set} names={['']} onNames={() => {}} /><Summary config={c} /></>;
}
beforeEach(() => {
  localStorage.clear();
  location.hash = '';
  vi.stubGlobal('scrollTo', () => {});
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('region catalogue matches the data', () => {
  const file = new URL('../public/data/world.json', import.meta.url);
  if (!existsSync(file)) return;
  const { regions } = JSON.parse(readFileSync(file, 'utf8')) as { regions: { id: string; name: string; kind: string; unitPlural: string }[] };
  expect(REGIONS.map((r) => [r.id, r.name, r.kind, r.units]).sort()).toEqual(regions.map((r) => [r.id, r.name, r.kind, r.unitPlural]).sort());
});

test('options that do not apply are hidden', () => {
  render(<Harness start={cfg({ regions: ['DEU'], minigames: ['stat-guess'], mode: 'learn' })} />);
  for (const name of ['Which countries', 'Answer names by', 'Borders in Find it', 'Cities to pin', 'Time per question']) expect(screen.queryByRole('group', { name })).toBeNull();
  expect(screen.queryByLabelText('Rounds')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: 'Versus' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Europe' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Flags' }));
  for (const name of ['Which countries', 'Answer names by', 'Time per question']) expect(screen.getByRole('group', { name })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Rounds'), { target: { value: '500' } });
  fireEvent.blur(screen.getByLabelText('Rounds'));
  expect(latest.rounds).toBe(100);
});

test('games that need the wide world are blocked and explained for one country', () => {
  render(<Harness start={cfg({ regions: ['DEU'], minigames: ['line-city'] })} />);
  expect((screen.getByRole('checkbox', { name: 'On the line' }) as HTMLInputElement).disabled).toBe(true);
  expect(blocker(latest)).toMatch(/needs the world or an area/);
  expect(screen.getByText(/Nothing to play/)).toBeTruthy();
});

test('search finds regions, Enter toggles the first', () => {
  render(<Harness start={cfg()} />);
  const box = screen.getByLabelText('Search regions');
  fireEvent.change(box, { target: { value: 'carib' } });
  expect(screen.queryByRole('checkbox', { name: 'Africa' })).toBeNull();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(latest.regions).toEqual(['world', 'caribbean']);
});

test('different games per region', () => {
  render(<Harness start={cfg({ regions: ['europe', 'DEU'], minigames: ['territory-name', 'line-city'] })} />);
  fireEvent.click(screen.getByRole('switch', { name: 'Different games per region' }));
  expect(latest.perRegion).toEqual({ europe: ['territory-name', 'line-city'], DEU: ['territory-name'] });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Name the shape in Europe' }));
  expect(activeGames(latest, 'europe')).toEqual(['line-city']);
  expect(activeGames(latest, 'DEU')).toEqual(['territory-name']);
  expect(inWords(latest).join(' ')).toContain('differ by region');
  expect(toggleRegion(latest, 'DEU', true).perRegion).not.toHaveProperty('DEU');
  fireEvent.click(screen.getByRole('checkbox', { name: /^Germany/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Europe' }));
  expect(screen.getByRole('switch').getAttribute('aria-checked') ?? (screen.getByRole('switch') as HTMLInputElement).checked).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  expect(latest.perRegion).toEqual({});
});

test('what the data cannot offer is left out in plain words, not silently', () => {
  expect(fits('country-path', 'caribbean', 3)).toBe(false);
  expect(whyNot('country-path', 'caribbean', 3)).toBe('too few land borders');
  expect(whyNot('stat-match', 'west-africa', 1)).toBe('needs “All countries”');
  expect(whyNot('stat-match', 'west-africa', 2)).toBeNull();
  const c = cfg({ regions: ['europe', 'caribbean'], minigames: ['country-path', 'territory-name'] });
  expect(activeGames(c, 'caribbean')).toEqual(['territory-name']);
  expect(leftOut(c)).toEqual(['Border hop in Caribbean (too few land borders)']);
  expect(blocker(cfg({ regions: ['caribbean'], minigames: ['country-path'] }))).toContain('too few land borders');
  render(<Harness start={c} />);
  expect(screen.getByText(/Left out: Border hop in Caribbean/)).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  expect((screen.getByRole('checkbox', { name: 'Border hop in Caribbean' }) as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByText(/Not here:.*Border hop.*too few land borders/)).toBeTruthy();
});

test('small pools are pointed out with a way to widen them', () => {
  const c = cfg({ regions: ['pacific-islands'], minigames: ['territory-name'] });
  expect(smallPools(c)).toEqual([{ id: 'pacific-islands', name: 'Pacific Islands', count: 2 }]);
  expect(smallPools({ ...c, tier: 2 })).toEqual([]);
  const change = vi.fn();
  render(<Summary config={c} onChange={change} />);
  fireEvent.click(screen.getByRole('button', { name: 'Use all countries' }));
  expect(change).toHaveBeenCalledWith({ ...c, tier: 2 });
});

test('a setup is restored field by field', () => {
  expect(repairConfig({ ...cfg({ mode: 'learn', tier: 3 }), regions: [] })).toEqual(cfg({ mode: 'learn', tier: 3, regions: [] }));
  expect(repairConfig({ ...cfg({ regions: ['DEU'], rounds: 7 }), tier: 9, options: { answerMode: 'choice', borders: 'x' } }))
    .toEqual(cfg({ regions: ['DEU'], rounds: 7, options: { ...DEFAULT_CONFIG.options, answerMode: 'choice' } }));
  expect(repairConfig({ ...cfg(), minigames: [] }).minigames).toEqual([]);
  expect(repairConfig('junk')).toEqual(DEFAULT_CONFIG);
});

test('learn progress is kept per setup and forgotten when complete', () => {
  const c = cfg({ mode: 'learn', regions: ['europe', 'asia'] });
  saveLearn(c, ['flag-name:FRA'], 10);
  expect(learnProgress({ ...c, regions: ['asia', 'europe'], mode: 'survival', options: { ...c.options, answerMode: 'choice' } })?.known).toEqual(['flag-name:FRA']);
  expect(learnProgress({ ...c, tier: 2 })).toBeNull();
  localStorage.setItem('geogames.setup', JSON.stringify({ config: c, names: [''] }));
  render(<App />);
  expect(screen.getByRole('button', { name: /Learn.*Continue: 1 of 10 known/ })).toBeTruthy();
  saveLearn(c, Array.from({ length: 10 }, (_, i) => `k${i}`), 10);
  expect(learnProgress(c)).toBeNull();
});

test('partial credit is not called a miss', () => {
  expect(verdict({ correct: false, score: 0.397 }).word).toBe('Close,');
  expect(verdict({ correct: false, score: 0.003 }).word).toBe('Far off,');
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
  localStorage.setItem('geogames.setup', '{oops');
  localStorage.setItem('geogames.profiles', JSON.stringify([null, 3, { id: 'a', name: 'x', config: { mode: 'nope' } }, { id: 'b', name: 'ok', config: cfg() }]));
  expect(loadSetup().config).toEqual(DEFAULT_CONFIG);
  expect(loadProfiles().map((p) => p.id)).toEqual(['b']);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(recordRun(cfg(), 5)).toBeNull();
  expect(recordRun(cfg(), 3)).toBe(5); // kept in memory
  vi.restoreAllMocks();
});

const open = async (hash: string) => { await act(async () => { location.hash = hash; window.dispatchEvent(new HashChangeEvent('hashchange')); }); };

test('profiles: duplicate, rename, delete and undo, import', async () => {
  render(<App />);
  await open('#/profiles');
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
  fireEvent.change(screen.getByLabelText('Add from a link'), { target: { value: shareLink('Gift', PRESETS[0]!.config) } });
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(loadProfiles().map((p) => p.name)).toEqual(['Mine', 'Gift']);
});

test('without a server nothing online is shown; with one it is', async () => {
  render(<App />);
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await act(() => new Promise((r) => setTimeout(r, 50)));
  expect(screen.getByRole('link', { name: /Profiles/ })).toBeTruthy();
  expect(screen.queryByText(/online|room/i)).toBeNull();
  await open('#/online');
  await waitFor(() => expect(location.hash).toBe('#/'));
  cleanup();
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(String(url).endsWith('/health') ? { ok: true, app: 'geogames', v: 1, streetview: false } : {})))));
  render(<App />);
  expect(await screen.findByRole('link', { name: /Online/ })).toBeTruthy();
});

test('Enter advances once, but not with the press that answered', async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
  const next = vi.fn();
  const view = {
    config: cfg({ mode: 'casual' }), phase: 'reveal', round: 1, totalRounds: null, msLeft: null, streak: 1, bestStreak: 1,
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
  fireEvent.keyDown(screen.getByRole('button', { name: 'Menu' }), { key: 'Enter' });
  expect(next).not.toHaveBeenCalled();
  fireEvent.keyDown(answered, { key: 'Enter' }); // still focused after answering
  expect(next).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[aria-live]')?.closest('.game')?.textContent).toContain('The answer is Peru.');
  vi.useRealTimers();
});
