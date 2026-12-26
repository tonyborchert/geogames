// @vitest-environment jsdom
/** src/net against a real server, and local play. */
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket as NodeWebSocket } from 'ws';
import { startServer, type RunningServer } from '../server/app';
import { diskData } from '../server/data';
import { DEFAULT_CONFIG } from '../shared/config';
import type { GameConfig, SessionView } from '../shared/types';
import { createLocalGame, type LocalGameClient } from '../src/net/local';
import { ConnectError, RoomConnection, resumable } from '../src/net/online';
import { cleanName } from '../src/net/players';
import { fetchMapsKey, findServer, inviteLink, linkedRoom, normalizeServerUrl, probeServer, tryServer } from '../src/net/serverUrl';

const root = resolve(import.meta.dirname, '..');
const data = diskData(root);
const cfg = (o: Partial<GameConfig> = {}): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), mode: 'versus', minigames: ['territory-name'], rounds: 2, timeLimit: null, ...o });
const until = (cond: () => boolean, ms = 6000) => vi.waitFor(() => { if (!cond()) throw new Error(`Not yet: ${cond.toString()}`); }, { timeout: ms, interval: 10 });

describe('server addresses', () => {
  it('accepts only http(s) and ws(s)', () => {
    const n = (s: string) => normalizeServerUrl(s, 'https:');
    expect(n('https://a.example/')).toBe('https://a.example');
    expect(n('wss://a.example/x/ws?y#z')).toBe('https://a.example/x');
    expect(n('http://a.example')).toBe('https://a.example');
    expect(n('ws://localhost:8787/ws')).toBe('http://localhost:8787');
    expect(normalizeServerUrl('ws://192.168.1.5:8787', 'http:')).toBe('http://192.168.1.5:8787');
    for (const bad of ['', 'a.example', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '//a.example', 'https://user:pw@a.example', 'https://', 'ftp://a']) expect(n(bad)).toBeNull();
  });
  it('cleans names', () => {
    expect(cleanName('  A\u0000n\u202En\u200Ba \n x ')).toBe('Anna x');
    expect(cleanName('\u200B')).toBe('Player');
    expect(cleanName('🦊'.repeat(40))).toBe('🦊'.repeat(24));
  });
});

