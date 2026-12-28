import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConsoleRobotOutcome } from '@fmip/contracts';
import type * as ReactModule from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import { ConsoleLangProvider } from './lang-context';
import { ROBOT_REASONS, robotName, robotOffer } from './robot-words';
import { reasonWords } from './site-words';
import { auditReasonWords } from './words';
import { ROBOTS, ROBOT_CALLS, ROBOT_DATA, robotAnswer, robotsAnswer } from './robots.fixture';
import type { SiteChangeState } from './site-offers';
import { SITE_NOW, before } from './site.fixture';

/**
 * The page «ربات‌های سایت» (T-2363, D-615): each robot's rule and record, a
 * record too small for a percentage only counted, and changes that say what
 * they will do. Unread, read-only, empty and refused are each said.
 */

const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };
const world = vi.hoisted(() => ({
  state: { error: null, done: null, section: null, conflict: false } as unknown,
  answer: null as unknown,
  asked: [] as { path: string; body: unknown }[],
  read: 0,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useActionState: () => [world.state, () => undefined, false],
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  notFound: () => {
    throw new Error('NOT FOUND');
  },
  redirect: (to: string) => {
    throw new Error(`TO ${to}`);
  },
}));
vi.mock('next/cache', () => ({
  revalidatePath: () => {
    world.read += 1;
  },
}));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-base', () => ({ consoleUrl: (path: string) => Promise.resolve(path) }));
vi.mock('@/lib/console-api', () => ({
  consoleCall: (path: string, init: { body?: unknown } = {}) => {
    world.asked.push({ path, body: init.body });
    return Promise.resolve(world.answer);
  },
  consoleRobots: () => Promise.resolve(world.answer),
  consoleRobot: (name: string, query: string, lang: string) => {
    world.asked.push({ path: `${name}?${query}`, body: lang });
    return Promise.resolve(world.answer);
  },
}));

const { RobotPage, RobotsOverview } = await import('./robots-page');
const { changeRobots } = await import('@/lib/console-robots-actions');
const { default: ListPage } = await import('./(app)/robots/page');
const { default: OnePage } = await import('./(app)/robots/[name]/page');

const { fa } = CONSOLE_T;
const draw = (page: ReactNode, lang: ConsoleLang = 'fa') =>
  renderToStaticMarkup(<ConsoleLangProvider lang={lang}>{page}</ConsoleLangProvider>);
const overview = (over: Parameters<typeof robotsAnswer>[0] = {}, lang: ConsoleLang = 'fa') =>
  draw(<RobotsOverview data={robotsAnswer(over)} />, lang);
const one = (
  over: Parameters<typeof robotAnswer>[0] = {},
  outcome: ConsoleRobotOutcome | null = null,
  lang: ConsoleLang = 'fa',
) => draw(<RobotPage data={robotAnswer(over)} outcome={outcome} />, lang);
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*aria-expanded[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]!));
/** The rows of the records' table, in their order. */
const rows = (html: string): string[] =>
  [...html.matchAll(/<tr class[^>]*>(.*?)<\/tr>/g)].map((m) => text(m[1]!));
const without = (name: string, over: object) =>
  ROBOTS.map((robot) => (robot.name === name ? { ...robot, ...over } : robot));

beforeEach(() => {
  world.state = NOTHING;
  world.answer = null;
  world.asked = [];
  world.read = 0;
});

describe('the words of the robots (T-2363)', () => {
  it('has the names the command on the server gives them', () => {
    expect(ROBOTS).toHaveLength(12);
    for (const robot of ROBOT_DATA) {
      expect(robotName(robot, fa)).toBe(robot.display_name_fa);
      expect(robotName(robot, CONSOLE_T.en)).toBe(robot.display_name);
    }
  });

  it('has words for every reason the rules can give, and for no other', () => {
    const folder = join(import.meta.dirname, '../../../../api/src/modules/robots/internal');
    const rules = readdirSync(folder)
      .filter((file) => /^(rules|strength).*\.ts$/.test(file) && !file.endsWith('.spec.ts'))
      .map((file) => readFileSync(join(folder, file), 'utf8'))
      .join('\n');
    const given = new Set([...rules.matchAll(/pass: '([a-z_]+)'/g)].map((found) => found[1]!));
    expect(given.size).toBeGreaterThan(5);
    expect(Object.keys(ROBOT_REASONS).sort()).toEqual(
      [...given, 'late', 'locked', 'sides_turned'].sort(),
    );
  });
});

