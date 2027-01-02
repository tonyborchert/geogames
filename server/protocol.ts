/** Validation of everything that arrives from a socket. Nothing past this file sees unchecked input, except `config`, which validateConfig checks. */
import { parseAnswer } from '../shared/answer';
import type { Answer } from '../shared/types';

/** ClientMsg after checking; `config` still has to go through validateConfig. */
export type SafeMsg =
  | { t: 'join'; v: number; name: string; room?: string; token?: string; instanceId?: string; avatar?: string }
  | { t: 'config'; config: unknown }
  | { t: 'answer' | 'progress'; questionId: string; answer: Answer }
  | { t: 'start' | 'next' | 'skip-waiting' | 'finish' | 'lobby' | 'leave' | 'ping' };

export const MAX_MESSAGE_BYTES = 32 * 1024;
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L, O
const CODE = new RegExp(`^[${CODE_ALPHABET}]{4}$`);
/** Only Discord's own avatar CDN: any other URL would let one player make everybody's browser call a host of their choice. */
const AVATAR = /^https:\/\/cdn\.discordapp\.com\/(avatars|embed\/avatars)\/[\w/.-]{1,120}(\?size=\d{2,4})?$/;

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const isStr = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export function parseMessage(raw: string): SafeMsg | null {
  let x: unknown;
  try { x = JSON.parse(raw); } catch { return null; }
  if (!isObj(x)) return null;
  switch (x.t) {
    case 'join': {
      if (!isNum(x.v) || !isStr(x.name, 200)) return null;
      const msg: SafeMsg = { t: 'join', v: x.v, name: x.name };
      if (x.room !== undefined) {
        if (!isStr(x.room, 16)) return null;
        // A malformed code is just a room that does not exist.
        const code = x.room.trim().toUpperCase();
        msg.room = CODE.test(code) ? code : '';
      }
      if (x.token !== undefined) { if (!isStr(x.token, 100)) return null; msg.token = x.token; }
      if (x.instanceId !== undefined) {
        if (!isStr(x.instanceId, 200) || !/^[\w.:-]+$/.test(x.instanceId)) return null;
        msg.instanceId = x.instanceId;
      }
      if (typeof x.avatar === 'string' && AVATAR.test(x.avatar) && !x.avatar.includes('..')) msg.avatar = x.avatar;
      return msg;
    }
    case 'config': return isObj(x.config) ? { t: 'config', config: x.config } : null;
    case 'answer': case 'progress': {
      const answer = parseAnswer(x.answer);
      return answer && isStr(x.questionId, 200) ? { t: x.t, questionId: x.questionId, answer } : null;
    }
    case 'start': case 'next': case 'skip-waiting': case 'finish': case 'lobby': case 'leave': case 'ping': return { t: x.t };
    default: return null;
  }
}

/** Token bucket. `take()` is false when the budget is used up. */
export class Bucket {
  private tokens: number;
  private at = performance.now();
  constructor(private readonly size: number, private readonly perSec: number) { this.tokens = size; }
  take(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens--;
    return true;
  }
  /** Full again, so it can be forgotten. */
  get idle(): boolean { this.refill(); return this.tokens >= this.size; }
  private refill(): void {
    const now = performance.now();
    this.tokens = Math.min(this.size, this.tokens + ((now - this.at) / 1000) * this.perSec);
    this.at = now;
  }
}

/** How often one address may do the expensive things: [burst, per second]. Roomy, because a household or Discord's proxy is one address. */
const COSTS: Record<'join' | 'start' | 'login' | 'maps', [number, number]> = { maps: [60, 1], join: [40, 0.5], start: [10, 0.25], login: [40, 0.5] };

export class IpLimits {
  private buckets = new Map<string, Bucket>();
  take(kind: keyof typeof COSTS, ip: string): boolean {
    const key = `${kind} ${ip}`;
    let b = this.buckets.get(key);
    if (!b) this.buckets.set(key, (b = new Bucket(...COSTS[kind])));
    return b.take();
  }
  sweep(): void { for (const [key, b] of this.buckets) if (b.idle) this.buckets.delete(key); }
}
