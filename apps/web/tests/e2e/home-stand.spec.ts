import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';

/**
 * The home page's stand (T-2400, D-630) in a real browser, without an API:
 * the header's one home link lies over the stand's logo, on a phone the
 * header lies over the stand, scrolling past it brings the header with its
 * logo, nothing moves on the way in, and it is gone on every other page.
 */

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const box = async (page: Page, selector: string) =>
  (await page.locator(selector).first().boundingBox())!;

const SIZES = [
  [320, 700, 84],
  [390, 844, 84],
  [800, 1000, 84],
  [1024, 800, 104],
  [1440, 900, 104],
] as const;

for (const locale of ['en', 'fa'] as const) {
  for (const [width, height, tall] of SIZES) {
    test(`/${locale} at ${width}px: the stand, then the header with its logo`, async ({ page }) => {
      // From the first frame: where the header's foot is, and what moved: the
      // stand in any way, the header up or down. The nav's words settle a few
      // pixels along the row when their face arrives, as they always have, and
      // the page's own text below is not theirs.
      await page.addInitScript(() => {
        const seen = { feet: [] as number[], moved: [] as string[] };
        (window as unknown as { stand: typeof seen }).stand = seen;
        const look = () => {
          const foot = document.querySelector('.site-header')?.getBoundingClientRect().bottom;
          if (foot !== undefined && window.scrollY === 0 && !seen.feet.includes(foot)) {
            seen.feet.push(foot);
          }
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const { sources } = entry as unknown as {
              sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[];
            };
            for (const { node, previousRect, currentRect } of sources) {
              const element = node instanceof Element ? node : node?.parentElement;
              const down = Math.abs(currentRect.top - previousRect.top) >= 1;
              if (element?.closest(down ? '.site-header, .home-stand' : '.home-stand')) {
                seen.moved.push(element.outerHTML);
              }
            }
          }
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}`);
      await page.evaluate(() => document.fonts.ready);
      expect((await box(page, '.home-stand')).height).toBe(tall);
      await expect(page.getByTestId('home-slogan')).toHaveText('Where football thinks together');

      // The one home link is over the stand's logo; the header's own logo is not drawn.
      const logo = await box(page, '.home-stand-logo');
      const home = await box(page, '[data-testid="nav-home"]');
      expect(home.x).toBeLessThanOrEqual(logo.x + 1);
      expect(home.x + home.width).toBeGreaterThanOrEqual(logo.x + logo.width - 1);
      expect(home.y).toBeLessThan(logo.y + logo.height / 2);
      await expect(page.locator('.site-header .site-logo')).toBeHidden();

      // Nothing of it moved on the way in, and it pushed nothing down.
      const seen = await page.evaluate(
        () => (window as unknown as { stand: { feet: number[]; moved: string[] } }).stand,
      );
      expect(seen.moved).toEqual([]);
      expect(seen.feet).toEqual([width < 1024 ? tall : tall + 56]);

      const slogan = await box(page, '.home-stand-slogan');
      expect(slogan.x).toBeGreaterThanOrEqual(0);
      expect(slogan.x + slogan.width).toBeLessThanOrEqual(width);
      const apart =
        slogan.y >= logo.y + logo.height - 1 ||
        slogan.x >= logo.x + logo.width ||
        slogan.x + slogan.width <= logo.x;
      expect(apart, 'the slogan is clear of the logo').toBe(true);

      // Scrolled past it, the header is at the top with its own logo.
      const before = await page.evaluate(() => document.documentElement.scrollHeight);
      await page.evaluate(() => window.scrollTo(0, 400));
      await expect(page.locator('.site-header')).toHaveAttribute('data-stuck', '');
      await expect(page.locator('.site-header .site-logo')).toBeVisible();
      await expect.poll(async () => Math.round((await box(page, '.site-header')).y)).toBe(0);
      expect(Math.round((await box(page, '.site-header')).height)).toBe(width < 768 ? 48 : 56);
      // The page is as tall as before: the header took no room and left none.
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(before);

      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(page.locator('.site-header')).not.toHaveAttribute('data-stuck', '');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`the home page passes axe with the stand, ${theme}`, async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: 'fmip_theme', value: theme, url: baseURL ?? '' }]);
    await page.goto('/en');
    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
}

// Under 28rem of height the header does not stick and has no layer of its own
// (T-1759): the stand must not take the presses meant for it.
for (const [width, height] of [
  [844, 390],
  [640, 400],
] as const) {
  test(`at ${width} x ${height} the Menu and search over the stand can be pressed`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/en');
    await page.getByTestId('nav-menu').locator(':scope > summary').click({ timeout: 5000 });
    await expect(page.getByTestId('nav-matches')).toBeVisible();
    await page.getByTestId('nav-menu').locator(':scope > summary').click({ timeout: 5000 });
    await page.getByTestId('nav-search').click({ timeout: 5000 });
    await expect(page).toHaveURL(/\/en\/search$/);
  });
}

test('in lite mode the slogan is words and the seats are not there', async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: 'fmip_lite', value: 'on', url: baseURL ?? '' }]);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/fa');
  const words = page.getByTestId('home-slogan').locator('span');
  const { width, height } = (await words.boundingBox())!;
  expect(width).toBeGreaterThan(100);
  expect(height).toBeGreaterThan(10);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
  ).toBeLessThanOrEqual(0);
});

test('with the reader’s colours forced the slogan is words and the header has its line', async ({
  page,
}) => {
  const drawings: string[] = [];
  page.on('request', (request) => {
    if (/(seats|glow|slogan)[^/]*\.svg/.test(request.url())) drawings.push(request.url());
  });
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/en', { waitUntil: 'networkidle' });
  expect(
    (await page.getByTestId('home-slogan').locator('span').boundingBox())!.width,
  ).toBeGreaterThan(100);
  await expect(page.locator('.site-header')).toHaveCSS('border-bottom-width', '1px');
  // The seats are not painted there, so they are not asked for either (T-2401).
  expect(drawings).toEqual([]);
  // With the page's own colours they are: the names above are still theirs.
  await page.emulateMedia({ forcedColors: 'none' });
  await expect.poll(() => drawings.length).toBeGreaterThan(1);
});

test('the competitions panel ends inside the window under the stand', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/en');
  const frame = page.locator('#competitions-menu .page-frame');
  await expect(async () => {
    await page.getByTestId('nav-competitions').click();
    await expect(frame).toBeVisible({ timeout: 1000 });
  }).toPass();
  expect(await frame.evaluate((element) => parseFloat(getComputedStyle(element).maxHeight))).toBe(
    720 - 11.5 * 16,
  );
});

test('leaves with the home page, and the header with it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en');
  await expect(page.getByTestId('home-stand')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(page.locator('.site-header')).toHaveAttribute('data-stuck', '');
  await page.getByTestId('tab-leagues').click();
  await expect(page).toHaveURL(/\/en\/competitions$/);
  await expect(page.getByTestId('home-stand')).toHaveCount(0);
  await expect(page.locator('.site-header')).not.toHaveAttribute('data-stuck', '');
  await expect(page.locator('.site-header .site-logo')).toBeVisible();
});

test('on a phone the Menu opens over the stand, and its links are reached', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en');
  await page.getByTestId('nav-menu').locator(':scope > summary').click();
  await expect(page.getByTestId('nav-sign-in')).toBeVisible();
  // Under the stand the panel is shorter; past it, as tall as on every page (T-2401).
  const tallest = () =>
    page
      .locator('.site-menu-panel')
      .evaluate((element) => parseFloat(getComputedStyle(element).maxHeight));
  expect(await tallest()).toBe(844 - 10.5 * 16);
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(page.locator('.site-header')).toHaveAttribute('data-stuck', '');
  expect(await tallest()).toBe(844 - 8.25 * 16);
  await page.getByTestId('nav-model').click();
  await expect(page).toHaveURL(/\/en\/model-accuracy$/);
});

for (const locale of ['en', 'fa'] as const) {
  test(`the magnifier opens into the field, and its suggestions are not clipped, ${locale}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/${locale}`);
    const form = page.getByTestId('nav-search-form');
    expect((await form.boundingBox())!.width).toBe(44);
    // The field's own code arrives after the page: typed again until it answers.
    const list = page.getByTestId('search-suggest-box');
    await expect(async () => {
      await page.getByTestId('nav-search-input').fill('');
      await page.getByTestId('nav-search-input').fill('Arsenal');
      await expect(list).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect.poll(async () => (await form.boundingBox())!.width).toBe(288);
    // On top at its own middle: a clipped or covered list is "visible" to the DOM alone.
    expect(
      await list.evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
    ).toBe(true);
  });
}
