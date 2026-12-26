import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { GameData } from '../shared/data';
import { PROTOCOL_VERSION, type HealthResponse } from '../shared/types';
import { diskData } from './data';
import { exchangeCode, type DiscordCredentials } from './discord';
import { clientIp, type TrustProxy } from './ip';
import { Bucket, IpLimits, MAX_MESSAGE_BYTES, parseMessage } from './protocol';
import { CLOSE, DEFAULT_LIMITS, Rooms, sendError, type Conn, type Limits } from './rooms';
import { StaticSite } from './static';
import { googlePanos } from './streetview';

export interface ServerOptions {
  /** Project root: holds dist/ and public/data. */
  root: string;
  port?: number;
  host?: string;
  /** Defaults to <root>/dist. */
  dist?: string;
  data?: GameData;
  /** Looks up Street View places. */
  googleMapsKey?: string;
  /** Handed to players' browsers by GET /api/maps, so it is public while the server runs. Defaults to googleMapsKey. */
  googleMapsBrowserKey?: string;
  discord?: DiscordCredentials;
  limits?: Partial<Limits>;
  heartbeatMs?: number;
  maxSockets?: number;
  maxSocketsPerIp?: number;
  /** Unset: every request counts for the address it comes from. */
  trustProxy?: TrustProxy;
  fetch?: typeof fetch;
}
export interface RunningServer {
  port: number;
  /** Tries one lookup. False without keys or when Google refuses; /health says the same afterwards. */
  checkStreetView(): Promise<boolean>;
  close(): Promise<void>;
}

const TICK_MS = 200;
const JOIN_WITHIN_MS = 15_000;
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };

