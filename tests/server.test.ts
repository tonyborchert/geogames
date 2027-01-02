import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerOptions } from '../server/app';
import { googlePanos } from '../server/streetview';
import { parseMessage } from '../server/protocol';
import { DEFAULT_CONFIG } from '../shared/config';
import { missingSteps } from '../shared/path';
import { PROTOCOL_VERSION } from '../shared/types';
import { cfg, Client, duo, neighbors, right, serve, sleep } from './fixtures/server';

describe('rooms', () => {
  it('plays a whole versus game, and shows nobody an answer before the reveal', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg());
    expect(a.room.code).toMatch(/^[A-HJKMNP-Z]{4}$/);
    expect(b.room.players.map((p) => p.name)).toEqual(['Anna', 'Ben']);
    expect(new Set(b.room.players.map((p) => p.color)).size).toBe(2);
    a.send({ t: 'start' });
    for (const round of [1, 2]) {
      await Promise.all([a.phase('question', round), b.phase('question', round)]);
      const answer = right(a);
      b.raw = [];
      a.answer(answer);
      await b.until(() => b.view!.players[0]!.answered);
      expect(b.view!.phase).toBe('question');
      expect(b.view!.players[1]!.answered).toBe(false);
      const seen = b.raw.join('\n');
      expect(seen).not.toContain('"reveal":');
      expect(seen).not.toContain('solution');
      expect(seen).not.toContain(JSON.stringify((answer as { text: string }).text));
      expect(b.view!.players[0]!.score).toBe((round - 1) * 400);
      b.answer({ type: 'text', text: 'zzzzzz' });
      await Promise.all([a.phase('reveal', round), b.phase('reveal', round)]);
      expect(b.view!.reveal!.results[a.me]!.score).toBe(1);
      expect(b.view!.reveal!.results[b.me]!.score).toBe(0);
      await sleep(350);
      a.send({ t: 'next' });
      await a.until(() => a.view!.players[0]!.ready || a.view!.phase !== 'reveal');
      expect(a.view!.phase).toBe('reveal');
      b.send({ t: 'next' });
    }
    await b.phase('finished');
    expect(b.view!.players.map((p) => p.score)).toEqual([800, 0]);
    b.send({ t: 'lobby' });
    await b.until(() => b.errors().includes('not-host'));
    a.send({ t: 'lobby' });
    await b.until(() => b.view === null && !b.room.inGame);
    a.send({ t: 'start' });
    await b.phase('question', 1);
  });

  it('pays steps of a path game at once, for the whole team', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg({ mode: 'survival', minigames: ['country-path'] }));
    a.send({ t: 'start' });
    await Promise.all([a.phase('question'), b.phase('question')]);
    const q = a.view!.question as { id: string; from: string; to: string };
    const of = (id: string) => neighbors.get(id) ?? [], step = of(q.from).find((id) => missingSteps([id], q.from, q.to, of) < missingSteps([], q.from, q.to, of))!;
    a.send({ t: 'progress', questionId: q.id, answer: { type: 'path', ids: [step] } });
    await b.until(() => !!b.view!.energy!.step);
    expect(b.view!).toMatchObject({ phase: 'question', energy: { step: { n: 1 } } });
    expect(JSON.stringify(b.view)).not.toContain('solution');
  });

  it('plays together: one good answer ends the round, and the host ends the game', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg({ mode: 'casual' }));
    a.send({ t: 'start' });
    await b.phase('question');
    b.answer(right(b));
    await a.phase('reveal');
    expect(a.view!.streak).toBe(1);
    b.send({ t: 'finish' });
    await b.until(() => b.errors().includes('not-host'));
    a.send({ t: 'finish' });
    await b.phase('finished');
  });

  it('sends on change only, and moves on by itself after a reveal', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg({ timeLimit: 60 }));
    a.send({ t: 'start' });
    await Promise.all([a.phase('question', 1), b.phase('question', 1)]);
    await sleep(150);
    const before = a.log.length;
    await sleep(700); // several ticks
    expect(a.log.length).toBe(before);
    a.answer({ type: 'skip' });
    b.answer({ type: 'skip' });
    await a.phase('reveal', 1);
    await a.phase('question', 2);
  });

  it('ignores answers to an old question and repeated answers', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await b.phase('question', 1);
    b.send({ t: 'answer', questionId: 'old', answer: right(b) });
    b.answer({ type: 'text', text: 'zzzz' });
    b.answer(right(b));
    await b.until(() => b.view!.players[1]!.answered);
    a.answer({ type: 'skip' });
    await b.phase('reveal', 1);
    expect(b.view!.reveal!.results[b.me]!.score).toBe(0);
  });

  it('resumes the same player with the token, in the middle of a game', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await b.phase('question', 1);
    b.answer(right(b));
    await a.until(() => a.view!.players[1]!.answered);
    b.ws.terminate();
    await a.until(() => !a.view!.players[1]!.connected);
    const b2 = await Client.join(port, 'Somebody', { room: a.room.code, token: b.token });
    expect(b2.me).toBe(b.me);
    await b2.phase('question', 1);
    expect(b2.view!.players[1]).toMatchObject({ name: 'Ben', answered: true, connected: true });
    // The same seat in a second tab takes over.
    const b3 = await Client.join(port, 'x', { room: a.room.code, token: b.token });
    await b2.until(() => b2.closed !== null);
    expect(b2.closed!.code).toBe(4001);
    expect(b3.me).toBe(b.me);
    expect(a.room.players).toHaveLength(2);
    // A wrong token is simply a new player.
    const c = await Client.join(port, 'Cem', { room: a.room.code, token: 'nope' });
    expect(c.me).not.toBe(b.me);
  });

  it('does not wait for a player who is gone', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await Promise.all([a.phase('question', 1), b.phase('question', 1)]);
    a.answer({ type: 'skip' });
    await b.until(() => b.view!.players[0]!.answered);
    b.ws.terminate();
    await a.phase('reveal', 1);
  });

  it('lets those who answered move on without a silent player, but not at once', async () => {
    const { port } = await serve({ limits: { skipWaitingMs: 400 } });
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await b.phase('question', 1);
    b.send({ t: 'skip-waiting' }); // has not answered
    b.answer({ type: 'skip' });
    await b.until(() => b.view!.players[1]!.answered);
    b.send({ t: 'skip-waiting' }); // too early
    await sleep(500);
    expect(a.view!.phase).toBe('question');
    b.send({ t: 'skip-waiting' }); // not the host, and allowed
    await a.phase('reveal', 1);
    expect(a.view!.reveal!.results[a.me]!.score).toBe(0);
  });

  it('keeps the round open while the last player reloads the page', async () => {
    const { port } = await serve({ limits: { roundGraceMs: 1200 } });
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await Promise.all([a.phase('question', 1), b.phase('question', 1)]);
    a.answer({ type: 'skip' });
    await b.until(() => b.view!.players[0]!.answered);
    b.ws.terminate();
    await sleep(500);
    const b2 = await Client.join(port, 'Ben', { room: a.room.code, token: b.token });
    await sleep(1200);
    expect(a.view!.phase).toBe('question');
    b2.ws.terminate();
    await a.phase('reveal', 1);
  });

  it('stops the clock while nobody is connected', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'Anna');
    a.send({ t: 'config', config: cfg({ timeLimit: 3 }) });
    a.send({ t: 'start' });
    await a.phase('question', 1);
    a.ws.terminate();
    await sleep(1500);
    const a2 = await Client.join(port, 'Anna', { room: a.room.code, token: a.token });
    await a2.until(() => a2.view !== null);
    expect(a2.view!.phase).toBe('question');
    expect(a2.view!.msLeft).toBeGreaterThan(2000);
    await a2.phase('reveal', 1);
  });

  it('passes the host role on: at once when leaving, after a while when dropped', async () => {
    const { port } = await serve({ limits: { hostGraceMs: 300, playerGraceMs: 900 } });
    const a = await Client.join(port, 'Anna');
    const b = await Client.join(port, 'Ben', { room: a.room.code });
    const c = await Client.join(port, 'anna', { room: a.room.code });
    expect(c.room.players[2]!.name).toBe('anna 2');
    expect(b.room.hostId).toBe(a.me);
    a.send({ t: 'leave' });
    await b.until(() => b.room.hostId === b.me && b.room.players.length === 2);
    b.ws.terminate();
    await c.until(() => c.room.hostId === c.me);
    expect(c.room.players).toHaveLength(2);
    await c.until(() => c.room.players.length === 1);
  });

  it('puts one Discord activity in one room', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'Anna', { instanceId: 'i-123-gc-9', avatar: 'https://cdn.discordapp.com/avatars/1/abc.png?size=128' });
    const b = await Client.join(port, 'Ben', { instanceId: 'i-123-gc-9', avatar: 'https://evil.example/x.png' });
    const c = await Client.join(port, 'Cem', { instanceId: 'i-456-gc-9' });
    expect(b.room.code).toBe(a.room.code);
    expect(c.room.code).not.toBe(a.room.code);
    expect(b.room.players.map((p) => p.avatar)).toEqual(['https://cdn.discordapp.com/avatars/1/abc.png?size=128', undefined]);
  });

  it('deletes empty rooms and refuses full ones', async () => {
    const { port } = await serve({ limits: { emptyRoomMs: 200, maxPlayers: 2, maxRooms: 1 } });
    const a = await Client.join(port, 'A');
    const b = await Client.join(port, 'B', { room: a.room.code.toLowerCase() });
    expect((await Client.join(port, 'C', { room: a.room.code })).errors()).toEqual(['full']);
    expect((await Client.join(port, 'C')).errors()).toEqual(['full']);
    a.ws.terminate(); b.ws.terminate();
    await sleep(700);
    expect((await Client.join(port, 'C', { room: a.room.code, token: a.token })).errors()).toEqual(['no-room']);
    expect((await Client.join(port, 'C')).me).not.toBe('');
  });

  it('closes rooms nobody uses, although the clients still ping', async () => {
    const { port } = await serve({ limits: { idleRoomMs: 500 } });
    const a = await Client.join(port, 'A');
    const timer = setInterval(() => a.ws.readyState === a.ws.OPEN && a.send({ t: 'ping' }), 100);
    await a.until(() => a.closed !== null);
    clearInterval(timer);
    expect(a.closed!.code).toBe(4002);
  });

  it('drops connections that stop answering', async () => {
    const { port } = await serve({ heartbeatMs: 150 });
    const a = await Client.join(port, 'A');
    const b = await Client.join(port, 'B', { room: a.room.code });
    a.send({ t: 'config', config: cfg() });
    a.send({ t: 'start' });
    await a.phase('question');
    (b.ws as unknown as { _socket: { pause(): void } })._socket.pause();
    await a.until(() => !a.view!.players[1]!.connected);
    await sleep(400);
    expect(a.closed).toBeNull();
  });
});

