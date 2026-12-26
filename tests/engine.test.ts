import { describe, expect, it, vi } from 'vitest';
import { createLocalGame } from '../src/net/local.ts';
import { GameData } from '../shared/data.ts';
import { MINIGAMES } from '../shared/minigames.ts';
import { createRng } from '../shared/rng.ts';
import { DEFAULT_SURVIVAL, decodeConfig, encodeConfig } from '../shared/config.ts';
import { ENERGY, GameSession, type SessionDeps } from '../shared/session.ts';
import { MINIGAME_IDS, type Answer, type GameConfig, type GameMode, type MinigameId, type SessionView } from '../shared/types.ts';
import { clock, config, FILES, fixtureData, panos, players, secret, solve } from './fixtures/engine.ts';

async function game(over: Partial<GameConfig> = {}, n = 1, deps: Partial<SessionDeps> = {}) {
  const time = clock();
  const s = new GameSession(config(over), players(n), { data: fixtureData(), now: time.now, seed: 7, resolvePano: panos, ...deps });
  await s.start();
  return { s, time };
}
const skip: Answer = { type: 'skip' };
const flags: Partial<GameConfig> = { minigames: ['flag-name'] };

describe('round flow', () => {
  it('versus: waits for everyone, scores, ends after the last round', async () => {
    const { s } = await game({ ...flags, mode: 'versus', rounds: 2 }, 2);
    let v = s.view();
    expect(v).toMatchObject({ phase: 'question', round: 1, totalRounds: 2, msLeft: 20000 });
    s.submit('p1', solve(s));
    expect(s.view().phase).toBe('question');
    expect(s.view().players[0]).toMatchObject({ answered: true, score: 0 });
    expect(s.view().reveal).toBeUndefined();
    s.submit('p1', skip); // second try does not count
    s.submit('p2', { type: 'text', text: 'Atlantis' });
    v = s.view();
    expect(v.phase).toBe('reveal');
    expect(v.reveal!.results.p1).toMatchObject({ score: 1, correct: true });
    expect(v.players.map(p => [p.score, p.correct, p.wins])).toEqual([[1000, 1, 1], [0, 0, 0]]);
    s.next('p1'); s.next('p1');
    expect(s.view().phase).toBe('reveal');
    s.next('p2');
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
    s.submit('p1', skip); s.submit('p2', skip);
    s.next('p1'); s.next('p2');
    v = s.view();
    expect(v.phase).toBe('finished');
    expect(v.question).toBeUndefined();
  });

  it('time runs out', async () => {
    const { s, time } = await game({ ...flags, mode: 'versus', timeLimit: 10 }, 2);
    const changed = vi.fn(); s.onChange = changed;
    time.add(9999); s.tick();
    expect(changed).not.toHaveBeenCalled();
    expect(s.view().msLeft).toBe(1);
    time.add(1);
    s.submit('p1', solve(s)); // too late, even before a tick
    expect(changed).toHaveBeenCalledTimes(1);
    expect(s.view().phase).toBe('reveal');
    expect(s.view().reveal!.results.p1).toMatchObject({ score: 0, detail: 'No answer' });
    expect(s.view().players[0]!.answered).toBe(false);
  });

  it('whatever notices that time is up tells the listener', async () => {
    const late: Record<string, (s: GameSession) => void> = {
      submit: s => s.submit('p1', skip), 'submit by a stranger': s => s.submit('nobody', skip), next: s => s.next('p1'), tick: s => s.tick(),
      'setConnected, nothing to change': s => s.setConnected('p1', true), setConnected: s => s.setConnected('p2', false),
      'addPlayer, known': s => s.addPlayer(players(1)[0]!), addPlayer: s => s.addPlayer({ id: 'x', name: 'X', color: '#000' }),
      'removePlayer, unknown': s => s.removePlayer('nobody'), removePlayer: s => s.removePlayer('p2'), finish: s => s.finish(),
    };
    for (const [name, act] of Object.entries(late)) for (const mode of ['versus', 'survival'] as const) {
      const { s, time } = await game({ ...flags, mode, timeLimit: 10 }, 2);
      let heard = s.view().phase;
      s.onChange = () => { heard = s.view().phase; };
      time.add(mode === 'survival' ? 40001 : 10001);
      act(s);
      expect(s.view().phase, name).toBe(name === 'finish' || mode === 'survival' ? 'finished' : 'reveal');
      expect(heard, name).toBe(s.view().phase);
    }
  });

  it('a late answer never lands on the question a listener moved on to', async () => {
    const { s, time } = await game({ ...flags, mode: 'versus', timeLimit: 10 });
    s.onChange = () => { if (s.view().phase === 'reveal') s.next('p1'); };
    time.add(10001);
    s.submit('p1', skip);
    expect(s.view()).toMatchObject({ phase: 'question', round: 2, players: [{ answered: false }] });
  });

  it('pass and play: the last player running out of time ends the round', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
    try {
      const g = createLocalGame(config({ ...flags, mode: 'versus', timeLimit: 3 }), ['Anna', 'Ben'], fixtureData());
      await vi.waitFor(() => expect(g.getView()!.phase).toBe('question'));
      g.beginTurn(); g.submit(skip);
      await vi.advanceTimersByTimeAsync(50);
      g.beginTurn();
      expect(g.turn!.name).toBe('Ben');
      await vi.advanceTimersByTimeAsync(3400);
      expect(g.getView()!.phase).toBe('reveal');
      expect(g.turn).toBeNull();
      g.next();
      await vi.advanceTimersByTimeAsync(10);
      expect(g.getView()).toMatchObject({ phase: 'question', round: 2 });
      g.dispose();
    } finally { vi.useRealTimers(); }
  });

  it('team modes: one right answer ends the round, best answer counts', async () => {
    const { s } = await game({ ...flags, mode: 'casual' }, 3);
    expect(s.view()).toMatchObject({ msLeft: null, totalRounds: null });
    s.submit('p2', skip);
    expect(s.view().phase).toBe('question');
    s.submit('p3', solve(s));
    expect(s.view()).toMatchObject({ phase: 'reveal', streak: 1, bestStreak: 1 });
    s.finish();
    expect(s.view().phase).toBe('finished');
    s.finish(); s.next('p1'); s.submit('p1', skip); s.tick();
    expect(s.view().phase).toBe('finished');
  });

  it('question ids differ between rounds and games', async () => {
    const a = await game(flags), b = await game(flags, 1, { seed: 8 });
    const first = a.s.questionId();
    expect(first).not.toBe(b.s.questionId());
    a.s.submit('p1', skip); a.s.next('p1');
    expect(a.s.questionId()).not.toBe(first);
  });

  it('is reproducible from its seed', async () => {
    const run = async () => {
      const { s } = await game({ mode: 'casual' });
      const seen: unknown[] = [];
      for (let i = 0; i < 25; i++) { seen.push(s.view().question); s.submit('p1', skip); s.next('p1'); }
      return seen;
    };
    expect(await run()).toEqual(await run());
  });
});

