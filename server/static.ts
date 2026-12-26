/** Serves the built site: safe paths, MIME types, brotli/gzip, ETags and cache headers. */
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const br = promisify(brotliCompress);
const gz = promisify(gzip);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.geojson': 'application/geo+json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.pbf': 'application/x-protobuf',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
};
const COMPRESS = /^(text\/|application\/(json|geo\+json|manifest\+json|wasm|x-protobuf)|image\/svg)/;

interface Entry { etag: string; body: Buffer; encoded: Map<string, Promise<Buffer>> }

export class StaticSite {
  private cache = new Map<string, Entry>();
  constructor(private readonly dir: string) {}

  /** `path` is the raw, still encoded URL path. Resolves to false when there is nothing to serve. */
  async serve(req: IncomingMessage, res: ServerResponse, path: string): Promise<boolean> {
    const parts = safeParts(path);
    if (!parts) return false;
    let file = await this.find(parts);
    if (!file) {
      if (extname(parts.at(-1) ?? '')) return false; // a missing asset is a 404, not the app
      if (parts.length > 1) {
        // The build uses relative URLs, so the app only works at the root.
        const depth = parts.length - 1 + (path.endsWith('/') ? 1 : 0);
        const query = (req.url ?? '').split('?')[1];
        res.writeHead(302, { Location: '../'.repeat(depth) + (query ? `?${query}` : '') }).end();
        return true;
      }
      file = await this.find(['index.html']);
      if (!file) return false;
    }
    const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const entry = await this.load(file);
    const rel = file.split(sep).join('/');
    const headers: Record<string, string | number> = {
      'Content-Type': type,
      'X-Content-Type-Options': 'nosniff',
      ETag: entry.etag,
      'Cache-Control': type.startsWith('text/html') || /\/server\.json$/.test(rel) ? 'no-cache'
        : /\/assets\/[^/]+-[\w-]{8,}\.\w+$/.test(rel) ? 'public, max-age=31536000, immutable'
        : 'public, max-age=3600',
    };
    if (COMPRESS.test(type)) headers.Vary = 'Accept-Encoding';
    if ((req.headers['if-none-match'] ?? '').split(/,\s*/).some((t) => t.replace(/^W\//, '') === entry.etag.replace(/^W\//, ''))) {
      res.writeHead(304, headers).end();
      return true;
    }
    let body = entry.body;
    const enc = COMPRESS.test(type) && body.length > 1024 ? pickEncoding(String(req.headers['accept-encoding'] ?? '')) : null;
    if (enc) {
      let packed = entry.encoded.get(enc);
      if (!packed) {
        packed = enc === 'br' ? br(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }) : gz(body);
        entry.encoded.set(enc, packed);
      }
      body = await packed;
      headers['Content-Encoding'] = enc;
    }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
    return true;
  }

  private async find(parts: string[]): Promise<string | null> {
    try {
      const root = await realpath(this.dir);
      // realpath: a symlink inside dist must not lead out of it either.
      let file = await realpath(join(root, ...parts));
      if (file !== root && !file.startsWith(root + sep)) return null;
      if ((await stat(file)).isDirectory()) file = await realpath(join(file, 'index.html'));
      return file.startsWith(root + sep) && (await stat(file)).isFile() ? file : null;
    } catch { return null; }
  }

  private async load(file: string): Promise<Entry> {
    const s = await stat(file);
    const key = `${file}:${s.mtimeMs}:${s.size}`;
    let e = this.cache.get(key);
    if (!e) {
      for (const k of this.cache.keys()) if (k.startsWith(`${file}:`)) this.cache.delete(k);
      const body = await readFile(file);
      // Weak, because the same tag covers every encoding.
      e = { body, encoded: new Map(), etag: `W/"${createHash('sha1').update(body).digest('base64url')}"` };
      this.cache.set(key, e);
    }
    return e;
  }
}

/** Decoded path segments, or null for anything that is not a plain path (dot segments, backslashes, NUL, hidden files). */
export function safeParts(path: string): string[] | null {
  let decoded: string;
  try { decoded = decodeURIComponent(path); } catch { return null; }
  if (/[\0\\]/.test(decoded)) return null;
  const parts = decoded.split('/').filter(Boolean);
  return parts.some((p) => p.startsWith('.')) ? null : parts;
}

function pickEncoding(header: string): 'br' | 'gzip' | null {
  const ok = (name: string) => header.split(',').some((p) => {
    const [n, ...params] = p.trim().toLowerCase().split(/\s*;\s*/);
    return n === name && !params.some((q) => /^q=0(\.0*)?$/.test(q));
  });
  return ok('br') ? 'br' : ok('gzip') ? 'gzip' : null;
}
