import { describe, expect, it, vi } from 'vitest';
import { createLocalGame } from '../src/net/local.ts';
import { GameData } from '../shared/data.ts';
import { MINIGAMES } from '../shared/minigames.ts';
import { createRng } from '../shared/rng.ts';
import { DEFAULT_SURVIVAL, decodeConfig, encodeConfig } from '../shared/config.ts';
import { destination, QUARTER_KM, sectorScore } from '../shared/geo.ts';
import { energyShare, pointsFor, SPEED_BONUS, verdictOf } from '../shared/scoring.ts';
import { usualSeconds } from '../shared/minigames.ts';
import { BOOST, ENERGY, REVEAL_LEAST_MS, REVEAL_MS, GameSession, type SessionDeps } from '../shared/session.ts';
import { MINIGAME_IDS, type Answer, type GameConfig, type GameMode, type MinigameId, type SessionView } from '../shared/types.ts';
import { clock, config, FILES, fixtureData, panos, players, secret, solve, go } from './fixtures/engine.ts';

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
    expect(v.players.map(p => [p.score, p.correct, p.wins])).toEqual([[600, 1, 1], [0, 0, 0]]);
    expect(v.reveal!.results.p1).toMatchObject({ points: 600, speed: 1, bonus: 200 });
    go(s); go(s);
    expect(s.view().phase).toBe('reveal');
    go(s, 'p2');
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
    s.submit('p1', skip); s.submit('p2', skip);
    go(s); go(s, 'p2');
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
    expect(s.view().reveal!.results.p1).toMatchObject({ score: 0, detail: '', verdict: 'miss', points: 0 });
    expect(s.view().players[0]!.answered).toBe(false);
  });

  it('whatever notices that time is up tells the listener', async () => {
    const late: Record<string, (s: GameSession) => void> = {
      submit: s => s.submit('p1', skip), 'submit by a stranger': s => s.submit('nobody', skip), next: s => go(s), tick: s => s.tick(),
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
      expect(s.view().phase, name).toBe('reveal');
      expect(heard, name).toBe(s.view().phase);
    }
  });

  it('a late answer never lands on the question a listener moved on to', async () => {
    const { s, time } = await game({ ...flags, mode: 'versus', timeLimit: 10 });
    s.onChange = () => { if (s.view().phase === 'reveal') go(s); };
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
      await vi.advanceTimersByTimeAsync(400);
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
    s.finish(); go(s); s.submit('p1', skip); s.tick();
    expect(s.view().phase).toBe('finished');
  });

  it('question ids differ between rounds and games', async () => {
    const a = await game(flags), b = await game(flags, 1, { seed: 8 });
    const first = a.s.questionId();
    expect(first).not.toBe(b.s.questionId());
    a.s.submit('p1', skip); go(a.s);
    expect(a.s.questionId()).not.toBe(first);
  });

  it('is reproducible from its seed', async () => {
    const run = async () => {
      const { s } = await game({ mode: 'casual' });
      const seen: unknown[] = [];
      for (let i = 0; i < 25; i++) { seen.push(s.view().question); s.submit('p1', skip); go(s); }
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
    go(s); go(s, 'p4'); go(s, 'p3');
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
    go(s);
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
    expect(s.view().players).toMatchObject([{ id: 'p1', connected: false, score: 600 }, { id: 'p4' }]);
    expect(Object.keys(s.view().players[0]!)).not.toContain('played');
    s.setConnected('p1', true);
    expect(s.view().players[0]!.connected).toBe(false);
    s.addPlayer({ id: 'p1', name: 'Player 1', color: '#fff' });
    expect(s.view().players[0]).toMatchObject({ connected: true, score: 600 });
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

  /** Answers and goes on at once. */
  const turn = (s: GameSession, a: Answer) => { s.submit('p1', a); go(s); };

  /** What a flag drains per second as the first question, and what an answer wins. */
  const DRAIN = ENERGY.cost / usualSeconds({ game: 'flag-name' });
  const wins = (before: number, factor = 1, stake = 1, share = 1) => (ENERGY.top - before) * (1 - Math.exp(-ENERGY.refill * factor * stake * share));

  it('shows the solution for a moment, then goes on by itself', async () => {
    const { s, time } = await run({ timeLimit: 3 });
    expect(s.view()).toMatchObject({ round: 1, msLeft: null, energy: { value: 60, max: 100, drainPerSec: DRAIN, boost: { factor: 1, coolPerSec: 0 } } });
    expect(s.view().last).toBeUndefined();
    time.add(4000);
    const first = s.questionId()!;
    s.submit('p1', wrong, first);
    const v = s.view(), value = 60 - 4 * DRAIN - ENERGY.loss;
    expect(v).toMatchObject({ phase: 'reveal', round: 1, question: { id: first }, last: { questionId: first, score: 0, correct: false, verdict: 'miss', delta: -ENERGY.loss }, reveal: { solution: { type: 'territory' } } });
    expect(v.energy).toMatchObject({ value: expect.closeTo(value), lastDelta: -ENERGY.loss, drainPerSec: 0 });
    expect(v.history).toBeUndefined();
    const heard = vi.fn(); s.onChange = heard;
    time.add(REVEAL_MS.other - 1); s.tick();
    expect(s.view()).toMatchObject({ phase: 'reveal', energy: { value: expect.closeTo(value) } });
    expect(heard).not.toHaveBeenCalled();
    time.add(1);
    s.submit('p1', solve(s), first); // pressed again, just as the next question comes
    expect(heard).toHaveBeenCalled();
    expect(s.view()).toMatchObject({ phase: 'question', round: 2, players: [{ answered: false }], energy: { value: expect.closeTo(value) } });
    expect(s.view().reveal).toBeUndefined();
    // A little faster than before, but gentler for a bar that is down.
    expect(s.view().energy!.drainPerSec).toBeCloseTo(DRAIN * (1 + usualSeconds({ game: 'flag-name' }) / 5.5 / ENERGY.double) * (ENERGY.calm + (1 - ENERGY.calm) * value / 60));
    s.submit('p1', solve(s), first);
    expect(s.view().players[0]!.answered).toBe(false);
    s.submit('p1', solve(s));
    time.add(REVEAL_MS.right); s.tick();
    expect(s.view()).toMatchObject({ phase: 'question', round: 3 });
  });

  it('is a rush from the first second: idle, it is over in 12 to 14 seconds, later in 6', async () => {
    const idle = (s: GameSession) => energy(s).value / energy(s).drainPerSec;
    for (const g of ['flag-name', 'territory-name', 'territory-click', 'outline-name', 'capital-name', 'city-locate'] as const) {
      const seconds = idle((await run({ minigames: [g] })).s);
      expect(seconds, g).toBeGreaterThan(11.5); expect(seconds, g).toBeLessThan(14.5);
    }
    const { s } = await run();
    for (let i = 0; i < 40; i++) { s.submit('p1', solve(s)); (s as unknown as { energy: number }).energy = 60; go(s); }
    expect(idle(s)).toBeGreaterThan(5); expect(idle(s)).toBeLessThan(7);
  });

  it('a right answer in the usual time gives back about what the question cost, a quick one more', async () => {
    for (const g of MINIGAME_IDS) {
      const { s, time } = await run({ minigames: [g] }, 1, { resolvePano: panos }), usual = usualSeconds(s.view().question!, secret(s).solution);
      time.add(1000 * usual);
      const cost = 60 - energy(s).value;
      expect(cost, g).toBeGreaterThan(20); expect(cost, g).toBeLessThan(48);
      s.submit('p1', solve(s));
      expect(energy(s).lastDelta / cost, g).toBeGreaterThan(0.9); expect(energy(s).lastDelta / cost, g).toBeLessThan(1.7);
    }
    const { s, time } = await run();
    time.add(2000); s.submit('p1', solve(s));
    expect(energy(s).value).toBeGreaterThan(60);
  });

  it('one miss from half a bar is never the end, and the bar never stays full', async () => {
    const { s, time } = await run();
    const inner = s as unknown as { energy: number };
    for (let i = 0; i < 24; i++) { // about as far as a good player gets
      s.submit('p1', solve(s));
      expect(energy(s).value).toBeLessThanOrEqual(ENERGY.top);
      inner.energy = 50; go(s);
      const v = s.view().energy!, usual = usualSeconds(s.view().question!);
      expect(50 - usual * v.drainPerSec - ENERGY.loss, `question ${i + 2}`).toBeGreaterThan(0);
    }
    const before = energy(s).drainPerSec;
    time.add(1000); expect(energy(s).drainPerSec).toBe(before); // steady within a question
  });

  it('every right answer lifts the boost, a quick one more; it cools while one thinks, and a miss or a skip ends it', async () => {
    const { s, time } = await run();
    const seen = [energy(s).boost.factor], usual = usualSeconds(s.view().question!);
    for (let i = 0; i < 9; i++) { turn(s, solve(s)); seen.push(energy(s).boost.factor); }
    for (let i = 1; i < 7; i++) expect(seen[i]! - seen[i - 1]!).toBeCloseTo(BOOST.right + BOOST.quick);
    expect(seen.at(-1)).toBe(1 + BOOST.most);
    const { coolPerSec } = energy(s).boost;
    time.add(1000 * usual);
    expect(energy(s).boost.factor).toBeCloseTo(1 + BOOST.most * (1 - BOOST.cool));
    expect(coolPerSec * usual).toBeCloseTo(BOOST.most * BOOST.cool);
    s.submit('p1', skip);
    expect(energy(s).boost).toEqual({ factor: 1, coolPerSec: 0 });
    expect(energy(s).lastDelta).toBeCloseTo(-ENERGY.loss);
    const slow = await run();
    slow.time.add(1500 * usual); slow.s.submit('p1', solve(slow.s));
    expect(energy(slow.s).boost.factor).toBeCloseTo(1 + BOOST.right);
    expect(slow.s.view().last!.bonus).toBeUndefined();
  });

  it('quick answers win more, in energy and points, measured by what the minigame usually takes', async () => {
    for (const g of ['flag-name', 'stat-match'] as const) {
      const won = [];
      for (const share of [0.5, 1, 1.5]) {
        const { s, time } = await run({ minigames: [g] }), usual = usualSeconds(s.view().question!, secret(s).solution);
        time.add(1000 * usual * share);
        const before = energy(s).value, stake = (usual / 5.5) ** ENERGY.stake;
        s.submit('p1', solve(s));
        const { last, reveal } = s.view(), speed = 1.5 - share;
        expect(last!.delta, g).toBeCloseTo(wins(before, 1, stake, 1 + SPEED_BONUS * speed));
        expect((last!.bonus ?? 0), g).toBeCloseTo(last!.delta - wins(before, 1, stake));
        won.push(reveal!.results.p1!.points!);
      }
      expect(won[0]! / won[2]!, g).toBeCloseTo(1 + SPEED_BONUS, 2); expect(won[1]! / won[2]!, g).toBeCloseTo(1 + SPEED_BONUS / 2, 2);
    }
    // Without a clock nobody is hurried.
    const { s } = await game({ ...flags, mode: 'versus', timeLimit: null });
    s.submit('p1', solve(s));
    expect(s.view().players[0]!.score).toBe(400);
  });

  it('path games pay every step at once, and together no more than the whole', async () => {
    for (const g of ['country-path', 'city-path'] as const) {
      const { s } = await run({ minigames: [g] }), best = (secret(s).solution as { ids: string[] }).ids, start = energy(s).value;
      for (let n = 1; n < best.length; n++) {
        const before = energy(s).value;
        s.progress('p1', { type: 'path', ids: best.slice(0, n) });
        expect(s.view(), g).toMatchObject({ phase: 'question', energy: { step: { n } } });
        expect(energy(s).value, g).toBeGreaterThan(before);
        const again = energy(s).value;
        s.progress('p1', { type: 'path', ids: best.slice(0, n) }); // told twice, paid once
        expect(energy(s).value, g).toBe(again);
      }
      s.submit('p1', { type: 'path', ids: best });
      const whole = await run({ minigames: [g] });
      whole.s.submit('p1', solve(whole.s));
      expect(energy(s).value, g).toBeCloseTo(energy(whole.s).value, 0);
      expect(energy(s).value).toBeGreaterThan(start);
    }
  });

  it('an unfinished way counts when the question is skipped or the time runs out', async () => {
    const over: Partial<GameConfig> = { mode: 'versus', minigames: ['country-path'], timeLimit: 30 };
    for (const end of ['skip', 'time'] as const) {
      const { s, time } = await game(over), best = (secret(s).solution as { ids: string[] }).ids;
      s.progress('p1', { type: 'path', ids: best.slice(0, 1) });
      if (end === 'skip') s.submit('p1', skip); else { time.add(31_000); s.tick(); }
      expect(s.view(), end).toMatchObject({ phase: 'reveal', reveal: { results: { p1: { correct: false, answer: { type: 'path' } } } } });
      expect(s.view().players[0]!.score, end).toBeGreaterThan(0);
    }
  });

  it('wins follow boost, usual time and closeness', async () => {
    const won = async (g: MinigameId, row: number, answer: (s: GameSession) => Answer) => {
      const { s, time } = await run({ minigames: [g] });
      for (let i = 0; i < row; i++) turn(s, solve(s));
      time.add(2000);
      const before = energy(s).value, stake = (usualSeconds(s.view().question!, secret(s).solution) / 5.5) ** ENERGY.stake;
      s.submit('p1', answer(s));
      return { ...s.view().last!, before, stake };
    };
    const QUICKEST = 1 + SPEED_BONUS;
    for (const row of [0, 2, 3, 5]) {
      const w = await won('flag-name', row, solve), above = row * (BOOST.right + BOOST.quick);
      expect(w.delta).toBeCloseTo(wins(w.before, 1 + above * (1 - (BOOST.cool * 2) / 5.5), 1, QUICKEST));
    }
    const trip = await won('city-path', 0, solve);
    expect(trip.stake).toBeGreaterThan(1.4); expect(trip.delta).toBeCloseTo(wins(trip.before, 1, trip.stake, QUICKEST));
    // Every bit closer pays; only a wild guess costs energy.
    const pin = (km: number) => won('city-locate', 0, s => { const { at } = secret(s).solution as { at: [number, number] }; return { type: 'point', at: destination(at, 180, km) }; });
    const near = [await pin(0), await pin(4), await pin(12), await pin(25), await pin(100)].map(l => l.delta);
    for (let i = 1; i < near.length; i++) expect(near[i]).toBeLessThan(near[i - 1]!);
    expect(await pin(9000)).toMatchObject({ verdict: 'miss', delta: expect.closeTo(-ENERGY.loss, 1) });
  });
  it('close but not right still wins a little and keeps the row', async () => {
    const { s, time } = await run({ minigames: ['stat-guess'] });
    for (let i = 0; i < 3; i++) turn(s, solve(s));
    time.add(3000);
    let far: Answer = skip;
    for (let f = 1.01; f < 6; f += 0.01) {
      const { solution, grade } = secret(s), value = (solution as { value: number }).value * f, { score } = grade({ type: 'number', value })!;
      if (score > 0.2 && score < 0.45) { far = { type: 'number', value }; break; }
    }
    s.submit('p1', far);
    expect(s.view()).toMatchObject({ streak: 3, last: { correct: false, verdict: 'fair' }, reveal: { results: { p1: { verdict: 'fair' } } } });
    expect(s.view().last!.delta).toBeGreaterThan(0);
  });

  it('ends when it is empty, after showing that solution too, with every question in the review', async () => {
    const { s, time } = await run();
    const asked = [s.view().question];
    turn(s, solve(s)); asked.push(s.view().question);
    turn(s, skip); asked.push(s.view().question);
    time.add(500_000); s.tick();
    expect(s.view()).toMatchObject({ phase: 'reveal', round: 3, energy: { value: 0 } });
    expect(s.view().history).toBeUndefined();
    time.add(REVEAL_MS.other); s.tick();
    expect(s.view().phase).toBe('reveal'); // a little longer, nothing follows
    time.add(REVEAL_MS.end); s.tick();
    const v = s.view();
    expect(v).toMatchObject({ phase: 'finished', round: 3, energy: { value: 0 }, players: [{ correct: 1, score: 600 }] });
    expect(v.history!.map(h => h.question)).toEqual(asked);
    expect(v.history!.map(h => h.reveal.results.p1!.correct)).toEqual([true, false, false]);
    expect(v.history!.map(h => h.reveal.results.p1!.detail)).toEqual(['', '', '']);
    expect(v.history!.every(h => h.reveal.solution.type === 'territory')).toBe(true);
    s.submit('p1', skip); go(s); s.tick();
    expect(s.view().history).toHaveLength(3);
  });
  it('a miss can end it too, and so can stopping', async () => {
    const { s, time } = await run();
    time.add(1000 * (60 - ENERGY.loss + 1) / DRAIN);
    s.submit('p1', wrong);
    expect(s.view()).toMatchObject({ phase: 'reveal', energy: { value: 0 } });
    go(s);
    expect(s.view()).toMatchObject({ phase: 'finished', energy: { value: 0 } });
    expect(s.view().last!.delta).toBeCloseTo(-(ENERGY.loss - 1));
    expect(s.view().history).toHaveLength(1);
    const b = (await run()).s;
    turn(b, solve(b));
    const { value } = energy(b);
    b.finish();
    expect(b.view()).toMatchObject({ phase: 'reveal', streak: 1, last: { delta: 0 }, energy: { value } });
    b.finish();
    expect(b.view()).toMatchObject({ phase: 'finished', energy: { value } });
    expect(b.view().history).toHaveLength(2);
    const c = (await run()).s; // stopped during the reveal
    c.submit('p1', solve(c)); c.finish();
    expect(c.view().history).toHaveLength(1);
  });

  it('teams: the first right answer ends the question, and all move on together', async () => {
    const { s } = await run({}, 3);
    s.submit('p1', wrong);
    expect(s.view()).toMatchObject({ phase: 'question', round: 1, players: [{ answered: true }, { answered: false }, { answered: false }] });
    s.submit('p2', solve(s));
    expect(s.view()).toMatchObject({ phase: 'reveal', round: 1, streak: 1, last: { correct: true } });
    go(s, 'p3'); go(s, 'p2');
    expect(s.view()).toMatchObject({ phase: 'reveal', round: 1 });
    go(s);
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
    go(s); // late
    expect(s.view().round).toBe(2);
    s.submit('p1', wrong); s.submit('p2', skip);
    s.setConnected('p3', false);
    expect(s.view()).toMatchObject({ phase: 'reveal', round: 2, streak: 0, last: { correct: false } });
  });

  it('drains slower in games that take longer', async () => {
    const { s } = await run({ minigames: ['country-path'] });
    const usual = usualSeconds(s.view().question!);
    expect(usual).toBeGreaterThan(10);
    expect(energy(s).drainPerSec).toBeCloseTo((ENERGY.cost * (usual / 5.5) ** ENERGY.stake) / usual);
    expect(energy(s).drainPerSec).toBeLessThan(DRAIN);
  });

  it('keeps no more than 500 questions', async () => {
    const { s } = await run({ minigames: ['flag-name', 'streetview'] });
    for (let i = 0; i < 700; i++) { s.submit('p1', solve(s)); go(s); await null; await null; await null; await null; while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0)); }
    expect(s.view().round).toBe(701);
    s.finish(); s.finish();
    expect(s.view().history).toHaveLength(500);
  });

  it('the default setup survives being shared', () => {
    expect(decodeConfig(encodeConfig(DEFAULT_SURVIVAL))).toEqual(DEFAULT_SURVIVAL);
    for (const difficulty of [1, 2, 3, 4] as const) expect(decodeConfig(encodeConfig({ ...DEFAULT_SURVIVAL, difficulty }))?.difficulty).toBe(difficulty);
  });
});

