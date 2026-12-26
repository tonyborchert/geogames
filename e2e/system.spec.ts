import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { MINIGAMES } from '../shared/minigames.ts';
import { MINIGAME_IDS } from '../shared/types.ts';
import { REGIONS } from '../src/ui/catalog.ts';
import { PRESETS } from '../src/ui/setup.ts';
import { SERVER } from '../playwright.config.ts';
import { asked, home, press, ready, runOut, survive } from './play.ts';

/** docs/DESIGN.md, "One system" and "Text budget", measured on every screen at both sizes. Street View needs a Google key and is left out. */
const SIZES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const GAMES = MINIGAME_IDS.filter((g) => g !== 'streetview');

const load = <T,>(f: string) => JSON.parse(readFileSync(new URL(`../public/data/${f}.json`, import.meta.url), 'utf8')) as T;
/** Names of places and players and figures with their units do not count, and the name of a minigame or a profile counts as one word. */
const NAMES = [...new Set([...load<{ countries: { name: string }[] }>('world').countries, ...load<{ name: string }[]>('cities'), ...REGIONS].map((x) => x.name)), 'Anna', 'Ben', 'Player', ...'thousand million billion trillion km km² years'.split(' ')];
const TITLES = [...Object.values(MINIGAMES), ...PRESETS].map((x) => x.name);

interface Seen { home: number[]; head: [number, number]; body: [number, number] | null; primary: string[]; words: string[] }
interface Known { names: string[]; titles: string[]; card?: 'question' | 'reveal' }

/** Runs in the page, and waits for the card asked for: a solution is on screen for two seconds only. */
async function look({ names, titles, card }: Known): Promise<Seen> {
  const split = (s: string) => s.split(/[\s–·:]+/).map((w) => w.replace(/^[^\p{L}\d]+|[?!…,.)]+$/gu, '')).filter((w) => /\p{L}/u.test(w));
  const known = new Set(names.map((n) => split(n).join(' '))), title = new Set(titles), rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const box = (e: Element) => e.getBoundingClientRect(), seen = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && box(e).width > 1 && box(e).height > 1;
  const all = (q: string) => [...document.querySelectorAll(q)].filter(seen);
  while (!all(card === 'reveal' ? '.gg-card[data-verdict]' : card ? '.gg-card:not([data-verdict])' : 'main > *').length) await rest(20);
  await rest(500); // names on the globe appear a moment later, and pages slide in
  const span = (list: Element[]): [number, number] => [Math.round(Math.min(...list.map((e) => box(e).left))), Math.round(Math.max(...list.map((e) => box(e).right)))];
  const h = box(all('.home-button')[0]!), top = document.querySelector('dialog[open]') ?? document.body;
  const words: string[] = [], walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const at = walk.currentNode.parentElement!, text = walk.currentNode.textContent!.trim();
    // The credits of the map are a duty, the pictures of the minigames are pictures, and the code of a room is a number.
    if (!text || at.closest('.sr-only, script, style, svg, .room-code, .maplibregl-ctrl-attrib') || !seen(at)) continue;
    if (title.has(text)) { words.push(text); continue; }
    const t = split(text);
    for (let i = 0; i < t.length;) {
      let n = Math.min(6, t.length - i);
      while (n && !known.has(t.slice(i, i + n).join(' '))) n--;
      // The columns of Match up all carry the same few words.
      if (!n && !(at.closest('.st-figure') && words.includes(t[i]!))) words.push(t[i]!);
      i += n || 1;
    }
  }
  const game = !!document.querySelector('.game');
  return {
    home: [h.left, h.top, h.width, h.height].map(Math.round), words,
    head: span(all(game ? '.hud-row > *' : '.page-head > *, .page-head nav > *')),
    body: game ? (card === 'question' ? span(all('.gg-card, .hud-go')) : null) : span(all('main > *')),
    primary: all('.btn.primary').filter((b) => top.contains(b)).map((b) => b.textContent!),
  };
}
const see = (page: Page, card?: Known['card']) => page.evaluate(look, { names: NAMES, titles: TITLES, card });

