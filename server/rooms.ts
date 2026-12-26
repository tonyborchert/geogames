/**
 * Rooms and who is in them. The game itself is GameSession; this file decides who may do what, when a room pauses,
 * and what is sent. Everybody in a room gets the same view, and it never holds a solution or an answer before the reveal.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { DEFAULT_CONFIG, validateConfig } from '../shared/config';
import type { GameData } from '../shared/data';
import { GameSession, type SessionDeps } from '../shared/session';
import { PROTOCOL_VERSION, type GameConfig, type PlayerInfo, type RoomView, type ServerMsg, type SessionView } from '../shared/types';
import { cleanName, pickColor, uniqueName } from '../src/net/players';
import { Bucket, CODE_ALPHABET, type IpLimits, type SafeMsg } from './protocol';

export interface Limits {
  maxPlayers: number;
  maxRooms: number;
  /** A host who drops keeps the role this long. */
  hostGraceMs: number;
  /** The round waits this long for a player who drops, so that a page reload does not end it. */
  roundGraceMs: number;
  /** A player who drops keeps the seat this long while others are still here. */
  playerGraceMs: number;
  /** A dropped player's seat is not given to anybody else before this, even in a full room. */
  seatSafeMs: number;
  /** Seats one address can hold in a room. Not for Discord activities: their players may all share Discord's proxy, and the instance id is no guessable code. */
  maxSeatsPerIp: number;
  /** A room without any connection is deleted after this. */
  emptyRoomMs: number;
  /** A room where nobody has done anything is closed after this. */
  idleRoomMs: number;
  /** The next question starts by itself this long after a reveal. */
  autoNextMs: number;
  /** An untimed question stays open at least this long before those who answered may move on without the others. */
  skipWaitingMs: number;
}
export const DEFAULT_LIMITS: Limits = {
  maxPlayers: 16, maxRooms: 200, hostGraceMs: 10_000, roundGraceMs: 8_000, playerGraceMs: 120_000,
  seatSafeMs: 30_000, maxSeatsPerIp: 8,
  emptyRoomMs: 5 * 60_000, idleRoomMs: 2 * 3600_000, autoNextMs: 12_000, skipWaitingMs: 10_000,
};

/** Close codes the client understands: do not reconnect after these. */
export const CLOSE = { left: 4000, replaced: 4001, idle: 4002, abuse: 4008 } as const;

type ErrorCode = Extract<ServerMsg, { t: 'error' }>['code'];

/** One socket, as far as rooms are concerned. */
export interface Conn {
  readonly ip: string;
  send(raw: string): void;
  close(code: number, reason: string): void;
  seat?: { room: Room; member: Member };
}

interface Member { info: PlayerInfo; ip: string; token: string; conn: Conn | null; goneAt: number }

const json = (m: ServerMsg): string => JSON.stringify(m);
export const sendError = (c: Conn, code: ErrorCode, message: string): void => c.send(json({ t: 'error', code, message }));

class Room {
  members: Member[] = [];
  hostId = '';
  config: GameConfig = DEFAULT_CONFIG;
  session: GameSession | null = null;
  lastActive = Date.now();
  emptySince: number | null = null;
  private view: SessionView | null = null;
  private revealAt: { round: number; at: number } | null = null;
  private askedAt: { id: string; at: number } | null = null;
  private queued = false;
  private dead = false;
  // Game time stands still while nobody is connected, so a dropped network does not end a survival run.
  private clock = 0;
  private lastTick = performance.now();
  private nextId = 1;
  /** When somebody came back to an empty room; seats are not lost while nobody was here to play with. */
  private backAt = 0;
  /** Starting is the most expensive thing a client can ask for. */
  private readonly starts = new Bucket(4, 0.2);

  constructor(readonly code: string, readonly instanceId: string | undefined, private readonly limits: Limits, private readonly perIp: IpLimits, private readonly deps: Pick<SessionDeps, 'data' | 'resolvePano'>) {}

  now = (): number => (this.anyone() ? this.clock + (performance.now() - this.lastTick) : this.clock);
  anyone(): boolean { return this.members.some((m) => m.conn); }