describe('the solution is always shown', () => {
  const modes = ['survival', 'versus', 'casual', 'learn'] as const;
  const bad: Partial<Record<MinigameId, Answer>> = { streetview: { type: 'point', at: [-170, -80] }, 'city-locate': { type: 'point', at: [-170, -80] }, 'country-path': { type: 'path', ids: [] }, 'city-path': { type: 'path', ids: [] },
    'stat-guess': { type: 'number', value: 1e-9 }, 'stat-match': { type: 'match', assign: {} }, 'line-city': skip, 'territory-click': skip };
  const wrongFor = (g: MinigameId): Answer => bad[g] ?? { type: 'text', text: 'Atlantis' };

  it.each(MINIGAME_IDS)('%s: whatever ended the question, in every mode', async g => {
    const ends: Record<string, (s: GameSession, time: ReturnType<typeof clock>) => void> = {
      right: s => { s.submit('p1', solve(s)); s.submit('p2', solve(s)); }, wrong: s => { s.submit('p1', wrongFor(g)); s.submit('p2', wrongFor(g)); },
      skip: s => { s.submit('p1', skip); s.submit('p2', skip); }, 'time or energy over': (s, time) => { time.add(600_000); s.tick(); },
      'the others left': s => { s.submit('p1', skip); s.setConnected('p2', false); }, 'the others left for good': s => { s.submit('p1', skip); s.removePlayer('p2'); },
      stopped: s => s.finish(),
      'wrong with the last energy': (s, time) => { if (s.view().energy) time.add((1000 * (s.view().energy!.value - 0.01)) / s.view().energy!.drainPerSec); s.submit('p1', wrongFor(g)); s.submit('p2', wrongFor(g)); },
    };
    for (const mode of modes) for (const [name, end] of Object.entries(ends)) for (const early of [false, true]) {
      if (name === 'time or energy over' && (mode === 'casual' || mode === 'learn')) continue; // no clock
      const what = `${mode}, ${name}`, { s, time } = await game({ mode, minigames: [g], rounds: 1, timeLimit: 30 }, 2, { resolvePano: panos });
      const { solution } = secret(s), id = s.questionId();
      end(s, time);
      const v = s.view();
      expect(v, what).toMatchObject({ phase: 'reveal', question: { id }, reveal: { solution } });
      expect(Object.keys(v.reveal!.results), what).toContain('p1');
      // A key pressed a moment too late does not swallow it.
      time.add(REVEAL_LEAST_MS - 1);
      s.next('p1'); s.next('p2'); s.tick();
      expect(s.view(), what).toMatchObject({ phase: 'reveal', question: { id } });
      if (early) { time.add(1); s.next('p1'); s.next('p2'); } else {
        time.add(1000 - REVEAL_LEAST_MS); s.tick();
        expect(s.view().phase, what).toBe('reveal');
        time.add(REVEAL_MS.long + REVEAL_MS.end - 999); s.tick();
      }
      while (s.view().phase === 'loading') await new Promise(r => setTimeout(r, 0));
      expect(s.view().phase, what).toBe(mode === 'versus' || name === 'stopped' || (mode === 'survival' && /energy/.test(name)) ? 'finished' : 'question');
      if (s.view().history) expect(s.view().history!.at(-1)!.reveal.solution, what).toEqual(solution);
    }
  });

  it('shows longer what was missed, and longest where there is more to see', async () => {
    const lasts = async (g: MinigameId, mode: GameMode, answer: (s: GameSession) => Answer, n = 1) => {
      const { s, time } = await game({ mode, minigames: [g], rounds: 5 }, n, { resolvePano: panos }), id = s.questionId();
      for (let i = 1; i <= n; i++) s.submit(`p${i}`, answer(s));
      let ms = 0;
      while (s.questionId() === id && s.view().phase === 'reveal') { ms += 100; time.add(100); s.tick(); }
      return ms;
    };
    for (const mode of ['survival', 'learn'] as const) expect([await lasts('flag-name', mode, solve), await lasts('flag-name', mode, () => skip), await lasts('stat-match', mode, solve), await lasts('city-path', mode, () => skip)]).toEqual([1600, 2200, 2200, 3200]);
    expect([await lasts('flag-name', 'casual', solve), await lasts('flag-name', 'versus', solve), await lasts('flag-name', 'versus', solve, 2), await lasts('country-path', 'versus', solve)]).toEqual([2200, 2200, 3200, 3200]);
  });

  it('on this device it can be held to look around, and Next ends that', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
    try {
      const g = createLocalGame(config({ ...flags, mode: 'learn' }), ['Anna'], fixtureData());
      await vi.waitFor(() => expect(g.getView()!.phase).toBe('question'));
      g.submit(skip);
      await vi.advanceTimersByTimeAsync(100);
      g.hold(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(g.getView()!.phase).toBe('reveal');
      g.next();
      await vi.advanceTimersByTimeAsync(10);
      expect(g.getView()).toMatchObject({ phase: 'question', round: 2 });
      g.submit(skip);
      await vi.advanceTimersByTimeAsync(REVEAL_MS.other + 250); // nothing left of the hold
      expect(g.getView()).toMatchObject({ phase: 'question', round: 3 });
      g.dispose();
    } finally { vi.useRealTimers(); }
  });
});

