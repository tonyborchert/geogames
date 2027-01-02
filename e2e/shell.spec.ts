import { expect, test, type Page } from '@playwright/test';
import { asked, choose, home, press, question, ready, room, round, runOut, solved } from './play.ts';

const energy = async (page: Page) => Number(await page.getByRole('meter', { name: 'Energy' }).getAttribute('aria-valuenow'));

/** Survival with capitals only, and a way to answer right or wrong. */
async function capitals(page: Page): Promise<(right: boolean) => Promise<void>> {
  const load = <T,>(f: string) => page.request.get(`./data/${f}.json`).then((x) => x.json() as Promise<T>);
  const { countries } = await load<{ countries: { name: string; capitalId: string }[] }>('world');
  const cities = await load<{ id: string; name: string }[]>('cities');
  return async (right: boolean) => {
    const all = page.locator('.gg-choice');
    await expect(all).toHaveCount(4, { timeout: 10_000 });
    await page.waitForTimeout(350);
    const text = await question(page).locator('.gg-title').innerText();
    const at = countries.filter((t) => text.includes(t.name)).sort((a, b) => b.name.length - a.name.length)[0]!;
    const city = cities.find((c) => c.id === at.capitalId)!.name;
    await (right ? all.filter({ hasText: city }) : all.filter({ hasNotText: city })).first().click();
    await expect(question(page).locator('.gg-title')).not.toHaveText(text);
  };
}