describe('hostile input', () => {
  it('lets only the host change, start and end things', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'A');
    const b = await Client.join(port, 'B', { room: a.room.code });
    b.send({ t: 'config', config: cfg() });
    b.send({ t: 'start' });
    b.send({ t: 'finish' });
    b.send({ t: 'lobby' });
    await b.until(() => b.errors().length === 4);
    expect(new Set(b.errors())).toEqual(new Set(['not-host']));
    expect(a.room.inGame).toBe(false);
    expect(a.room.config).toEqual(DEFAULT_CONFIG);
  });

  it('refuses bad settings, wrong versions, unknown rooms and commands before joining', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'A');
    a.send({ t: 'config', config: { ...cfg(), regions: ['../../etc'] } });
    a.send({ t: 'config', config: { ...cfg(), rounds: 1e9 } });
    await a.until(() => a.errors().length === 2);
    expect(a.errors()).toEqual(['bad-config', 'bad-config']);
    expect((await Client.join(port, 'B', { v: 99 })).errors()).toEqual(['version']);
    expect((await Client.join(port, 'B', { room: 'ZZZZ' })).errors()).toEqual(['no-room']);
    expect((await Client.join(port, 'B', { room: '<b>' })).errors()).toEqual(['no-room']);
    const c = await Client.dial(port);
    c.send({ t: 'start' });
    await c.until(() => c.errors().length === 1);
    expect(c.errors()).toEqual(['bad-message']);
  });

  it('survives settings with a region that does not exist', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'A');
    a.send({ t: 'config', config: cfg({ regions: ['atlantis'] }) });
    a.send({ t: 'start' });
    await a.until(() => a.view?.phase === 'error' || a.errors().length > 0);
    a.send({ t: 'config', config: cfg() });
    a.send({ t: 'start' });
    await a.phase('question');
  });

  it('answers malformed messages with an error and keeps going', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'A');
    for (const bad of ['', '{', 'null', '[]', '"x"', '{"t":"nope"}', '{"t":"answer","questionId":1}', '{"t":"__proto__"}']) a.ws.send(bad);
    a.ws.send(Buffer.from([1, 2, 3]));
    await a.until(() => a.errors().length === 9);
    expect(new Set(a.errors())).toEqual(new Set(['bad-message']));
    a.send({ t: 'ping' });
    await a.until(() => a.log.at(-1)!.t === 'pong');
  });

  it('closes on an oversized message without hurting the others', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'A');
    const b = await Client.join(port, 'B', { room: a.room.code });
    a.ws.send('x'.repeat(100_000));
    await a.until(() => a.closed !== null);
    expect(a.closed!.code).toBe(1009);
    b.send({ t: 'ping' });
    await b.until(() => b.log.some((m) => m.t === 'pong'));
  });

  it('limits the rate, and gives up on a flood', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'A');
    for (let i = 0; i < 60; i++) a.send({ t: 'ping' });
    await a.until(() => a.errors().includes('rate'));
    expect(a.log.filter((m) => m.t === 'pong').length).toBeLessThan(40);
    for (let i = 0; i < 200; i++) a.send({ t: 'ping' });
    await a.until(() => a.closed !== null);
    expect(a.closed!.code).toBe(4008);
  });

  it('limits guessing room codes', async () => {
    const { port } = await serve();
    const c = await Client.dial(port);
    for (let n = 0; !c.errors().includes('rate') && n < 80; n++) { c.send({ t: 'join', v: PROTOCOL_VERSION, name: 'x', room: 'ZZZZ' }); await sleep(5); }
    expect(c.errors()).toContain('rate');
  });

  it('checks every kind of answer', () => {
    const parse = (answer: unknown) => parseMessage(JSON.stringify({ t: 'answer', questionId: 'q', answer }));
    expect(parse({ type: 'point', at: [190, 10] })).toMatchObject({ answer: { at: [-170, 10] } });
    expect(parse({ type: 'match', assign: { a: 'b' }, extra: 1 })).toEqual({ t: 'answer', questionId: 'q', answer: { type: 'match', assign: { a: 'b' } } });
    for (const bad of [
      null, {}, { type: 'x' }, { type: 'point', at: [0, 91] }, { type: 'point', at: ['0', 0] }, { type: 'point', at: [0, 0, 0] },
      { type: 'text', text: 'x'.repeat(121) }, { type: 'number', value: '1' }, { type: 'number', value: null }, { type: 'path', ids: [1] },
      { type: 'path', ids: Array.from({ length: 301 }, (_, i) => `A${i}`) }, { type: 'match', assign: { a: 1 } }, { type: 'territory', id: '' },
    ]) expect(parse(bad)).toBeNull();
  });
});

