import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEFAULT_CONFIG } from '../shared/config.ts';
import type { GameConfig } from '../shared/types.ts';
import { SERVER } from '../playwright.config.ts';

const cfg = (o: Partial<GameConfig>): GameConfig => ({ ...DEFAULT_CONFIG, regions: ['europe'], minigames: ['territory-name'], ...o, options: { ...DEFAULT_CONFIG.options, answerMode: 'choice', ...o.options } });
/** Opens Home with these setups already remembered. */
async function home(page: Page, o: Partial<GameConfig> = {}, names = ['Anna', 'Ben']): Promise<void> {
  await page.goto('./');
  await page.evaluate((s) => localStorage.setItem('geogames.setups', s), JSON.stringify({ survival: { config: cfg({ ...o, mode: 'survival' }), names: [''] }, versus: { config: cfg({ ...o, mode: 'versus' }), names } }));
  await page.reload();
}
const press = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const question = (page: Page) => page.getByRole('region', { name: 'Question' });
const round = (page: Page, n: number) => expect(page.getByLabel(`Round ${n}`, { exact: false }).first()).toBeVisible();
async function ready(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: 'Ready' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(450);
  await press(page, 'Ready');
}
const energy = async (page: Page) => Number(await page.getByRole('meter', { name: 'Energy' }).getAttribute('aria-valuenow'));

/** Survival with capitals only, and a way to answer right or wrong. */
async function capitals(page: Page): Promise<(right: boolean) => Promise<void>> {
  const load = <T,>(f: string) => page.request.get(`./data/${f}.json`).then((x) => x.json() as Promise<T>);
  const { countries } = await load<{ countries: { name: string; capitalId: string }[] }>('world');
  const cities = await load<{ id: string; name: string }[]>('cities');
  return async (right: boolean) => {
    await page.waitForTimeout(400);
    const asked = await question(page).innerText();
    const at = countries.filter((t) => asked.includes(t.name)).sort((a, b) => b.name.length - a.name.length)[0]!;
    const city = cities.find((c) => c.id === at.capitalId)!.name;
    const all = page.locator('.gg-choice');
    await (right ? all.filter({ hasText: city }) : all.filter({ hasNotText: city })).first().click();
  };
}

test('Home starts either mode in one press', async ({ page }) => {
  await home(page);
  await press(page, 'Survival');
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await press(page, 'Versus');
  await expect(page.getByRole('heading', { name: 'Anna' })).toBeVisible({ timeout: 20_000 });
});

