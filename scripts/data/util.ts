import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const CACHE = path.join(ROOT, '.cache/dl');
export const OUT = path.join(ROOT, 'public/data');
const UA = 'geogames-build/1.0';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Downloads once into .cache/dl and returns the path. Never overwrites a cached file; delete it to refresh. */
export async function download(name: string, url: string, init: RequestInit = {}): Promise<string> {
  const file = path.join(CACHE, name);
  if (fs.existsSync(file)) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...init.headers } });
      if (res.ok) {
        fs.writeFileSync(file + '.part', Buffer.from(await res.arrayBuffer()));
        fs.renameSync(file + '.part', file);
        return file;
      }
      if (attempt >= 6 || (res.status < 500 && res.status !== 429)) throw new Error(`${res.status} for ${url}`);
      if (res.status === 429) console.log(`  asked to wait ${res.headers.get('retry-after')} s by ${new URL(url).host}`);
      await sleep(Math.max(Number(res.headers.get('retry-after')) || 0, attempt * 3) * 1000);
    } catch (e) {
      if (attempt >= 6 || /^\d{3} for/.test((e as Error).message)) throw e;
      await sleep(attempt * 2000);
    }
  }
}
export const readJson = <T = any>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8'));
export async function downloadJson<T = any>(name: string, url: string): Promise<T> { return readJson<T>(await download(name, url)); }

/** Unpacks one named member of a zip into its own directory below .cache/dl. */
export function unzip(zip: string, member: string): string {
  const dir = path.join(CACHE, 'unzipped', path.basename(zip, '.zip'));
  const file = path.join(dir, member);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('unzip', ['-oq', zip, member, '-d', dir]);
  }
  return file;
}

export function writeOut(rel: string, data: unknown): void {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const s = JSON.stringify(data);
  fs.writeFileSync(file, s);
  console.log(`  ${rel}  ${(s.length / 1024).toFixed(0)} kB`);
}

/** Comparison key for names: case, accents, punctuation and spaces do not count. */
export const key = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ı/g, 'i').replace(/đ/g, 'd').replace(/æ/g, 'ae').replace(/[^\p{L}\p{N}]/gu, '');

/** Distinct aliases (by key) that differ from the name. */
/** Fragments and ambiguous names in the sources. */
const NOT_NAMES = new Set(["ʁɛpublika de an'ɡɔla", 'Portuguesa', 'Mexicanos', 'Prathet', 'Thai', 'Togolese', 'Virgin Islands', 'Jungferninseln', 'Vaticanæ']);
export function aliasList(name: string, candidates: (string | undefined | null)[]): string[] {
  const seen = new Set([key(name)]);
  const out: string[] = [];
  for (const c of candidates) {
    const t = c?.trim().replace(/,$/, '');
    if (!t || t.length > 70 || NOT_NAMES.has(t)) continue;
    const k = key(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

export const round = (x: number, d: number) => Number(x.toFixed(d));
