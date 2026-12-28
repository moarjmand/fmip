import { type Page, expect, test } from '@playwright/test';

/**
 * The search results page after a search (T-1850, D-435's design, option B):
 * the heading names the term, and a compact field with it stays under the
 * heading at every width, without the button: the header's own field is a
 * magnifier until it is asked for (T-2400, D-630), and holds the term too.
 * The empty page keeps its field and button. The suite
 * runs without the API, so the results themselves say unreachable; the
 * frame around them is what is checked here.
 */

/** Waits until React has taken the field over (hydration). */
async function hydrated(page: Page, testId: string) {
  await page.waitForFunction(
    (id) => {
      const field = document.querySelector(`[data-testid="${id}"]`);
      return field !== null && Object.keys(field).some((key) => key.startsWith('__reactFiber'));
    },
    testId,
    { timeout: 30_000 },
  );
}

test.describe('the search results frame', () => {
  // The header field reads the address in the page's script: never Lite.
  test.beforeEach(async ({ context, baseURL }) => {
    await context.addCookies([{ name: 'fmip_lite', value: 'off', url: baseURL ?? '' }]);
  });

  test('names the term and shows a field with it from 1280px too', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/en/search?q=man%20utd');
    await expect(page.getByTestId('title')).toHaveText('Results for “man utd”');
    await expect(page.getByTestId('search-input')).toBeVisible();
    await expect(page.getByTestId('search-input')).toHaveValue('man utd');
    await expect(page.getByTestId('search-form').getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('nav-search-input')).toHaveValue('man utd');
  });

  test('keeps a compact field without the button on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/fa/search?q=%D9%85%D9%86%DA%86%D8%B3%D8%AA%D8%B1');
    await expect(page.getByTestId('title')).toHaveText('نتایج برای «منچستر»');
    const form = page.getByTestId('search-form');
    await expect(form).toBeVisible();
    await expect(page.getByTestId('search-input')).toHaveValue('منچستر');
    await expect(form.getByRole('button')).toHaveCount(0);
    expect((await page.getByTestId('search-input').boundingBox())!.height).toBeGreaterThanOrEqual(
      44,
    );
  });

  test('keeps the field and the button on the empty page, and the header field empty', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/en/search');
    await expect(page.getByTestId('title')).toHaveText('Search');
    await expect(page.getByTestId('search-form')).toBeVisible();
    await expect(page.getByTestId('search-form').getByRole('button')).toBeVisible();
    await expect(page.getByTestId('nav-search-input')).toHaveValue('');
  });

  test('leaves the term behind when the reader goes to another page', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/en/search?q=arsenal');
    await hydrated(page, 'nav-search-input');
    await expect(page.getByTestId('nav-search-input')).toHaveValue('arsenal');
    await page.getByTestId('nav-matches').click();
    await expect(page).toHaveURL(/\/en\/scores/);
    await expect(page.getByTestId('nav-search-input')).toHaveValue('');
  });
});
