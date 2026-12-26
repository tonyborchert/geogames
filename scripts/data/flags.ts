/** Flags: countries from flag-icons, subdivisions from Wikimedia Commons. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Territory } from '../../shared/types';
import { FLAG_ICON, NAME_ON_FLAG, NO_OWN_FLAG, NO_SUB_FLAGS, SUB_FLAG_FILES } from './flagconfig';
import type { SubBuild } from './subs';
import { loadMledoze } from './countries';
import { CACHE, download, downloadJson, OUT, ROOT, sleep, writeOut } from './util';

/** Reason why an SVG must not be shipped, or null. Kept strict: anything active or external is refused. */
export function svgProblem(svg: string): string | null {
  if (!/<svg[\s>]/i.test(svg)) return 'not an svg';
  if (/<!ENTITY|<\?xml-stylesheet/i.test(svg)) return 'entity or stylesheet';
  if (/<(?:[\w-]+:)?(script|foreignObject|iframe|embed|object|audio|video|animate\w*|set|image|handler|listener)[\s>/]/i.test(svg)) return 'active or embedded element';
  if (/\son\w+\s*=/i.test(svg)) return 'event handler';
  if (/(?:href|src)\s*=\s*["']\s*(?!#)[^"'\s]/i.test(svg)) return 'external reference';
  if (/javascript:|@import|expression\(/i.test(svg) || /url\(\s*["']?\s*(?!["']?#)[^)\s]/i.test(svg)) return 'external style';
  return null;
}
/** Editor leftovers and prologue that only cost bytes. */
const tidy = (svg: string) => svg.replace(/<\?xml[^>]*\?>|<!--[\s\S]*?-->|<(metadata|sodipodi:namedview)\b[^>]*(?:\/>|>[\s\S]*?<\/\1>)/g, '').replace(/<!DOCTYPE[^>[]*>/i, '').replace(/>\s+</g, '><').trim();

const MAX_SVG = 60_000;
interface Credit { file: string; licence: string; author: string }

export async function buildFlags(countries: Territory[], subs: SubBuild[]): Promise<void> {
  // Built aside and swapped in at the end, because fetching can take long.
  const dir = path.join(ROOT, '.cache/flags-build');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const iso2 = new Map((await loadMledoze()).map((c) => [c.cca3 === 'UNK' ? 'XKX' : c.cca3, c.cca2.toLowerCase()]));
  for (const t of countries) {
    if (NO_OWN_FLAG.has(t.id) || NAME_ON_FLAG.has(t.id)) continue;
    const src = path.join(ROOT, 'node_modules/flag-icons/flags/4x3', `${FLAG_ICON[t.id] ?? iso2.get(t.id)}.svg`);
    const svg = fs.readFileSync(src, 'utf8');
    const bad = svgProblem(svg);
    if (bad) { console.log(`  flag dropped ${t.id}: ${bad}`); continue; }
    fs.writeFileSync(path.join(dir, `${t.id}.svg`), svg);
    t.flag = `flags/${t.id}.svg`;
  }

  const jobs = subs.filter((s) => !NO_SUB_FLAGS.has(s.country)).flatMap((s) => s.territories.filter((t) => !NAME_ON_FLAG.has(t.id)).map((t) => ({ t, file: t.id in SUB_FLAG_FILES ? SUB_FLAG_FILES[t.id]! : s.flags.get(t.id) }))).filter((j): j is { t: Territory; file: string } => !!j.file);
  const credits: Record<string, Credit> = {};
  const info = await commonsInfo(jobs.map((j) => j.file));
  // One at a time: Commons limits clients that ask for many originals.
  for (const { t, file } of jobs) {
    const meta = info.get(file.replace(/_/g, ' '));
    if (!meta) { console.log(`  no such Commons file: ${t.id} ${file}`); continue; }
    if (!meta.licence) { console.log(`  no licence stated: ${t.id} ${file}`); continue; }
    const ext = await saveSubFlag(t.id, file, meta, dir);
    if (!ext) continue;
    t.flag = `flags/${t.id}.${ext}`;
    credits[t.id] = { file, licence: meta.licence, author: meta.author };
  }
  const out = path.join(OUT, 'flags');
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(dir, out, { recursive: true });
  writeOut('flags/credits.json', Object.fromEntries(Object.entries(credits).sort(([a], [b]) => a.localeCompare(b))));
}

interface Meta { url: string; thumb: string; size: number; mime: string; licence: string; author: string }
export async function commonsInfo(files: string[]): Promise<Map<string, Meta>> {
  const out = new Map<string, Meta>();
  const list = [...new Set(files)].sort();
  for (let i = 0; i < list.length; i += 50) {
    const titles = list.slice(i, i + 50).map((f) => `File:${f}`).join('|');
    const q = new URLSearchParams({ action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|mime|size|extmetadata', iiurlwidth: '500', iiextmetadatafilter: 'LicenseShortName|Artist', titles });
    const j = await downloadJson(`commons/info2-${createHash('sha1').update(titles).digest('hex').slice(0, 10)}.json`, `https://commons.wikimedia.org/w/api.php?${q}`);
    for (const p of Object.values<any>(j.query.pages)) {
      const ii = p.imageinfo?.[0];
      if (!ii) continue;
      const text = (s?: string) => (s ?? '').replace(/<[^>]*>/g, ' ').replace(/&\w+;|&#\d+;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
      out.set(p.title.slice(5), { url: ii.url, thumb: ii.thumburl, size: ii.size, mime: ii.mime, licence: text(ii.extmetadata?.LicenseShortName?.value), author: text(ii.extmetadata?.Artist?.value) });
    }
  }
  return out;
}

/** Fetches one file unless cached; with OFFLINE_FLAGS=1 only the cache is used. */
async function fetchFlag(name: string, url: string): Promise<string | null> {
  if (process.env.OFFLINE_FLAGS && !fs.existsSync(path.join(CACHE, name))) return null;
  const fresh = !fs.existsSync(path.join(CACHE, name));
  const file = await download(name, url);
  if (fresh) await sleep(1200);
  return file;
}

export async function saveSubFlag(id: string, file: string, meta: Meta, dir: string): Promise<'svg' | 'png' | null> {
  const cacheName = `commons/${createHash('sha1').update(file).digest('hex').slice(0, 16)}`;
  if (meta.mime === 'image/svg+xml' && meta.size < 3 * MAX_SVG) {
    const src = await fetchFlag(`${cacheName}.svg`, meta.url);
    if (!src) { console.log(`  not cached: ${id}`); return null; }
    const svg = tidy(fs.readFileSync(src, 'utf8'));
    if (svg.length <= MAX_SVG && !svgProblem(svg)) { fs.writeFileSync(path.join(dir, `${id}.svg`), svg); return 'svg'; }
  }
  // Too big or not clean: Commons' own rendering is a plain bitmap.
  const src = await fetchFlag(`${cacheName}.thumb`, meta.thumb);
  if (!src) { console.log(`  not cached: ${id}`); return null; }
  const png = fs.readFileSync(src);
  if (png.readUInt32BE(0) !== 0x89504e47) { console.log(`  flag dropped ${id}: ${file} has no PNG rendering`); return null; }
  fs.writeFileSync(path.join(dir, `${id}.png`), png);
  return 'png';
}