describe('with a server', () => {
  let server: RunningServer;
  let url: string;
  const conns: RoomConnection[] = [];
  const connection = (): RoomConnection => { const c = new RoomConnection(url); conns.push(c); return c; };
  beforeEach(async () => {
    vi.stubGlobal('WebSocket', NodeWebSocket);
    sessionStorage.clear(); localStorage.clear();
    history.replaceState(null, '', '/');
    server = await startServer({ root, data, host: '127.0.0.1' });
    url = `http://127.0.0.1:${server.port}`;
  });
  afterEach(async () => { for (const c of conns.splice(0)) c.disconnect(); await server.close(); vi.unstubAllGlobals(); });

  it('probes without throwing', async () => {
    expect(await probeServer(url)).toMatchObject({ ok: true, streetview: false });
    expect(await probeServer(url.replace('http', 'ws') + '/ws')).not.toBeNull();
    for (const bad of ['http://127.0.0.1:1', 'nonsense', '', `${url}/nothing`]) expect(await probeServer(bad)).toBeNull();
    const at = Date.now();
    vi.stubGlobal('fetch', (_: string, i: RequestInit) => new Promise((_ok, no) => i.signal!.addEventListener('abort', () => no(new Error('aborted')))));
    expect(await probeServer(url, 100)).toBeNull();
    expect(Date.now() - at).toBeLessThan(1000);
  });

  it('takes only something that looks like a Maps key', async () => {
    expect(await fetchMapsKey(url)).toBeNull(); // this server has none
    expect(await fetchMapsKey('javascript:1')).toBeNull();
    expect(await fetchMapsKey('http://127.0.0.1:1')).toBeNull();
    const reply = (body: unknown, status = 200) => vi.stubGlobal('fetch', async () => Response.json(body, { status }));
    const key = 'AIza_test-key-0123456789';
    reply({ key });
    expect(await fetchMapsKey(url)).toBe(key);
    for (const bad of [null, {}, { key: 5 }, { key: 'short' }, { key: `${key}&callback=alert` }, { key: `${key}\n` }, { key: 'x'.repeat(101) }]) { reply(bad); expect(await fetchMapsKey(url)).toBeNull(); }
    reply({ key }, 429);
    expect(await fetchMapsKey(url)).toBeNull();
    vi.stubGlobal('fetch', (_: string, i: RequestInit) => new Promise((_ok, no) => i.signal!.addEventListener('abort', () => no(new Error('aborted')))));
    expect(await fetchMapsKey(url, 50)).toBeNull();
  });

  it('remembers a linked server only once the player has joined there, and keeps naming it', async () => {
    // Development also looks on port 8787; a server that happens to run there must not decide this test.
    const real = fetch;
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => (String(u).includes(':8787') ? Promise.reject(new Error('none')) : real(u, i)));
    history.replaceState(null, '', '/?server=http://127.0.0.1:1&room=abcd');
    expect(await findServer()).toBeNull();
    expect(linkedRoom()).toBe('ABCD');
    history.replaceState(null, '', `/?server=${encodeURIComponent(url)}`);
    expect(await findServer()).toMatchObject({ url, source: 'link', foreign: true });
    await expect(connection().connect({ name: 'A', room: 'ZZZZ' })).rejects.toThrow();
    expect(localStorage.length).toBe(0);
    await connection().connect({ name: 'A' });
    history.replaceState(null, '', '/');
    expect(await findServer()).toMatchObject({ url, source: 'saved', foreign: true });
    expect(new URL(inviteLink(url, 'ABCD')).search).toBe(`?server=${encodeURIComponent(url)}&room=ABCD`);
    localStorage.clear();
    await connection().connect({ name: 'A' }); // no link, nothing to remember
    expect(localStorage.length).toBe(0);
    expect(await tryServer('http://127.0.0.1:1')).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(await tryServer(url)).toMatchObject({ source: 'saved', foreign: true });
  });

  it('delivers what the host did while offline', async () => {
    const c = connection();
    await c.connect({ name: 'Anna' });
    const cut = async (dying?: () => void) => {
      const ws = (c as unknown as { ws: NodeWebSocket }).ws;
      dying?.();
      ws.terminate();
      await until(() => c.state === 'reconnecting');
    };
    await cut();
    c.setConfig(cfg({ rounds: 41 }));
    await new Promise((r) => setTimeout(r, 200)); // the debounce ends while still offline
    await until(() => c.room!.config.rounds === 41);
    await cut();
    c.setConfig(cfg({ rounds: 42 }));
    c.start();
    await until(() => c.client.getView()?.phase === 'question');
    expect(c.client.getView()!.totalRounds).toBe(42);
    await cut();
    c.client.finish();
    await until(() => c.client.getView()?.phase === 'finished');
    await cut();
    c.toLobby();
    await until(() => c.state === 'online' && c.client.getView() === null);
  });

  it('says so when somebody else has become host in the meantime', async () => {
    const own = await startServer({ root, data, host: '127.0.0.1', limits: { hostGraceMs: 0 } });
    const [a, b] = [0, 1].map(() => new RoomConnection(`http://127.0.0.1:${own.port}`)) as [RoomConnection, RoomConnection];
    try {
      const { code } = await a.connect({ name: 'Anna' });
      sessionStorage.clear();
      await b.connect({ name: 'Ben', room: code });
      const errors: string[] = [];
      a.on('error', (e) => errors.push(e.code));
      (a as unknown as { ws: NodeWebSocket }).ws.terminate();
      await until(() => a.state === 'reconnecting');
      a.setConfig(cfg({ rounds: 42 }));
      a.start();
      await until(() => a.state === 'online');
      expect(errors).toEqual(['not-host']);
      expect(b.isHost).toBe(true);
      expect(b.room).toMatchObject({ inGame: false, config: { rounds: 10 } });
    } finally { a.disconnect(); b.disconnect(); await own.close(); }
  });

  it('plays, reconnects by itself, and delivers an answer given while offline', async () => {
    const a = connection();
    const states: string[] = [];
    a.on('state', (s) => states.push(s));
    const room = await a.connect({ name: 'Anna' });
    expect(a.isHost).toBe(true);
    expect(resumable(url)).toEqual({ room: room.code, name: 'Anna' });
    sessionStorage.clear(); // the second player is another browser
    const b = connection();
    await b.connect({ name: 'Ben', room: room.code.toLowerCase() });
    expect(b.isHost).toBe(false);
    a.setConfig(cfg({ rounds: 5 }));
    a.setConfig(cfg({ rounds: 3 }));
    a.start();
    await until(() => b.client.getView()?.phase === 'question');
    expect(b.client.getView()!.totalRounds).toBe(3);
    expect(b.client.getView()).toBe(b.client.getView());

    const socket = (b as unknown as { ws: NodeWebSocket }).ws;
    socket.terminate();
    await until(() => b.state === 'reconnecting');
    b.client.submit({ type: 'text', text: 'offline' });
    await until(() => b.state === 'online');
    await until(() => a.client.getView()!.players[1]!.answered);
    a.client.submit({ type: 'skip' });
    await until(() => b.client.getView()?.phase === 'reveal');
    expect(b.client.getView()!.reveal!.results[b.meId]!.answer).toEqual({ type: 'text', text: 'offline' });
    a.client.next(); b.client.next();
    await until(() => b.client.getView()?.round === 2);

    const errors: string[] = [];
    b.on('error', (e) => errors.push(e.code));
    b.start();
    await until(() => errors.includes('not-host'));
    a.finish();
    await until(() => b.client.getView()?.phase === 'finished');
    a.toLobby();
    await until(() => b.client.getView() === null && b.room!.inGame === false);
    a.leave();
    await until(() => b.isHost);
    expect(a.closedReason).toBe('left');
    expect(states).toEqual(['connecting', 'online', 'closed']);
  });

  it('gets its seat back after a reload', async () => {
    const a = connection();
    const { code } = await a.connect({ name: 'Anna' });
    const me = a.meId;
    a.disconnect();
    const again = connection();
    await again.connect(resumable(url)!);
    expect([again.meId, again.code]).toEqual([me, code]);
    const other = connection();
    await other.connect({ name: 'x', room: code });
    await until(() => again.closedReason === 'replaced');
  });

  it('explains why it could not connect', async () => {
    await expect(connection().connect({ name: 'A', room: 'ZZZZ' })).rejects.toMatchObject({ reason: 'no-room' });
    await expect(new RoomConnection('http://127.0.0.1:1').connect({ name: 'A' })).rejects.toBeInstanceOf(ConnectError);
    await expect(new RoomConnection('javascript:1').connect({ name: 'A' })).rejects.toMatchObject({ reason: 'unreachable' });
  });
});