describe('what an answer is worth', () => {
  it('grows without steps, and most for the last bit', () => {
    const of = (game: MinigameId, more = {}) => pointsFor({ game, ...more }, 1);
    expect([of('flag-name'), of('flag-name', { answerMode: 'choice' }), of('stat-match', { stats: [1, 2, 3], options: [1, 2, 3] }), of('stat-match', { stats: [1, 2, 3], options: [1, 2, 3, 4] }), of('city-path')]).toEqual([400, 200, 1100, 1500, 1900]);
    let last = -1, points = -1;
    for (let x = 0; x <= 1.0001; x += 0.01) {
      const e = energyShare('city-locate', x), p = pointsFor({ game: 'city-locate' }, x);
      expect(e).toBeGreaterThanOrEqual(last); expect(e - last).toBeLessThan(0.13); expect(p).toBeGreaterThanOrEqual(points);
      [last, points] = [e, p];
    }
    expect([0, 0.08, 0.12, 0.15, 1].map(x => energyShare('stat-guess', x))).toEqual([-1, 0, 0, 0, 1.4]);
    expect(energyShare('stat-match', 1)).toBe(1);
    expect(energyShare('stat-match', 1 / 3)).toBeGreaterThan(0.1);
    expect(energyShare('stat-guess', 1) - energyShare('stat-guess', 0.9)).toBeGreaterThan(2 * (energyShare('stat-guess', 0.6) - energyShare('stat-guess', 0.5)));
    expect([0, 0.05, 0.1, 0.4, 0.5, 0.8, 0.9, 1].map(x => verdictOf('streetview', x))).toEqual(['miss', 'miss', 'fair', 'fair', 'good', 'good', 'perfect', 'perfect']);
    expect([0, 0.4, 1].map(x => verdictOf('flag-name', x))).toEqual(['miss', 'miss', 'good']);
    expect([0, 0.4, 1].map(x => energyShare('flag-name', x))).toEqual([-1, -1, 1]);
  });
  it('the same answer earns less as the climb goes on, and the same for all players', async () => {
    const scoreAt = async (mode: GameMode, n: number, difficulty: 1 | 3, g: MinigameId = 'city-locate') => {
      const s = new GameSession(config({ mode, minigames: [g], regions: ['world'], rounds: 10, difficulty }), players(2), { data: fixtureData(), now: () => 0, seed: 3 });
      await s.start();
      for (let i = 0; i < n; i++) { s.submit('p1', solve(s)); s.submit('p2', solve(s)); go(s); go(s, 'p2'); }
      const { solution } = secret(s), off: Answer = { type: 'point', at: destination((solution as { at: [number, number] }).at, 90, 100) };
      s.submit('p1', off); s.submit('p2', off);
      const { results } = s.view().reveal!;
      if (mode === 'versus') expect(results.p1).toEqual(results.p2);
      return Math.max(results.p1!.score, results.p2!.score);
    };
    for (const mode of ['survival', 'versus'] as const) {
      expect(await scoreAt(mode, 9, 1)).toBeLessThan(await scoreAt(mode, 0, 1) - 0.02);
      expect(await scoreAt(mode, 0, 3)).toBeLessThan(await scoreAt(mode, 0, 1) - 0.02);
    }
  });
  it('on the line: the angle counts', () => {
    const q = { origin: [13, 52] as [number, number], bearing: 350, lengthKm: QUARTER_KM, minKmFromOrigin: 500, halfAngle: 45 };
    // The angle as seen from the city, on both sides and across north; how far away does not matter.
    for (const [off, score] of [[0, 1], [4, 0.83], [-4, 0.83], [22.5, 0.25], [45, 0], [-60, 0], [180, 0]] as const) for (const km of [600, 3000, 9900]) {
      const r = sectorScore(q, destination(q.origin, 350 + off, km));
      expect(r.angle).toBeCloseTo(Math.abs(off)); expect(r.score).toBeCloseTo(score, 2);
    }
    for (const km of [499, 10_100]) expect(sectorScore(q, destination(q.origin, 350, km)).score).toBe(0);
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
      go(s);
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
      s.submit('p1', n === 0 ? skip : solve(s)); go(s);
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
    while (s.view().learn!.mastered < 11) { s.submit('p1', solve(s)); go(s); }
    const q = s.view().question as { flag: string };
    s.submit('p1', skip); go(s);
    expect(s.view().question).toMatchObject({ flag: q.flag });
  });
});

