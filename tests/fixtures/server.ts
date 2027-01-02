/** A server with real sockets for tests/server*.test.ts. Everything opened here is closed after each test. */
import { resolve } from 'node:path';
import { afterEach, beforeAll } from 'vitest';
import { WebSocket } from 'ws';
import { startServer, type RunningServer, type ServerOptions } from '../../server/app';
import { diskData } from '../../server/data';
import { DEFAULT_CONFIG } from '../../shared/config';
import { PROTOCOL_VERSION, type Answer, type ClientMsg, type GameConfig, type RoomView, type ServerMsg, type SessionView } from '../../shared/types';

const root = resolve(import.meta.dirname, '../..');
const data = diskData(root); // shared, so that the big files are read once
const names = new Map<string, string>();
export const neighbors = new Map<string, string[]>();
const open: { close(): unknown }[] = [];
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => { for (const c of (await data.world()).countries) { names.set(c.id, c.name); neighbors.set(c.id, c.neighbors); } });
afterEach(async () => { for (const x of open.splice(0).reverse()) await x.close(); });

export async function serve(opts: Partial<ServerOptions> = {}): Promise<RunningServer> {
  // A short round grace keeps the tests about dropped players quick; one test below covers the wait itself.
  const s = await startServer({ root, data, host: '127.0.0.1', ...opts, limits: { roundGraceMs: 100, ...opts.limits } });
  open.push(s);
  return s;
}

type Of<T extends ServerMsg['t']> = Extract<ServerMsg, { t: T }>;

/** A bare protocol client that remembers everything it was sent. */
export class Client {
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
  static async dial(port: number, path = '/ws', headers: Record<string, string> = {}): Promise<Client> {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
    const c = new Client(ws);
    open.push({ close: () => ws.terminate() });
    await new Promise<void>((ok, no) => { ws.once('open', ok); ws.once('error', no); });
    return c;
  }
  static async join(port: number, name: string, extra: Partial<Extract<ClientMsg, { t: 'join' }>> = {}, headers: Record<string, string> = {}): Promise<Client> {
    const c = await Client.dial(port, '/ws', headers);
    c.send({ t: 'join', v: PROTOCOL_VERSION, name, ...extra });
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

export const cfg = (o: Partial<GameConfig> = {}): GameConfig => ({ ...structuredClone(DEFAULT_CONFIG), mode: 'versus', minigames: ['territory-name'], rounds: 2, timeLimit: null, ...o });
export const right = (c: Client): Answer => {
  const q = c.view!.question!;
  if (q.game !== 'territory-name') throw new Error('unexpected game');
  return { type: 'text', text: names.get(q.territoryId)! };
};
export async function duo(port: number, config: GameConfig): Promise<[Client, Client]> {
  const a = await Client.join(port, 'Anna');
  const b = await Client.join(port, 'Ben', { room: a.room.code });
  a.send({ t: 'config', config });
  await b.until(() => b.room.config.mode === config.mode && b.room.config.rounds === config.rounds);
  return [a, b];
}

