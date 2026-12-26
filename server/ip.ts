import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

/**
 * Whose word to take for the address of a player. Without this setting headers are ignored, because anybody can send them.
 * The last entry counts: it is the one the nearest proxy added.
 */
export interface TrustProxy {
  /** Lower case, e.g. 'cf-connecting-ip' or 'x-forwarded-for'. */
  header: string;
  /** Only when the request comes from this machine, for a proxy next to a port that others can reach too. */
  loopbackOnly?: boolean;
}

export function clientIp(req: IncomingMessage, trust?: TrustProxy): string {
  const peer = groupKey(req.socket.remoteAddress ?? '');
  if (!trust || (trust.loopbackOnly && !/^(127\.|0:0:0:0::$)/.test(peer))) return peer;
  const last = [req.headers[trust.header]].flat().join(',').split(',').at(-1)!.trim();
  return isIP(last) ? groupKey(last) : peer;
}

/** One key per customer: IPv4 as it is, IPv6 by its /64, since one line gets all of those addresses. */
export function groupKey(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4 || isIP(ip) !== 6) return v4 ?? ip;
  const [head = '', tail] = ip.toLowerCase().split('%')[0]!.split('::');
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const groups = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::`;
}