test('Home starts either mode in one press', async ({ page }) => {
  await home(page);
  await press(page, 'Survival');
  await asked(page);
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
  await expect(page.getByRole('button', { name: 'Again' })).toBeVisible({ timeout: 15_000 });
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
  const timer = page.getByRole('timer', { name: /\d/ });
  const left = async () => Number(/\d+/.exec((await timer.getAttribute('aria-label'))!)![0]);
  const before = await left();
  await press(page, 'Home');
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

test('survival never pauses, goes on by itself, and ends with a review on the globe', async ({ page }) => {
  await home(page, { minigames: ['capital-name'] });
  const answer = await capitals(page);
  await press(page, 'Survival');
  await asked(page);
  for (let i = 0; i < 3; i++) await answer(true);
  await expect(page.locator('.gg-choice')).toHaveCount(4);
  const before = await energy(page);
  await press(page, 'Home');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(question(page)).toBeVisible();
  await expect(page.locator('.veil')).toHaveCount(0);
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(1000);
  expect(await energy(page)).toBeLessThan(before);
  await press(page, 'Continue');
  for (const gone of ['Next', 'Menu', 'Finish']) await expect(page.getByRole('button', { name: gone })).toHaveCount(0);
  await runOut(page);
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
  await home(page, { options: { answerMode: 'type' } });
  await press(page, 'Survival');
  await asked(page);
  const input = question(page).getByRole('combobox').or(question(page).getByRole('textbox')).first();
  await expect(input).toBeFocused();
  await page.waitForTimeout(350);
  await page.keyboard.type('France');
  await solved(async () => {
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter'); // one too many
  }, page);
  await page.waitForFunction(() => !document.querySelector('.gg-card[data-verdict]'));
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('');
});

test('right answers lift the boost and a wrong one ends it', async ({ page }) => {
  await home(page, { minigames: ['capital-name'], tier: 1 });
  const answer = await capitals(page);
  await press(page, 'Survival');
  await asked(page);
  for (let i = 0; i < 3; i++) await answer(true);
  await expect(page.locator('.bar-badge.boost')).toContainText(/×1\.\d+$/);
  await expect(page.locator('.hud-count')).toContainText(/^(9\d\d|1,\d{3})/); // three times 300, and more for being quick
  await expect(page.locator('.hud .icon-check, .gg-title .badge')).toHaveCount(0);
  await answer(false);
  await expect(page.locator('.bar-badge.boost')).toHaveCount(0);
});

test('Learn starts exactly one lesson and continues it after a reload', async ({ page }) => {
  await page.goto('./#/learn');
  await page.getByRole('button', { name: 'World', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'South America' }).click();
  await choose(page, '4 choices');
  await page.getByRole('button', { name: /^Flags, 0 of/ }).click();
  // Any answer will do; some are right by chance or after coming back.
  await expect(async () => {
    if (await page.locator('.hud-round b').innerText() !== '0') return;
    await page.locator('.gg-choice').first().click({ timeout: 3000 });
    throw new Error('nothing known yet');
  }).toPass({ timeout: 45_000, intervals: [450] });
  await page.reload();
  const go = page.getByRole('button', { name: /^Continue Flags, South America, [1-9]\d* of \d+$/ });
  await expect(go).toBeVisible();
  await go.click();
  await expect(page.locator('.hud-round b')).not.toHaveText('0');
  await press(page, 'Home');
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await page.goto('./#/learn');
  await expect(page.getByRole('button', { name: /^Flags, [1-9]\d* of/ })).toBeVisible();
});

test('Learn keeps the solution while one looks round on the globe, until the next tap', async ({ page }) => {
  await page.goto('./#/learn');
  await choose(page, '4 choices');
  await page.getByRole('button', { name: /^Flags, 0 of/ }).click();
  await asked(page);
  const solution = page.locator('.gg-card[data-verdict]');
  await page.mouse.move(800, 400);
  // The solution stays for two seconds; on a busy machine the wheel can come too late, and then the next question will do.
  await expect(async () => {
    await solved(() => page.getByRole('button', { name: 'Skip' }).press('Enter'), page);
    await page.mouse.wheel(0, -200);
    await page.waitForTimeout(4000);
    expect(await solution.count()).toBe(1);
  }).toPass({ timeout: 70_000 });
  await page.mouse.click(800, 600);
  await expect(solution).toHaveCount(0);
});

test('clearing the places keeps the rest of the setup after a reload', async ({ page }) => {
  await home(page, { rounds: 7 });
  await page.getByRole('link', { name: 'Customize Versus' }).click();
  await press(page, 'Clear');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeDisabled();
  await press(page, 'Options');
  await expect(page.getByLabel('Rounds', { exact: true })).toHaveValue('7');
});

test('closing the tab does not hold the others up', async ({ browser }) => {
  const [a, b] = await room(browser);
  await press(a, 'Start');
  await expect(question(b)).toBeVisible({ timeout: 20_000 });
  await b.close();
  await solved(() => press(a, 'Skip'), a);
  await a.context().close();
});

test('survival online: one shared run, and the review for everybody', async ({ browser }) => {
  const [a, b] = await room(browser);
  await choose(a, 'Survival');
  await expect(b.getByText('Survival')).toBeVisible();
  await press(a, 'Start');
  for (const p of [a, b]) await expect(p.getByRole('meter', { name: 'Energy' })).toBeVisible({ timeout: 20_000 });
  for (const p of [a, b]) await expect(p.getByRole('region', { name: 'Review' })).toBeVisible({ timeout: 40_000 }); // nobody answers
  await a.context().close(); await b.context().close();
});

test('a player who goes back is told so and can return or leave; the host can end a stuck game', async ({ browser }) => {
  const [a, b] = await room(browser);
  await press(a, 'Start');
  await expect(question(b)).toBeVisible({ timeout: 20_000 });

  await b.goBack();
  const bar = b.getByRole('complementary', { name: 'Your room' });
  await expect(bar).toBeVisible();
  await bar.getByRole('link', { name: 'Return' }).click();
  await expect(question(b)).toBeVisible();

  await press(a, 'Skip');
  await solved(() => a.getByRole('button', { name: 'Skip Ben' }).click({ timeout: 25_000 }), a);
  await b.goBack();
  await bar.getByRole('button', { name: 'Leave' }).click();
  await expect(bar).toHaveCount(0);
  await expect(a.getByText('Ben left')).toBeVisible();
  await round(a, 2);
  await solved(() => press(a, 'Skip'), a); // nobody left to wait for

  await press(a, 'Home');
  await press(a, 'End game');
  await expect(a.getByRole('button', { name: 'Rematch' })).toBeVisible({ timeout: 15_000 });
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

test('sound can be turned off and stays off; profiles are in Settings', async ({ page }) => {
  await page.goto('./');
  const sound = page.getByRole('button', { name: 'Sound' });
  await expect(sound).toHaveAttribute('aria-pressed', 'true');
  await sound.click();
  await page.reload();
  await expect(sound).toHaveAttribute('aria-pressed', 'false');
  await page.goto('#/settings');
  await expect(page.getByRole('heading', { name: 'Profiles' })).toBeVisible();
});

test('Customize: minigames, places and Start fit one screen; on a phone places are added in a list of their own', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./#/customize/survival');
  for (const what of [page.getByRole('checkbox', { name: 'Match up' }), page.getByRole('radio', { name: 'Countries' }), page.getByRole('button', { name: 'Options' }), page.getByRole('button', { name: 'Start', exact: true })]) await expect(what).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('Search places')).toHaveCount(0);
  await press(page, 'Add');
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Europe' }).check({ force: true });
  await press(page, 'Done');
  await press(page, 'Remove World');
  await expect(page.getByRole('button', { name: 'Remove Europe' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove World' })).toHaveCount(0);
});