describe('players', () => {
  it('leaving, returning and joining mid-round', async () => {
    const { s } = await game({ ...flags, mode: 'versus' }, 3);
    s.submit('p1', skip);
    s.setConnected('p2', false);
    expect(s.view().phase).toBe('question');
    s.addPlayer({ id: 'p4', name: 'Late', color: '#000' });
    s.setConnected('p3', false);
    expect(s.view().phase).toBe('question'); // p4 has yet to answer
    s.addPlayer({ id: 'p2', name: 'Player 2', color: '#fff' }); // returns
    expect(s.view().players).toHaveLength(4);
    expect(s.view().players[1]!.connected).toBe(true);
    s.submit('p4', skip); s.submit('p2', solve(s));
    expect(s.view().phase).toBe('reveal');
    s.next('p1'); s.next('p4'); s.next('p3');
    expect(s.view().phase).toBe('reveal');
    s.setConnected('p2', false); // the last one we waited for leaves
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
  });
  it('does not race ahead when nobody is there', async () => {
    const { s } = await game({ ...flags, mode: 'casual' }, 1);
    s.setConnected('p1', false);
    expect(s.view().phase).toBe('question');
    s.setConnected('p1', true);
    s.submit('p1', skip);
    s.setConnected('p1', false);
    expect(s.view().phase).toBe('reveal');
  });
  it('someone joining during a reveal is not waited for', async () => {
    const { s } = await game({ ...flags, mode: 'casual' }, 1);
    s.submit('p1', skip);
    s.addPlayer({ id: 'x', name: 'X', color: '#000' });
    s.next('p1');
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
  });
});

