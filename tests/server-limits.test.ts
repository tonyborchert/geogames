/** What a stranger, a flaky network or a reverse proxy may not do to a room. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { optionsFromEnv } from '../server/env';
import { clientIp, groupKey, type TrustProxy } from '../server/ip';
import { cfg, Client, duo, serve, sleep } from './fixtures/server';

const from = (n: number) => ({ 'x-forwarded-for': `10.0.0.${n}` });
const trustProxy = { header: 'x-forwarded-for' };

describe('abuse', () => {
  it('limits how often a room can start a game', async () => {
    const { port } = await serve();
    const [a, b] = await duo(port, cfg());
    for (let i = 0; i < 8; i++) { a.send({ t: 'lobby' }); a.send({ t: 'start' }); }
    await a.until(() => a.errors().filter((e) => e === 'rate').length === 4);
    expect(b.errors()).toEqual([]);
  });

  it('limits starts per address, across rooms', async () => {
    const { port } = await serve();
    const hosts = await Promise.all([1, 2, 3, 4].map(() => Client.join(port, 'x')));
    for (const c of hosts) for (let i = 0; i < 4; i++) { c.send({ t: 'start' }); c.send({ t: 'lobby' }); }
    for (const c of hosts) c.send({ t: 'ping' });
    await Promise.all(hosts.map((c) => c.until(() => c.log.at(-1)!.t === 'pong' || c.log.some((m) => m.t === 'pong'))));
    expect(hosts.flatMap((c) => c.errors())).toEqual(Array(6).fill('rate'));
  });

  it('does not let coming and going blow up a running game', async () => {
    const { port } = await serve();
    const a = await Client.join(port, 'Anna');
    a.send({ t: 'config', config: cfg() });
    a.send({ t: 'start' });
    await a.phase('question');
    let refused = 0;
    for (let i = 0; i < 45; i++) {
      const c = await Client.join(port, 'spam', { room: a.room.code });
      if (c.errors().includes('rate')) refused++;
      else { c.send({ t: 'leave' }); await c.until(() => c.closed !== null); }
    }
    expect(refused).toBeGreaterThan(3);
    await a.until(() => a.view!.players.length === 1);
    expect(a.room.players).toHaveLength(1);
  });

  it('keeps the seat of a player who just dropped, whoever else wants it', async () => {
    const { port } = await serve({ trustProxy, limits: { maxPlayers: 4, maxSeatsPerIp: 3, seatSafeMs: 700 } });
    const a = await Client.join(port, 'Anna', {}, from(1));
    const b = await Client.join(port, 'Ben', { room: a.room.code }, from(2));
    b.ws.terminate();
    const crowd = (n: number) => Client.join(port, 'x', { room: a.room.code }, from(n));
    const many = [await crowd(3), await crowd(3), await crowd(3), await crowd(3)];
    expect(many.map((c) => c.errors().join())).toEqual(['', '', 'full', 'full']);
    const back = await Client.join(port, 'Ben', { room: a.room.code, token: b.token }, from(9));
    expect(back.me).toBe(b.me);
    back.ws.terminate();
    await sleep(750); // long gone: now somebody who is here gets it
    expect((await crowd(4)).errors()).toEqual([]);
  });

  it('limits seats per address, but not in a Discord activity', async () => {
    const { port } = await serve({ limits: { maxSeatsPerIp: 2, seatSafeMs: 0 } });
    const a = await Client.join(port, 'A');
    const b = await Client.join(port, 'B', { room: a.room.code });
    expect((await Client.join(port, 'C', { room: a.room.code })).errors()).toEqual(['full']);
    b.ws.terminate();
    await sleep(50);
    expect((await Client.join(port, 'C', { room: a.room.code })).errors()).toEqual([]);
    for (let i = 0; i < 4; i++) expect((await Client.join(port, 'D', { instanceId: 'i-1' })).errors()).toEqual([]);
  });

  it('limits connections per address', async () => {
    const { port } = await serve({ trustProxy, maxSocketsPerIp: 2 });
    const first = await Client.dial(port, '/ws', from(1));
    await Client.dial(port, '/ws', from(1));
    await expect(Client.dial(port, '/ws', from(1))).rejects.toThrow('429');
    await Client.dial(port, '/ws', from(2));
    first.ws.close();
    await first.until(() => first.closed !== null);
    await sleep(30);
    await Client.dial(port, '/ws', from(1));
  });
});

describe('when everybody drops and only one returns', () => {
  it('does not wait for the others in a question', async () => {
    const { port } = await serve({ limits: { roundGraceMs: 300 } });
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await b.phase('question');
    b.ws.terminate(); await sleep(50); a.ws.terminate(); await sleep(50);
    const b2 = await Client.join(port, 'Ben', { room: a.room.code, token: b.token });
    await b2.phase('question');
    b2.answer({ type: 'skip' });
    await b2.phase('reveal', 1);
  });

  it('does not wait for the others after a reveal', async () => {
    const { port } = await serve({ limits: { roundGraceMs: 300, autoNextMs: 60_000 } });
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await Promise.all([a.phase('question'), b.phase('question')]);
    a.answer({ type: 'skip' }); b.answer({ type: 'skip' });
    await b.phase('reveal');
    b.ws.terminate(); await sleep(50); a.ws.terminate(); await sleep(50);
    const b2 = await Client.join(port, 'Ben', { room: a.room.code, token: b.token });
    b2.send({ t: 'next' });
    await b2.phase('question', 2);
  });

  it('moves on by itself even if the grace period is longer', async () => {
    const { port } = await serve({ limits: { roundGraceMs: 60_000, autoNextMs: 300 } });
    const [a, b] = await duo(port, cfg());
    a.send({ t: 'start' });
    await Promise.all([a.phase('question'), b.phase('question')]);
    a.answer({ type: 'skip' }); b.answer({ type: 'skip' });
    await b.phase('reveal');
    a.ws.terminate();
    await b.phase('question', 2);
  });

  it('keeps the seats of the others from the moment somebody is back', async () => {
    const { port } = await serve({ limits: { playerGraceMs: 600 } });
    const a = await Client.join(port, 'Anna');
    const b = await Client.join(port, 'Ben', { room: a.room.code });
    a.ws.terminate(); b.ws.terminate();
    await sleep(800);
    const b2 = await Client.join(port, 'Ben', { room: a.room.code, token: b.token });
    await sleep(300);
    expect(b2.room.players).toHaveLength(2);
    await b2.until(() => b2.room.players.length === 1);
  });
});

describe('whose address it is', () => {
  const ip = (remoteAddress: string, headers: Record<string, string>, trust?: TrustProxy) => clientIp({ socket: { remoteAddress }, headers } as unknown as IncomingMessage, trust);
  it('believes a header only when told to', () => {
    const cf = { 'cf-connecting-ip': '9.9.9.9' };
    expect(ip('127.0.0.1', cf)).toBe('127.0.0.1');
    const host = { header: 'cf-connecting-ip', loopbackOnly: true };
    expect(ip('127.0.0.1', cf, host)).toBe('9.9.9.9');
    expect(ip('::1', cf, host)).toBe('9.9.9.9');
    expect(ip('192.168.1.7', cf, host)).toBe('192.168.1.7');
    expect(ip('172.17.0.2', { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, trustProxy)).toBe('2.2.2.2');
    expect(ip('172.17.0.2', { 'x-forwarded-for': 'nonsense' }, trustProxy)).toBe('172.17.0.2');
    expect(ip('172.17.0.2', {}, trustProxy)).toBe('172.17.0.2');
  });
  it('counts one IPv6 network as one address', () => {
    expect(groupKey('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(groupKey('2001:DB8:0:7::1')).toBe(groupKey('2001:0db8:0:7:ffff:1:2:3'));
    expect(groupKey('2001:db8:0:8::1')).not.toBe(groupKey('2001:db8:0:7::1'));
  });
  it('gives nobody a fresh budget for an invented header', async () => {
    const { port } = await serve();
    const errors: string[] = [];
    for (let i = 0; i < 45; i++) errors.push(...(await Client.join(port, 'x', { room: 'ZZZZ' }, { 'cf-connecting-ip': `10.1.1.${i}` })).errors());
    expect(errors).toContain('rate');
  });
});

it('reads .env.local over .env, and the real environment over both', () => {
  const dir = mkdtempSync(join(tmpdir(), 'geogames-env-'));
  const saved = { ...process.env };
  try {
    for (const k of ['PORT', 'HOST', 'SITE_URL', 'TRUST_PROXY', 'GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_BROWSER_KEY']) delete process.env[k];
    process.env.GOOGLE_MAPS_API_KEY = ''; // set but empty switches it off
    writeFileSync(join(dir, '.env'), 'PORT=1111\nHOST=1.1.1.1\nSITE_URL=https://a.example/\nGOOGLE_MAPS_API_KEY=k\nGOOGLE_MAPS_BROWSER_KEY=b\n');
    writeFileSync(join(dir, '.env.local'), 'PORT=2222\nTRUST_PROXY=X-Forwarded-For\n');
    expect(optionsFromEnv(dir)).toMatchObject({ port: 2222, host: '1.1.1.1', trustProxy: { header: 'x-forwarded-for' }, googleMapsKey: undefined, googleMapsBrowserKey: 'b' });
    expect(process.env.SITE_URL).toBe('https://a.example/');
  } finally {
    process.env = saved;
    rmSync(dir, { recursive: true });
  }
});
