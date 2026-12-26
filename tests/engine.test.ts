import { describe, expect, it, vi } from 'vitest';
import { createLocalGame } from '../src/net/local.ts';
import { GameData } from '../shared/data.ts';
import { MINIGAMES } from '../shared/minigames.ts';
import { createRng } from '../shared/rng.ts';
import { ENERGY, GameSession, type SessionDeps } from '../shared/session.ts';
import { MINIGAME_IDS, type Answer, type GameConfig, type GameMode, type MinigameId, type SessionView } from '../shared/types.ts';
import { clock, config, FILES, fixtureData, players, secret, solve } from './fixtures/engine.ts';

async function game(over: Partial<GameConfig> = {}, n = 1, deps: Partial<SessionDeps> = {}) {
  const time = clock();
  const s = new GameSession(config(over), players(n), { data: fixtureData(), now: time.now, seed: 7, ...deps });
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
      time.add(10001);
      act(s);
      expect(s.view().phase, name).toBe(name === 'finish' ? 'finished' : 'reveal');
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
  it('drains only during questions and pays for answers', async () => {
    const { s, time } = await game({ ...flags, mode: 'survival', timeLimit: null }, 2);
    const spent = 20 * ENERGY.drain;
    time.add(20000);
    expect(s.view().energy).toMatchObject({ value: 100 - spent, drainPerSec: ENERGY.drain });
    s.submit('p1', { type: 'text', text: 'Atlantis' }); s.submit('p2', skip);
    const low = 100 - spent - ENERGY.loss;
    expect(s.view().energy).toMatchObject({ value: low, lastDelta: -ENERGY.loss });
    time.add(60000); s.tick();
    expect(s.view().energy!.value).toBe(low);
    s.next('p1'); s.next('p2');
    expect(s.view().energy!.drainPerSec).toBeCloseTo(ENERGY.drain * ENERGY.growth);
    s.submit('p1', solve(s));
    expect(s.view().energy).toMatchObject({ value: low + ENERGY.gain, lastDelta: ENERGY.gain });
    for (let i = 0; i < 3; i++) { s.next('p1'); s.next('p2'); s.submit('p2', solve(s)); }
    expect(s.view().energy!.value).toBe(100);
  });
  it('drains slower in games that take longer', async () => {
    const { s } = await game({ ...flags, mode: 'survival', minigames: ['country-path'], timeLimit: null });
    expect(s.view().energy!.drainPerSec).toBeCloseTo((ENERGY.drain * 25) / 120);
  });
  it('ends when drained, showing the answer first', async () => {
    const { s, time } = await game({ ...flags, mode: 'survival', timeLimit: null });
    time.add(100001); s.tick();
    expect(s.view()).toMatchObject({ phase: 'reveal', energy: { value: 0 } });
    s.next('p1');
    expect(s.view().phase).toBe('finished');
  });
  it('a late tick costs no more than the time limit', async () => {
    const { s, time } = await game({ ...flags, mode: 'survival', timeLimit: 10 });
    time.add(500000); s.tick();
    expect(s.view().energy!.value).toBeCloseTo(100 - 10 * ENERGY.drain - ENERGY.loss);
  });
  it('lasts about 8, 20 and 40+ rounds for a weak, an average and a strong player', async () => {
    // right: chance of a right answer, falling by `harder` with each step of difficulty; time: share of the time limit used.
    const people = { weak: { right: 0.5, harder: 0.05, time: 0.65 }, average: { right: 0.75, harder: 0.05, time: 0.42 }, strong: { right: 0.95, harder: 0.03, time: 0.22 } };
    const median: Record<string, number> = {};
    for (const [name, p] of Object.entries(people)) {
      const lengths: number[] = [];
      for (let seed = 1; seed <= 60; seed++) {
        const rng = createRng(seed * 7919), { s, time } = await game({ mode: 'survival', tier: 3 }, 1, { seed });
        while (s.view().phase !== 'finished' && s.view().round < 200) {
          const { question, round } = s.view();
          time.add(MINIGAMES[question!.game].seconds * 1000 * Math.min(1, Math.max(0.08, p.time * (0.5 + rng.next()))));
          s.submit('p1', rng.next() < p.right - p.harder * Math.min(2, Math.floor(round / 6)) ? solve(s) : skip);
          s.tick(); s.next('p1');
        }
        lengths.push(s.view().round);
      }
      median[name] = lengths.sort((a, b) => a - b)[30]!;
    }
    console.log('survival, median rounds', median);
    expect(median.weak).toBeGreaterThanOrEqual(6); expect(median.weak).toBeLessThanOrEqual(10);
    expect(median.average).toBeGreaterThanOrEqual(16); expect(median.average).toBeLessThanOrEqual(25);
    expect(median.strong).toBeGreaterThanOrEqual(40); expect(median.strong).toBeLessThanOrEqual(70);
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
        const q = JSON.stringify({ ...s.view().question, id: 0, regionId: 0 });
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
      const s = new GameSession(config({ mode: 'learn' }), players(1), { data: fixtureData(), now: () => 0, seed: 1 });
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
  it('falls back to satellite when there is none, it fails or it hangs', async () => {
    for (const resolvePano of [async () => null, async () => { throw new Error('quota'); }]) {
      const { s } = await game(sv, 1, { resolvePano });
      expect(s.view().phase).toBe('question');
      expect(s.view().question).not.toHaveProperty('pano');
    }
    const time = clock();
    const s = new GameSession(config(sv), players(1), { data: fixtureData(), now: time.now, seed: 1, resolvePano: () => new Promise(() => {}) });
    const started = s.start();
    await vi.waitFor(() => { time.add(3000); s.tick(); expect(s.view().phase).toBe('question'); });
    await started;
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
      const s = new GameSession(config({ mode, regions: ['world', 'DEU'], rounds: 12, difficulty: ((seed % 3) + 1) as 1 | 2 | 3 }), players(3), { data: fixtureData(), now: time.now, seed });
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