describe('leaving for good', () => {
  it('drops those who never answered, keeps scores, and stops waiting', async () => {
    const { s } = await game({ ...flags, mode: 'versus' }, 3);
    s.submit('p1', solve(s)); s.submit('p2', skip);
    s.removePlayer('p3');
    expect(s.view().phase).toBe('reveal');
    s.removePlayer('p2');
    expect(s.view().players.map(p => p.id)).toEqual(['p1']);
    expect(Object.keys(s.view().reveal!.results)).toEqual(['p1']);
    s.addPlayer({ id: 'p4', name: 'New', color: '#000' });
    s.removePlayer('p1');
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
    expect(s.view().players).toMatchObject([{ id: 'p1', connected: false, score: 1000 }, { id: 'p4' }]);
    expect(Object.keys(s.view().players[0]!)).not.toContain('played');
    s.setConnected('p1', true);
    expect(s.view().players[0]!.connected).toBe(false);
    s.addPlayer({ id: 'p1', name: 'Player 1', color: '#fff' });
    expect(s.view().players[0]).toMatchObject({ connected: true, score: 1000 });
  });
  it('the table stays small however many come and go', async () => {
    const { s } = await game({ ...flags, mode: 'versus' });
    for (let i = 0; i < 500; i++) {
      s.addPlayer({ id: `x${i}`, name: 'X', color: '#000' });
      if (i % 2) s.submit(`x${i}`, i === 101 ? solve(s) : { type: 'text', text: 'Atlantis' });
      s.removePlayer(`x${i}`);
    }
    s.submit('p1', skip);
    const { players: left, reveal } = s.view();
    expect(left.length).toBeLessThanOrEqual(21);
    expect(Object.keys(reveal!.results).length).toBe(left.length);
    expect(left[0]!.id).toBe('p1');
  });
});

describe('survival', () => {
  const run = (over: Partial<GameConfig> = {}, n = 1, deps: Partial<SessionDeps> = {}) => game({ ...flags, mode: 'survival', ...over }, n, deps);
  const energy = (s: GameSession) => s.view().energy!;
  const wrong: Answer = { type: 'text', text: 'Atlantis' };

  it('goes straight on, without a reveal and without a time limit', async () => {
    const { s, time } = await run({ timeLimit: 3 }), phases = new Set<string>();
    s.onChange = () => { phases.add(s.view().phase); };
    expect(s.view()).toMatchObject({ round: 1, msLeft: null, energy: { value: 100, max: 100, drainPerSec: ENERGY.drain, boost: { level: 0, factor: 1, progress: 0 } } });
    expect(s.view().last).toBeUndefined();
    time.add(4000);
    const first = s.questionId()!;
    s.submit('p1', wrong, first);
    const v = s.view();
    expect(v).toMatchObject({ phase: 'question', round: 2, last: { questionId: first, score: 0, correct: false, delta: -ENERGY.loss } });
    expect(v.energy).toMatchObject({ value: 100 - 4 * ENERGY.drain - ENERGY.loss, lastDelta: -ENERGY.loss });
    expect(v.energy!.drainPerSec).toBeGreaterThan(ENERGY.drain);
    expect(v.reveal).toBeUndefined(); expect(v.history).toBeUndefined();
    s.submit('p1', solve(s), first); // pressed twice
    expect(s.view()).toMatchObject({ round: 2, players: [{ answered: false }] });
    expect([...phases]).toEqual(['question']);
  });

  it('a right answer wins energy, never more than fits', async () => {
    const { s, time } = await run();
    s.submit('p1', solve(s));
    expect(energy(s)).toMatchObject({ value: 100, lastDelta: 0 });
    expect(s.view().last!.delta).toBe(0);
    time.add(8000);
    const before = energy(s).value;
    s.submit('p1', solve(s));
    expect(energy(s).value).toBeGreaterThan(before + 20);
    expect(s.view().last!.delta).toBeCloseTo(energy(s).value - before);
  });

  it('a row of right answers boosts, a miss or a skip ends it', async () => {
    const { s } = await run();
    const seen: [number, number, number][] = [];
    for (let i = 0; i < 9; i++) { const { boost } = energy(s); seen.push([boost.level, boost.factor, boost.progress]); s.submit('p1', solve(s)); }
    expect(seen.map(x => x[1])).toEqual([1, 1, 1, 1.25, 1.25, 1.5, 1.5, 1.5, 2]);
    expect(seen.map(x => x[0])).toEqual([0, 0, 0, 1, 1, 2, 2, 2, 3]);
    expect(seen[1]![2]).toBeCloseTo(1 / 3); expect(seen[4]![2]).toBeCloseTo(0.5); expect(seen[8]![2]).toBe(1);
    s.submit('p1', skip);
    expect(energy(s).boost).toEqual({ level: 0, factor: 1, progress: 0 });
    expect(energy(s).lastDelta).toBeCloseTo(-(ENERGY.loss + 9 * ENERGY.dearer));
    expect(energy(s).value).toBeGreaterThan(70); // two misses never end a full bar
  });

  it('the boost multiplies what is won', async () => {
    for (const row of [0, 2, 3, 5]) {
      const { s, time } = await run();
      for (let i = 0; i < row; i++) s.submit('p1', solve(s));
      const { factor } = energy(s).boost;
      time.add(1000 * 40 / energy(s).drainPerSec);
      s.submit('p1', solve(s));
      expect(s.view().last!.delta).toBeCloseTo(Math.min(ENERGY.most * 40, factor * (ENERGY.gain + ENERGY.refill * 40)));
    }
  });

  it('ends the moment it is empty, with every question in the review', async () => {
    const { s, time } = await run();
    const asked = [s.view().question];
    s.submit('p1', solve(s)); asked.push(s.view().question);
    s.submit('p1', skip); asked.push(s.view().question);
    time.add(500_000); s.tick();
    const v = s.view();
    expect(v).toMatchObject({ phase: 'finished', round: 3, energy: { value: 0 }, players: [{ correct: 1, score: 1000 }] });
    expect(v.history!.map(h => h.question)).toEqual(asked);
    expect(v.history!.map(h => h.reveal.results.p1!.correct)).toEqual([true, false, false]);
    expect(v.history!.map(h => h.reveal.results.p1!.detail)).toEqual([expect.any(String), 'Skipped', 'No answer']);
    expect(v.history!.every(h => h.reveal.solution.type === 'territory')).toBe(true);
    s.submit('p1', skip); s.next('p1'); s.tick();
    expect(s.view().history).toHaveLength(3);
  });
  it('a miss can end it too, and so can stopping', async () => {
    const { s, time } = await run();
    time.add(1000 * (100 - ENERGY.loss + 1) / ENERGY.drain);
    s.submit('p1', wrong);
    expect(s.view()).toMatchObject({ phase: 'finished', energy: { value: 0 } });
    expect(s.view().last!.delta).toBeCloseTo(-(ENERGY.loss - 1));
    expect(s.view().history).toHaveLength(1);
    const b = (await run()).s;
    b.submit('p1', solve(b)); b.finish();
    expect(b.view().history).toHaveLength(2);
    expect(b.view().energy!.value).toBe(100);
  });

  it('teams: the first right answer moves on, otherwise when all here have answered', async () => {
    const { s } = await run({}, 3);
    s.submit('p1', wrong);
    expect(s.view()).toMatchObject({ round: 1, players: [{ answered: true }, { answered: false }, { answered: false }] });
    s.submit('p2', solve(s));
    expect(s.view()).toMatchObject({ round: 2, streak: 1, last: { correct: true } });
    s.submit('p1', wrong); s.submit('p2', skip);
    s.setConnected('p3', false);
    expect(s.view()).toMatchObject({ round: 3, streak: 0, last: { correct: false } });
  });

  it('drains slower in games that take longer', async () => {
    const { s } = await run({ minigames: ['country-path'] });
    expect(energy(s).drainPerSec).toBeCloseTo((ENERGY.drain * 25) / 120);
  });

  it('keeps no more than 500 questions', async () => {
    const { s } = await run({ minigames: ['flag-name', 'streetview'] });
    for (let i = 0; i < 700; i++) { s.submit('p1', solve(s)); await null; await null; await null; await null; while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0)); }
    expect(s.view().round).toBe(701);
    s.finish();
    expect(s.view().history).toHaveLength(500);
  });

  it('the default setup survives being shared', () => {
    expect(decodeConfig(encodeConfig(DEFAULT_SURVIVAL))).toEqual(DEFAULT_SURVIVAL);
  });
});

