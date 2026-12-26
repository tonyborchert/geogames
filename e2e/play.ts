import { expect, type Browser, type Page } from '@playwright/test';
import { DEFAULT_CONFIG } from '../shared/config.ts';
import type { GameConfig, MinigameId } from '../shared/types.ts';
import { SERVER } from '../playwright.config.ts';

export type Setup = Partial<Omit<GameConfig, 'options'>> & { options?: Partial<GameConfig['options']> };
export const cfg = (o: Setup): GameConfig => ({ ...DEFAULT_CONFIG, regions: ['europe'], minigames: ['territory-name'], ...o, options: { ...DEFAULT_CONFIG.options, answerMode: 'choice', ...o.options } });

/** Opens Home with these setups already remembered. */
export async function home(page: Page, o: Setup = {}, names = ['Anna', 'Ben']): Promise<void> {
  await page.goto('./');
  await page.evaluate((s) => localStorage.setItem('geogames.setups', s), JSON.stringify({ survival: { config: cfg({ ...o, mode: 'survival' }), names: [''] }, versus: { config: cfg({ ...o, mode: 'versus' }), names } }));
  await page.reload();
}
export const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
/** One of a few options side by side. */
export const choose = (page: Page, name: string) => page.locator('.seg label', { hasText: name }).click();
export const question = (page: Page) => page.getByRole('region', { name: 'Question' });
export const asked = (page: Page) => expect(question(page)).toBeVisible({ timeout: 40_000 });
export const round = (page: Page, n: number) => expect(page.getByLabel(new RegExp(`^Round ${n}( of|$)`)).first()).toBeVisible({ timeout: 20_000 });
/**
 * After `act` the solution appears. It stays for a second or two only, and a busy machine may draw no frame in that time, so the
 * page watches its own changes from before on. The next question follows by itself.
 */
export async function solved(act: () => Promise<unknown>, page: Page): Promise<void> {
  const seen = page.evaluate(() => new Promise<boolean>((done) => {
    const look = () => { if (document.querySelector('.gg-card[data-verdict]')) { watch.disconnect(); done(true); } };
    const watch = new MutationObserver(look);
    watch.observe(document.body, { subtree: true, childList: true, attributes: true });
    setTimeout(() => done(false), 40_000);
    look();
  }));
  await act();
  expect(await seen).toBe(true);
}
/** Passes the device on. Its button ignores presses that belong to the previous screen. */
export async function ready(page: Page, who?: string): Promise<void> {
  if (who) await expect(page.getByRole('heading', { name: who })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Ready' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(350);
  await press(page, 'Ready');
}
/** Survival with one minigame. */
export async function survive(page: Page, game: MinigameId, o: Setup = {}): Promise<void> {
  await home(page, { minigames: [game], ...o });
  await press(page, 'Survival');
  await asked(page);
}
/** Skips until the energy is gone. */
export const runOut = (page: Page) => expect(async () => {
  if (await page.locator('.results').count()) return;
  await page.getByRole('button', { name: 'Skip', exact: true }).click({ timeout: 1000 });
  throw new Error('still alive');
}).toPass({ timeout: 40_000, intervals: [300] });
const guest = async (browser: Browser, url: string) => { const p = await (await browser.newContext()).newPage(); await p.goto(url); return p; };
/** Anna hosts a room without a time limit, and Ben is in it. */
export async function room(browser: Browser): Promise<[Page, Page]> {
  const a = await guest(browser, `./?server=${encodeURIComponent(SERVER)}#/online`);
  await a.getByLabel('Name').fill('Anna');
  await press(a, 'Create room');
  // Changed at once, before the server has confirmed the first setup.
  await press(a, 'Options');
  await choose(a, 'No limit');
  await press(a, 'Done');
  await expect(a.getByRole('radio', { name: 'Versus' })).toBeChecked();
  const b = await guest(browser, (await a.getByRole('button', { name: 'Copy link' }).getAttribute('value'))!);
  await b.getByLabel('Name').fill('Ben');
  await press(b, 'Join');
  await expect(b.getByText('No limit')).toBeVisible();
  await expect(b.getByText('10 rounds')).toBeVisible();
  return [a, b];
}
