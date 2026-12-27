/** The documents name files, settings, commands and numbers. This keeps them from going stale unnoticed. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { expect, test } from 'vitest';
import { fullPoints } from '../shared/scoring.ts';
import { MINIGAMES, usualSeconds } from '../shared/minigames.ts';
import type { AnswerMode, MinigameId } from '../shared/types.ts';

const root = join(import.meta.dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const files = (dir: string): string[] => readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' }).map((f) => join(dir, f)).filter((f) => /\.(ts|tsx|css|json|html)$/.test(f));
const DOCS = ['README.md', 'CLAUDE.md', ...readdirSync(join(root, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
const CODE = ['shared', 'src', 'server', 'scripts', 'tests', 'e2e'].flatMap(files), source = CODE.map(read).join('\n') + read('playwright.config.ts') + read('vite.config.ts');
const scripts = Object.keys((JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts);
/** The anchor GitHub gives a heading. */
const anchor = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\- ]/gu, '').trim().replaceAll(' ', '-');

test.each(DOCS)('%s: links, files, names and commands exist', (doc) => {
  const text = read(doc), wrong: string[] = [];
  for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^https?:/.test(link!)) continue;
    const [path = '', hash] = link!.split('#'), target = path ? normalize(join(dirname(doc), path)) : doc;
    if (!existsSync(join(root, target))) wrong.push(link!);
    else if (hash && ![...read(target).matchAll(/^#+ (.+)$/gm)].some(([, h]) => anchor(h!) === hash)) wrong.push(link!);
  }
  for (const [, code] of text.matchAll(/`([^`\n]+)`/g)) {
    const c = code!;
    if (/^[\w./-]+\.(ts|tsx|css|json|yml)$/.test(c)) { if (![c, `docs/${c}`, `public/data/${c}`].some((f) => existsSync(join(root, f))) && !CODE.some((f) => f.endsWith(`/${c}`))) wrong.push(c); }
    else if (/^[A-Za-z_]\w{3,}(\(\))?$/.test(c)) { if (!source.includes(c.replace('()', ''))) wrong.push(c); }
    else if (c.startsWith('--')) wrong.push(...c.split(' ').filter((t) => t.startsWith('--') && !source.includes(t)));
  }
  for (const [, name] of text.matchAll(/npm run ([\w:]+)/g)) if (!scripts.includes(name!)) wrong.push(`npm run ${name}`);
  expect(wrong).toEqual([]);
});

test('GAME.md: usual times and points are those of the code', () => {
  const rows = [...read('docs/GAME.md').matchAll(/^\| ([^|]+) \| ([\d.]+) s \|(?:[^|]+\|){4} ([\d,]+) \|$/gm)], seen = new Set<MinigameId>();
  for (const [, label, seconds, points] of rows) for (const part of label!.replace(/ \((choice|typed)\)/g, '').split(', ')) {
    const meta = Object.values(MINIGAMES).find((m) => m.name === part);
    if (!meta) { expect(part, label).toMatch(/^\d (places|between)$/); continue; }
    seen.add(meta.id);
    const n = Number(/(\d) (places|between)/.exec(label!)?.[1] ?? 0), answerMode: AnswerMode = label!.includes('(choice)') ? 'choice' : 'type';
    const q = { game: meta.id, answerMode, optimal: n, options: Array(n).fill(0) as number[], stats: [0, 0, 0] }, trip = meta.id === 'city-path' ? { type: 'path' as const, ids: Array(n).fill('') as string[] } : undefined;
    expect([usualSeconds(q, trip), fullPoints(q, trip)], label).toEqual([Number(seconds), Number(points!.replace(',', ''))]);
  }
  expect([...seen].sort()).toEqual(Object.keys(MINIGAMES).sort());
});