describe('learn', () => {
  it('asks everything, repeats misses until mastered, then ends', async () => {
    const { s } = await game({ mode: 'learn', minigames: ['flag-name', 'country-path', 'stat-guess'], regions: ['world', 'west'], timeLimit: 10 });
    const total = s.view().totalRounds!;
    expect(total).toBeGreaterThan(20);
    const tries = new Map<string, number>();
    let last = '', n = 0;
    while (s.view().phase === 'question' && ++n < 500) {
      const { question, learn, msLeft } = s.view();
      expect(msLeft).toBeNull();
      expect(learn!.missed).toEqual([]);
      const key = JSON.stringify({ ...question, id: 0, regionId: 0 }), left = total - learn!.mastered;
      if (left > 3) expect(key).not.toBe(last);
      last = key;
      const t = (tries.get(key) ?? 0) + 1;
      tries.set(key, t);
      s.submit('p1', t === 1 && n % 2 ? skip : solve(s));
      s.next('p1');
    }
    const v = s.view();
    expect(v.phase).toBe('finished');
    expect(v.learn).toMatchObject({ mastered: total, total });
    expect(tries.size).toBe(total);
    expect(v.learn!.missed.length).toBeGreaterThan(5);
  });
  it.each(MINIGAME_IDS)('one place, one game: %s', async g => {
    const learn: Partial<GameConfig> = { mode: 'learn', minigames: [g] };
    const { s } = await game(learn), total = s.view().totalRounds!;
    expect(total).toBeGreaterThan(1);
    for (let n = 0; s.view().phase !== 'finished' && n < 200; n++) {
      expect(s.view()).toMatchObject({ phase: 'question', msLeft: null, question: { game: g } });
      s.submit('p1', n === 0 ? skip : solve(s)); s.next('p1');
      while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0));
    }
    expect(s.view().learn).toMatchObject({ mastered: total, total, missed: [expect.any(String)] });
    expect(s.masteredKeys()).toHaveLength(total);
    expect(s.masteredKeys().every(k => k.startsWith(`${g}:`))).toBe(true);
    // What is known in one game says nothing about another.
    const other = MINIGAME_IDS.find(x => x !== g)!;
    expect((await game({ ...learn, minigames: [other] }, 1, { mastered: s.masteredKeys() })).s.view().learn!.mastered).toBe(0);
    expect((await game(learn, 1, { mastered: s.masteredKeys() })).s.view().phase).toBe('finished');
  });
  it('the last item repeats rather than ending unmastered', async () => {
    const { s } = await game({ mode: 'learn', ...flags });
    while (s.view().learn!.mastered < 11) { s.submit('p1', solve(s)); s.next('p1'); }
    const q = s.view().question as { flag: string };
    s.submit('p1', skip); s.next('p1');
    expect(s.view().question).toMatchObject({ flag: q.flag });
  });
});

