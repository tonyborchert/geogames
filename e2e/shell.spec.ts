import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEFAULT_CONFIG } from '../shared/config.ts';
import type { GameConfig } from '../shared/types.ts';
import { SERVER } from '../playwright.config.ts';

const cfg = (o: Partial<GameConfig>): GameConfig => ({ ...DEFAULT_CONFIG, regions: ['europe'], minigames: ['territory-name'], ...o, options: { ...DEFAULT_CONFIG.options, answerMode: 'choice' } });
/** Opens the setup screen with this setup already remembered. */
async function setup(page: Page, o: Partial<GameConfig>): Promise<void> {
  await page.goto('./');
  await page.evaluate((s) => localStorage.setItem('geogames.setup', s), JSON.stringify({ config: cfg(o), names: [''] }));
  await page.reload();
  await page.getByRole('link', { name: 'Change setup' }).click();
}
const start = (page: Page) => page.getByRole('button', { name: 'Start', exact: true }).click();
const question = (page: Page) => page.getByRole('region', { name: 'Question' });
const round = (page: Page, n: number) => expect(page.getByLabel(`Round ${n}`, { exact: false }).first()).toBeVisible();
async function skipRound(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
  await page.waitForTimeout(450);
  await page.getByRole('button', { name: 'Next' }).click();
}

test('Back asks before it drops a game, and never restarts one', async ({ page }) => {
  await setup(page, { mode: 'casual' });
  await start(page);
  await skipRound(page);
  await round(page, 2);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Leave this game?' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep playing' }).click();
  await round(page, 2);
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();
  await expect(page).toHaveURL(/#\/results$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Set up a game' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Your game' }).or(page.getByRole('heading', { name: 'GeoGames' }))).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});

test('the menu and a hidden tab stop the clock and cover the question', async ({ page }) => {
  await setup(page, { mode: 'survival' });
  await start(page);
  await expect(question(page)).toBeVisible();
  const energy = async () => Number(/\d+/.exec((await page.getByLabel(/^Energy/).getAttribute('aria-label'))!)![0]);
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByText('The clock is stopped.')).toBeVisible();
  const before = await energy();
  await page.waitForTimeout(3000);
  expect(await energy()).toBe(before);
  const covered = () => page.evaluate(() => { const r = document.querySelector('.gg-card')!.getBoundingClientRect(); return !!document.querySelector('.veil.solid') && !document.elementsFromPoint(r.x + 40, r.y + 40)[0]!.closest('.gg-card'); });
  expect(await covered()).toBe(true);
  await page.getByRole('button', { name: 'Keep playing' }).click();
  await expect(page.locator('.veil')).toHaveCount(0);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  expect(await covered()).toBe(true);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
});

test('learning continues after a reload', async ({ page }) => {
  await setup(page, { mode: 'learn', regions: ['south-america'] });
  await expect(page.getByText(/About 10 items/)).toBeVisible();
  await start(page);
  // Any answer will do; some are right by chance or after coming back. One step per try, whatever the page shows.
  const next = page.getByRole('button', { name: 'Next' });
  await expect(async () => {
    if (await page.locator('.hud-round b').innerText() !== '0') return;
    await (await next.isVisible() ? next : page.locator('.gg-choice').first()).click({ timeout: 1000 });
    throw new Error('nothing known yet');
  }).toPass({ timeout: 45_000, intervals: [450] });
  await page.reload();
  await expect(page.getByRole('button', { name: /Learn.*Continue: \d+ of 10 known/ })).toBeVisible();
  await page.getByRole('button', { name: /Learn.*Continue/ }).click();
  await expect(page.locator('.hud-round b')).not.toHaveText('0');
});

test('clearing the regions keeps the rest of the setup after a reload', async ({ page }) => {
  await setup(page, { mode: 'versus', rounds: 7 });
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.reload();
  await expect(page.getByText('Choose at least one region.')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Versus' })).toBeChecked();
  await expect(page.getByLabel('Rounds', { exact: true })).toHaveValue('7');
});

test('closing the tab does not hold the others up', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await guest(browser, `./?server=${encodeURIComponent(SERVER)}#/online`);
  await a.getByLabel('Your name').fill('Anna');
  await a.getByRole('button', { name: 'Create a room' }).click();
  await a.getByRole('radio', { name: 'No limit' }).check({ force: true });
  const b = await guest(browser, await a.getByLabel('Invite link').inputValue());
  await b.getByLabel('Your name').fill('Ben');
  await b.getByRole('button', { name: 'Join' }).click();
  await expect(b.getByText(/no time limit/)).toBeVisible();
  await a.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(question(b)).toBeVisible({ timeout: 20_000 });
  await b.close();
  await a.getByRole('button', { name: 'Skip' }).click();
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible({ timeout: 40_000 });
  await a.context().close();
});

const guest = async (browser: Browser, url: string) => { const p = await (await browser.newContext()).newPage(); await p.goto(url); return p; };

test('a player who goes back is told so and can return or leave; the host can end a stuck game', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await guest(browser, `./?server=${encodeURIComponent(SERVER)}#/online`);
  await a.getByLabel('Your name').fill('Anna');
  await a.getByRole('button', { name: 'Create a room' }).click();
  // Changed at once, before the server has confirmed the first setup.
  await a.getByRole('radio', { name: 'No limit' }).check({ force: true });
  await expect(a.getByRole('radio', { name: 'Versus' })).toBeChecked();
  const invite = await a.getByLabel('Invite link').inputValue();
  const b = await guest(browser, invite);
  await b.getByLabel('Your name').fill('Ben');
  await b.getByRole('button', { name: 'Join' }).click();
  await expect(b.getByText(/no time limit/)).toBeVisible();
  await expect(b.getByText(/10 rounds/)).toBeVisible();
  await a.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(question(b)).toBeVisible({ timeout: 20_000 });

  await b.goBack();
  const bar = b.getByRole('complementary', { name: 'Your room' });
  await expect(bar).toContainText('You are still in room');
  await bar.getByRole('link', { name: 'Return' }).click();
  await expect(question(b)).toBeVisible();

  await a.getByRole('button', { name: 'Skip' }).click();
  await expect(a.getByText('Still waiting for Ben.')).toBeVisible({ timeout: 20_000 });
  await a.getByRole('button', { name: 'Go on without Ben' }).click();
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible();
  await expect(b.getByRole('button', { name: 'Next' })).toBeVisible();
  await b.goBack();
  await bar.getByRole('button', { name: 'Leave' }).click();
  await expect(bar).toHaveCount(0);
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible(); // nobody left to wait for

  await a.getByRole('button', { name: 'Menu' }).click();
  await a.getByRole('button', { name: 'End and show results' }).click();
  await expect(a.getByRole('button', { name: 'Rematch' })).toBeVisible();
  await a.context().close(); await b.context().close();
});
