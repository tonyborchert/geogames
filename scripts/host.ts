/** npm run host: the server plus a public https address, and the link to send to friends. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Resolver } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/app';
import { optionsFromEnv } from '../server/env';

// cloudflared runs here and says who is asking. Players in the same network reach the port directly, so nobody else is believed.
const opts = { ...optionsFromEnv(), trustProxy: { header: 'cf-connecting-ip', loopbackOnly: true } };
const SITE = process.env.SITE_URL || 'https://tonyborchert.github.io/geogames/'; // after optionsFromEnv, which reads .env

// Built without a Maps key: the server hands one out while it runs, so none has to be in the files.
// Always rebuilt, so that code changes are never served stale. HOST_SKIP_BUILD=1 reuses an existing build.
if (!process.env.HOST_SKIP_BUILD || !existsSync(join(opts.root, 'dist/index.html'))) {
  console.log('Building the site first…');
  const built = spawnSync(process.execPath, [join(opts.root, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: opts.root, stdio: 'inherit', env: { ...process.env, VITE_GOOGLE_MAPS_KEY: '' } });
  if (built.status !== 0) console.warn('The build failed. The server still works for players who open the GitHub Pages site.');
}

let server;
try {
  server = await startServer(opts);
} catch (e) {
  console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${opts.port} is already in use. Try: PORT=8790 npm run host` : e);
  process.exit(1);
}

let tunnel: ChildProcess | null = null;
let stopping = false;
const killTunnel = (): void => { tunnel?.kill(); tunnel = null; };
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  killTunnel();
  await server!.close();
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop());
process.on('exit', killTunnel);

const lan = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => `http://${n!.address}:${server.port}`);
console.log(`\nServer running.\n  On this computer:  http://localhost:${server.port}${lan.length ? `\n  In this network:   ${lan.join('  ')}` : ''}`);
console.log(`  Street View:       ${!opts.googleMapsKey ? 'off, because GOOGLE_MAPS_API_KEY is not set' : await server.checkStreetView() ? 'on' : 'off, because looking up a place with GOOGLE_MAPS_API_KEY failed'}`);

/**
 * A new tunnel name takes 10 to 30 seconds to appear in the DNS. Whoever asks too early gets "no such name", and every
 * resolver on the way remembers that for a minute or more. So the link is held back, and even the check waits first.
 */
async function nameExists(host: string): Promise<boolean> {
  const dns = new Resolver({ timeout: 3000, tries: 1 });
  dns.setServers(['1.1.1.1', '8.8.8.8']); // not the system's own, which would remember a failure too
  for (let i = 0; i < 4 && !stopping; i++) {
    await new Promise((ok) => setTimeout(ok, i ? 22_000 : 32_000));
    if (await dns.resolve4(host).then((a) => a.length > 0, () => false)) return true;
  }
  return false;
}

const child = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${server.port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
tunnel = child;
let url = '';
let announced = false;
let tail = '';
const read = (chunk: Buffer): void => {
  tail = (tail + chunk.toString()).slice(-4000);
  url ||= /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(tail)?.[0] ?? '';
  // The address is printed before it works; it does once a connection is registered.
  if (!url || announced || !tail.includes('Registered tunnel connection')) return;
  announced = true;
  console.log('Setting up the public address. This takes about 40 seconds…');
  void nameExists(new URL(url).hostname).then((ok) => {
    if (stopping || !tunnel) return;
    if (!ok) console.log('The address could not be checked from here. If the link does not work yet, wait a minute before trying again.');
    invite();
  });
};
const invite = (): void => {
  console.log(`
Invite your friends with this link:

  ${SITE}?server=${encodeURIComponent(url)}

  (or play directly at ${url})

It works as long as this window is open, and is a new one every time. Stop with Ctrl+C.
`);
};
child.stdout.on('data', read);
child.stderr.on('data', read);
child.on('error', (e: NodeJS.ErrnoException) => {
  tunnel = null;
  console.log(e.code === 'ENOENT' ? `
There is no public address yet, because cloudflared is not installed. It is free and needs no account:

  brew install cloudflared

Then run "npm run host" again. Until then only people in your network can join, with the address above.
Stop with Ctrl+C.
` : `cloudflared could not start: ${e.message}`);
});
child.on('exit', (code) => {
  if (stopping || !tunnel) return;
  tunnel = null;
  console.error(`
The tunnel stopped (code ${code}), so friends outside your network cannot join any more. The server is still running here.
${announced ? 'Restart "npm run host" for a new link.' : `If there is a config file in ~/.cloudflared, quick tunnels do not work; rename it for now. Last output:\n${tail.trim().split('\n').slice(-6).join('\n')}`}
`);
});