  roomView(): RoomView {
    return { code: this.code, hostId: this.hostId, players: this.members.map((m) => m.info), config: this.config, inGame: this.session !== null };
  }

  add(conn: Conn, name: string, avatar?: string): Member {
    const info: PlayerInfo = {
      id: `p${this.nextId++}`,
      name: uniqueName(cleanName(name), this.members.map((m) => m.info.name)),
      color: pickColor(this.members.map((m) => m.info.color)),
      ...(avatar ? { avatar } : {}),
    };
    const member: Member = { info, ip: conn.ip, token: randomBytes(24).toString('base64url'), conn: null, goneAt: 0 };
    this.members.push(member);
    if (!this.hostId) this.hostId = info.id;
    this.attach(member, conn);
    this.session?.addPlayer(info);
    this.welcome(member);
    return member;
  }

  resume(member: Member, conn: Conn): void {
    const old = member.conn;
    if (old) { old.seat = undefined; old.close(CLOSE.replaced, 'Opened in another tab'); }
    this.attach(member, conn);
    if (this.hostGone()) this.hostId = member.info.id;
    this.session?.setConnected(member.info.id, true);
    this.welcome(member);
  }

  private attach(member: Member, conn: Conn): void {
    if (!this.anyone()) { this.lastTick = performance.now(); this.backAt = Date.now(); }
    member.conn = conn;
    member.ip = conn.ip;
    conn.seat = { room: this, member };
    this.emptySince = null;
    this.lastActive = Date.now();
  }

  private welcome(member: Member): void {
    member.conn?.send(json({ t: 'joined', meId: member.info.id, token: member.token, room: this.roomView() }));
    member.conn?.send(json({ t: 'view', view: this.fresh() }));
    this.broadcast({ t: 'room', room: this.roomView() }, member);
  }

  /** The socket is gone; the seat stays for a while. */
  drop(member: Member): void {
    const at = this.now();
    member.conn = null;
    member.goneAt = Date.now();
    if (!this.anyone()) { this.clock = at; this.emptySince = Date.now(); }
    // The session hears of it in tick(), after a grace period and only while somebody else is here:
    // with nobody left the round must stay open, or it would count as answered by all.
  }

  remove(member: Member): void {
    if (member.conn) { member.conn.seat = undefined; this.drop(member); }
    this.members = this.members.filter((m) => m !== member);
    this.session?.removePlayer(member.info.id);
    if (this.hostId === member.info.id) this.passHost();
    this.broadcast({ t: 'room', room: this.roomView() });
  }

  private hostGone(): boolean {
    const host = this.members.find((m) => m.info.id === this.hostId);
    return !host || (!host.conn && Date.now() - host.goneAt >= this.limits.hostGraceMs);
  }
  private passHost(): void {
    this.hostId = (this.members.find((m) => m.conn) ?? this.members[0])?.info.id ?? '';
  }

  handle(member: Member, msg: SafeMsg): void {
    const conn = member.conn;
    if (!conn) return;
    if (msg.t !== 'ping') this.lastActive = Date.now();
    const id = member.info.id;
    const hostOnly = msg.t === 'config' || msg.t === 'start' || msg.t === 'finish' || msg.t === 'lobby';
    if (hostOnly && id !== this.hostId) return sendError(conn, 'not-host', 'Only the host can do that.');
    const running = this.session !== null && this.view?.phase !== 'finished' && this.view?.phase !== 'error';
    switch (msg.t) {
      case 'config': {
        if (running) return sendError(conn, 'bad-config', 'The settings cannot change during a game.');
        const config = validateConfig(msg.config);
        if (!config) return sendError(conn, 'bad-config', 'These settings are not valid.');
        this.config = config;
        this.broadcast({ t: 'room', room: this.roomView() });
        return;
      }
      case 'start':
        if (running) return;
        if (!this.starts.take() || !this.perIp.take('start', conn.ip)) return sendError(conn, 'rate', 'That was a lot of starts. Wait a few seconds.');
        void this.start();
        return;
      case 'finish': this.session?.finish(); return;
      case 'lobby':
        if (!this.session) return;
        this.endSession();
        this.broadcast({ t: 'view', view: null });
        this.broadcast({ t: 'room', room: this.roomView() });
        return;
      case 'answer':
        // Answers to an earlier question are late, not wrong.
        if (this.session && this.view?.phase === 'question' && msg.questionId === this.session.questionId()) this.session.submit(id, msg.answer, msg.questionId);
        return;
      case 'next': if (this.view?.phase === 'reveal') this.session?.next(id); return;
      case 'skip-waiting': {
        const v = this.session?.view();
        if (!v || v.phase !== 'question' || v.msLeft !== null || !v.players.find((p) => p.id === id)?.answered) return;
        if (!this.askedAt || this.askedAt.id !== v.question?.id || this.now() - this.askedAt.at < this.limits.skipWaitingMs) return;
        for (const p of v.players) if (p.connected && !p.answered) this.session!.submit(p.id, { type: 'skip' }, v.question!.id);
        return;
      }
      case 'ping': conn.send(json({ t: 'pong' })); return;
    }
  }

