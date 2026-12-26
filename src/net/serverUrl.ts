/**
 * Where is the game server, if there is one?
 *
 *   const found = await findServer();   // null → hide everything online
 *   if (found) new RoomConnection(found.url)
 *
 * Order: ?server= in the address → last one that worked → server.json → the site's own origin.
 * Inside Discord only its proxy is reachable, so there it is the /backend mapping, then the activity's own origin.
 *
 * ?server= comes from a link somebody sent, so it is untrusted: only http(s)/ws(s) URLs without credentials pass, and it
 * is saved only once the player has joined a room there. Name the host in the UI whenever `found.foreign` is true: this
 * site did not choose that server, a link or the player did, now (source 'link') or earlier (source 'saved').
 */
import { PROTOCOL_VERSION, type HealthResponse } from '@shared/types';
import { isDiscord } from './frame';
import { local } from './store';

const SAVED = 'geogames.server';

export type ServerSource = 'link' | 'saved' | 'site' | 'origin' | 'discord';
export interface FoundServer { url: string; health: HealthResponse; source: ServerSource; foreign: boolean }
export interface SiteConfig { server: string | null; discordClientId: string | null }

const isLoopback = (host: string): boolean => /^(localhost|127(\.\d+){3}|\[::1\]|.+\.localhost)$/.test(host);

/**
 * Untrusted text → a clean http(s) base URL without a trailing slash, or null.
 * On an https page plain http/ws is blocked by the browser, so it becomes https; only this machine itself is exempt.
 */
export function normalizeServerUrl(input: string, pageProtocol = location.protocol): string | null {
  const text = input.trim();
  if (!/^(https?|wss?):\/\//i.test(text) || text.length > 300) return null;
  let u: URL;
  try { u = new URL(text.replace(/^ws/i, 'http')); } catch { return null; }
  if (u.username || u.password || !u.hostname) return null;
  if (pageProtocol === 'https:' && u.protocol === 'http:' && !isLoopback(u.hostname)) u = new URL(u.href.replace(/^http:/, 'https:'));
  // People paste the health or socket address too.
  return u.origin + u.pathname.replace(/\/(ws|health)\/?$/, '').replace(/\/+$/, '');
}

/** ws(s) address of the socket for a base URL from normalizeServerUrl. */
export const socketUrl = (base: string): string => `${base.replace(/^http/, 'ws')}/ws`;

/** What to send to friends: this site, pointed at the server, and optionally straight into a room. */
export function inviteLink(server: string, room?: string): string {
  const u = new URL(location.href);
  u.hash = '';
  u.search = '';
  if (server !== ownBase()) u.searchParams.set('server', server);
  if (room) u.searchParams.set('room', room);
  return u.href;
}

/** Room code from an invite link, or null. */
export function linkedRoom(): string | null {
  const code = new URLSearchParams(location.search).get('room')?.trim().toUpperCase();
  return code && /^[A-Z]{4}$/.test(code) ? code : null;
}

function linkedServer(): string | null {
  const raw = new URLSearchParams(location.search).get('server');
  return raw === null ? null : normalizeServerUrl(raw);
}

function ownBase(): string | null {
  if (!/^https?:$/.test(location.protocol)) return null;
  return location.origin + location.pathname.replace(/\/[^/]*$/, '');
}

let siteConfig: Promise<SiteConfig> | undefined;
let siteConfigNow: SiteConfig = { server: null, discordClientId: null };
/** public/server.json, both fields null when it is missing or broken. Loaded once. */
export function loadSiteConfig(): Promise<SiteConfig> {
  return (siteConfig ??= (async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}server.json`, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      const x = (await res.json()) as Partial<Record<keyof SiteConfig, unknown>> | null;
      siteConfigNow = {
        server: typeof x?.server === 'string' ? normalizeServerUrl(x.server) : null,
        discordClientId: typeof x?.discordClientId === 'string' && /^\d{5,25}$/.test(x.discordClientId) ? x.discordClientId : null,
      };
    } catch { /* keep the nulls */ }
    return siteConfigNow;
  })());
}

function candidates(): { url: string; source: ServerSource }[] {
  if (isDiscord()) return [{ url: `${location.origin}/backend`, source: 'discord' }, { url: location.origin, source: 'discord' }];
  const out: { url: string | null; source: ServerSource }[] = [
    { url: linkedServer(), source: 'link' },
    { url: normalizeServerUrl(local.get(SAVED) ?? ''), source: 'saved' },
    { url: siteConfigNow.server, source: 'site' },
    // GitHub Pages cannot run a server; asking would only log a 404.
    { url: location.hostname.endsWith('.github.io') ? null : ownBase(), source: 'origin' },
  ];
  if (import.meta.env.DEV) out.push({ url: `http://${location.hostname}:8787`, source: 'origin' });
  const seen = new Set<string>();
  return out.filter((c): c is { url: string; source: ServerSource } => c.url !== null && !seen.has(c.url) && !!seen.add(c.url));
}

/** Best guess without asking the network. Not checked: use findServer() to decide whether online play is offered. */
export function resolveServerUrl(): string | null { return candidates()[0]?.url ?? null; }

/** GET <url>/health. null when it is no (compatible) GeoGames server, is too slow, or the URL is unusable. Never throws. */
export async function probeServer(url: string, timeoutMs = 4000): Promise<HealthResponse | null> {
  try {
    const base = normalizeServerUrl(url);
    if (!base) return null;
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store', credentials: 'omit' });
    if (!res.ok) return null;
    const x = (await res.json()) as Partial<HealthResponse> | null;
    return x?.ok === true && x.app === 'geogames' && x.v === PROTOCOL_VERSION ? { ok: true, app: 'geogames', v: x.v, streetview: x.streetview === true } : null;
  } catch { return null; }
}

const isForeign = (url: string, source: ServerSource): boolean => (source === 'link' || source === 'saved') && url !== siteConfigNow.server && url !== ownBase();

/** First candidate, in order, that answers. Never throws. */
export async function findServer(): Promise<FoundServer | null> {
  await loadSiteConfig();
  const list = candidates().map((c) => ({ ...c, health: probeServer(c.url) }));
  for (const { url, source, health } of list) {
    const h = await health;
    if (!h) continue;
    return { url, source, health: h, foreign: isForeign(url, source) };
  }
  return null;
}

/**
 * The Google Maps key the server lends out, or null. Keep it in memory only. Never throws.
 * Checked strictly: the server may come from a link, and the key ends up in the address of a script.
 */
export async function fetchMapsKey(serverUrl: string, timeoutMs = 4000): Promise<string | null> {
  try {
    const base = normalizeServerUrl(serverUrl);
    if (!base) return null;
    const res = await fetch(`${base}/api/maps`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store', credentials: 'omit' });
    const key = res.ok ? ((await res.json()) as { key?: unknown } | null)?.key : null;
    return typeof key === 'string' && /^[\w-]{20,100}$/.test(key) ? key : null;
  } catch { return null; }
}

/** For an address typed in by hand: checks it, and saves it when it answers. */
export async function tryServer(input: string): Promise<FoundServer | null> {
  const url = normalizeServerUrl(input);
  const health = url ? await probeServer(url) : null;
  if (!url || !health) return null;
  saveServer(url);
  return { url, health, source: 'saved', foreign: isForeign(url, 'saved') };
}

/** RoomConnection calls this after joining: only now has the player accepted the server from the link. */
export function rememberJoined(url: string): void { if (!isDiscord() && linkedServer() === url) saveServer(url); }

export const saveServer = (url: string | null): void => local.set(SAVED, url);
