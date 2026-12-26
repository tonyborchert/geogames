import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, type RunningServer, type ServerOptions } from '../server/app';
import { diskData } from '../server/data';
import { googlePanos } from '../server/streetview';
import { parseMessage } from '../server/protocol';
import { DEFAULT_CONFIG } from '../shared/config';
import type { Answer, ClientMsg, GameConfig, RoomView, ServerMsg, SessionView } from '../shared/types';

const root = resolve(import.meta.dirname, '..');
const data = diskData(root); // shared, so that the big files are read once
const names = new Map<string, string>();
const open: { close(): unknown }[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => { for (const c of (await data.world()).countries) names.set(c.id, c.name); });
afterEach(async () => { for (const x of open.splice(0).reverse()) await x.close(); });

async function serve(opts: Partial<ServerOptions> = {}): Promise<RunningServer> {
  // A short round grace keeps the tests about dropped players quick; one test below covers the wait itself.
  const s = await startServer({ root, data, host: '127.0.0.1', ...opts, limits: { roundGraceMs: 100, ...opts.limits } });
  open.push(s);
  return s;
}

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

/** A bare protocol client that remembers everything it was sent. */
class Client {
  log: ServerMsg[] = [];
  raw: string[] = [];
  closed: { code: number } | null = null;
  me = '';
  token = '';
  room!: RoomView;
  view: SessionView | null = null;
  private wake = new Set<() => void>();
  private constructor(readonly ws: WebSocket) {
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as ServerMsg;
      this.raw.push(d.toString());
      this.log.push(m);
      if (m.t === 'joined') { this.me = m.meId; this.token = m.token; this.room = m.room; }
      if (m.t === 'room') this.room = m.room;
      if (m.t === 'view') this.view = m.view;
      for (const w of [...this.wake]) w();
    });
    ws.on('close', (code) => { this.closed = { code }; for (const w of [...this.wake]) w(); });
    ws.on('error', () => {});
  }
  static async dial(port: number, path = '/ws'): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    const c = new Client(ws);
    open.push({ close: () => ws.terminate() });
    await new Promise<void>((ok, no) => { ws.once('open', ok); ws.once('error', no); });
    return c;
  }
  static async join(port: number, name: string, extra: Partial<Extract<ClientMsg, { t: 'join' }>> = {}): Promise<Client> {
    const c = await Client.dial(port);
    c.send({ t: 'join', v: 1, name, ...extra });
    await c.until(() => c.me !== '' || c.errors().length > 0);
    return c;
  }
  send(m: ClientMsg): void { this.ws.send(JSON.stringify(m)); }
  answer(answer: Answer): void { this.send({ t: 'answer', questionId: this.view!.question!.id, answer }); }
  errors(): string[] { return this.log.filter((m): m is Of<'error'> => m.t === 'error').map((m) => m.code); }
  until(cond: () => boolean, ms = 6000): Promise<void> {
    if (cond()) return Promise.resolve();
    return new Promise((ok, no) => {
      const stop = (): void => { clearTimeout(timer); this.wake.delete(check); };
      const check = (): void => { if (cond()) { stop(); ok(); } };
      const timer = setTimeout(() => { stop(); no(new Error(`Timed out: ${cond.toString()}; last ${this.raw.at(-1)?.slice(0, 300)}`)); }, ms);
      this.wake.add(check);
    });
  }
  phase(p: SessionView['phase'], round?: number): Promise<void> { return this.until(() => this.view?.phase === p && (round === undefined || this.view.round === round)); }
}

const cfg = (o: Partial<GameConfig> = {}): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), mode: 'versus', minigames: ['territory-name'], rounds: 2, timeLimit: null, ...o });
const right = (c: Client): Answer => {
  const q = c.view!.question!;
  if (q.game !== 'territory-name') throw new Error('unexpected game');
  return { type: 'text', text: names.get(q.territoryId)! };
};
async function duo(port: number, config: GameConfig): Promise<[Client, Client]> {
  const a = await Client.join(port, 'Anna');
  const b = await Client.join(port, 'Ben', { room: a.room.code });
  a.send({ t: 'config', config });
  await b.until(() => b.room.config.mode === config.mode && b.room.config.rounds === config.rounds);
  return [a, b];
}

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
      expect(b.view!.players[0]!.score).toBe((round - 1) * 1000);
      b.answer({ type: 'text', text: 'zzzzzz' });
      await Promise.all([a.phase('reveal', round), b.phase('reveal', round)]);
      expect(b.view!.reveal!.results[a.me]!.score).toBe(1);
      expect(b.view!.reveal!.results[b.me]!.score).toBe(0);
      a.send({ t: 'next' });
      await a.until(() => a.view!.players[0]!.ready || a.view!.phase !== 'reveal');
      expect(a.view!.phase).toBe('reveal');
      b.send({ t: 'next' });
    }
    await b.phase('finished');
    expect(b.view!.players.map((p) => p.score)).toEqual([2000, 0]);
    b.send({ t: 'lobby' });
    await b.until(() => b.errors().includes('not-host'));
    a.send({ t: 'lobby' });
    await b.until(() => b.view === null && !b.room.inGame);
    a.send({ t: 'start' });
    await b.phase('question', 1);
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
    const { port } = await serve({ limits: { autoNextMs: 1200 } });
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
    await b.phase('question', 1);
    a.answer({ type: 'skip' });
    await b.until(() => b.view!.players[0]!.answered);
    b.ws.terminate();
    await a.phase('reveal', 1);
  });

  it('keeps the round open while the last player reloads the page', async () => {
    const { port } = await serve({ limits: { roundGraceMs: 1200 } });
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await b.phase('question', 1);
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
    await sleep(3500);
    const a2 = await Client.join(port, 'Anna', { room: a.room.code, token: a.token });
    await a2.until(() => a2.view !== null);
    expect(a2.view!.phase).toBe('question');
    expect(a2.view!.msLeft).toBeGreaterThan(1500);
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
    for (let n = 0; !c.errors().includes('rate') && n < 80; n++) { c.send({ t: 'join', v: 1, name: 'x', room: 'ZZZZ' }); await sleep(5); }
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
      expect(JSON.parse(r.body.toString())).toEqual({ ok: true, app: 'geogames', v: 1, streetview: false });
    }
    for (const path of ['/.proxy/ws', '/backend/ws']) {
      const c = await Client.dial(port, path);
      c.send({ t: 'join', v: 1, name: 'A' });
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
  const fake = (...replies: object[]) => {
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return Response.json(replies[Math.min(urls.length, replies.length) - 1]); }) as unknown as typeof fetch;
    return { f, urls };
  };
  const at = { lat: 1, lng: 2 };
  it('widens the search and prefers official pictures', async () => {
    const { f, urls } = fake({ status: 'ZERO_RESULTS' }, { status: 'OK', pano_id: 'user', copyright: '© Somebody', location: at }, { status: 'OK', pano_id: 'car', copyright: '© Google', location: at });
    expect(await googlePanos('K', f).resolve([2, 1])).toEqual({ pano: 'car', at: [2, 1] });
    expect(urls).toHaveLength(3);
    expect(urls[0]).toContain('location=1%2C2');
    expect(urls[0]).toContain('source=outdoor');
  });
  it('turns itself off when the key is refused', async () => {
    const { f, urls } = fake({ status: 'REQUEST_DENIED' });
    const p = googlePanos('K', f);
    expect(await p.resolve([2, 1])).toBeNull();
    expect(p.ok).toBe(false);
    await p.resolve([2, 1]);
    expect(urls).toHaveLength(1);
  });
});
