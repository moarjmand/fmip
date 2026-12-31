import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONSOLE_CREW_REMOVAL_CONFLICTS } from '@fmip/contracts/console';
import type * as ReactModule from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleLang } from '@/lib/console-lang';
import { CREW, crewAnswer, crewRemoval, crewRemovalPreview } from './crew.fixture';
import { HELD_WORDS, REMOVED_WORDS, removedOf, typedNumber } from './crew-removal-words';
import { ConsoleLangProvider } from './lang-context';
import type { SiteChangeState } from './site-offers';

/**
 * Taking away what the crew did, on the console (T-2466, D-658 point 9): the
 * preview names every count and every group, nothing begins without its number
 * typed back, and one that runs is shown and can only be given up.
 */

const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };
const NONE = { error: null, asked: null, preview: null };
const world = vi.hoisted(() => ({
  state: null as unknown,
  made: null as unknown,
  answer: null as unknown,
  asked: [] as { path: string; body: unknown }[],
  read: 0,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useActionState: (_: unknown, first: object) => [
    'preview' in first ? world.made : world.state,
    () => undefined,
    false,
  ],
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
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
vi.mock('@/lib/console-api', () => {
  const answer = (path: string, body?: unknown) => {
    world.asked.push({ path, body });
    return Promise.resolve(world.answer);
  };
  return {
    consoleCall: (path: string, init: { body?: unknown } = {}) => answer(path, init.body),
    consoleCrew: () => answer('crew'),
  };
});

const { CrewOverview } = await import('./crew-page');
const { CrewRemovalPage } = await import('./crew-removal-page');
const { changeCrewRemoval, previewCrewRemoval } =
  await import('@/lib/console-crew-removal-actions');
const { default: Page } = await import('./(app)/robots/crew/removal/page');

const draw = (page: ReactNode, lang: ConsoleLang = 'fa') =>
  renderToStaticMarkup(<ConsoleLangProvider lang={lang}>{page}</ConsoleLangProvider>);
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const page = (over: Parameters<typeof crewAnswer>[0] = {}, lang: ConsoleLang = 'fa') =>
  draw(<CrewRemovalPage data={crewAnswer(over)} />, lang);
const made = (
  over: Parameters<typeof crewRemovalPreview>[0] = {},
  names: string[] | null = null,
) => {
  const preview = crewRemovalPreview(over);
  world.made = { error: null, asked: { scope: preview.scope, names }, preview };
};
const refused = (status: number, message = 'x') => ({
  ok: false,
  status,
  error: { error: 'conflict', message },
});
const formOf = (fields: Record<string, string | string[]>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields))
    for (const one of [value].flat()) form.append(name, one);
  return form;
};

beforeEach(() => {
  world.state = NOTHING;
  world.made = NONE;
  world.answer = { ok: false, status: 0, error: null };
  world.asked = [];
  world.read = 0;
});

describe('the words of a removal (T-2466)', () => {
  const API = join(import.meta.dirname, '../../../../api/src/modules/crew');

  it('has words for everything a removal counts, and for why one waits', () => {
    const steps = readFileSync(join(API, 'internal/removal-steps.ts'), 'utf8');
    const list = /export const REMOVED = \[([\s\S]*?)\] as const/.exec(steps)![1]!;
    const counted = [...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
    expect(counted.length).toBeGreaterThan(15);
    expect(Object.keys(REMOVED_WORDS).sort()).toEqual(counted.sort());
    const service = readFileSync(join(API, 'crew-removal.service.ts'), 'utf8');
    for (const held of Object.keys(HELD_WORDS)) expect(service).toContain(`'${held}'`);
  });

  it('leaves no count out, and none that is nothing in', () => {
    expect(removedOf(crewRemovalPreview().gone)).toEqual([
      ['posts', 96],
      ['predictions', 412],
      ['messages', 130],
      ['a_new_count', 2],
    ]);
  });

  it('reads a number typed on any keyboard, and no other text', () => {
    for (const typed of ['1640', '۱۶۴۰', '١٦٤٠', '۱٬۶۴۰', '1,640', ' 1640 '])
      expect(typedNumber(typed), typed).toBe(1640);
    for (const typed of ['', '-4', '4.5', 'all', '۴۰ تا']) expect(typedNumber(typed)).toBeNull();
  });
});

describe('the page of a removal (T-2466)', () => {
  it('offers what may go and whose, and nothing to confirm before a preview', () => {
    const html = page();
    for (const words of [
      '۱. چه چیزی برود',
      'فقط کارهایشان',
      'حساب‌ها هم می‌روند',
      'همه‌ی ۲۰ ربات',
      'پیش‌نمایش چیزی را پاک نمی‌کند.',
    ])
      expect(text(html), words).toContain(words);
    expect(html).not.toContain('name="total"');
  });

  it('shows every count, what members gave, and what becomes of each group', () => {
    made();
    const html = page();
    for (const words of [
      'نوشته‌های گفت‌وگوی بازی ۹۶',
      'a_new_count ۲',
      'جمع ۶۴۰',
      'از عضوها: ۷ واکنش، ۳ رأی.',
      'گروه نمونه : به یک عضو سپرده می‌شود، @sample_member',
      'گروه خالی : پاک می‌شود',
      'به حساب همین لحظه',
    ])
      expect(text(html), words).toContain(words);
    // It begins with the number alone.
    expect(html).toMatch(/<button type="submit" disabled=""[^>]*>برچیدن، بدون برگشت/);
    expect(html).toContain('name="who" value="all"');
    expect(text(html)).not.toContain('گزارش باز');
    expect(text(page({}, 'en'))).toContain('Match talk posts 96');
  });

  it('sends the names of the preview, says what a report holds back, and asks nothing of nothing', () => {
    made({ scope: 'accounts', waits: { groups: 1, accounts: 2 } }, ['rabona', 'nutmeg']);
    const html = page();
    expect(html).toContain('<input type="hidden" name="name" value="nutmeg"/>');
    expect(text(html)).toContain('درباره‌ی ۱ گروه و ۲ حساب گزارش باز هست');
    expect(text(html)).toContain('این گروه‌ها و حساب‌ها در جمع بالا نیستند');
    made({ gone: {}, total: 0, groups: [], people: { reactions: 0, votes: 0, followers: 0 } });
    expect(text(page())).toContain('چیزی برای برچیدن نیست');
    expect(page()).not.toContain('name="total"');
  });

  it('shows one that runs with why it waits, and nothing but giving it up', () => {
    const html = page({ removal: crewRemoval({ held: 'open_report' }) });
    for (const words of [
      'در حال برچیدن',
      '۳۲۰ از ۶۴۰',
      'منتظر تصمیم یک گزارش باز',
      'همه‌ی ۲۰ ربات',
    ])
      expect(text(html), words).toContain(words);
    expect(text(html)).toContain('رها کردن باقی‌مانده…');
    expect(html).not.toContain('name="scope"');
    // The crew's own page says so first, and starts nobody under it.
    const overview = text(
      draw(<CrewOverview data={crewAnswer({ removal: crewRemoval(), members: CREW })} />),
    );
    expect(overview.indexOf('در حال برچیدن')).toBeLessThan(overview.indexOf('همه را متوقف کن'));
    expect(overview).not.toContain('همه را روشن کن');
  });

  it('never says that more has gone than there was', () => {
    // What a report held back was not in the number, and goes once it is decided.
    const html = text(page({ removal: crewRemoval({ total: 2 }) }));
    expect(html).not.toContain(' از ۲ ');
    expect(html).toContain('پیشرفت ۳۲۰');
  });

  it('shows the last one beside a new, and changes nothing for who may not', () => {
    const removal = crewRemoval({ state: 'done', finished_at: '2026-12-29T10:00:00.000Z' });
    const after = page({ removal });
    expect(text(after)).toContain('آخرین برچیدن برچیده شد');
    expect(after).toContain('name="scope"');
    for (const over of [{ removal }, { removal: crewRemoval() }]) {
      const closed = page({ ...over, acting: 'not_linked' });
      expect(closed).not.toContain('name="scope"');
      expect(text(closed)).not.toContain('رها کردن باقی‌مانده');
    }
    const none = page({ members: CREW.map((one) => ({ ...one, username: null })) });
    expect(text(none)).toContain('چیزی برای برچیدن نمانده است');
    expect(none).not.toContain('name="scope"');
  });

  it('says when the crew could not be read', async () => {
    expect(text(draw(await Page()))).toContain('خوانده نمی‌شوند');
  });
});

describe('making and starting a removal (T-2466)', () => {
  const ask = (fields: Record<string, string | string[]>) =>
    previewCrewRemoval(NONE, formOf(fields));
  const send = (fields: Record<string, string | string[]>) =>
    changeCrewRemoval(
      NOTHING,
      formOf({ section: 'crew-removal', reason: 'پایان آزمایش', ...fields }),
    );

  it('asks for all of them, or for those chosen', async () => {
    world.answer = { ok: true, status: 200, data: crewRemovalPreview() };
    // Names left ticked under "all" are not sent.
    const all = await ask({ scope: 'activity', who: 'all', name: ['rabona'] });
    expect(all).toMatchObject({ error: null, asked: { scope: 'activity', names: null } });
    await ask({ scope: 'accounts', who: 'some', name: ['rabona', 'nutmeg'] });
    expect(world.asked.map((one) => one.body)).toEqual([
      { scope: 'activity', names: null },
      { scope: 'accounts', names: ['rabona', 'nutmeg'] },
    ]);
    expect((await ask({ scope: 'accounts', who: 'some' })).error).toContain('دست‌کم یک ربات');
    expect(world.asked).toHaveLength(2);
    expect(world.read).toBe(0);
  });

  it('says of each refusal what to do', async () => {
    const said = async (why: keyof typeof CONSOLE_CREW_REMOVAL_CONFLICTS) => {
      world.answer = refused(409, CONSOLE_CREW_REMOVAL_CONFLICTS[why]);
      return (await ask({ scope: 'activity', who: 'all' })).error;
    };
    expect(await said('too_much')).toContain('دسته‌دسته');
    expect(await said('busy')).toContain('یک دقیقه‌ی دیگر');
    expect(await said('running')).toContain('در راه است');
    world.answer = refused(403);
    expect((await ask({ scope: 'activity', who: 'all' })).error).toContain('اجازه‌ی این کار');
  });

  it('starts with the number typed back, in either digits, and never without one', async () => {
    world.answer = { ok: true, status: 200, data: { id: 'r1' } };
    const start = { do: 'crew-removal-start', scope: 'activity', who: 'all' };
    const done = await send({ ...start, total: '۶۴۰' });
    expect(done).toMatchObject({ error: null, section: 'crew-removal' });
    expect(world.asked).toEqual([
      {
        path: 'crew/removal/start',
        body: { scope: 'activity', names: null, total: 640, reason: 'پایان آزمایش' },
      },
    ]);
    expect(world.read).toBe(1);
    expect((await send({ ...start, total: 'all' })).error).toContain('عدد جمع');
    expect((await send({ ...start, do: 'crew-stop', total: '640' })).error).toContain('نمی‌شناسد');
    expect(world.asked).toHaveLength(1);
  });

  it('removes nothing under another number, and reads the page again', async () => {
    world.answer = refused(409, CONSOLE_CREW_REMOVAL_CONFLICTS.changed);
    const changed = await send({
      do: 'crew-removal-start',
      scope: 'activity',
      who: 'all',
      total: '640',
    });
    expect(changed).toMatchObject({ conflict: true, done: null });
    expect(changed.error).toContain('چیزی پاک نشد');
    expect(world.read).toBe(1);
    world.answer = { ok: true, status: 200, data: { id: 'r1' } };
    expect((await send({ do: 'crew-removal-give-up' })).done).toContain('رها شد');
    expect(world.asked.at(-1)).toEqual({
      path: 'crew/removal/give-up',
      body: { reason: 'پایان آزمایش' },
    });
  });
});
