import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_MEMBER_FILTERS } from '@fmip/contracts/console';
import { memberMarks, membersHref, membersQueryOf, sinceWords } from './member-words';
import { MEMBERS_NOW, MEMBER_ROWS, memberAnswer, membersAnswer } from './members.fixture';
import { CONSOLE_T } from '@/lib/console-lang';

/**
 * The console's pages of the site's members (T-2288, D-575): each number
 * opens the list it counts, an address is never in a URL, a part that could
 * not be read is never shown as nothing (rule 3), and what waits on a person
 * is said first.
 */

type Answer = { ok: boolean; status: number; data?: unknown };
const state = vi.hoisted(() => ({
  list: null as Answer | null,
  one: null as Answer | null,
  asked: '',
  posted: [] as { path: string; body: unknown }[],
  lookup: null as Answer | null,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: (to: string) => {
    throw new Error(`TO ${to}`);
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/lib/console-base', () => ({ consoleUrl: (path: string) => Promise.resolve(path) }));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-api', () => ({
  consoleMembers: (query: string) => {
    state.asked = query;
    return Promise.resolve(state.list);
  },
  consoleMember: () => Promise.resolve(state.one),
  consoleCall: (path: string, init: { body: unknown }) => {
    state.posted.push({ path, body: init.body });
    return Promise.resolve(state.lookup);
  },
}));

const ok = (data: unknown): Answer => ({ ok: true, status: 200, data });

async function list(query: Record<string, string> = {}): Promise<string> {
  const { default: Page } = await import('./(app)/members/page');
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }));
}
async function one(): Promise<string> {
  const { default: Page } = await import('./(app)/members/[id]/page');
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: MEMBER_ROWS[4]!.id }) }));
}
async function search(q: string): Promise<string | null> {
  const { searchMembers } = await import('@/lib/console-actions');
  const form = new FormData();
  form.set('q', q);
  try {
    return (await searchMembers({ error: null, done: null }, form)).error;
  } catch (error: unknown) {
    return (error as Error).message;
  }
}

beforeEach(() => {
  state.list = ok(membersAnswer());
  state.one = ok(memberAnswer());
  state.lookup = ok({ id: null });
  state.posted = [];
});

describe('the list of members', () => {
  it('opens every figure on the list it counts, and every filter with its count', async () => {
    const html = await list();
    for (const filter of CONSOLE_MEMBER_FILTERS) {
      expect(html, filter).toContain(`href="${membersHref({ filter }).replace('&', '&amp;')}"`);
    }
    expect(html).toContain('۱ نفر در ۷ روز گذشته');
    expect(html).toContain('با حساب خود، در ۷ روز گذشته');
    expect(html).toContain('گزارش یا اعتراض بی‌پاسخ');
    // Shares of seven people would mislead: counts only.
    expect(html).not.toContain('٪');
  });

  it('says what each account needs in words, and nothing of one that needs nothing', async () => {
    const html = await list();
    for (const words of ['ایمیل تأییدنشده', 'گزارش بی‌پاسخ', 'تعلیق‌شده', 'نویسنده', 'عادی']) {
      expect(html, words).toContain(words);
    }
    expect(memberMarks(MEMBER_ROWS[4]!, CONSOLE_T.fa).map((mark) => mark.key)).toEqual([
      'appeals',
      'restricted',
    ]);
    expect(memberMarks({ ...MEMBER_ROWS[4]!, status: 'deleted' }, CONSOLE_T.fa)).toHaveLength(1);
  });

  it('never calls an unread list empty, and tells an empty search from an empty site', async () => {
    state.list = { ok: false, status: 0 };
    const unread = await list();
    expect(unread).toContain('نه این‌که عضوی نیست');
    expect(unread).not.toContain('هنوز کسی عضو نشده');
    state.list = ok(membersAnswer({ members: [], total: 0 }));
    expect(await list({ q: 'nobody' })).toContain('عضوی با این جست‌وجو پیدا نشد.');
    expect(await list({ filter: 'review' })).toContain('اکنون هیچ عضوی در این دسته نیست.');
    expect(await list()).toContain('هنوز کسی عضو نشده است.');
  });

  it('keeps the search and the order through a filter and a page', async () => {
    state.list = ok(membersAnswer({ page: 2, pages: 3, total: 60 }));
    const html = await list({ q: 'sara', sort: 'seen', page: '2' });
    expect(state.asked).toBe('?q=sara&sort=seen&page=2');
    expect(html).toContain('/members?q=sara&amp;filter=restricted&amp;sort=seen"');
    expect(html).toContain('/members?q=sara&amp;sort=seen&amp;page=3"');
  });

  it('drops an address from its own URL, and anything it does not know', () => {
    expect(
      membersQueryOf({ q: 'sara@example.org', filter: 'rich', sort: 'x', page: '-1' }),
    ).toEqual({ q: '', filter: 'all', sort: 'joined', page: 1 });
    expect(membersQueryOf({ q: '@sara' }).q).toBe('@sara');
  });

  it('tells no visit kept from never', () => {
    expect(sinceWords(null, new Date(MEMBERS_NOW), CONSOLE_T.fa)).toBe('نگه داشته نشده');
    expect(sinceWords(MEMBER_ROWS[0]!.last_seen_at, new Date(MEMBERS_NOW), CONSOLE_T.fa)).toBe(
      '۳ ساعت پیش',
    );
  });
});