describe('learn, continued', () => {
  const learn: Partial<GameConfig> = { mode: 'learn', minigames: ['flag-name', 'stat-guess'] };
  it('skips what is mastered and lists it for next time', async () => {
    const first = (await game(learn)).s, total = first.view().totalRounds!;
    for (let i = 0; i < 5; i++) { first.submit('p1', i === 2 ? skip : solve(first)); first.next('p1'); }
    const known = first.masteredKeys();
    expect(known).toHaveLength(4);
    const { s } = await game(learn, 1, { mastered: [...known, 'flag-name:GONE'], seed: 99 });
    expect(s.view().learn).toMatchObject({ mastered: 4, total });
    let n = 0;
    while (s.view().phase === 'question' && ++n < 100) { s.submit('p1', solve(s)); s.next('p1'); }
    expect(n).toBe(total - 4);
    expect(s.view().learn).toMatchObject({ mastered: total, total });
    expect(new Set(s.masteredKeys()).size).toBe(total + 1);
    const done = await game(learn, 1, { mastered: s.masteredKeys() });
    expect(done.s.view()).toMatchObject({ phase: 'finished', learn: { mastered: total, total } });
  });
});

describe('no repeats before everything was asked', () => {
  it.each(['flag-name', 'territory-click', 'stat-guess', 'country-path'] as const)('%s', async g => {
    for (const regions of [['world'], ['world', 'west']]) {
      const { s } = await game({ mode: 'casual', minigames: [g], regions });
      const seen: string[] = [];
      let size = 0;
      for (let i = 0; i < 80; i++) {
        const q = JSON.stringify({ ...s.view().question, id: 0, regionId: 0, view: 0 });
        expect(q).not.toBe(seen.at(-1));
        if (!size && seen.includes(q)) size = new Set(seen).size;
        seen.push(q);
        s.submit('p1', skip); s.next('p1');
      }
      expect(size).toBe(new Set(seen).size); // the first repeat came only once all had been asked
      expect(size).toBeGreaterThan(5);
    }
  });
});

describe('loading and errors', () => {
  it('reports failure and can retry', async () => {
    let down = true;
    const data = new GameData(async p => { if (down) throw new Error('offline'); return FILES[p]; });
    const { s } = await game(flags, 1, { data });
    expect(s.view()).toMatchObject({ phase: 'error', error: 'offline' });
    down = false;
    await s.start();
    expect(s.view().phase).toBe('question');
  });
  it('unknown regions and impossible games are errors, not crashes', async () => {
    expect((await game({ regions: ['atlantis'] })).s.view().phase).toBe('error');
    expect((await game({ regions: ['DEU'], minigames: ['city-path', 'flag-name'] })).s.view().phase).toBe('error');
  });
  it('finishing at any point of a long start stays finished', async () => {
    for (let wait = 0; wait < 30; wait++) {
      const s = new GameSession(config({ mode: 'learn' }), players(1), { data: fixtureData(), now: () => 0, seed: 1, resolvePano: panos });
      const started = s.start();
      for (let i = 0; i < wait; i++) await null;
      s.finish();
      await started;
      expect(s.view().phase).toBe('finished');
    }
  });
  it('finishing while loading stays finished', async () => {
    const time = clock();
    const s = new GameSession(config(), players(1), { data: fixtureData(), now: time.now, seed: 1 });
    const started = s.start();
    expect(s.view().phase).toBe('loading');
    s.submit('p1', skip); s.next('p1'); s.tick();
    s.finish();
    await started;
    expect(s.view().phase).toBe('finished');
  });
});

