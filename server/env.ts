import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerOptions } from './app';

/** Options from the environment plus <root>/.env and .env.local. Real variables win over .env.local, and that over .env, as in Vite. */
export function optionsFromEnv(root = resolve(fileURLToPath(new URL('..', import.meta.url)))): ServerOptions & { port: number } {
  // loadEnvFile never overwrites, so the stronger file comes first.
  for (const file of ['.env.local', '.env'].map((f) => join(root, f))) if (existsSync(file)) process.loadEnvFile(file);
  const { PORT, HOST, GOOGLE_MAPS_API_KEY, GOOGLE_MAPS_BROWSER_KEY, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, TRUST_PROXY } = process.env;
  const port = Number(PORT || 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is not a port number: ${PORT}`);
  if (TRUST_PROXY && !/^[a-z][a-z-]+$/i.test(TRUST_PROXY)) throw new Error(`TRUST_PROXY is the name of a header, e.g. x-forwarded-for, not: ${TRUST_PROXY}`);
  if (!DISCORD_CLIENT_ID !== !DISCORD_CLIENT_SECRET) console.warn('Discord login needs both DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET; it stays off.');
  return {
    root, port, host: HOST || undefined, googleMapsKey: GOOGLE_MAPS_API_KEY || undefined, googleMapsBrowserKey: GOOGLE_MAPS_BROWSER_KEY || undefined,
    trustProxy: TRUST_PROXY ? { header: TRUST_PROXY.toLowerCase() } : undefined,
    discord: DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET ? { clientId: DISCORD_CLIENT_ID, clientSecret: DISCORD_CLIENT_SECRET } : undefined,
  };
}