describe('learn, continued', () => {
  const learn: Partial<GameConfig> = { mode: 'learn', minigames: ['flag-name', 'stat-guess'] };
  it('skips what is mastered and lists it for next time', async () => {
    const first = (await game(learn)).s, total = first.view().totalRounds!;
    for (let i = 0; i < 5; i++) { first.submit('p1', i === 2 ? skip : solve(first)); go(first); }
    const known = first.masteredKeys();
    expect(known).toHaveLength(4);
    const { s } = await game(learn, 1, { mastered: [...known, 'flag-name:GONE'], seed: 99 });
    expect(s.view().learn).toMatchObject({ mastered: 4, total });
    let n = 0;
    while (s.view().phase === 'question' && ++n < 100) { s.submit('p1', solve(s)); go(s); }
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
        s.submit('p1', skip); go(s);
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
  it.each(['casual', 'versus', 'survival', 'learn'] as const)('%s: the wish to end is not lost when a tick is late', async mode => {
    // The solution was up, but no tick had come yet: straight to the results, no other question.
    const { s, time } = await game({ mode, timeLimit: 10 });
    s.submit('p1', solve(s));
    expect(s.view().phase).toBe('reveal');
    time.add(60_000);
    const phases: string[] = []; s.onChange = () => phases.push(s.view().phase);
    s.finish();
    expect(phases).toEqual(['finished']);
    if (mode === 'survival') expect(s.view().history).toHaveLength(1);
    // The time of the question was up, but no tick had come yet: its solution still shows, then it is over.
    const late = await game({ mode, timeLimit: 10 });
    late.time.add(60_000);
    late.s.finish();
    expect(late.s.view()).toMatchObject({ phase: 'reveal', round: 1, reveal: { solution: {} } });
    late.time.add(10_000); late.s.tick();
    expect(late.s.view()).toMatchObject({ phase: 'finished' });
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
    s.submit('p1', skip); go(s); s.tick();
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
    for (let i = 0; i < 20; i++) { expect(s.view().question!.game).toBe('flag-name'); s.submit('p1', skip); go(s); }
    expect((await game(sv, 1, { resolvePano: undefined })).s.view()).toMatchObject({ phase: 'error', error: expect.stringContaining('not available') });
  });
  it('tries other places, then another game, then gives up', async () => {
    let calls = 0;
    const { s: lucky } = await game(sv, 1, { resolvePano: async at => (++calls < 3 ? null : { pano: 'third', at }) });
    expect(lucky.view().question).toMatchObject({ game: 'streetview', pano: 'third' });
    for (const resolvePano of [none, async () => { throw new Error('quota'); }]) {
      const both = (await game({ ...sv, minigames: ['streetview', 'flag-name'] }, 1, { resolvePano })).s;
      for (let i = 0; i < 20; i++) { await settled(both); expect(both.view().question!.game).toBe('flag-name'); both.submit('p1', skip); go(both); }
      expect((await game(sv, 1, { resolvePano })).s.view()).toMatchObject({ phase: 'error', error: expect.stringContaining('No Street View') });
    }
  });
  it('stops looking after repeated trouble, so that no quota is wasted', async () => {
    const resolvePano = vi.fn(none);
    const { s } = await game({ ...sv, minigames: ['streetview', 'flag-name'] }, 1, { resolvePano });
    for (let i = 0; i < 60; i++) { await settled(s); s.submit('p1', skip); go(s); }
    expect(resolvePano).toHaveBeenCalledTimes(12);
  });
  it('a lookup that hangs is given up', async () => {
    const time = clock();
    const s = new GameSession(config({ ...sv, minigames: ['streetview', 'flag-name'], regions: ['world'] }), players(1), { data: fixtureData(), now: time.now, seed: 1, resolvePano: () => new Promise(() => {}) });
    void s.start();
    for (let i = 0; i < 20; i++) {
      await vi.waitFor(() => { time.add(3000); s.tick(); expect(s.view().phase).toBe('question'); });
      expect(scene(s)).toBe(false);
      s.submit('p1', skip); go(s);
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
    s.submit('p1', skip); // the lookup goes on during the reveal
    release(); await new Promise(r => setTimeout(r, 0));
    go(s);
    expect(s.view()).toMatchObject({ phase: 'question', round: 2 });
    // Not ready yet: waiting costs nothing.
    s.submit('p1', skip); go(s);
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
      go(s); go(s, 'p2'); await settled(s);
      const before = s.view(), id = s.questionId();
      expect(before).toMatchObject({ phase: 'question', round: 2 });
      s.submit('p1', failed); s.submit('p2', failed);
      await settled(s);
      const v = s.view();
      expect(v, mode).toMatchObject({ phase: 'question', round: 2, streak: before.streak });
      expect(s.questionId()).not.toBe(id);
      expect(v.players.map(p => p.score)).toEqual(before.players.map(p => p.score));
      expect(v.energy).toEqual(before.energy); expect(v.last).toEqual(before.last); expect(v.learn).toEqual(before.learn);
      s.finish(); s.finish();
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
      expect(s.view().reveal!.results.p1!.detail).toBe(i < 3 ? 'Did not load' : '');
      go(s); go(s, 'p2'); await settled(s);
    }
    const f = (await game({ ...flags, mode: 'casual' })).s;
    f.submit('p1', failed);
    expect(f.view().reveal!.results.p1).toMatchObject({ detail: '', answer: { type: 'skip' } });
    expect(f.view().reveal!.results.p1!.answer).not.toHaveProperty('failed');
  });
  it('when it keeps failing for everyone it is not asked again', async () => {
    const mixed = (await game({ ...sv, mode: 'survival', minigames: ['streetview', 'flag-name'] })).s;
    let failures = 0;
    for (let i = 0; i < 60 && mixed.view().phase !== 'finished'; i++) { await settled(mixed); if (scene(mixed)) failures++; mixed.submit('p1', scene(mixed) ? failed : solve(mixed)); go(mixed); }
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
      if (g === 'line-city') expect(s.view().reveal!.results.p1!.score).toBeGreaterThanOrEqual(0.8); // the best known, not the nearest
      else expect(s.view().reveal!.results.p1!.score).toBeCloseTo(1, 6);
      // One short figure where closeness counts, nothing where right or wrong says it all.
      expect(s.view().reveal!.results.p1!.detail).toMatch(/^(|[<+]?[\d.,]+( km|°| of \d)?|\$?[\d.,]+.{0,14})$/);
    }
  });

  it('country-path: optimal / used when linked, and every step towards it counts', async () => {
    const { s } = await one('country-path');
    const round = secret(s), best = (round.solution as { ids: string[] }).ids;
    const { from, to } = round.question as { from: string; to: string };
    const spare = ['PRT', 'ESP', 'POL', 'AUT', 'GBR'].filter(id => ![from, to, ...best].includes(id)).slice(0, 2);
    expect(round.grade({ type: 'path', ids: [...best, ...spare] })!.score).toBeCloseTo(best.length / (best.length + 2));
    expect(round.grade({ type: 'path', ids: [from, ...best, to] })!.score).toBe(1);
    expect(round.grade({ type: 'path', ids: [] })!.score).toBe(0);
    const part = round.grade({ type: 'path', ids: best.slice(1) })!;
    expect(part.score).toBeCloseTo((0.49 * (best.length - 1)) / best.length);
    expect(part.detail).toBe(`${best.length - 1} of ${best.length}`);
  });
  it('city-path: naming everything earns no more than half', async () => {
    const { s } = await one('city-path');
    const { solution, grade } = secret(s), best = (solution as { ids: string[] }).ids;
    expect(grade({ type: 'path', ids: [...best].reverse() })!.score).toBe(1);
    expect(grade({ type: 'path', ids: ['PRT', 'ESP', 'FRA', 'BEL', 'LUX', 'NLD', 'DEU', 'CHE', 'AUT', 'CZE', 'POL', 'GBR'] })!.score).toBe(0.5);
    for (let n = 1; n < best.length; n++) expect(grade({ type: 'path', ids: best.slice(0, n) })!.score).toBeCloseTo((0.49 * n) / best.length);
    expect(grade({ type: 'path', ids: [] })!.score).toBe(0);
  });
  it('line-city: cities next to the origin do not count', async () => {
    const { s } = await one('line-city');
    const { question, grade } = secret(s);
    const origin = (question as { originName: string }).originName;
    const id = ['c-FRA', 'c-BEL', 'c-DEU', 'c-CZE'].find(x => grade({ type: 'city', id: x })!.detail === 'Too close');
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
        for (const p of v.players) expect(p.score).toBeLessThanOrEqual(2300 * 3 * v.round);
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
        if (v.phase === 'reveal') go(s, id);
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