describe('street view', () => {
  const sv: Partial<GameConfig> = { minigames: ['streetview'], mode: 'casual' };
  it('moves the drop to the panorama', async () => {
    const { s } = await game(sv, 1, { resolvePano: async () => ({ pano: 'abc', at: [1, 2] }) });
    expect(s.view().question).toMatchObject({ pano: 'abc', at: [1, 2] });
    s.submit('p1', { type: 'point', at: [1, 2] });
    expect(s.view().reveal!.results.p1!.score).toBe(1);
  });
  const none = async () => null, scene = (s: GameSession) => s.view().question?.game === 'streetview';
  const failed: Answer = { type: 'skip', failed: true };
  const settled = async (s: GameSession) => { while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0)); };

  it('without a key it is left out, and an error only when nothing else was chosen', async () => {
    const { s } = await game({ ...sv, minigames: ['streetview', 'flag-name'] }, 1, { resolvePano: undefined });
    for (let i = 0; i < 20; i++) { expect(s.view().question!.game).toBe('flag-name'); s.submit('p1', skip); s.next('p1'); }
    expect((await game(sv, 1, { resolvePano: undefined })).s.view()).toMatchObject({ phase: 'error', error: expect.stringContaining('not available') });
  });
  it('tries other places, then another game, then gives up', async () => {
    let calls = 0;
    const { s: lucky } = await game(sv, 1, { resolvePano: async at => (++calls < 3 ? null : { pano: 'third', at }) });
    expect(lucky.view().question).toMatchObject({ game: 'streetview', pano: 'third' });
    for (const resolvePano of [none, async () => { throw new Error('quota'); }]) {
      const both = (await game({ ...sv, minigames: ['streetview', 'flag-name'] }, 1, { resolvePano })).s;
      for (let i = 0; i < 20; i++) { await settled(both); expect(both.view().question!.game).toBe('flag-name'); both.submit('p1', skip); both.next('p1'); }
      expect((await game(sv, 1, { resolvePano })).s.view()).toMatchObject({ phase: 'error', error: expect.stringContaining('No Street View') });
    }
  });
  it('stops looking after repeated trouble, so that no quota is wasted', async () => {
    const resolvePano = vi.fn(none);
    const { s } = await game({ ...sv, minigames: ['streetview', 'flag-name'] }, 1, { resolvePano });
    for (let i = 0; i < 60; i++) { await settled(s); s.submit('p1', skip); s.next('p1'); }
    expect(resolvePano).toHaveBeenCalledTimes(12);
  });
  it('a lookup that hangs is given up', async () => {
    const time = clock();
    const s = new GameSession(config({ ...sv, minigames: ['streetview', 'flag-name'], regions: ['world'] }), players(1), { data: fixtureData(), now: time.now, seed: 1, resolvePano: () => new Promise(() => {}) });
    void s.start();
    for (let i = 0; i < 20; i++) {
      await vi.waitFor(() => { time.add(3000); s.tick(); expect(s.view().phase).toBe('question'); });
      expect(scene(s)).toBe(false);
      s.submit('p1', skip); s.next('p1');
    }
  });
  it('survival looks up the next scene during the current question', async () => {
    let release = () => {};
    const resolvePano = vi.fn((at: [number, number]) => new Promise<{ pano: string; at: [number, number] }>(r => { release = () => r({ pano: 'x', at }); }));
    const time = clock(), s = new GameSession(config({ ...sv, mode: 'survival' }), players(1), { data: fixtureData(), now: time.now, seed: 1, resolvePano });
    void s.start();
    await vi.waitFor(() => expect(resolvePano).toHaveBeenCalledTimes(1));
    release();
    await vi.waitFor(() => expect(s.view().phase).toBe('question'));
    expect(resolvePano).toHaveBeenCalledTimes(2);
    release(); await new Promise(r => setTimeout(r, 0));
    s.submit('p1', skip);
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
    // Not ready yet: waiting costs nothing.
    s.submit('p1', skip);
    const before = s.view().energy!.value;
    expect(s.view().phase).toBe('loading');
    time.add(5000);
    expect(s.view().energy!.value).toBe(before);
    release();
    await vi.waitFor(() => expect(s.view()).toMatchObject({ phase: 'question', round: 3 }));
    expect(s.view().energy!.value).toBe(before);
  });

  it('a scene that did not load does not count', async () => {
    for (const mode of ['survival', 'casual', 'versus', 'learn'] as const) {
      const { s } = await game({ ...sv, mode }, 2);
      s.submit('p1', solve(s)); if (mode === 'versus') s.submit('p2', solve(s));
      s.next('p1'); s.next('p2'); await settled(s);
      const before = s.view(), id = s.questionId();
      expect(before).toMatchObject({ phase: 'question', round: 2 });
      s.submit('p1', failed); s.submit('p2', failed);
      await settled(s);
      const v = s.view();
      expect(v, mode).toMatchObject({ phase: 'question', round: 2, streak: before.streak });
      expect(s.questionId()).not.toBe(id);
      expect(v.players.map(p => p.score)).toEqual(before.players.map(p => p.score));
      expect(v.energy).toEqual(before.energy); expect(v.last).toEqual(before.last); expect(v.learn).toEqual(before.learn);
      s.finish();
      if (mode === 'survival') expect(s.view().history).toHaveLength(2);
    }
  });
  it('in a duel the others are scored', async () => {
    const { s } = await game({ ...sv, mode: 'versus' }, 2);
    s.submit('p1', failed); s.submit('p2', solve(s));
    expect(s.view()).toMatchObject({ phase: 'reveal', reveal: { results: { p1: { detail: 'Did not load', answer: { failed: true } }, p2: { score: 1 } } } });
  });
  it('failing is believed three times per player, and never for other games', async () => {
    const { s } = await game({ ...sv, mode: 'versus' }, 2);
    for (let i = 0; i < 5; i++) {
      s.submit('p1', failed); s.submit('p2', solve(s));
      expect(s.view().reveal!.results.p1!.detail).toBe(i < 3 ? 'Did not load' : 'Skipped');
      s.next('p1'); s.next('p2'); await settled(s);
    }
    const f = (await game({ ...flags, mode: 'casual' })).s;
    f.submit('p1', failed);
    expect(f.view().reveal!.results.p1).toMatchObject({ detail: 'Skipped', answer: { type: 'skip' } });
    expect(f.view().reveal!.results.p1!.answer).not.toHaveProperty('failed');
  });
  it('when it keeps failing for everyone it is not asked again', async () => {
    const mixed = (await game({ ...sv, mode: 'survival', minigames: ['streetview', 'flag-name'] })).s;
    let failures = 0;
    for (let i = 0; i < 60 && mixed.view().phase !== 'finished'; i++) { await settled(mixed); if (scene(mixed)) failures++; mixed.submit('p1', scene(mixed) ? failed : solve(mixed)); }
    expect(failures).toBe(3);
    const only = (await game(sv)).s;
    for (let i = 0; i < 3; i++) { only.submit('p1', failed); await settled(only); }
    expect(only.view()).toMatchObject({ phase: 'error', error: expect.stringContaining('No Street View') });
  });
  it('an old lookup never replaces a newer state', async () => {
    let answer: (x: { pano: string; at: [number, number] }) => void = () => {};
    const time = clock();
    const s = new GameSession(config(sv), players(1), { data: fixtureData(), now: time.now, seed: 1, resolvePano: () => new Promise(r => { answer = r; }) });
    const started = s.start();
    await new Promise(r => setTimeout(r, 5));
    s.finish();
    answer({ pano: 'late', at: [0, 0] });
    await started;
    expect(s.view().phase).toBe('finished');
  });
});

