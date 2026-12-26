import { expect, test, type Page } from '@playwright/test';
import { MINIGAMES } from '../shared/minigames.ts';
import { MINIGAME_IDS, type MinigameId } from '../shared/types.ts';
import { SERVER } from '../playwright.config.ts';

/** Collects console errors and requests to other hosts. */
function watch(page: Page) {
  const errors: string[] = [], foreign: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // Off github.io the page asks its own host once whether it is a game server; that 404 is expected.
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.endsWith('/geogames/health')) errors.push(m.text()); });
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().includes('127.0.0.1')) foreign.push(r.url()); });
  return { errors, foreign };
}

const name = (g: MinigameId) => MINIGAMES[g].name;
/** A versus game on this device with just one minigame, chosen the way a player does. */
async function versus(page: Page, game: MinigameId): Promise<void> {
  await page.goto('#/customize/versus');
  await page.getByRole('button', { name: 'None' }).click();
  await page.getByRole('checkbox', { name: name(game), exact: true }).press('Space');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
}
async function turn(page: Page, who: string): Promise<void> {
  await expect(page.getByRole('heading', { name: who })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(450); // the button ignores presses that belong to the previous screen
  await page.getByRole('button', { name: 'Ready' }).click();
}
async function next(page: Page): Promise<void> {
  const b = page.getByRole('button', { name: 'Next' });
  await expect(b).toBeVisible();
  await page.waitForTimeout(450);
  await b.click();
}

test('without a server the site works, stays on its own host and offers nothing online', async ({ page }) => {
  const seen = watch(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'GeoGames' })).toBeVisible();
  await page.waitForTimeout(5000); // longer than the server probe
  await expect(page.getByText(/online/i)).toHaveCount(0);
  await page.goto('#/customize/versus');
  await expect(page.getByText(/online/i)).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: name('streetview') })).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Needs a server' })).toBeVisible();
  expect(seen).toEqual({ errors: [], foreign: [] });
});

for (const game of MINIGAME_IDS.filter((g) => g !== 'streetview')) { // that one needs a Google key
  test(`${game}: question, answer and solution`, async ({ page }) => {
    const seen = watch(page);
    await versus(page, game);
    await turn(page, 'Player 1');
    await expect(page.getByRole('region', { name: 'Question' })).toBeVisible();
    await expect(page.locator('.gg-globe canvas')).toBeVisible();
    await page.getByRole('button', { name: 'Skip' }).click();
    await turn(page, 'Player 2');
    await page.getByRole('button', { name: 'Skip' }).click();
    await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
    expect(seen.errors).toEqual([]);
    expect(seen.foreign).toEqual([]);
  });
}

test('a whole pass-and-play game ends with a ranking', async ({ page }) => {
  test.setTimeout(180_000); // ten rounds, with software rendering in CI
  await versus(page, 'flag-name');
  for (let round = 1; round <= 10; round++) {
    for (const who of ['Player 1', 'Player 2']) { await turn(page, who); await page.getByRole('button', { name: 'Skip' }).click(); }
    await next(page);
  }
  await expect(page.getByText('Player 1').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /again/i })).toBeVisible();
});

test('two browsers play online, and a reload does not lose the seat', async ({ browser }) => {
  const open = async (path: string) => (await browser.newContext()).newPage().then(async (p) => { await p.goto(path); return p; });
  const a = await open(`./?server=${encodeURIComponent(SERVER)}#/online`);
  await a.getByLabel('Your name').fill('Anna');
  await a.getByRole('button', { name: 'Create room' }).click();
  await expect(a.getByText('Anna (you)')).toBeVisible();
  const invite = await a.getByLabel('Invite link').inputValue();
  expect(invite).toContain('room=');
  const b = await open(`${invite.replace(/#.*/, '')}#/online`);
  await b.getByLabel('Your name').fill('Ben');
  await b.getByRole('button', { name: 'Join' }).click();
  await expect(a.getByText('2 players')).toBeVisible();
  await a.getByRole('button', { name: 'Start', exact: true }).click();
  const skip = (p: Page) => p.getByRole('button', { name: 'Skip' }).click({ timeout: 20_000 });
  await skip(a);
  await expect(a.getByText('Waiting for Ben', { exact: true })).toBeVisible();
  await b.reload();
  await skip(b);
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible();
  await expect(b.getByRole('button', { name: 'Next' })).toBeVisible();
  await next(a); await next(b);
  await expect(a.getByLabel('Round 2 of', { exact: false })).toBeVisible();
  await a.context().close(); await b.context().close();
});

for (const width of [360, 390, 768]) {
  test(`nothing scrolls sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['#/', '#/customize/survival', '#/customize/versus', '#/learn', '#/settings']) {
      await page.goto(path);
      await page.waitForTimeout(300);
      const more = page.getByRole('button', { name: 'More options' });
      if (await more.count()) await more.click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    }
  });
}

test('design and mode are remembered', async ({ page }) => {
  await page.goto('#/settings');
  await page.getByRole('radio', { name: /Orbit/ }).check({ force: true });
  await page.getByRole('radio', { name: /Dark/ }).check({ force: true });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-design', 'orbit');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dark');
});