describe('http', () => {
  let dist = '';
  beforeAll(() => {
    dist = mkdtempSync(join(tmpdir(), 'geogames-'));
    mkdirSync(join(dist, 'site/assets'), { recursive: true });
    mkdirSync(join(dist, 'site/data'));
    writeFileSync(join(dist, 'secret.txt'), 'secret');
    symlinkSync(join(dist, 'secret.txt'), join(dist, 'site/link.txt'));
    writeFileSync(join(dist, 'site/.hidden'), 'secret');
    writeFileSync(join(dist, 'site/index.html'), '<!doctype html>app');
    writeFileSync(join(dist, 'site/server.json'), '{"server":null,"discordClientId":null}');
    writeFileSync(join(dist, 'site/assets/index-AbCd1234.js'), 'x'.repeat(5000));
    writeFileSync(join(dist, 'site/data/world.json'), '{}');
  });
  afterAll(() => rmSync(dist, { recursive: true, force: true }));

  /** node:http, because fetch would tidy up "..". */
  const get = (port: number, path: string, headers: Record<string, string> = {}, method = 'GET', body = '') =>
    new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((ok, no) => {
      const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      req.on('error', no);
      req.end(body);
    });

  it('reports health, also through both Discord prefixes', async () => {
    const { port } = await serve();
    for (const path of ['/health', '/.proxy/health', '/backend/health', '/.proxy/backend/health']) {
      const r = await get(port, path);
      expect(r.headers['access-control-allow-origin']).toBe('*');
      expect(JSON.parse(r.body.toString())).toEqual({ ok: true, app: 'geogames', v: PROTOCOL_VERSION, streetview: false });
    }
    for (const path of ['/.proxy/ws', '/backend/ws']) {
      const c = await Client.dial(port, path);
      c.send({ t: 'join', v: PROTOCOL_VERSION, name: 'A' });
      await c.until(() => c.me !== '');
    }
    await expect(Client.dial(port, '/other')).rejects.toThrow('404');
  });

  it('serves the site with types, compression, caching and a fallback', async () => {
    const { port } = await serve({ dist: join(dist, 'site') });
    const js = await get(port, '/assets/index-AbCd1234.js', { 'Accept-Encoding': 'gzip' });
    expect(js.headers).toMatchObject({ 'content-type': 'text/javascript; charset=utf-8', 'content-encoding': 'gzip', vary: 'Accept-Encoding' });
    expect(js.headers['cache-control']).toContain('immutable');
    expect(gunzipSync(js.body).length).toBe(5000);
    expect((await get(port, '/assets/index-AbCd1234.js', { 'Accept-Encoding': 'gzip, br' })).headers['content-encoding']).toBe('br');
    expect((await get(port, '/assets/index-AbCd1234.js', { 'If-None-Match': js.headers.etag as string })).status).toBe(304);
    for (const path of ['/', '/?server=x', '/play', '/.proxy/']) {
      const r = await get(port, path);
      expect([r.status, r.body.toString(), r.headers['cache-control']]).toEqual([200, '<!doctype html>app', 'no-cache']);
    }
    expect((await get(port, '/a/b?x=1')).headers.location).toBe('../?x=1');
    expect((await get(port, '/data/world.json')).headers['cache-control']).toBe('public, max-age=3600');
    expect((await get(port, '/missing.js')).status).toBe(404);
    expect((await get(port, '/', {}, 'POST')).status).toBe(405);
    const head = await get(port, '/', {}, 'HEAD');
    expect([head.status, head.body.length]).toEqual([200, 0]);
  });

  it('never leaves the site folder', async () => {
    const { port } = await serve({ dist: join(dist, 'site') });
    for (const path of [
      '/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/../../secret.txt', '/.proxy/../secret.txt', '/..%5csecret.txt',
      '/link.txt', '/.hidden', '/%00', '/%', '//etc/passwd.txt', `/${encodeURIComponent(join(dist, 'secret.txt'))}`,
    ]) {
      const r = await get(port, path);
      expect([path, r.status]).toEqual([path, 404]);
      expect(r.body.toString()).not.toContain('secret');
    }
  });

  it('lends the Maps key to browsers, but nowhere else', async () => {
    const lookup = 'LOOKUP-KEY-0123456789', browser = 'BROWSER_KEY-0123456789';
    const site = join(dist, 'site');
    const logged: unknown[] = [];
    const spies = (['log', 'warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a) => { logged.push(...a); }));
    try {
      const refuse = (async () => Response.json({ status: 'REQUEST_DENIED' })) as unknown as typeof fetch;
      const both = await serve({ dist: site, googleMapsKey: lookup, googleMapsBrowserKey: browser, fetch: refuse });
      const health = async (port: number) => (await get(port, '/health')).body.toString();
      const maps = await get(both.port, '/api/maps');
      expect(maps.body.toString()).toBe(JSON.stringify({ key: browser }));
      expect(maps.headers).toMatchObject({ 'cache-control': 'no-store', 'access-control-allow-origin': '*' });
      expect(await health(both.port)).toContain('"streetview":true');
      expect(await health(both.port)).not.toContain('KEY');
      expect((await get(both.port, '/api/maps', {}, 'POST')).status).toBe(404);
      expect(await both.checkStreetView()).toBe(false); // Google refuses
      expect(await health(both.port)).toContain('"streetview":false');

      const cases: [Partial<ServerOptions>, string | null, boolean][] = [
        [{ googleMapsKey: lookup }, lookup, true], [{ googleMapsBrowserKey: browser }, browser, false], [{}, null, false], [{ googleMapsKey: 'not a key' }, null, false],
      ];
      for (const [opts, key, on] of cases) {
        const { port } = await serve({ dist: site, ...opts });
        expect(JSON.parse((await get(port, '/.proxy/api/maps')).body.toString())).toEqual({ key });
        expect(await health(port)).toContain(`"streetview":${on}`);
      }
      const status = [];
      for (let i = 0; i < 70; i++) status.push((await get(both.port, '/api/maps')).status);
      expect(status[0]).toBe(200);
      expect(status.at(-1)).toBe(429);
      expect(logged.join(' ')).not.toMatch(/KEY-0123/);
    } finally { for (const s of spies) s.mockRestore(); }
  });

  it('exchanges Discord codes without revealing the secret', async () => {
    const asked: string[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      asked.push(String(init.body));
      return String(init.body).includes('good') ? Response.json({ access_token: 'tok', refresh_token: 'never' }) : new Response('no', { status: 400 });
    }) as unknown as typeof fetch;
    const { port } = await serve({ dist: join(dist, 'site'), discord: { clientId: '12345', clientSecret: 'S3CRET' }, fetch: fake });
    const post = (body: string) => get(port, '/.proxy/api/discord/token', { 'Content-Type': 'application/json' }, 'POST', body);
    const good = await post('{"code":"good"}');
    expect(JSON.parse(good.body.toString())).toEqual({ access_token: 'tok' });
    expect(asked[0]).toContain('client_secret=S3CRET');
    expect((await post('{"code":"bad"}')).status).toBe(502);
    expect((await post('{"code":5}')).status).toBe(400);
    expect((await post('nonsense')).status).toBe(400);
    expect((await post(`{"code":"${'x'.repeat(9000)}"}`)).status).toBe(400);
    expect(JSON.parse((await get(port, '/server.json')).body.toString()).discordClientId).toBe('12345');
    const info = await get(port, '/api/discord/token');
    expect(info.body.toString()).toBe('{"enabled":true,"clientId":"12345"}');
    const off = await serve({ dist: join(dist, 'site') });
    expect((await get(off.port, '/api/discord/token', {}, 'POST', '{"code":"good"}')).status).toBe(501);
  });
});

describe('street view lookup', () => {
  const at = { lat: 1, lng: 2 }, user = { status: 'OK', pano_id: 'user', copyright: '© Google Fan', location: at }, car = { status: 'OK', pano_id: 'car', copyright: '© Google', location: at };
  const fake = (...replies: object[]) => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return Response.json(replies[Math.min(urls.length, replies.length) - 1]); }) as unknown as typeof fetch;
    return { f, urls };
  };
  const spots = (urls: string[]) => urls.map((u) => { const q = new URL(u).searchParams, [lat, lng] = q.get('location')!.split(',').map(Number); return { km: Math.hypot(lat! - 1, lng! - 2) * 111, radius: Number(q.get('radius')) }; });
  it('takes a street round about the centre, never the centre itself, where the museums are', async () => {
    const { f, urls } = fake({ status: 'ZERO_RESULTS' }, user, car);
    expect(await googlePanos('K', f).resolve([2, 1])).toEqual({ pano: 'car', at: [2, 1] });
    expect(urls).toHaveLength(6);
    expect(spots(urls).every((s) => s.km > 0.5 && s.km < 4 && s.radius < 200)).toBe(true);
    const again = fake(car);
    await googlePanos('K', again.f).resolve([2, 1]);
    expect(again.urls[0]).not.toBe(urls[0]); // another street next time
  });
  it('searches wider where the streets have no pictures of Google\'s own', async () => {
    const { f, urls } = fake(...Array(9).fill(user), car);
    expect(await googlePanos('K', f).resolve([2, 1])).toEqual({ pano: 'car', at: [2, 1] });
    expect(urls[6]).toContain('location=1%2C2');
    expect(urls).toHaveLength(15);
    expect(urls.every((u) => u.includes('source=outdoor') && Number(new URL(u).searchParams.get('radius')) <= 1000)).toBe(true);
  });
  it('never offers what somebody uploaded, and stays on the globe near its edges', async () => {
    const { f, urls } = fake(user);
    expect(await googlePanos('K', f).resolve([179.99, 89.9])).toBeNull();
    for (const u of urls) { const [lat, lng] = new URL(u).searchParams.get('location')!.split(',').map(Number); expect(Math.abs(lat!)).toBeLessThanOrEqual(90); expect(Math.abs(lng!)).toBeLessThanOrEqual(180); }
  });
  it('turns itself off when the key is refused', async () => {
    const { f, urls } = fake({ status: 'REQUEST_DENIED' });
    const p = googlePanos('K', f);
    expect(await p.resolve([2, 1])).toBeNull();
    expect(p.ok).toBe(false);
    await p.resolve([2, 1]);
    expect(urls).toHaveLength(6); // the first searches, and nothing afterwards
  });
});