describe('answers per minigame', () => {
  const one = (g: MinigameId, over: Partial<GameConfig> = {}, seed = 7) => game({ mode: 'casual', minigames: [g], ...over }, 1, { seed });

  it.each(MINIGAME_IDS)('%s: right answer scores 1, junk is ignored', async g => {
    for (const answerMode of ['type', 'choice', 'map'] as const) {
      const { s } = await one(g, { options: { answerMode, borders: true, cities: 'big' } });
      const junk: unknown[] = [null, 5, {}, { type: 'x' }, { type: 'territory', id: 'NOPE' }, { type: 'city', id: 'NOPE' }, { type: 'path', ids: ['NOPE'] }, { type: 'text', text: '' },
        { type: 'match', assign: { r1: 'NOPE' } }, { type: 'match', assign: { zz: 'FRA' } }, { type: 'number', value: NaN }, { type: 'point', at: [0] }];
      for (const j of junk) s.submit('p1', j as Answer);
      s.submit('nobody', solve(s));
      expect(s.view().phase).toBe('question');
      s.submit('p1', solve(s));
      expect(s.view().phase).toBe('reveal');
      expect(s.view().reveal!.results.p1!.score).toBeCloseTo(1, 6);
      expect(s.view().reveal!.results.p1!.detail).not.toBe('');
    }
  });

  it('country-path: optimal / used, 0 when not connected', async () => {
    const { s } = await one('country-path');
    const round = secret(s), best = (round.solution as { ids: string[] }).ids;
    const { from, to } = round.question as { from: string; to: string };
    const spare = ['PRT', 'ESP', 'POL', 'AUT', 'GBR'].filter(id => ![from, to, ...best].includes(id)).slice(0, 2);
    expect(round.grade({ type: 'path', ids: [...best, ...spare] })!.score).toBeCloseTo(best.length / (best.length + 2));
    expect(round.grade({ type: 'path', ids: [from, ...best, to] })!.score).toBe(1);
    expect(round.grade({ type: 'path', ids: [] })!.score).toBe(0);
    expect(round.grade({ type: 'path', ids: best.slice(1) })!.score).toBe(0);
  });
  it('city-path: naming everything does not win', async () => {
    const { s } = await one('city-path');
    const { solution, grade } = secret(s), best = (solution as { ids: string[] }).ids;
    expect(grade({ type: 'path', ids: [...best].reverse() })!.score).toBe(1);
    expect(grade({ type: 'path', ids: ['PRT', 'ESP', 'FRA', 'BEL', 'LUX', 'NLD', 'DEU', 'CHE', 'AUT', 'CZE', 'POL', 'GBR'] })!.score).toBeLessThan(0.5);
    expect(grade({ type: 'path', ids: [] })!.score).toBe(0);
  });
  it('line-city: cities next to the origin do not count', async () => {
    const { s } = await one('line-city');
    const { question, grade } = secret(s);
    const origin = (question as { originName: string }).originName;
    const id = ['c-FRA', 'c-BEL', 'c-DEU', 'c-CZE'].find(x => grade({ type: 'city', id: x })!.detail.includes('only'));
    expect(origin).toBeTruthy();
    if (id) expect(grade({ type: 'city', id })!.score).toBe(0);
  });
  it('stat-match: one option everywhere earns nothing', async () => {
    const { s } = await one('stat-match');
    const { question, grade } = secret(s);
    const q = question as { rows: { rowId: string }[]; options: { id: string }[] };
    expect(grade({ type: 'match', assign: Object.fromEntries(q.rows.map(r => [r.rowId, q.options[0]!.id])) })!.score).toBe(0);
    expect(grade({ type: 'match', assign: {} })!.score).toBe(0);
  });
  it('the view never carries the solution during a question', async () => {
    for (const g of MINIGAME_IDS) {
      const { s } = await one(g, { options: { answerMode: 'choice', borders: true, cities: 'big' } });
      const v = s.view(), text = JSON.stringify(v);
      expect(v.reveal).toBeUndefined();
      expect(text).not.toContain('solution');
      const sol = secret(s).solution;
      if (sol.type === 'path') expect(text).not.toContain(JSON.stringify(sol.ids));
      if (sol.type === 'number') expect(text).not.toContain(`:${sol.value}`);
      if (g === 'territory-click') expect(text).not.toContain((sol as { id: string }).id);
    }
  });
});