/** Discord's proxy can keep its old /.proxy prefix, and the GitHub Pages setup maps the server at /backend. */
const strip = (path: string): string => path.replace(/^\/\.proxy(?=\/|$)/, '').replace(/^\/backend(?=\/|$)/, '') || '/';

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  const doFetch = opts.fetch ?? fetch;
  const site = new StaticSite(opts.dist ?? join(opts.root, 'dist'));
  const panos = opts.googleMapsKey ? googlePanos(opts.googleMapsKey, doFetch) : null;
  // Clients accept nothing else, so a mangled key counts as none.
  const browserKey = [opts.googleMapsBrowserKey ?? opts.googleMapsKey ?? ''].find((k) => /^[\w-]{20,100}$/.test(k)) ?? null;
  const streetview = (): boolean => browserKey !== null && (panos?.ok ?? false);
  const perIp = new IpLimits();
  const rooms = new Rooms(
    { data: opts.data ?? diskData(opts.root), resolvePano: panos && browserKey ? (near) => panos.resolve(near) : undefined },
    perIp,
    { ...DEFAULT_LIMITS, ...opts.limits },
  );

  const reply = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(JSON.stringify(body));
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = strip((req.url ?? '/').split('?')[0]!);
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS).end(); return; }
    if (path === '/health' && read) {
      return reply(res, 200, { ok: true, app: 'geogames', v: PROTOCOL_VERSION, streetview: streetview() } satisfies HealthResponse);
    }
    if (path === '/api/maps' && read) {
      return perIp.take('maps', clientIp(req, opts.trustProxy)) ? reply(res, 200, { key: browserKey }) : reply(res, 429, { error: 'rate' });
    }
    if (path === '/api/discord/token') {
      if (read) return reply(res, 200, { enabled: !!opts.discord, clientId: opts.discord?.clientId ?? null });
      if (req.method !== 'POST') return reply(res, 405, { error: 'method' });
      if (!opts.discord) return reply(res, 501, { error: 'Discord login is not set up on this server.' });
      if (!perIp.take('login', clientIp(req, opts.trustProxy))) return reply(res, 429, { error: 'rate' });
      const code = await readCode(req);
      if (!code) return reply(res, 400, { error: 'code' });
      const token = await exchangeCode(opts.discord, code, doFetch);
      return token ? reply(res, 200, { access_token: token }) : reply(res, 502, { error: 'Discord did not accept the login.' });
    }
    if (path.startsWith('/api/')) return reply(res, 404, { error: 'not found' });
    if (!read) return reply(res, 405, { error: 'method' });
    // A site served from here learns the client id from the environment, so nobody has to edit a file and rebuild.
    if (path === '/server.json' && opts.discord) return reply(res, 200, { server: null, discordClientId: opts.discord.clientId });
    if (await site.serve(req, res, path)) return;
    const root = path === '/';
    res.writeHead(root ? 200 : 404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' })
      .end(root ? 'The GeoGames server is running. Run "npm run build" to serve the game from here as well.' : 'Not found');
  }

  const http = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      console.error('Request failed:', e);
      if (res.headersSent) res.destroy(); else reply(res, 500, { error: 'server' });
    });
  });
  http.requestTimeout = 20_000;

  // Compression off: messages are small, and per-socket zlib contexts are not.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const socketsOf = new Map<string, number>();
  http.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const path = strip((req.url ?? '').split('?')[0]!);
    const ip = clientIp(req, opts.trustProxy);
    const refusal = path !== '/ws' ? '404 Not Found'
      : wss.clients.size >= (opts.maxSockets ?? 2000) ? '503 Service Unavailable'
      : (socketsOf.get(ip) ?? 0) >= (opts.maxSocketsPerIp ?? 100) ? '429 Too Many Requests' : null;
    if (refusal) {
      socket.end(`HTTP/1.1 ${refusal}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => accept(ws, ip));
  });

  const alive = new WeakSet<WebSocket>();
  function accept(ws: WebSocket, ip: string): void {
    alive.add(ws);
    socketsOf.set(ip, (socketsOf.get(ip) ?? 0) + 1);
    const conn: Conn = {
      ip,
      send(raw) {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > 1_000_000) ws.terminate(); // stopped reading
        else ws.send(raw);
      },
      close: (code, reason) => ws.close(code, reason),
    };
    const bucket = new Bucket(30, 10);
    let strikes = 0;
    const kick = (): void => { strikes = -Infinity; ws.close(CLOSE.abuse, 'Too many bad messages'); };
    const joinTimer = setTimeout(() => { if (!conn.seat) ws.close(CLOSE.idle, 'No room joined'); }, JOIN_WITHIN_MS);

    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, binary) => {
      if (ws.readyState !== ws.OPEN) return;
      if (!bucket.take()) {
        if (strikes++ % 20 === 0) sendError(conn, 'rate', 'Slow down.');
        if (strikes > 100) kick();
        return;
      }
      const msg = binary ? null : parseMessage(data.toString());
      if (!msg) {
        sendError(conn, 'bad-message', 'The server did not understand that.');
        if ((strikes += 5) > 100) kick();
        return;
      }
      try {
        if (msg.t !== 'join') rooms.message(conn, msg);
        else if (conn.seat) sendError(conn, 'bad-message', 'Already in a room.');
        else rooms.join(conn, msg);
      } catch (e) {
        console.error('Message failed:', e);
        sendError(conn, 'bad-message', 'Something went wrong on the server.');
      }
    });
    ws.on('close', () => {
      clearTimeout(joinTimer);
      const left = socketsOf.get(ip)! - 1;
      if (left) socketsOf.set(ip, left); else socketsOf.delete(ip);
      rooms.disconnect(conn);
    });
    ws.on('error', () => {}); // ws closes the socket itself, with the right code (1009 when too big)
  }

  const ticker = setInterval(() => rooms.tick(), TICK_MS);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { ws.terminate(); continue; }
      alive.delete(ws);
      ws.ping();
    }
    perIp.sweep();
  }, opts.heartbeatMs ?? 20_000);

  await new Promise<void>((ok, fail) => {
    http.once('error', fail);
    http.listen(opts.port ?? 0, opts.host, () => { http.off('error', fail); ok(); });
  });

  return {
    port: (http.address() as AddressInfo).port,
    async checkStreetView() {
      return streetview() && (await panos!.resolve([2.2945, 48.8584])) !== null; // the Eiffel Tower always has some
    },
    async close() {
      clearInterval(ticker);
      clearInterval(heartbeat);
      rooms.close();
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((done) => { http.close(() => done()); http.closeAllConnections(); });
    },
  };
}

async function readCode(req: IncomingMessage): Promise<string | null> {
  let raw = '';
  for await (const chunk of req) if ((raw += String(chunk)).length > 4096) return null;
  try {
    const code = (JSON.parse(raw) as { code?: unknown } | null)?.code;
    return typeof code === 'string' && /^[\w.-]{1,512}$/.test(code) ? code : null;
  } catch { return null; }
}
