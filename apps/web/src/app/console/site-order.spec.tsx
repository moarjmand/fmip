import type { ConsoleSiteOrderResponse } from '@fmip/contracts';
import type * as ReactModule from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consoleLangOf } from '@/lib/console-lang';
import { ConsoleLangProvider } from './lang-context';
import { SITE_COMPETITIONS, orderAnswer } from './site.fixture';
import type { SiteChangeState } from './site-offers';

/**
 * The competitions' order on the console (T-2307, D-590): each row moved by
 * button, a review that says every move before it is saved, and an answer for
 * each way the save can end.
 */

const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };
const world = vi.hoisted(() => ({
  work: null as {
    under?: unknown;
    draft: string[] | null;
    review: boolean;
    from?: string[];
    touched?: string[];
  } | null,
  state: null as unknown,
  asked: [] as { path: string; init: unknown }[],
  answer: null as unknown,
  read: 0,
  lang: undefined as 'en' | undefined,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: world.lang }) }),
}));

vi.mock('react', async (original) => {
  const react = await original<typeof ReactModule>();
  return {
    ...react,
    useActionState: (_: unknown, first: unknown) => [world.state ?? first, () => undefined, false],
    // The editor's own state, set by a test to the draft it is about.
    useState: (first: unknown) => {
      const state = react.useState(first);
      return world.work !== null && first !== null && typeof first === 'object' && 'draft' in first
        ? [{ ...first, ...world.work }, () => undefined]
        : state;
    },
  };
});
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`TO ${to}`);
  },
}));
vi.mock('next/cache', () => ({
  revalidatePath: () => {
    world.read += 1;
  },
}));
vi.mock('@/lib/console-base', () => ({ consoleUrl: (path: string) => Promise.resolve(path) }));
vi.mock('@/lib/console-api', () => ({
  consoleCall: (path: string, init: unknown) => {
    world.asked.push({ path, init });
    return Promise.resolve(world.answer);
  },
}));

const { OrderEditor } = await import('./site-order');
const { ORDER_CHANGED } = await import('./site-words');
const { saveSiteOrder } = await import('@/lib/console-site-actions');

const ids = SITE_COMPETITIONS.map((one) => one.id);
const draw = (over: Partial<ConsoleSiteOrderResponse> = {}, may = true) =>
  renderToStaticMarkup(
    <ConsoleLangProvider lang={consoleLangOf(world.lang)}>
      <OrderEditor data={orderAnswer(over)} may={may} />
    </ConsoleLangProvider>,
  );
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

beforeEach(() => {
  world.work = null;
  world.state = null;
  world.asked = [];
  world.read = 0;
  world.lang = undefined;
});

describe('the list (T-2307)', () => {
  it('gives each placed row its place, both steps and a jump, all named', () => {
    const html = draw();
    expect(html).toContain('جای‌دار (۵)');
    expect(html).toContain('بدون جا (۳)');
    expect(html).toContain('aria-label="لالیگا یکی بالاتر"');
    expect(html).toContain('aria-label="لالیگا یکی پایین‌تر"');
    expect(html).toContain('aria-label="جای لالیگا"');
    expect(html.match(/<select/g)).toHaveLength(5);
    // The first cannot go up nor the last down; the button stays, so the keyboard is not lost.
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
    expect(html).not.toContain('draggable');
    // Nothing to save, so nothing says there is.
    expect(html).not.toContain('مرور و ذخیره');
  });

  it('only reads without the right, and says when the list is empty', () => {
    const html = draw({}, false);
    expect(html).not.toMatch(/<select|<button/);
    expect(html).toContain('لالیگا');
    expect(draw({ locale: 'en', own: false, placed: [], unplaced: SITE_COMPETITIONS })).toContain(
      'پیرو ترتیب پیش‌فرض است',
    );
  });

  it('counts what was moved by hand, and marks where it was', () => {
    world.work = { draft: [ids[4]!, ...ids.slice(0, 4)], review: false };
    const html = text(draw());
    expect(html).toContain('۱ جابه‌جایی ذخیره‌نشده');
    expect(html).toContain('سری آ ایتالیا · جای ذخیره‌شده: ۵');
  });

  it('offers the list before the last change, when it was recorded', () => {
    expect(draw()).toContain('ترتیب قبلی را بیاور');
    const { last } = orderAnswer();
    expect(draw({ last: { ...last!, before: null } })).toContain(
      'ثبت نشده است و نمی‌شود برش گرداند',
    );
    for (const before of [null, [], ids.slice(0, 5)])
      expect(draw({ last: { ...last!, before } }), String(before)).not.toContain(
        'ترتیب قبلی را بیاور',
      );
    // English emptied is English following the default order again.
    expect(draw({ locale: 'en', last: { ...last!, before: [] } })).toContain('ترتیب قبلی را بیاور');
  });
});