describe('full games', () => {
  const modes: GameMode[] = ['survival', 'casual', 'versus', 'learn'];
  it.each(modes)('%s, seeded bots', async mode => {
    for (let seed = 1; seed <= 6; seed++) {
      const time = clock();
      const s = new GameSession(config({ mode, regions: ['world', 'DEU'], rounds: 12, difficulty: ((seed % 3) + 1) as 1 | 2 | 3 }), players(3), { data: fixtureData(), now: time.now, seed, resolvePano: panos });
      let r = seed * 7919;
      const rand = () => (r = (r * 48271) % 2147483647) / 2147483647;
      const check = (v: SessionView) => {
        if (v.energy) { expect(v.energy.value).toBeGreaterThanOrEqual(0); expect(v.energy.value).toBeLessThanOrEqual(100); }
        for (const p of v.players) expect(p.score).toBeLessThanOrEqual(1000 * v.round);
      };
      await s.start();
      let rounds = 0;
      for (let i = 0; i < 20000 && s.view().phase !== 'finished'; i++) {
        const v = s.view();
        check(v);
        if (v.phase === 'loading') { await new Promise(r => setTimeout(r, 0)); continue; }
        expect(v.phase).not.toBe('error');
        time.add(200 + rand() * 2000); s.tick();
        const id = `p${1 + Math.floor(rand() * 3)}`;
        if (rand() < 0.03) s.setConnected(id, rand() < 0.6);
        if (v.phase === 'question' && s.view().phase === 'question' && rand() < 0.4) s.submit(id, rand() < 0.6 ? solve(s) : skip);
        if (v.phase === 'reveal') s.next(id);
        rounds = v.round;
        if (mode === 'casual' && rounds >= 40) s.finish();
        if (i % 50 === 49) for (const p of ['p1', 'p2', 'p3']) s.setConnected(p, true);
      }
      const v = s.view();
      expect(v.phase).toBe('finished');
      if (mode === 'versus') expect(v.round).toBe(12);
      if (mode === 'learn') expect(v.learn!.mastered).toBe(v.learn!.total);
      if (mode === 'survival') expect(v.energy!.value).toBe(0);
    }
  });
});