describe('local play', () => {
  const games: LocalGameClient[] = [];
  const game = (c: GameConfig, names: string[]): LocalGameClient => { const g = createLocalGame(c, names, data); games.push(g); return g; };
  afterEach(() => { for (const g of games.splice(0)) g.dispose(); });
  const phase = (g: LocalGameClient, p: SessionView['phase']) => until(() => g.getView()?.phase === p);

  it('is one player for one person or a team', async () => {
    const g = game(cfg({ mode: 'casual' }), ['Anna', 'Ben']);
    expect(g.hotseat).toBe(false);
    await phase(g, 'question');
    expect(g.turn).toBeNull();
    expect(g.getView()!.players.map((p) => p.name)).toEqual(['Anna & Ben']);
    expect(g.getView()).toBe(g.getView());
    g.submit({ type: 'skip' });
    await phase(g, 'reveal');
    g.next();
    await until(() => g.getView()!.phase === 'question' && g.getView()!.round === 2);
    g.finish();
    await phase(g, 'finished');
  });

  it('passes the device around in versus, hiding question and answers', async () => {
    const g = game(cfg(), ['Anna', 'Ben']);
    await phase(g, 'question');
    expect(g.turn).toEqual({ playerId: 'p1', name: 'Anna', index: 0, count: 2, waiting: true });
    expect(g.getView()!.question).toBeUndefined();
    g.submit({ type: 'text', text: 'too early' });
    g.beginTurn();
    const q = g.getView()!.question!;
    expect(q.game).toBe('territory-name');
    const name = (await data.world()).countries.find((c) => q.game === 'territory-name' && c.id === q.territoryId)!.name;
    g.submit({ type: 'text', text: name });
    g.submit({ type: 'skip' }); // a double click must not answer for Ben
    await until(() => g.meId === 'p2' && g.getView()!.question === undefined);
    expect(g.turn).toMatchObject({ name: 'Ben', index: 1, waiting: true });
    expect(JSON.stringify(g.getView())).not.toContain(name);
    g.beginTurn();
    expect(g.getView()!.question!.id).toBe(q.id);
    g.submit({ type: 'text', text: 'zzzz' });
    await phase(g, 'reveal');
    expect(g.turn).toBeNull();
    expect(g.getView()!.players.map((p) => p.score)).toEqual([1000, 0]);
    g.next();
    await until(() => g.getView()!.round === 2 && g.turn?.waiting === true && g.meId === 'p1');
  });

  it('keeps the turn when the game refuses an answer', async () => {
    const g = game(cfg(), ['Anna', 'Ben']);
    await phase(g, 'question');
    g.beginTurn();
    g.submit({ type: 'number', value: 3 });
    await new Promise((r) => setTimeout(r, 50));
    expect(g.turn).toMatchObject({ name: 'Anna', waiting: false });
    expect(g.getView()!.question).toBeDefined();
  });

  it('gives each player the full time and stops the clock in between', async () => {
    const g = game(cfg({ timeLimit: 3 }), ['Anna', 'Ben']);
    await phase(g, 'question');
    await new Promise((r) => setTimeout(r, 600));
    g.beginTurn();
    expect(g.getView()!.msLeft).toBeGreaterThan(2700);
    await until(() => g.meId === 'p2'); // Anna ran out of time
    expect(g.getView()!.phase).toBe('question');
    await new Promise((r) => setTimeout(r, 600));
    g.beginTurn();
    expect(g.getView()!.msLeft).toBeGreaterThan(2700);
    g.submit({ type: 'skip' });
    await phase(g, 'reveal');
  });
});