describe('all of them (T-2363)', () => {
  it('says how many work, how many visitors see, and when a match was last looked at', () => {
    const html = text(overview({ robots: without('wall', { acting: false }) }));
    for (const words of [
      'روشن‌اند ۱۱ ۱ ربات متوقف است',
      'بازدیدکننده‌ها می‌بینند ۰ همه پنهان‌اند',
      /جا مانده [۰-۹]+ بی‌پاسخ ماند، در کنار [۰-۹]+ پاسخ به‌موقع/.exec(html)?.[0] ?? 'no missed',
      '۱۲ دقیقه پیش',
      'جدا از مدل پیش‌بینی و جدا از امتیاز کاربران',
    ])
      expect(html, words).toContain(words);
    for (const robot of ROBOT_DATA)
      expect(html.replaceAll('\u2060', ''), robot.name).toContain(robot.rule_fa);
    // A score in a rule never breaks across two lines.
    expect(html).toMatch(/[۰-۹]\u2060–\u2060[۰-۹]/);
    expect(html).not.toMatch(/[۰-۹]–[۰-۹]\./);
  });

  it('orders the records by their share, and only counts those too small for one', () => {
    const [first, second, third, fourth, ...rest] = rows(overview());
    expect(first).toMatch(/^ربات فرم .*۲۴ از ۵۰/);
    expect(second).toMatch(/^ربات میزبان .*۲۵ از ۵۵/);
    expect(third).toMatch(/^ربات سکه .*۲۱ از ۶۰/);
    // Six of nine is two thirds, and says nothing yet.
    expect(fourth).toMatch(/^ربات موقعیت ۶ از ۹/);
    expect(fourth).not.toMatch(/٪|%/);
    expect(rest).toHaveLength(8);
    for (const row of rest) expect(row).toContain('هنوز نتیجه‌ای نیامده');
    expect(text(overview())).toContain('تا وقتی کمتر از ۳۰ نتیجه آمده باشد فقط شمار نوشته می‌شود');
  });

  it('draws the coin’s line across the bars only once the coin has a share', () => {
    const line = 'inset-inline-start:calc(35% - 1px)';
    // Three bars in their rows, and the same three under them on a phone.
    expect(overview().split(line)).toHaveLength(7);
    expect(text(overview())).toContain('خط عمودی، سهم «ربات سکه» است (۳۵٪)');
    expect(text(overview())).toContain('سکه، ۳۵٪');
    const young = overview({
      robots: without('coin', { record: { ...ROBOTS[0]!.record, settled: 9, outcome_right: 3 } }),
    });
    expect(young).not.toContain('inset-inline-start:calc(');
    expect(text(young)).not.toContain('خط عمودی');
  });

  it('offers what would change something: for all of them here, for one on its page', () => {
    expect(buttons(overview())).toEqual(['همه را متوقف کن… همه‌ی ربات‌ها']);
    expect(buttons(one())).toEqual(['متوقف کن… ربات فرم']);
    const over = { acting: false, shown: true };
    expect(buttons(overview({ robots: without('form', over) }))).toEqual([
      'همه را متوقف کن… همه‌ی ربات‌ها',
      'همه را روشن کن… همه‌ی ربات‌ها',
      'همه را پنهان کن… همه‌ی ربات‌ها',
    ]);
    expect(buttons(one({ robot: without('form', over)[1]! }))).toEqual([
      'روشن کن… ربات فرم',
      'پنهان کن… ربات فرم',
    ]);
  });

  it('is read only without an administrator behind the account, and says why', () => {
    for (const [acting, words] of [
      ['not_linked', 'هنوز حساب مدیر سایت شما به این کنسول وصل نشده است'],
      ['link_closed', 'دیگر مدیر فعال سایت نیست'],
    ] as const) {
      const html = overview({ acting });
      expect(html, acting).toContain(words);
      expect(buttons(html)).toEqual([]);
      expect(text(html)).not.toMatch(/جزئیات و/);
      expect(buttons(one({ acting }))).toEqual([]);
    }
  });

  it('says that matches wait too long, and which robot is behind, since on is only a switch', () => {
    expect(text(one())).toContain('آخرین پاسخ: ۳۵ دقیقه پیش');
    const calm = text(overview());
    for (const words of ['دیر شده', 'عقب افتاده', 'آخرین پاسخ'])
      expect(calm, words).not.toContain(words);
    const html = overview({ overdue: { matches: 3, robots: ['form'] } });
    expect(text(html)).toContain('دیر شده: ۳ بازی بیش از ۵ ساعت است که منتظر پاسخ است');
    expect(html.match(/پاسخ‌هایش عقب افتاده است/g)).toHaveLength(1);
    expect(html.match(/آخرین پاسخ: ۳۵ دقیقه پیش/g)).toHaveLength(1);
  });

  it('has the cards in the order of the records, each with its way to stop or start it', () => {
    const html = overview({ robots: without('coin', { acting: false }) });
    const cards = [...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((found) => found[1]);
    expect(cards).toHaveLength(12);
    expect(cards.slice(0, 4)).toEqual(['ربات فرم', 'ربات میزبان', 'ربات سکه', 'ربات موقعیت']);
    expect(text(html).match(/جزئیات و توقف/g)).toHaveLength(11);
    expect(text(html)).toContain('جزئیات و روشن کردن ربات سکه');
  });

  it('says there is none yet, in place of an empty table', () => {
    const html = overview({ robots: [], looked_at: null });
    expect(text(html)).toContain('هنوز رباتی ساخته نشده است.');
    expect(html).not.toContain('<table');
    expect(buttons(html)).toEqual([]);
  });

  it('never blends them with the model, the founder or the members (rule 6)', () => {
    const source = readFileSync(join(import.meta.dirname, 'robots-page.tsx'), 'utf8');
    expect(source).not.toMatch(/(bg|text|border)-(model|founder|community)/);
  });
});

describe('one of them (T-2363)', () => {
  it('says every way a match can stand in words', () => {
    const list = one().split('id="robot-calls"')[1]!;
    const items = [...list.matchAll(/<li class="flex flex-wrap items-start[^>]*>(.*?)<\/li>/g)].map(
      (m) => text(m[1]!),
    );
    expect(items).toHaveLength(ROBOT_CALLS.length);
    for (const [at, words] of [
      'منتظر نتیجه',
      'شد ۲–۱ نتیجه‌ی دقیق',
      'شد ۳–۰ درست',
      'شد ۰–۲ نادرست',
      'شد بی‌نتیجه',
      'بازی کافی از دو تیم نداشتیم نظر نداد',
      'تا یک ساعت پیش از بازی نوبتش نشد جا ماند',
    ].entries())
      expect(items[at], words).toContain(words);
    // What waits for its result has no score that could be read as one.
    expect(items[0]).toContain('گفت ۲–۱ اطمینان ۴ از ۵ شد منتظر نتیجه');
    expect(items[0]).toContain('«شش بازی، سیزده امتیاز');
  });

  it('counts its record, and what waits is what is neither settled nor void', () => {
    const html = text(one());
    for (const words of [
      'نتیجه‌ی درست ۲۴ از ۵۰',
      'نتیجه‌ی دقیق ۵ از ۵۰',
      'منتظر نتیجه ۱۲',
      'بی‌نتیجه ۲',
      '۱۲ بازی',
    ])
      expect(html, words).toContain(words);
    const young = text(one({ robot: ROBOTS.find((robot) => robot.name === 'chances')! }));
    expect(young).toContain('نتیجه‌ی درست ۶ از ۹ نتیجه‌ی دقیق');
  });

  it('marks an answer given by an earlier version of its rule', () => {
    const rule = { version: 2, en: 'New.', fa: 'تازه.', since: SITE_NOW };
    const robot = { ...ROBOTS[1]!, rule };
    const html = text(one({ robot, rules: [rule, ROBOTS[1]!.rule] }));
    expect(html).toContain('نسخه‌ی ۲ قاعده');
    expect(html).toContain('نسخه‌های پیشین قاعده');
    expect(html).toContain('با نسخه‌ی ۱ قاعده');
    expect(text(one())).not.toContain('با نسخه‌ی');
  });

  it('offers no page past the last one that may be asked for', () => {
    const last = one({ total: 20_000, page: 500 });
    expect(text(last)).toContain('صفحه‌ی ۵۰۰ از ۵۰۰');
    expect(last).not.toContain('page=501');
  });

  it('keeps the group while it turns the page', () => {
    const html = one({ total: 64, page: 2 }, 'picked');
    expect(html).toContain('href="/robots/form?outcome=picked&amp;page=3"');
    expect(html).toContain('href="/robots/form?outcome=picked"');
    expect(html).toMatch(/aria-current="true"[^>]*>پیش‌بینی کرد/);
  });

  it('says a group is empty, apart from a robot that has not begun', () => {
    expect(text(one({ calls: [], total: 0 }, 'missed'))).toContain('در این دسته چیزی نیست.');
    expect(text(one({ calls: [], total: 7, page: 9 }))).toContain('این صفحه خالی است؛');
    const fresh = ROBOTS.find((robot) => robot.name === 'wall')!;
    expect(text(one({ robot: fresh, reasons: [], calls: [], total: 0 }))).toContain(
      'هنوز به هیچ بازی‌ای پاسخ نداده است.',
    );
  });

  it('gives its sentence and rule in the language of the page', () => {
    const html = text(one({}, null, 'en'));
    expect(html).toContain('“Six matches, thirteen points against seven. That is enough for me.”');
    expect(html).toContain(ROBOT_DATA[1]!.rule_en.slice(0, 40));
    expect(html).not.toContain('شش بازی');
  });
});

describe('the pages (T-2363)', () => {
  const ok = (data: unknown) => ({ ok: true, status: 200, data });
  const failed = (status: number) => ({ ok: false, status, error: null });
  const params = <T,>(value: T) => Promise.resolve(value);

  it('says the robots were not read, and that their work goes on', async () => {
    world.answer = failed(0);
    expect(draw(await ListPage())).toContain('ربات‌ها اکنون خوانده نمی‌شوند');
    const page = await OnePage({ params: params({ name: 'form' }), searchParams: params({}) });
    expect(draw(page)).toContain('این ربات اکنون خوانده نمی‌شود');
  });

  it('has no page for a robot that does not exist', async () => {
    world.answer = failed(404);
    await expect(
      OnePage({ params: params({ name: 'nobody' }), searchParams: params({}) }),
    ).rejects.toThrow('NOT FOUND');
  });

  it('asks for the group and the page it was given, and for nothing else it was given', async () => {
    world.answer = ok(robotAnswer());
    const open = (query: Record<string, string>) =>
      OnePage({ params: params({ name: 'form' }), searchParams: params(query) });
    await open({ outcome: 'picked', page: '3' });
    await open({ outcome: 'everything', page: '-1' });
    await open({ page: '501' });
    expect(world.asked).toEqual([
      { path: 'form?outcome=picked&page=3', body: 'fa' },
      { path: 'form?page=1', body: 'fa' },
      { path: 'form?page=1', body: 'fa' },
    ]);
  });
});

describe('a change (T-2363)', () => {
  const send = (values: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(values)) form.set(name, value);
    return changeRobots(NOTHING, form);
  };
  const about = { target: 'form', name: 'ربات فرم', seen: before(5) };

  it('says before it is sent what stays and what it cannot undo', () => {
    expect(robotOffer('robot-stop', about, fa).confirm).toContain('پیش‌بینی‌های قبلی می‌ماند');
    expect(robotOffer('robot-start', about, fa).confirm).toContain('پنهان می‌ماند');
    expect(robotOffer('robot-hide', about, fa).confirm).toContain(
      'با تأیید مدیر پروژه و به دست کسی که سرور را اداره می‌کند',
    );
  });

  it('stops until it is started again, and says so of one and of all', () => {
    for (const target of ['form', 'all'])
      expect(robotOffer('robot-stop', { ...about, target }, fa).confirm).toMatch(
        /ده دقیقه‌ی دیگر می‌ایست(د|ند) و از آن پس، تا وقتی دوباره روشن نشو(د|ند)،/,
      );
  });

  it('is the same switch both ways for one robot, so an open form says it was changed', () => {
    const key = (act: 'robot-stop' | 'robot-start' | 'robot-hide', target: string) =>
      robotOffer(act, { ...about, target }, fa).key;
    expect(key('robot-stop', 'form')).toBe(key('robot-start', 'form'));
    expect(new Set([key('robot-stop', 'form'), key('robot-stop', 'wall')]).size).toBe(2);
    // Of all of them both are offered beside each other.
    for (const target of ['form', 'all'])
      expect(key('robot-hide', target)).not.toBe(key('robot-stop', target));
    expect(key('robot-stop', 'all')).not.toBe(key('robot-start', 'all'));
  });

  it('keeps a tapped reason in Persian and shows it in either language (D-584)', async () => {
    world.answer = { ok: true, status: 200, data: { changed: ['form'] } };
    for (const act of ['robot-stop', 'robot-hide'] as const) {
      const [english, persian] = [CONSOLE_T.en, fa].map((t) => robotOffer(act, about, t).reasons!);
      for (const [at, reason] of english!.entries()) {
        await send({ do: act, target: 'form', section: 'robot-form', reason });
        const stored = persian![at]!;
        expect(world.asked.at(-1)!.body).toEqual({ reason: stored });
        expect(reasonWords(stored, CONSOLE_T.en)).toBe(reason);
        expect(auditReasonWords(stored, CONSOLE_T.en)).toBe(reason);
        expect(reasonWords(stored, fa)).toBe(stored);
      }
    }
  });

  it('sends a start with the switch it was read after, and a stop without', async () => {
    world.answer = { ok: true, status: 200, data: { changed: ['form'] } };
    const sent = {
      target: 'form',
      section: 'robot-form',
      reason: 'پایان آزمایش',
      seen: about.seen,
    };
    expect(await send({ ...sent, do: 'robot-stop' })).toMatchObject({
      error: null,
      section: 'robot-form',
      done: expect.stringContaining('متوقف شد.') as string,
    });
    await send({ ...sent, do: 'robot-start' });
    expect(world.asked).toEqual([
      { path: 'robots/form/stop', body: { reason: 'پایان آزمایش' } },
      { path: 'robots/form/start', body: { reason: 'پایان آزمایش', seen: about.seen } },
    ]);
    expect(world.read).toBe(2);
  });

  it('says how many it touched when it was asked for all', async () => {
    world.answer = { ok: true, status: 200, data: { changed: ['form', 'wall', 'coin'] } };
    const { done } = await send({
      do: 'robot-hide',
      target: 'all',
      section: 'all',
      reason: 'شکایت',
    });
    expect(done).toBe('۳ ربات از بازدیدکننده‌ها پنهان شد.');
  });

  it('says it changed meanwhile, and reads the page again', async () => {
    world.answer = { ok: false, status: 409, error: null };
    const state = await send({ do: 'robot-start', target: 'form', section: 'form', reason: 'x' });
    expect(state).toMatchObject({ conflict: true, done: null, section: 'form' });
    expect(world.read).toBe(1);
  });

  it('sends nothing it does not know, and nobody who is signed out', async () => {
    expect((await send({ do: 'pause', target: 'form' })).error).not.toBeNull();
    expect((await send({ do: 'constructor', target: 'form' })).error).not.toBeNull();
    expect(world.asked).toEqual([]);
    world.answer = { ok: false, status: 401, error: null };
    await expect(send({ do: 'robot-stop', target: 'form', reason: 'x' })).rejects.toThrow(
      'TO /login',
    );
  });
});