  private async start(): Promise<void> {
    this.endSession();
    const session = new GameSession(this.config, this.members.map((m) => m.info), { ...this.deps, now: this.now, seed: randomInt(2 ** 31) });
    this.session = session;
    session.onChange = () => this.queue();
    for (const m of this.members) if (!m.conn) session.setConnected(m.info.id, false);
    this.view = null;
    this.broadcast({ t: 'room', room: this.roomView() });
    this.queue();
    try {
      await session.start();
    } catch (e) {
      console.error('A game could not start:', e);
      if (this.session !== session) return;
      this.endSession();
      this.broadcast({ t: 'error', code: 'bad-config', message: 'This game could not start.' });
      this.broadcast({ t: 'view', view: null });
      this.broadcast({ t: 'room', room: this.roomView() });
    }
  }

  private endSession(): void {
    if (this.session) this.session.onChange = null;
    this.session = null;
    this.view = null;
    this.revealAt = null;
  }

  /** Several changes in one go become one message. */
  private queue(): void {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (this.session && !this.dead) this.broadcast({ t: 'view', view: this.fresh() });
    });
  }

  private fresh(): SessionView | null {
    if (!this.session) return null;
    const view = this.session.view();
    // The session already hides these; a second lock, because leaking them would spoil the game.
    if (view.phase !== 'reveal' && view.phase !== 'finished') delete view.reveal;
    if (view.phase !== 'finished') delete view.history;
    this.view = view;
    if (view.phase === 'question' && view.question && this.askedAt?.id !== view.question.id) this.askedAt = { id: view.question.id, at: this.now() };
    if (view.phase !== 'reveal') this.revealAt = null;
    else if (this.revealAt?.round !== view.round) this.revealAt = { round: view.round, at: this.now() };
    return view;
  }

  broadcast(msg: ServerMsg, except?: Member): void {
    const raw = json(msg);
    for (const m of this.members) if (m !== except) m.conn?.send(raw);
  }

  tick(): void {
    if (!this.anyone()) return;
    const t = performance.now();
    this.clock += t - this.lastTick;
    this.lastTick = t;
    this.session?.tick();
    if (this.revealAt && this.clock - this.revealAt.at >= this.limits.autoNextMs) {
      this.revealAt = null;
      // Nobody waits for the dropped here, grace period or not.
      for (const m of this.members) if (m.conn) this.session?.next(m.info.id); else this.session?.setConnected(m.info.id, false);
    }
    const now = Date.now();
    for (const m of [...this.members]) {
      if (m.conn) continue;
      if (now - Math.max(m.goneAt, this.backAt) >= this.limits.playerGraceMs) this.remove(m);
      else if (now - m.goneAt >= this.limits.roundGraceMs) this.session?.setConnected(m.info.id, false);
    }
    if (this.hostGone()) { this.passHost(); this.broadcast({ t: 'room', room: this.roomView() }); }
  }

  dispose(code: number, reason: string): void {
    this.dead = true;
    this.endSession();
    for (const m of this.members) if (m.conn) { m.conn.seat = undefined; m.conn.close(code, reason); }
    this.members = [];
  }
}

