import { expect, test, type Page } from '@playwright/test';
import { MINIGAMES } from '../shared/minigames.ts';
import { MINIGAME_IDS, type MinigameId } from '../shared/types.ts';
import { asked, home, press, ready, room, round, solved } from './play.ts';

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
  await page.getByRole('button', { name: 'Clear minigames' }).click();
  await page.getByRole('checkbox', { name: name(game), exact: true }).press('Space');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
}

test('without a server the site works, stays on its own host and offers nothing online', async ({ page }) => {
  const seen = watch(page);
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'GeoGames' })).toBeVisible();
  await page.waitForTimeout(5000); // longer than the server probe
  await expect(page.getByText(/online/i)).toHaveCount(0);
  await page.goto('#/customize/versus');
  await expect(page.getByText(/online/i)).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: name('streetview') })).toHaveCount(0);
  await expect(page.getByRole('link', { name: `${name('streetview')}: Needs a server` })).toBeVisible();
  expect(seen).toEqual({ errors: [], foreign: [] });
});

for (const game of MINIGAME_IDS.filter((g) => g !== 'streetview')) { // that one needs a Google key
  test(`${game}: question, answer and solution`, async ({ page }) => {
    const seen = watch(page);
    await versus(page, game);
    await ready(page, 'Player 1');
    await expect(page.getByRole('region', { name: 'Question' })).toBeVisible();
    await expect(page.locator('.gg-globe canvas')).toBeVisible();
    await page.getByRole('button', { name: 'Skip' }).click();
    await ready(page, 'Player 2');
    await solved(() => press(page, 'Skip'), page);
    expect(seen.errors).toEqual([]);
    expect(seen.foreign).toEqual([]);
  });
}

test('a whole pass-and-play game ends with a ranking', async ({ page }) => {
  await home(page, { rounds: 3, minigames: ['flag-name'] }, ['', '']);
  await press(page, 'Versus');
  for (let n = 1; n <= 3; n++) {
    await ready(page, 'Player 1');
    await press(page, 'Skip');
    await ready(page, 'Player 2');
    await solved(() => press(page, 'Skip'), page); // and then it is the first player's turn again by itself
  }
  await expect(page.getByRole('heading', { name: /^(Draw|Player \d wins)$/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: /again/i })).toBeVisible();
});

test('two browsers play online, and a reload does not lose the seat', async ({ browser }) => {
  const [a, b] = await room(browser);
  await expect(a.getByRole('list', { name: 'Players' })).toContainText('Annayou');
  await expect(a.getByRole('list', { name: 'Players' })).toContainText('Ben');
  await press(a, 'Start');
  await Promise.all([asked(a), asked(b)]);
  await b.reload();
  await asked(b);
  await press(b, 'Skip');
  await expect(b.getByRole('button', { name: 'Skip' })).toHaveCount(0);
  await solved(() => press(a, 'Skip'), a);
  await Promise.all([round(a, 2), round(b, 2)]); // for both, and nobody pressed anything
  await a.context().close(); await b.context().close();
});

for (const width of [360, 390, 768]) {
  test(`nothing scrolls sideways at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ['#/', '#/customize/survival', '#/customize/versus', '#/learn', '#/settings']) {
      await page.goto(path);
      await page.waitForTimeout(300);
      const more = page.getByRole('button', { name: 'Options' });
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
