/**
 * Online play.
 *
 *   const conn = new RoomConnection(url);                       // url from findServer()
 *   await conn.connect({ name, room: 'ABCD' });                 // no room → creates one; rejects with a ConnectError
 *   conn.subscribe(render); conn.room; conn.state; conn.isHost
 *   conn.client                                                 // GameClient; its view is null while in the lobby
 *
 * A dropped connection resumes by itself (state 'reconnecting'), also after a page reload: see resumable().
 * Settings, answers and the last of start/finish/toLobby given in the meantime are delivered then.
 * state 'closed' is final; `closedReason` says why. Make a new RoomConnection after that.
 */
import { PROTOCOL_VERSION, type Answer, type ClientMsg, type GameClient, type GameConfig, type RoomView, type ServerMsg, type SessionView } from '@shared/types';
import { normalizeServerUrl, rememberJoined, socketUrl } from './serverUrl';
import { session } from './store';

export { probeServer } from './serverUrl';

export type ConnectionState = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'closed';
export type ServerErrorCode = Extract<ServerMsg, { t: 'error' }>['code'];
/** 'unreachable': the server could not be reached (any more). 'replaced': the same player opened another tab. 'idle': the room was closed. */
export type ClosedReason = ServerErrorCode | 'unreachable' | 'replaced' | 'idle' | 'left';

export interface ConnectOptions { name: string; room?: string; instanceId?: string; avatar?: string }

export interface RoomEvents {
  state: ConnectionState;
  room: RoomView;
  view: SessionView | null;
  /** The server refused something, e.g. 'not-host'. The connection goes on. */
  error: { code: ServerErrorCode; message: string };
  closed: ClosedReason;
}

export class ConnectError extends Error {
  constructor(readonly reason: ClosedReason, message: string) { super(message); this.name = 'ConnectError'; }
}

export interface OnlineGameClient extends GameClient {
  /** performance.now() when the current view arrived; count msLeft and energy down from here. */
  readonly viewTime: number;
}

const PING_MS = 15_000;
const SILENCE_MS = 40_000;
const CONNECT_MS = 10_000;
const MAX_TRIES = 12;
const FATAL: ServerErrorCode[] = ['version', 'no-room', 'full'];
const CLOSE_REASONS: Record<number, ClosedReason> = { 4000: 'left', 4001: 'replaced', 4002: 'idle', 4008: 'rate' };

const savedKey = (url: string): string => `geogames.seat.${url}`;
interface Seat { room: string; token: string; name: string }
function readSeat(url: string): Seat | null {
  try {
    const x = JSON.parse(session.get(savedKey(url)) ?? 'null') as Partial<Seat> | null;
    return typeof x?.room === 'string' && typeof x.token === 'string' && typeof x.name === 'string' ? (x as Seat) : null;
  } catch { return null; }
}
/** The seat this tab had before a reload: pass room and name to connect() to get it back. */
export function resumable(url: string): { room: string; name: string } | null {
  const s = readSeat(url);
  return s && { room: s.room, name: s.name };
}

export class RoomConnection {
  state: ConnectionState = 'idle';
  room: RoomView | null = null;
  meId = '';
  closedReason: ClosedReason | null = null;
  readonly client: OnlineGameClient;
  readonly url: string;

  private ws: WebSocket | null = null;
  private opts: ConnectOptions | null = null;
  private token: string | undefined;
  private view: SessionView | null = null;
  private viewTime = 0;
  private listeners = new Set<() => void>();
  private handlers: { [K in keyof RoomEvents]?: Set<(e: RoomEvents[K]) => void> } = {};
  private waiting: { ok(r: RoomView): void; fail(e: ConnectError): void } | null = null;
  private tries = 0;
  private lastHeard = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private guard: ReturnType<typeof setTimeout> | undefined;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private pendingConfig: GameConfig | null = null;
  private configTimer: ReturnType<typeof setTimeout> | undefined;
  /** Sent, but the server has not reacted yet: goes out again if the connection breaks now. */
  private sentConfig: GameConfig | null = null;
  private pendingCommand: 'start' | 'finish' | 'lobby' | null = null;
  /** Kept until the server shows it arrived, so an answer given while offline is not lost. */
  private pendingAnswer: { questionId: string; answer: Answer } | null = null;