export class Rooms {
  private byCode = new Map<string, Room>();
  private byInstance = new Map<string, Room>();

  constructor(private readonly deps: { data: GameData; resolvePano?: SessionDeps['resolvePano'] }, private readonly perIp: IpLimits, private readonly limits: Limits = DEFAULT_LIMITS) {}

  get size(): number { return this.byCode.size; }

  /** Everything but coming back to one's own seat is charged: new rooms, new players, and wrong codes, which is what guessing looks like. */
  join(conn: Conn, msg: Extract<SafeMsg, { t: 'join' }>): void {
    if (msg.v !== PROTOCOL_VERSION) return sendError(conn, 'version', 'The game and the server have different versions. Reload the page, or update the server.');
    let room = msg.instanceId ? this.byInstance.get(msg.instanceId) : msg.room !== undefined ? this.byCode.get(msg.room) : undefined;
    if (msg.token) {
      const rooms = room ? [room] : msg.room === undefined && !msg.instanceId ? this.byCode.values() : [];
      for (const r of rooms) {
        const member = r.members.find((m) => m.token === msg.token);
        if (member) return r.resume(member, conn);
      }
    }
    if (!this.perIp.take('join', conn.ip)) return sendError(conn, 'rate', 'Too many attempts. Wait a moment.');
    if (!room) {
      if (!msg.instanceId && (msg.room !== undefined || msg.token)) return sendError(conn, 'no-room', 'This room does not exist (any more).');
      if (this.size >= this.limits.maxRooms) return sendError(conn, 'full', 'This server has no space for another room.');
      room = new Room(this.newCode(), msg.instanceId, this.limits, this.perIp, this.deps);
      this.byCode.set(room.code, room);
      if (msg.instanceId) this.byInstance.set(msg.instanceId, room);
    }
    const sameIp = room.members.filter((m) => m.ip === conn.ip);
    const crowded = !room.instanceId && sameIp.length >= this.limits.maxSeatsPerIp;
    if (crowded || room.members.length >= this.limits.maxPlayers) {
      // Somebody who is here beats a seat kept for somebody who left a while ago.
      const ghost = (crowded ? sameIp : room.members).filter((m) => !m.conn && Date.now() - m.goneAt >= this.limits.seatSafeMs).sort((a, b) => a.goneAt - b.goneAt)[0];
      if (!ghost) return sendError(conn, 'full', crowded ? 'Too many players from your network are in this room.' : 'This room is full.');
      room.remove(ghost);
    }
    room.add(conn, msg.name, msg.avatar);
  }

  message(conn: Conn, msg: SafeMsg): void {
    const seat = conn.seat;
    if (!seat) return sendError(conn, 'bad-message', 'Join a room first.');
    if (msg.t !== 'leave') return seat.room.handle(seat.member, msg);
    seat.room.remove(seat.member);
    conn.close(CLOSE.left, 'Left');
    if (!seat.room.members.length) this.delete(seat.room, CLOSE.left, 'Empty');
  }

  disconnect(conn: Conn): void {
    const seat = conn.seat;
    conn.seat = undefined;
    if (seat) seat.room.drop(seat.member);
  }

  tick(): void {
    const now = Date.now();
    for (const r of this.byCode.values()) {
      try {
        r.tick();
      } catch (e) {
        console.error(`Room ${r.code} failed:`, e);
        this.delete(r, CLOSE.idle, 'Something went wrong in this room');
        continue;
      }
      if (r.emptySince !== null && now - r.emptySince >= this.limits.emptyRoomMs) this.delete(r, CLOSE.idle, 'Empty');
      else if (now - r.lastActive >= this.limits.idleRoomMs) this.delete(r, CLOSE.idle, 'The room was idle for too long');
    }
  }

  close(): void { for (const r of [...this.byCode.values()]) this.delete(r, 1001, 'Server is shutting down'); }

  private delete(room: Room, code: number, reason: string): void {
    this.byCode.delete(room.code);
    if (room.instanceId) this.byInstance.delete(room.instanceId);
    room.dispose(code, reason);
  }

  private newCode(): string {
    for (;;) {
      const code = Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
      if (!this.byCode.has(code)) return code;
    }
  }
}
