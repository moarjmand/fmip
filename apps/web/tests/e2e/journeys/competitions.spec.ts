import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * The All competitions page with the seed behind it (T-1433, T-2293): every
 * competition once, by region, at every width; it filters by name or country
 * as the reader types, and opens a competition's page. Keyboard and axe included. The competitions bar that once led here
 * (the matchday rail, T-1624) gave way to the moments rail (T-1642, D-300,
 * `moments-rail.spec.ts`).
 */

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const LA_LIGA = '00000000-0000-4000-8000-000000000202';
const WORLD_CUP = '00000000-0000-4000-8000-000000000206';

test.describe('All competitions page', () => {
  const FILTER = 'Filter competitions';

  test('lists every competition once, and filters as the reader types', async ({ page }) => {
    await page.goto('/en/competitions');
    const list = page.getByTestId('competitions-list');
    const rows = list.getByTestId('competitions-menu-item');
    for (const id of [PREMIER_LEAGUE, LA_LIGA, WORLD_CUP])
      await expect(page.locator(`main [data-competition="${id}"]`)).toHaveCount(1);

    // A country's name finds its competitions; a competition's name finds it.
    await page.getByRole('main').getByLabel(FILTER).fill('spain');
    await expect(rows).toHaveCount(1);
    await expect(list.locator(`[data-competition="${LA_LIGA}"]`)).toBeVisible();
    await expect(page).toHaveURL(/\?q=spain$/);

    await page.getByRole('main').getByLabel(FILTER).fill('nothing like this');
    await expect(list.getByTestId('competitions-menu-no-match')).toBeVisible();

    await page.getByRole('main').getByLabel(FILTER).fill('liga');
    await list.locator(`[data-competition="${LA_LIGA}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/en/competition/${LA_LIGA}`));
  });

  test('stands in columns on a desktop, each group whole', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/en/competitions');
    const boxes = await page
      .getByTestId('competitions-list')
      .getByTestId('competitions-menu-group')
      .evaluateAll((groups) => groups.map((g) => [g.getClientRects().length, g.offsetLeft]));
    expect(boxes.every(([pieces]) => pieces === 1)).toBe(true);
    expect(new Set(boxes.map(([, start]) => start)).size).toBeGreaterThan(1);
  });

  test('answers a shared address on the server, an older one of a country too', async ({
    page,
  }) => {
    const rows = page.getByTestId('competitions-list').getByTestId('competitions-menu-item');
    await page.goto('/en/competitions?q=premier');
    await expect(page.getByRole('main').getByLabel(FILTER)).toHaveValue('premier');
    await expect(rows).toHaveCount(1);
    await page.goto('/en/competitions?country=ENG');
    await expect(page.getByRole('main').getByLabel(FILTER)).toHaveValue('England');
    await expect(rows).toHaveCount(2);
    // A country we do not follow opens the whole list, not an empty one.
    await page.goto('/en/competitions?country=atlantis');
    expect(await rows.count()).toBeGreaterThan(2);
  });

  test('is in Persian on /fa', async ({ page }) => {
    await page.goto('/fa/competitions?country=eng');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(
      page.getByTestId('competitions-list').getByTestId('competitions-menu-item'),
    ).toHaveCount(2);
  });

  test.describe('without a script', () => {
    test.use({ javaScriptEnabled: false });

    test('the filter is a form the server answers', async ({ page }) => {
      await page.goto('/en/competitions');
      const filter = page.getByRole('main').getByLabel(FILTER);
      await filter.fill('spain');
      await filter.press('Enter');
      await expect(page).toHaveURL(/\/en\/competitions\?q=spain$/);
      await expect(
        page.getByTestId('competitions-list').getByTestId('competitions-menu-item'),
      ).toHaveCount(1);
    });
  });

  for (const width of [1280, 360]) {
    test(`passes axe at ${width}px, target-size included`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/en/competitions');
      await expect(
        page.getByTestId('competitions-list').getByTestId('competitions-menu-item').first(),
      ).toBeVisible();
      const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(
        results.violations.map(
          (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
        ),
      ).toEqual([]);
      // Nothing scrolls the page sideways; the bar scrolls inside itself.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
