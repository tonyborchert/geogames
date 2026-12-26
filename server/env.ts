import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ServerOptions } from './app';

/** Options from the environment, after reading <root>/.env when there is one. Real environment variables win. */
export function optionsFromEnv(): ServerOptions & { port: number } {
  const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const file = join(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  const { PORT, HOST, GOOGLE_MAPS_API_KEY, DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET } = process.env;
  const port = Number(PORT || 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`PORT is not a port number: ${PORT}`);
  if (!DISCORD_CLIENT_ID !== !DISCORD_CLIENT_SECRET) console.warn('Discord login needs both DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET; it stays off.');
  return {
    root, port, host: HOST || undefined, googleMapsKey: GOOGLE_MAPS_API_KEY || undefined,
    discord: DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET ? { clientId: DISCORD_CLIENT_ID, clientSecret: DISCORD_CLIENT_SECRET } : undefined,
  };
}
