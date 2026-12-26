/** Serves a build under /geogames/ the way GitHub Pages does: static files only, no fallback, no server features. */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

const root = process.argv[2]!, port = Number(process.argv[3]);
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
  if (!path.startsWith('/geogames/')) { res.writeHead(404).end(); return; }
  const file = normalize(path.slice(10) || 'index.html');
  try {
    if (file.startsWith('..')) throw new Error('outside');
    const body = await readFile(join(root, file));
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
}).listen(port, '127.0.0.1');
