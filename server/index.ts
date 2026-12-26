import { startServer } from './app';
import { optionsFromEnv } from './env';

const server = await startServer(optionsFromEnv()).catch((e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? 'The port is already in use. Pick another one, e.g. PORT=8790 npm run server' : e);
  process.exit(1);
});
console.log(`GeoGames server on http://localhost:${server.port} (health: /health, WebSocket: /ws)`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void server.close().then(() => process.exit(0)));