/** Everything lines up with the Home button, whose place depends on nothing but the width. */
function lined(s: Seen, width: number, where: string): void {
  const edge = Math.max(16, (width - 1120) / 2);
  expect.soft(s.home, `${where}: Home`).toEqual([edge, 10, 44, 44]);
  expect.soft(s.head, `${where}: header`).toEqual([edge, width - edge]);
  if (s.body) expect.soft(s.body, `${where}: content`).toEqual([edge, width - edge]);
  expect.soft(s.primary.length, `${where}: main buttons ${s.primary.join()}`).toBeLessThanOrEqual(1);
}
const few = (s: Seen, most: number, where: string) => expect.soft(s.words.length, `${where}: ${s.words.join(' ')}`).toBeLessThanOrEqual(most);

for (const size of SIZES) test.describe(`${size.width} px`, () => {
  test.use({ viewport: size });

  test('menu pages line up and say little', async ({ page }) => {
    await page.goto('./');
    for (const [path, most] of [['', 8], ['learn', 20], ['customize/survival', 25], ['customize/versus', 25], ['settings', 0]] as const) {
      await page.goto(`#/${path}`);
      const s = await see(page);
      lined(s, size.width, `#/${path}`);
      if (most) few(s, most, `#/${path}`);
    }
  });

  for (const game of GAMES) test(`${game} lines up and says little`, async ({ page }) => {
    await survive(page, game);
    const q = await see(page, 'question');
    lined(q, size.width, 'question');
    few(q, 6, 'question');
    const reveal = see(page, 'reveal');
    await press(page, 'Skip');
    const r = await reveal;
    lined(r, size.width, 'reveal');
    few(r, 6, 'reveal');
  });

  test('pass and play, results and review line up and say little', async ({ page }) => {
    await home(page, { rounds: 1, minigames: ['territory-name'] });
    await press(page, 'Versus');
    for (const who of ['Anna', 'Ben']) { await ready(page, who); if (who === 'Anna') await press(page, 'Skip'); }
    const reveal = see(page, 'reveal');
    await press(page, 'Skip');
    const r = await reveal;
    lined(r, size.width, 'reveal for two');
    few(r, 6, 'reveal for two');
    await page.locator('.results').waitFor({ timeout: 15_000 });
    const end = await see(page);
    lined(end, size.width, 'results of versus');
    few(end, 8, 'results of versus');

    await page.goto('#/');
    await press(page, 'Survival');
    await asked(page);
    await runOut(page);
    const over = await see(page);
    lined(over, size.width, 'results of survival');
    few(over, 8, 'results of survival');
    await page.getByRole('region', { name: 'Review' }).getByRole('button').first().click();
    const review = await see(page, 'reveal');
    lined(review, size.width, 'review');
    few(review, 7, 'review'); // and Done
  });

  test('a room lines up and says little', async ({ page, browser }) => {
    await page.goto(`./?server=${encodeURIComponent(SERVER)}#/online`);
    await page.getByLabel('Name').fill('Anna');
    lined(await see(page), size.width, 'online');
    await press(page, 'Create room');
    const link = (await page.getByRole('button', { name: 'Copy link' }).getAttribute('value'))!;
    const host = await see(page);
    lined(host, size.width, 'lobby');
    const guest = await (await browser.newContext({ viewport: size })).newPage();
    await guest.goto(link);
    await guest.getByLabel('Name').fill('Ben');
    await press(guest, 'Join');
    await expect(guest.getByText('Waiting for host')).toBeVisible();
    const g = await see(guest);
    lined(g, size.width, 'lobby of a guest');
    few(host, 30, 'lobby'); // Customize, and those who are here
    few(g, 25, 'lobby of a guest');
    await guest.context().close();
  });
});
