import { expect, test } from '@playwright/test';
import { member, registerAndVerify } from './members';

/**
 * A member's own profile header at 375 px with the longest name and handle
 * the API takes (T-1977): a username of 20 characters and a display name of
 * 50, neither with anywhere to break. Before, the name pushed «ویرایش نمایه» /
 * "Edit profile" out of shape, and on /fa the handle sat in an outer isolate
 * that aligned it to the left. Now the name and the handle wrap as every name
 * does (`NAME_WRAP`, D-395), the link stays whole on one line, nothing leaves
 * the page, and the handle reads `@name` at the start of its line in English
 * and in Persian.
 */

const RUN = Date.now().toString(36);
const LONGEST_NAME = 'Abcdefghijklmnopqrstuvwxyz0123456789Abcdefghijklmn';

test.use({ viewport: { width: 375, height: 812 } });

test('the longest name on the member’s own profile at 375 px: no overflow, the link whole, the handle at the start', async ({
  page,
}) => {
  const who = member(RUN, 'longnam', LONGEST_NAME);
  expect(who.username.length, who.username).toBe(20);
  expect(LONGEST_NAME).toHaveLength(50);
  await registerAndVerify(page, who);

  for (const locale of ['en', 'fa'] as const) {
    await page.goto(`/${locale}/u/${who.username}`);
    await expect(page.getByTestId('profile-name')).toHaveText(LONGEST_NAME);
    const handle = page.getByTestId('profile-handle');
    await expect(handle).toHaveText(`@${who.username}`);
    await expect(page.getByTestId('profile-edit')).toHaveText(
      locale === 'fa' ? 'ویرایش نمایه' : 'Edit profile',
    );

    /**
     * The lines the link's words take, and the same with the link held to its
     * narrowest (`min-content`, which puts each word on a line of its own):
     * the second proves the count sees a link that wraps. The link is a flex
     * item, so its own box is one rect however many lines it holds; a Range
     * over its contents gives a rect per line, whose distinct tops are its lines.
     */
    const edit = await page.evaluate(() => {
      const link = document.querySelector<HTMLElement>('[data-testid="profile-edit"]')!;
      const lines = () => {
        const range = document.createRange();
        range.selectNodeContents(link);
        const tops = [...range.getClientRects()]
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => r.top)
          .sort((a, b) => a - b);
        return tops.filter((top, i) => i === 0 || top - tops[i - 1]! > 4).length;
      };
      const whole = lines();
      const before = link.style.inlineSize;
      link.style.inlineSize = 'min-content';
      const narrowest = lines();
      link.style.inlineSize = before;
      return { whole, narrowest, again: lines() };
    });
    expect(edit.narrowest, `${locale}: the line count cannot see a wrapped link`).toBeGreaterThan(
      1,
    );
    expect(edit.whole, `${locale}: "Edit profile" breaks over lines`).toBe(1);
    expect(edit.again, locale).toBe(1);

    const found = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const name = document.querySelector<HTMLElement>('[data-testid="profile-name"]')!;
      const handle = document.querySelector<HTMLElement>('[data-testid="profile-handle"]')!;
      const edit = document.querySelector<HTMLElement>('[data-testid="profile-edit"]')!;
      const header = name.closest('header')!;
      const column = name.parentElement!;
      const isolate = handle.querySelector('bdi')!;
      // An inline box gives a rect per line, and per text node on a line
      // (`@` and the name are two): its first line is the rects at its top.
      const rects = [...isolate.getClientRects()];
      const firstLine = rects.filter((r) => Math.abs(r.top - rects[0]!.top) < 1);
      return {
        page: {
          scroll: document.documentElement.scrollWidth,
          client: document.documentElement.clientWidth,
        },
        header: { start: box(header).left, end: box(header).right },
        column: { left: box(column).left, right: box(column).right },
        name: { scroll: name.scrollWidth, client: name.clientWidth },
        handle: {
          scroll: handle.scrollWidth,
          client: handle.clientWidth,
          direction: getComputedStyle(handle).direction,
          isolate: getComputedStyle(isolate).direction,
          firstLeft: Math.min(...firstLine.map((r) => r.left)),
          firstRight: Math.max(...firstLine.map((r) => r.right)),
          // The `@` is the first text of the isolate: left of the name when left to right.
          atFirst: rects[0]!.left === Math.min(...firstLine.map((r) => r.left)),
          // No outer isolate of its own between the handle and the column.
          parent: handle.parentElement === column,
        },
        edit: {
          left: box(edit).left,
          right: box(edit).right,
          scroll: edit.scrollWidth,
          client: edit.clientWidth,
        },
        dir: document.documentElement.dir,
      };
    });

    expect(found.page.scroll, `${locale}: the page scrolls sideways`).toBeLessThanOrEqual(
      found.page.client,
    );
    // The name and the handle wrap inside their column, never past it.
    expect(found.name.scroll, `${locale}: the name overflows`).toBeLessThanOrEqual(
      found.name.client,
    );
    expect(found.handle.scroll, `${locale}: the handle overflows`).toBeLessThanOrEqual(
      found.handle.client,
    );
    // The link is whole: not cut, inside the header and the viewport.
    expect(found.edit.scroll, `${locale}: "Edit profile" is cut`).toBeLessThanOrEqual(
      found.edit.client + 0.5,
    );
    expect(found.edit.left, locale).toBeGreaterThanOrEqual(found.header.start - 0.5);
    expect(found.edit.right, locale).toBeLessThanOrEqual(found.header.end + 0.5);
    expect(found.edit.right, locale).toBeLessThanOrEqual(found.page.client);
    // `@name` left to right, in a line of the page's own direction, at its start.
    expect(found.dir).toBe(locale === 'fa' ? 'rtl' : 'ltr');
    expect(found.handle.parent, `${locale}: an isolate around the handle`).toBe(true);
    expect(found.handle.direction).toBe(found.dir);
    expect(found.handle.isolate).toBe('ltr');
    expect(found.handle.atFirst, `${locale}: the handle does not read @name`).toBe(true);
    if (locale === 'fa') {
      expect(
        Math.abs(found.handle.firstRight - found.column.right),
        'fa: not at the start',
      ).toBeLessThan(1);
    } else {
      expect(
        Math.abs(found.handle.firstLeft - found.column.left),
        'en: not at the start',
      ).toBeLessThan(1);
    }

    // The phone's You tab leads to the member's own page (T-2282, D-570):
    // the same name whole, the picks to make on the first screen, Settings
    // a tap away, nothing sideways.
    await page.getByTestId('tab-you').click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/you$`));
    await expect(page.getByTestId('you-name')).toHaveText(LONGEST_NAME);
    await expect(page.getByTestId('tab-you')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('you-picks-cta')).toBeInViewport();
    await expect(page.getByTestId('you-not-rated')).toBeVisible();
    await expect(page.getByTestId('you-settings')).toHaveAttribute('href', `/${locale}/settings`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      `${locale}: the member's own page scrolls sideways`,
    ).toBeLessThanOrEqual(0);
  }
});
