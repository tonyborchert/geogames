import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { DEFAULT_CONFIG } from '../shared/config.ts';
import { GameData } from '../shared/data.ts';
import type { GameConfig } from '../shared/types.ts';
import { createLocalGame, type LocalGameClient } from '../src/net/local.ts';

const data = new GameData(async (p) => JSON.parse(readFileSync(new URL(`../public/data/${p}`, import.meta.url), 'utf8')) as unknown);
const cfg = (o: Partial<GameConfig>): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), regions: ['europe'], minigames: ['territory-name'], timeLimit: 3, ...o });
const until = (g: LocalGameClient, ok: () => boolean) => vi.waitFor(() => { if (!ok()) throw new Error(`still ${g.getView()?.phase}`); }, { timeout: 20_000, interval: 20 });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a pause stops time and energy, and nothing can be answered', async () => {
  const g = createLocalGame(cfg({ mode: 'survival' }), ['Anna'], data);
  await until(g, () => g.getView()?.phase === 'question');
  const { id } = g.getView()!.question!;
  g.setPaused(true);
  const energy = g.getView()!.energy!;
  expect(g.getView()).toMatchObject({ msLeft: null, energy: { drainPerSec: 0 } });
  g.submit({ type: 'skip' });
  await wait(3400); // longer than the time limit
  expect(g.getView()!.phase).toBe('question');
  g.setPaused(false);
  const v = g.getView()!;
  expect(v.question!.id).toBe(id);
  expect(v.msLeft).toBeGreaterThan(2000);
  expect(v.energy!.value).toBeCloseTo(energy.value, 0);
  expect(v.energy!.drainPerSec).toBeGreaterThan(0);
  await until(g, () => g.getView()?.phase === 'reveal'); // and then it runs again
  g.dispose();
});

test('a pause during pass and play does not start the clock of somebody who is still waiting', async () => {
  const g = createLocalGame(cfg({ mode: 'versus' }), ['Anna', 'Ben'], data);
  await until(g, () => !!g.turn?.waiting);
  g.setPaused(true); g.setPaused(false);
  await wait(500);
  g.beginTurn();
  expect(g.getView()!.msLeft).toBeGreaterThan(2900);
  g.setPaused(true);
  await wait(500);
  g.setPaused(false);
  expect(g.getView()!.msLeft).toBeGreaterThan(2700);
  expect(g.turn).toMatchObject({ name: 'Anna', waiting: false });
  g.dispose();
});

test('learning goes on where an earlier game stopped', async () => {
  const c = cfg({ mode: 'learn' });
  const g = createLocalGame(c, [''], data);
  await until(g, () => g.getView()?.phase === 'question');
  const { total } = g.getView()!.learn!;
  g.dispose();
  const known = (await data.world()).countries.filter((t) => t.regions.includes('europe')).slice(0, 5).map((t) => `territory-name:${t.id}`);
  const h = createLocalGame(c, [''], data, undefined, known);
  await until(h, () => h.getView()?.phase === 'question');
  expect(h.getView()!.learn!.total).toBe(total);
  expect(h.getView()!.learn!.mastered).toBeGreaterThan(0);
  expect(h.masteredKeys()).toEqual(expect.arrayContaining(known));
  h.dispose();
});
