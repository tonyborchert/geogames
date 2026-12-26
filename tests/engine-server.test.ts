import { expect, it } from 'vitest';
import type { Answer } from '../shared/types';
import { cfg, Client, duo, right, serve, sleep } from './fixtures/server';

const wrong: Answer = { type: 'text', text: 'zzzzzz' };

it('survival online: goes on by itself, late answers are dropped, the review comes only at the end', async () => {
  const { port } = await serve();
  const [a, b] = await duo(port, cfg({ mode: 'survival', timeLimit: 3 }));
  a.send({ t: 'start' });
  await Promise.all([a.phase('question', 1), b.phase('question', 1)]);
  expect(a.view).toMatchObject({ msLeft: null, energy: { max: 100, boost: { factor: 1 } } });
  const first = a.view!.question!.id;
  // Both press at once: the first right answer moves on, the other one belongs to a question that is over.
  a.answer(right(a)); b.send({ t: 'answer', questionId: first, answer: wrong });
  await Promise.all([a.phase('reveal', 1), b.phase('reveal', 1)]);
  expect(b.view).toMatchObject({ energy: { drainPerSec: 0 }, last: { questionId: first }, reveal: { results: { [a.me]: { correct: true } } } });
  // Nobody has to press anything.
  await Promise.all([a.phase('question', 2), b.phase('question', 2)]);
  await sleep(300);
  expect(b.view).toMatchObject({ round: 2, streak: 1, last: { questionId: first, correct: true }, players: [{ answered: false }, { answered: false }] });
  a.answer(wrong);
  await b.until(() => b.view!.players[0]!.answered);
  expect(b.view!.round).toBe(2);
  b.send({ t: 'next' }); // means nothing here
  b.answer(wrong);
  await a.phase('reveal', 2);
  await sleep(350);
  a.send({ t: 'next' }); b.send({ t: 'next' });
  await a.phase('question', 3);
  expect(a.view!.last).toMatchObject({ correct: false });
  expect(a.view!.last!.delta).toBeLessThan(0);
  expect(a.raw.join('')).not.toContain('"history"');
  for (const m of a.log) if (m.t === 'view' && m.view?.phase === 'question') expect(JSON.stringify(m)).not.toContain('"solution"');
  // A few more misses, then nobody answers any more: the server notices by itself that the energy is gone.
  await b.phase('question', 3);
  for (let i = 0; i < 4 && a.view!.phase === 'question'; i++) {
    const { round } = a.view!;
    a.answer(wrong); b.answer(wrong);
    await a.until(() => a.view!.phase !== 'question');
    await sleep(350);
    a.send({ t: 'next' }); b.send({ t: 'next' });
    await Promise.all([a, b].map((c) => c.until(() => c.view!.phase === 'finished' || c.view!.round > round)));
  }
  await Promise.all([a, b].map((c) => c.until(() => c.view?.phase === 'finished', 20_000)));
  expect(b.view!.energy!.value).toBe(0);
  expect(b.view!.history).toHaveLength(b.view!.round);
  expect(b.view!.history![0]!.reveal.results[a.me]).toMatchObject({ correct: true });
  const late = await Client.join(port, 'Cleo', { room: a.room.code });
  await late.phase('finished');
  a.send({ t: 'start' });
  await b.phase('question', 1);
  expect(b.view!.history).toBeUndefined();
}, 30_000);

it('without a key nobody is asked where they are', async () => {
  const { port } = await serve();
  const [a, b] = await duo(port, cfg({ mode: 'casual', minigames: ['streetview'] }));
  a.send({ t: 'start' });
  await b.phase('error');
  expect(b.view!.error).toContain('Street View');
  b.send({ t: 'ping' });
});

it('who leaves can be told from the room, and who only dropped from the view', async () => {
  const { port } = await serve({ limits: { roundGraceMs: 100 } });
  const [a, b] = await duo(port, cfg({ mode: 'versus' }));
  const c = await Client.join(port, 'Mia', { room: a.room.code });
  a.send({ t: 'start' });
  await Promise.all([a, b, c].map((x) => x.phase('question', 1)));
  c.answer({ type: 'skip' });
  await a.until(() => a.view!.players[2]!.answered);
  b.ws.terminate(); // a lost connection: the seat stays
  await a.until(() => a.view!.players.find((p) => p.name === 'Ben')?.connected === false);
  expect(a.room.players.map((p) => p.name)).toEqual(['Anna', 'Ben', 'Mia']);
  c.send({ t: 'leave' }); // for good
  await a.until(() => a.room.players.every((p) => p.name !== 'Mia'));
  await a.until(() => !a.view!.players.some((p) => p.name === 'Mia' && p.connected));
  await a.until(() => a.room.players.length === 2);
});