  constructor(url: string) {
    this.url = normalizeServerUrl(url) ?? '';
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const conn = this;
    this.client = {
      get meId() { return conn.meId; },
      get viewTime() { return conn.viewTime; },
      getView: () => this.view,
      subscribe: (cb) => this.subscribe(cb),
      submit: (answer) => {
        const q = this.view?.phase === 'question' ? this.view.question : undefined;
        if (!q || this.answered()) return;
        this.pendingAnswer = { questionId: q.id, answer };
        this.send({ t: 'answer', ...this.pendingAnswer });
      },
      progress: (answer) => {
        const q = this.view?.phase === 'question' ? this.view.question : undefined;
        if (q && !this.answered()) this.send({ t: 'progress', questionId: q.id, answer });
      },
      next: () => this.send({ t: 'next' }),
      finish: () => this.finish(),
      skipWaiting: () => this.send({ t: 'skip-waiting' }),
      dispose: () => this.leave(),
    };
  }

  get isHost(): boolean { return this.room !== null && this.room.hostId === this.meId; }
  get code(): string | null { return this.room?.code ?? null; }

  /** Called after any change of state, room or view. For useSyncExternalStore, use `getSnapshot`. */
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  };
  private version = 0;
  /** Changes whenever something else here did. */
  getSnapshot = (): number => this.version;

  on<K extends keyof RoomEvents>(event: K, cb: (e: RoomEvents[K]) => void): () => void {
    const set: Set<(e: RoomEvents[K]) => void> = ((this.handlers[event] as Set<(e: RoomEvents[K]) => void> | undefined) ??= new Set() as never);
    set.add(cb);
    return () => { set.delete(cb); };
  }

  /** Joins or creates a room. Rejects with a ConnectError; the first attempt is not repeated. */
  connect(opts: ConnectOptions): Promise<RoomView> {
    if (this.state !== 'idle') return Promise.reject(new Error('A RoomConnection connects once.'));
    if (!this.url) { this.end('unreachable'); return Promise.reject(new ConnectError('unreachable', 'This is not a server address.')); }
    this.opts = { ...opts, room: opts.room?.trim().toUpperCase() };
    const seat = readSeat(this.url);
    if (seat && (seat.room === this.opts.room || opts.instanceId)) this.token = seat.token;
    this.setState('connecting');
    window.addEventListener('online', this.hurry);
    document.addEventListener('visibilitychange', this.hurry);
    return new Promise((ok, fail) => {
      this.waiting = { ok, fail };
      this.open();
    });
  }

  /** Host. Several quick changes are sent as one. */
  setConfig(config: GameConfig): void {
    this.pendingConfig = config;
    clearTimeout(this.configTimer);
    this.configTimer = setTimeout(() => this.flushConfig(), 150);
  }
  /** Host. Also works from the results screen, as a rematch. */
  start(): void { this.command('start'); }
  /** Host. Ends the running game and shows the results. */
  finish(): void { this.command('finish'); }
  /** Host. Takes everybody back to the lobby. */
  toLobby(): void { this.command('lobby'); }
  /** Gives up the seat and closes. */
  leave(): void {
    if (this.state === 'closed') return;
    this.send({ t: 'leave' });
    session.set(savedKey(this.url), null);
    this.end('left');
  }
  /** Closes but keeps the seat, so that the same tab can come back. */
  disconnect(): void { this.end('left'); }

  private flushConfig(): void {
    if (!this.pendingConfig || !this.canSend()) return;
    clearTimeout(this.configTimer);
    this.send({ t: 'config', config: this.pendingConfig });
    this.sentConfig = this.pendingConfig;
    this.pendingConfig = null;
  }

  private command(t: 'start' | 'finish' | 'lobby'): void {
    if (this.state === 'closed') return;
    if (!this.canSend()) { this.pendingCommand = t; return; }
    this.flushConfig();
    this.send({ t });
  }

  /** What the host did while the connection was gone. */
  private deliverPending(): void {
    const command = this.pendingCommand;
    this.pendingCommand = null;
    if (this.isHost) {
      this.flushConfig();
      if (command) this.command(command);
    } else if (command || this.pendingConfig) {
      this.pendingConfig = null;
      this.emit('error', { code: 'not-host', message: 'You were away for too long, so somebody else is the host now.' });
    }
  }

  private canSend(): boolean { return this.ws?.readyState === WebSocket.OPEN && this.state === 'online'; }

  private answered(): boolean { return this.view?.players.find((p) => p.id === this.meId)?.answered ?? false; }

  private send(msg: ClientMsg): void {
    if (msg.t === 'join' ? this.ws?.readyState === WebSocket.OPEN : this.canSend()) this.ws!.send(JSON.stringify(msg));
  }

  private open(): void {
    let ws: WebSocket;
    // Throws for a blocked address, e.g. ws:// from an https page.
    try { ws = new WebSocket(socketUrl(this.url)); } catch { return this.lost(); }
    this.ws = ws;
    this.lastHeard = performance.now();
    this.guard = setTimeout(() => this.drop(ws), CONNECT_MS);
    ws.onopen = () => {
      const { name, room, instanceId, avatar } = this.opts!;
      this.send({
        t: 'join', v: PROTOCOL_VERSION, name,
        ...(instanceId ? { instanceId } : room ? { room } : {}),
        ...(this.token ? { token: this.token } : {}), ...(avatar ? { avatar } : {}),
      });
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.lastHeard = performance.now();
      try { this.receive(JSON.parse(String(e.data)) as ServerMsg); } catch (err) { console.error('Bad message from the server', err); }
    };
    ws.onerror = () => {}; // a close event always follows
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      const reason = CLOSE_REASONS[e.code];
      if (reason) this.end(reason); else this.lost();
    };
  }

  /** Abandons a socket without waiting for its close handshake, which a dead network never finishes. */
  private drop(ws: WebSocket): void {
    if (ws !== this.ws) return;
    this.lost();
    ws.close();
  }

  private receive(msg: ServerMsg): void {
    switch (msg.t) {
      case 'joined':
        clearTimeout(this.guard);
        this.tries = 0;
        this.meId = msg.meId;
        this.token = msg.token;
        this.room = msg.room;
        this.opts!.room = msg.room.code;
        session.set(savedKey(this.url), JSON.stringify({ room: msg.room.code, token: msg.token, name: this.opts!.name } satisfies Seat));
        clearInterval(this.pinger);
        this.pinger = setInterval(() => {
          if (this.ws && performance.now() - this.lastHeard > SILENCE_MS) this.drop(this.ws);
          else this.send({ t: 'ping' });
        }, PING_MS);
        this.setState('online');
        this.emit('room', msg.room);
        if (this.waiting) rememberJoined(this.url);
        this.waiting?.ok(msg.room);
        this.waiting = null;
        this.deliverPending();
        return;
      case 'room':
        this.sentConfig = null;
        this.room = msg.room;
        this.emit('room', msg.room);
        return this.changed();
      case 'view': {
        this.view = msg.view;
        this.viewTime = performance.now();
        const p = this.pendingAnswer;
        if (p) {
          if (msg.view?.phase !== 'question' || msg.view.question?.id !== p.questionId || this.answered()) this.pendingAnswer = null;
          else if (this.resend) this.send({ t: 'answer', ...p });
        }
        this.resend = false;
        this.emit('view', msg.view);
        return this.changed();
      }
      case 'error':
        if (this.state !== 'online' && (FATAL.includes(msg.code) || this.waiting)) return this.end(msg.code, msg.message);
        this.sentConfig = null;
        this.emit('error', { code: msg.code, message: msg.message });
        return;
      case 'pong': return;
    }
  }
  private resend = false;

  private lost(): void {
    this.stopSocket();
    if (this.state === 'closed') return;
    if (this.waiting || ++this.tries > MAX_TRIES) return this.end('unreachable', 'The server does not answer.');
    this.resend = true;
    this.pendingConfig ??= this.sentConfig;
    this.sentConfig = null;
    this.setState('reconnecting');
    const wait = Math.min(10_000, 400 * 2 ** (this.tries - 1)) * (0.7 + Math.random() * 0.6);
    this.retry = setTimeout(() => this.open(), wait);
  }

  /** Back online or back in the foreground: do not sit out the wait. */
  private hurry = (): void => {
    if (document.visibilityState === 'hidden') return;
    if (this.state === 'reconnecting' && !this.ws) { clearTimeout(this.retry); this.open(); }
    else if (this.state === 'online') this.send({ t: 'ping' });
  };

  private stopSocket(): void {
    clearTimeout(this.guard);
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    this.ws = null;
  }

  private end(reason: ClosedReason, message = reason as string): void {
    if (this.state === 'closed') return;
    const ws = this.ws;
    this.stopSocket();
    ws?.close();
    clearTimeout(this.configTimer);
    window.removeEventListener('online', this.hurry);
    document.removeEventListener('visibilitychange', this.hurry);
    if (reason === 'no-room' || reason === 'idle') session.set(savedKey(this.url), null);
    this.closedReason = reason;
    this.setState('closed');
    this.waiting?.fail(new ConnectError(reason, message));
    this.waiting = null;
    this.emit('closed', reason);
  }

  private setState(s: ConnectionState): void {
    this.state = s;
    this.emit('state', s);
    this.changed();
  }
  private emit<K extends keyof RoomEvents>(event: K, e: RoomEvents[K]): void {
    for (const cb of [...((this.handlers[event] as Set<(e: RoomEvents[K]) => void> | undefined) ?? [])]) cb(e);
  }
  private changed(): void {
    this.version++;
    for (const cb of [...this.listeners]) cb();
  }
}