test('Back asks before it drops a game, and never restarts one', async ({ page }) => {
  await home(page, { rounds: 1 });
  await page.getByRole('link', { name: 'Customize Versus' }).click();
  await press(page, 'Start');
  await ready(page);
  await expect(question(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Leave?' })).toBeVisible();
  await press(page, 'Continue');
  await round(page, 1);
  await press(page, 'Skip');
  await ready(page);
  await press(page, 'Skip');
  await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
  await page.waitForTimeout(450);
  await press(page, 'Next');
  await expect(page.getByRole('button', { name: 'Again' })).toBeVisible();
  await expect(page).toHaveURL(/#\/results$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Versus' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'GeoGames' })).toBeVisible();
  await expect(question(page)).toHaveCount(0);
});

test('the leave question and a hidden tab stop the clock of versus and cover the question', async ({ page }) => {
  await home(page, { timeLimit: 60 });
  await press(page, 'Versus');
  await ready(page);
  await expect(question(page)).toBeVisible();
  const covered = () => page.evaluate(() => { const r = document.querySelector('.gg-card')!.getBoundingClientRect(); return !!document.querySelector('.veil.solid') && !document.elementsFromPoint(r.x + 40, r.y + 40).some((e) => e === document.querySelector('.gg-card') && !document.querySelector('.veil.solid')); });
  const left = async () => Number(/\d+/.exec((await page.getByRole('timer').getAttribute('aria-label'))!)![0]);
  const before = await left();
  await press(page, 'Leave');
  await expect(page.locator('.veil.solid')).toBeVisible();
  expect(await covered()).toBe(true);
  await page.waitForTimeout(10_000);
  await press(page, 'Continue');
  await expect(page.locator('.veil')).toHaveCount(0);
  expect(before - await left()).toBeLessThan(8); // ten seconds went by; a slow machine needs some for the clicks
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  expect(await covered()).toBe(true);
  await press(page, 'Continue');
  await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
});

test('survival never pauses, goes on at once, and ends with a review on the globe', async ({ page }) => {
  await home(page, { minigames: ['capital-name'] });
  const answer = await capitals(page);
  await press(page, 'Survival');
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  for (let i = 0; i < 3; i++) await answer(true);
  await page.waitForTimeout(600);
  const before = await energy(page);
  await press(page, 'Leave');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(question(page)).toBeVisible();
  await expect(page.locator('.veil')).toHaveCount(0);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(1500);
  expect(await energy(page)).toBeLessThan(before);
  await press(page, 'Continue');
  for (const gone of ['Next', 'Menu', 'Finish']) await expect(page.getByRole('button', { name: gone })).toHaveCount(0);
  await expect(async () => {
    if (await page.locator('.results').count()) return;
    await page.getByRole('button', { name: 'Skip', exact: true }).click({ timeout: 1000 });
    throw new Error('still alive');
  }).toPass({ timeout: 40_000, intervals: [400] });
  const items = page.getByRole('region', { name: 'Review' }).getByRole('button');
  expect(await items.count()).toBeGreaterThan(2);
  await items.first().click();
  await expect(page.getByRole('dialog', { name: /Question 1 of/ })).toBeVisible();
  await expect(page.locator('.gg-globe canvas')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: /Question 2 of/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Again' })).toBeVisible();
});

test('survival can be played by keyboard alone, from one typed question to the next', async ({ page }) => {
  await home(page, { options: { ...DEFAULT_CONFIG.options, answerMode: 'type' } });
  await press(page, 'Survival');
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  const input = question(page).getByRole('combobox').or(question(page).getByRole('textbox')).first();
  for (const place of ['France', 'Spain']) {
    await expect(input).toBeFocused();
    await page.waitForTimeout(450);
    await page.keyboard.type(place);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // one too many
    await page.waitForTimeout(150);
  }
  await page.waitForTimeout(300);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
});

test('a run of right answers lifts the boost and a wrong one ends it', async ({ page }) => {
  await home(page, { minigames: ['capital-name'], tier: 1 });
  const answer = await capitals(page);
  await press(page, 'Survival');
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  for (let i = 0; i < 3; i++) await answer(true);
  await expect(page.locator('.energy')).toHaveAttribute('data-boost', '1');
  await expect(page.locator('.energy-factor')).toContainText('×1.25');
  await expect(page.getByLabel('3 correct')).toBeVisible();
  await answer(false);
  await expect(page.locator('.energy')).toHaveAttribute('data-boost', '0');
});

test('Learn starts exactly one lesson and continues it after a reload', async ({ page }) => {
  await page.goto('./#/learn');
  await page.getByRole('button', { name: 'World', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'South America' }).click();
  await page.getByRole('radio', { name: '4 choices' }).check({ force: true });
  await page.getByRole('button', { name: /^Flags, 0 of/ }).click();
  // Any answer will do; some are right by chance or after coming back. One step per try, whatever the page shows.
  const next = page.getByRole('button', { name: 'Next' });
  await expect(async () => {
    if (await page.locator('.hud-round b').innerText() !== '0') return;
    await (await next.isVisible() ? next : page.locator('.gg-choice').first()).click({ timeout: 1000 });
    throw new Error('nothing known yet');
  }).toPass({ timeout: 45_000, intervals: [450] });
  await page.reload();
  const go = page.getByRole('button', { name: /^Continue Flags, South America, [1-9]\d* of \d+$/ });
  await expect(go).toBeVisible();
  await go.click();
  await expect(page.locator('.hud-round b')).not.toHaveText('0');
  await press(page, 'Leave');
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByRole('button', { name: /^Flags, [1-9]\d* of/ })).toBeVisible();
});

test('clearing the places keeps the rest of the setup after a reload', async ({ page }) => {
  await home(page, { rounds: 7 });
  await page.getByRole('link', { name: 'Customize Versus' }).click();
  await press(page, 'Clear');
  await page.reload();
  await expect(page.getByText('Choose a place')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
  await press(page, 'More options');
  await expect(page.getByLabel('Rounds', { exact: true })).toHaveValue('7');
});

const guest = async (browser: Browser, url: string) => { const p = await (await browser.newContext()).newPage(); await p.goto(url); return p; };
/** Anna hosts a room without a time limit, and Ben is in it. */
async function room(browser: Browser): Promise<[Page, Page]> {
  const a = await guest(browser, `./?server=${encodeURIComponent(SERVER)}#/online`);
  await a.getByLabel('Your name').fill('Anna');
  await press(a, 'Create room');
  // Changed at once, before the server has confirmed the first setup.
  await press(a, 'More options');
  await a.getByRole('radio', { name: 'No limit' }).check({ force: true });
  await expect(a.getByRole('radio', { name: 'Versus' })).toBeChecked();
  const b = await guest(browser, await a.getByLabel('Invite link').inputValue());
  await b.getByLabel('Your name').fill('Ben');
  await press(b, 'Join');
  await expect(b.getByText('No limit')).toBeVisible();
  await expect(b.getByText('10 rounds')).toBeVisible();
  return [a, b];
}

test('closing the tab does not hold the others up', async ({ browser }) => {
  test.setTimeout(90_000);
  const [a, b] = await room(browser);
  await press(a, 'Start');
  await expect(question(b)).toBeVisible({ timeout: 20_000 });
  await b.close();
  await press(a, 'Skip');
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible({ timeout: 40_000 });
  await a.context().close();
});

test('survival online: one shared run, and the review for everybody', async ({ browser }) => {
  test.setTimeout(90_000);
  const [a, b] = await room(browser);
  await a.getByRole('radio', { name: 'Survival' }).check({ force: true });
  await expect(b.getByText('Survival')).toBeVisible();
  await press(a, 'Start');
  for (const p of [a, b]) await expect(p.getByRole('meter', { name: 'Energy' })).toBeVisible({ timeout: 20_000 });
  await press(a, 'Leave');
  await press(a, 'End for all');
  for (const p of [a, b]) await expect(p.getByRole('region', { name: 'Review' })).toBeVisible();
  await a.context().close(); await b.context().close();
});

test('a player who goes back is told so and can return or leave; the host can end a stuck game', async ({ browser }) => {
  test.setTimeout(90_000);
  const [a, b] = await room(browser);
  await press(a, 'Start');
  await expect(question(b)).toBeVisible({ timeout: 20_000 });

  await b.goBack();
  const bar = b.getByRole('complementary', { name: 'Your room' });
  await expect(bar).toContainText('playing');
  await bar.getByRole('link', { name: 'Return' }).click();
  await expect(question(b)).toBeVisible();

  await press(a, 'Skip');
  await expect(a.getByText('Waiting for Ben', { exact: true })).toBeVisible();
  await a.getByRole('button', { name: 'Go on without Ben' }).click({ timeout: 25_000 });
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible();
  await expect(b.getByRole('button', { name: 'Next' })).toBeVisible();
  await b.goBack();
  await bar.getByRole('button', { name: 'Leave' }).click();
  await expect(bar).toHaveCount(0);
  await expect(a.getByText('Ben left')).toBeVisible();
  await expect(a.getByRole('button', { name: 'Next' })).toBeVisible(); // nobody left to wait for

  await press(a, 'Leave');
  await press(a, 'End for all');
  await expect(a.getByRole('button', { name: 'Rematch' })).toBeVisible();
  await a.context().close(); await b.context().close();
});

test('a profile is saved from the keyboard, and removed again where it is used', async ({ page }) => {
  await home(page, { regions: ['asia'] });
  await page.getByRole('link', { name: 'Customize Survival' }).click();
  await press(page, 'Save');
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();
  await page.keyboard.type('My trip');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const mine = page.getByRole('button', { name: 'My trip', exact: true });
  await expect(mine).toHaveAttribute('aria-pressed', 'true');
  await press(page, 'Delete My trip');
  await expect(mine).toHaveCount(0);
  await press(page, 'Undo');
  await expect(mine).toBeVisible();
  await page.goto('./#/settings');
  await press(page, 'Rename My trip');
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeFocused();
  await page.keyboard.type('Asia');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Asia', exact: true })).toBeVisible();
});

test('the option just chosen looks chosen while the pointer is still on it', async ({ page }) => {
  await page.goto('./#/learn');
  const option = page.locator('.seg label', { hasText: '4 choices' }), face = option.locator('span');
  const colour = (l: typeof face) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  const chosen = page.locator('.seg label', { hasText: 'Type' }).locator('span');
  const accent = await colour(chosen);
  await option.hover();
  expect(await colour(face)).not.toBe(accent);
  await option.click();
  await expect.poll(() => colour(face)).toBe(accent);
  const chip = page.locator('.chip', { hasText: 'Asia' }).first();
  await page.goto('./#/customize/survival?');
  await chip.click();
  await expect.poll(() => colour(chip.locator('span').first())).toBe(accent);
});

test('sound can be turned off and stays off; sound, profiles and design are in Settings', async ({ page }) => {
  await page.goto('./');
  const sound = page.getByRole('button', { name: 'Sound' });
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await sound.click();
  await page.reload();
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await page.goto('#/settings');
  await expect(page.getByRole('switch', { name: 'Sounds' })).not.toBeChecked();
  await expect(page.getByRole('heading', { name: 'Profiles' })).toBeVisible();
});

test('Customize: minigames, places and Start fit one screen; on a phone places are added in a list of their own', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./#/customize/survival');
  await expect(page.getByRole('heading', { name: 'Places' })).toBeVisible();
  for (const what of [page.getByRole('checkbox', { name: 'Match up' }), page.getByRole('button', { name: 'Inside a country' }), page.getByRole('button', { name: 'More options' }), page.getByRole('button', { name: 'Start', exact: true })]) await expect(what).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('Search places')).toHaveCount(0);
  await press(page, 'Add');
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Europe' }).check({ force: true });
  await press(page, 'Done');
  await press(page, 'Remove World');
  await expect(page.getByRole('button', { name: 'Remove Europe' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove World' })).toHaveCount(0);
});