describe('the review (T-2307)', () => {
  it('says every move, whom it reaches, and sends the list it was made from', () => {
    world.work = { draft: [ids[4]!, ids[0]!, ids[1]!, ids[2]!, ids[6]!], review: true };
    const html = draw();
    const said = text(html);
    for (const words of [
      'سری آ : از ۵ به ۱',
      'لوشامپیونه : جای ۵ را می‌گیرد',
      'لالیگا : از جای ۴ برداشته می‌شود',
      '۳ رقابت دیگر فقط برای باز شدن جا',
      'برای خواننده‌های فارسی و هر زبانی که ترتیب خودش را ندارد',
      'شش رقابت اول، بازی بزرگ صفحه‌ی اول را هم تعیین می‌کنند',
      'پست روزانه‌ی تلگرام',
    ])
      expect(said, words).toContain(words);
    const hidden = (name: string) =>
      JSON.parse(
        new RegExp(`name="${name}" value="([^"]*)"`).exec(html)![1]!.replaceAll('&quot;', '"'),
      ) as string[];
    expect(hidden('seen')).toEqual(ids.slice(0, 5));
    expect(hidden('order')).toEqual(world.work.draft);
    expect(html).toContain('name="reason"');

    world.lang = 'en';
    const english = draw();
    for (const words of [
      'سری آ : from 5 to 1',
      'لوشامپیونه : takes place 5',
      'لالیگا : leaves place 4',
      '3 other competitions only move up or down to make room',
      'for Persian readers and every language that has no order of its own',
    ])
      expect(text(english), words).toContain(words);
    expect(hidden('order')).toEqual(world.work.draft);
  });

  it('names the one that was moved, not the neighbour it changed places with', () => {
    const draft = [ids[0]!, ids[1]!, ids[2]!, ids[4]!, ids[3]!];
    world.work = { draft, review: true, touched: [ids[4]!] };
    expect(text(draw())).toContain('سری آ : از ۵ به ۴');
    world.work = { draft, review: true, touched: [ids[3]!] };
    expect(text(draw())).toContain('لالیگا : از ۴ به ۵');
  });

  it('says when English gets an order of its own, and when it gives it up', () => {
    world.work = { draft: [ids[0]!], review: true };
    expect(draw({ locale: 'en', own: false, placed: [], unplaced: SITE_COMPETITIONS })).toContain(
      'دیگر پیرو ترتیب پیش‌فرض نیست'.replace('دیگر ', 'این زبان '),
    );
    world.work = { draft: [], review: true };
    expect(draw({ locale: 'en' })).toContain('دوباره همان ترتیب پیش‌فرض را می‌بینند');
  });

  it('keeps the draft when the order changed meanwhile, and goes back to the list', () => {
    world.work = { under: NOTHING, draft: [ids[4]!, ...ids.slice(0, 4)], review: true };
    world.state = { error: 'عوض شده است', done: null, section: 'order', conflict: true };
    const html = draw();
    expect(html).toContain(ORDER_CHANGED.fa);
    expect(html).toContain('۱ جابه‌جایی ذخیره‌نشده');
    // Any other refusal stays in the review, beside the reason.
    world.state = { error: 'سقف این ساعت پر است', done: null, section: 'order', conflict: false };
    expect(draw()).toContain('مرور پیش از ذخیره');
    // Saved: the draft is over, and the list is the one that was read again.
    world.state = { error: null, done: 'ترتیب ذخیره شد.', section: 'order', conflict: false };
    expect(draw()).toContain('ترتیب ذخیره شد.');
    expect(draw()).not.toMatch(/جابه‌جایی ذخیره‌نشده|مرور پیش از ذخیره/);
  });
});

describe('an order that changed under a draft (T-2307)', () => {
  // The page is read again by itself once it is old: what it then shows was
  // never seen by who made the draft, and must not be sent as if it was.
  it('is said, and the review is closed before it can be saved', () => {
    const draft = [ids[4]!, ...ids.slice(0, 4)];
    world.work = { draft, review: true, from: ids.slice(0, 5) };
    expect(draw()).toContain('مرور پیش از ذخیره');
    expect(draw()).not.toContain(ORDER_CHANGED.fa);

    world.work = { draft, review: true, from: [ids[1]!, ids[0]!, ...ids.slice(2, 5)] };
    const html = draw();
    expect(html).toContain(ORDER_CHANGED.fa);
    expect(html).not.toContain('name="seen"');
    expect(html).toContain('مرور و ذخیره');
  });

  it('is said to be the draft already, when it is', () => {
    world.work = { draft: ids.slice(0, 5), review: true, from: ids.slice(0, 4) };
    expect(draw()).not.toMatch(/جابه‌جایی ذخیره‌نشده|عوض شده است|مرور پیش از ذخیره/);
    expect(draw()).toContain('همان است که چیده بودید');
  });
});

describe('saving (T-2307)', () => {
  const save = (answer: unknown, fields: Record<string, string> = {}) => {
    world.answer = answer;
    const form = new FormData();
    for (const [key, value] of Object.entries({
      for: '',
      order: JSON.stringify(['b', 'a']),
      seen: JSON.stringify(['a', 'b']),
      reason: 'شروع فصل',
      ...fields,
    }))
      form.set(key, value);
    return saveSiteOrder(NOTHING, form);
  };

  it('sends the whole list to its own order', async () => {
    const ok = { ok: true, status: 200, data: { changed_at: '', moved: 2 } };
    expect(await save(ok)).toMatchObject({ error: null, conflict: false });
    await save(ok, { for: 'en' });
    await save(ok, { for: 'x&y=1' });
    expect(world.asked.map((one) => one.path)).toEqual([
      'site/order',
      'site/order?for=en',
      'site/order',
    ]);
    expect(world.asked[0]!.init).toEqual({
      method: 'PUT',
      body: { reason: 'شروع فصل', order: ['b', 'a'], seen: ['a', 'b'] },
    });
    expect(world.read).toBe(3);
  });

  it('says a refusal, and reads the page again when the order had changed', async () => {
    const no = (status: number) => ({ ok: false, status, error: null });
    expect((await save(no(403))).error).toContain('اجازه');
    expect((await save(no(429))).error).toContain('سقف');
    expect(world.read).toBe(0);
    expect(await save(no(409))).toMatchObject({ conflict: true, done: null });
    expect(world.read).toBe(1);
    await expect(save(no(401))).rejects.toThrow('TO /login');
    const sent = world.asked.length;
    for (const order of ['', '{}', '[1]', 'x'])
      expect((await save(no(200), { order })).error, order).toBeTruthy();
    expect(world.asked).toHaveLength(sent);
  });
});
