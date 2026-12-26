/**
 * Discord Activity glue. The SDK is loaded only inside Discord.
 *
 *   const found = await findServer();
 *   const me = await initDiscord(found?.url);          // null outside Discord
 *   if (me && found) await new RoomConnection(found.url).connect({ name: me.name ?? chosen, avatar: me.avatar, instanceId: me.instanceId });
 *
 * `name` is null when there was no login (no server with Discord credentials, or the player declined): ask for a name.
 * Everybody in the same activity has the same instanceId, so they meet in one room without a code.
 */
import { isDiscord } from './frame';
import { loadSiteConfig } from './serverUrl';

export { isDiscord };

export interface DiscordIdentity { instanceId: string; name: string | null; avatar?: string }

let once: Promise<DiscordIdentity | null> | undefined;

/** Never throws, runs once; pass the server from findServer(), because the login needs it. */
export function initDiscord(server?: string | null): Promise<DiscordIdentity | null> {
  return (once ??= init(server ?? null).catch((e: unknown) => {
    console.warn('Discord did not answer:', e);
    const instanceId = new URLSearchParams(location.search).get('instance_id');
    return instanceId ? { instanceId, name: null } : null;
  }));
}

const within = <T>(ms: number, p: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('Timed out')), ms); })]).finally(() => clearTimeout(timer));
};

async function init(server: string | null): Promise<DiscordIdentity | null> {
  if (!isDiscord()) return null;
  const instanceId = new URLSearchParams(location.search).get('instance_id');
  if (!instanceId) return null;
  const guest: DiscordIdentity = { instanceId, name: null };

  const clientId = (import.meta.env.VITE_DISCORD_CLIENT_ID as string | undefined) || (await loadSiteConfig()).discordClientId || idFromHost();
  if (!clientId) return guest;
  const { DiscordSDK } = await import('@discord/embedded-app-sdk');
  const sdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
  await within(10_000, sdk.ready());
  if (!server) return guest;

  try {
    const tokenUrl = `${server}/api/discord/token`;
    const setup = (await (await fetch(tokenUrl, { signal: AbortSignal.timeout(4000) })).json()) as { enabled?: boolean; clientId?: string };
    // Credentials of another application could never redeem this login.
    if (!setup.enabled || setup.clientId !== clientId) return guest;
    // No timeout around authorize: it shows a consent screen the player may read.
    const { code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', state: '', prompt: 'none', scope: ['identify'] });
    const res = await fetch(tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(10_000) });
    const { access_token } = (await res.json()) as { access_token?: string };
    if (!res.ok || !access_token) return guest;
    const { user } = await within(10_000, sdk.commands.authenticate({ access_token }));
    return {
      instanceId,
      name: user.global_name || user.username,
      ...(user.avatar ? { avatar: `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` } : {}),
    };
  } catch (e) {
    console.warn('Playing without a Discord login:', e);
    return guest;
  }
}

/** An activity runs at <client id>.discordsays.com, which saves setting the id for a build served from GitHub Pages. */
const idFromHost = (): string | null => /^(\d{5,25})\.discordsays\.com$/.exec(location.hostname)?.[1] ?? null;