describe('the search', () => {
  it('puts a name in the address, with or without its @', async () => {
    expect(await search(' سارا ')).toBe(`TO /members?q=${encodeURIComponent('سارا')}`);
    expect(await search('@sara')).toBe('TO /members?q=%40sara');
    expect(await search('')).toBe('TO /members');
    expect(state.posted).toEqual([]);
  });

  it('posts a whole address and opens its member', async () => {
    state.lookup = ok({ id: MEMBER_ROWS[0]!.id });
    expect(await search('sara@example.org')).toBe(`TO /members/${MEMBER_ROWS[0]!.id}`);
    expect(state.posted).toEqual([{ path: 'members/lookup', body: { email: 'sara@example.org' } }]);
    // The sign from another keyboard, or as a link writes it, is an address all the same.
    for (const typed of ['sara＠example.org', 'sara%40example.org']) {
      state.posted = [];
      expect(await search(typed), typed).toBe(`TO /members/${MEMBER_ROWS[0]!.id}`);
      expect(state.posted[0]!.body, typed).toEqual({ email: 'sara@example.org' });
    }
  });

  it('says why an address found nobody', async () => {
    expect(await search('sara@example.org')).toBe('هیچ عضوی با این ایمیل نیست.');
    state.lookup = { ok: false, status: 400 };
    expect(await search('sara@')).toContain('ایمیل را کامل بنویسید');
    state.lookup = { ok: false, status: 429 };
    expect(await search('sara@example.org')).toContain('به سقف رسید');
    state.lookup = { ok: false, status: 0 };
    expect(await search('sara@example.org')).toContain('جست‌وجو انجام نشد');
  });
});

describe('one member', () => {
  it('says first what waits for an answer, then how the account stands', async () => {
    const html = await one();
    expect(html).toContain('۱ اعتراض بی‌پاسخ مانده است.');
    expect(html.indexOf('بی‌پاسخ مانده')).toBeLessThan(html.indexOf('ورودهای باز'));
    expect(html).toContain('o***@example.org');
    expect(html).toContain('۲ دستگاه یا مرورگر');
    expect(html).toContain('پیام دادن');
    expect(html).toContain('فعال کردن دوباره‌ی حساب');
    expect(html).toContain('/fa/u/offside_trap');
    // The moderators' decision is said once, with its report.
    expect(html).not.toContain('تصمیم ناظر');
  });

  it('says why a confirmation mail never came', async () => {
    state.one = ok(
      memberAnswer({
        email_verified_at: null,
        verification_mail: { outcome: 'skipped', at: MEMBERS_NOW },
      }),
    );
    expect(await one()).toContain('سرویس ایمیل این نشانی را نپذیرفت');
  });

  it('says a part that could not be read is unread, not empty', async () => {
    state.one = ok(memberAnswer({ moderation: null, history: null }));
    const html = await one();
    expect(html.match(/نمی‌دانیم/g)).toHaveLength(2);
    expect(html).not.toContain('تصمیمی درباره‌ی این عضو نیست');
    // With the decisions unread, the audit is where they are still seen.
    state.one = ok(memberAnswer({ moderation: null }));
    expect(await one()).toContain('تصمیم ناظر');
    state.one = ok(memberAnswer({ history: [] }));
    expect(await one()).toContain('کاری روی این حساب ثبت نشده است.');
  });

  it('shows a deleted account without an address or a link to its page', async () => {
    state.one = ok(
      memberAnswer({
        member: {
          ...MEMBER_ROWS[4]!,
          username: 'deleted_0123456789ab',
          display_name: 'A stored name',
          status: 'deleted',
          open_appeals: 0,
        },
        email_masked: null,
        language: null,
        history: [
          {
            at: '2026-12-20T10:00:00.000Z',
            actor: null,
            action: 'account.delete',
            reason: 'Deleted by the member',
            status: null,
          },
        ],
      }),
    );
    const html = await one();
    expect(html).toContain('عضو حذف‌شده');
    expect(html).toMatch(/حذف حساب.*خود عضو/);
    expect(html).toContain('پاک شده است');
    // Neither what deletion left in the name's place, nor the noughts it made.
    for (const word of ['/fa/u/', 'A stored name', 'deleted_', 'دوست</', 'روشن نکرده']) {
      expect(html, word).not.toContain(word);
    }
  });

  it('is not there for an id nobody has, and says so when it cannot be read', async () => {
    state.one = { ok: false, status: 404 };
    await expect(one()).rejects.toThrow('NOT_FOUND');
    state.one = { ok: false, status: 0 };
    expect(await one()).toContain('اکنون خوانده نمی‌شود');
  });
});
