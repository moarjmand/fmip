import type { ConsoleMemberActing } from '@fmip/contracts';
import type * as ReactModule from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberActionState } from '@/lib/console-actions';
import type { MemberActionsView } from './member-actions';
import { CONSOLE_T } from '@/lib/console-lang';

/**
 * What the console does to a member (T-2289, D-575): each action says what it
 * does before it is chosen, only those that can be done are offered, and every
 * answer of the API is said in words a person can act on.
 */

type Answer = { ok: boolean; status: number; data?: unknown; error?: unknown };
const NOTHING: MemberActionState = { error: null, done: null };
const world = vi.hoisted(() => ({
  answer: null as unknown,
  state: { error: null, done: null } as unknown,
  posted: [] as { path: string; body: unknown }[],
  read: 0,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('react', async (original) => ({
  ...(await original<typeof ReactModule>()),
  useActionState: () => [world.state, () => undefined, false],
}));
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
  consoleCall: (path: string, init: { body: unknown }) => {
    world.posted.push({ path, body: init.body });
    return Promise.resolve(world.answer);
  },
}));

const { ActionForm, MemberActions, rowsOf } = await import('./member-actions');
const { actOnMember } = await import('@/lib/console-actions');

const ID = '00000000-0000-4000-8000-000000000005';
const draw = (over: Partial<MemberActionsView> = {}, state: MemberActionState = NOTHING) => {
  world.state = state;
  return renderToStaticMarkup(
    <MemberActions
      view={{
        id: ID,
        acting: 'ready',
        suspended: false,
        verified: true,
        sessions: 2,
        ...over,
      }}
    />,
  );
};
const act = (name: string, answer: Answer, more: Record<string, string> = {}) => {
  world.answer = answer;
  const form = new FormData();
  for (const [key, value] of Object.entries({
    do: name,
    member: ID,
    reason: 'به خواست خودش',
    ...more,
  }))
    form.set(key, value);
  return actOnMember(NOTHING, form);
};
const ok = (data: unknown): Answer => ({ ok: true, status: 200, data });
const refused = (status: number, error: unknown = null): Answer => ({ ok: false, status, error });

beforeEach(() => {
  world.posted = [];
  world.read = 0;
});

describe('the actions offered', () => {
  it('says what each does before it is chosen', () => {
    const html = draw();
    for (const words of [
      'دیدن ایمیل کامل',
      'پایان دادن به همه‌ی ورودها',
      'از همه‌ی دستگاه‌ها خارج می‌شود و باید دوباره وارد شود',
      'تعلیق حساب',
      'پیش‌بینی‌ها و امتیازش پاک نمی‌شود',
    ])
      expect(html, words).toContain(words);
    // Nothing is asked, and nothing can be sent, until one is chosen.
    expect(html).not.toContain('<form');
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(3);
  });

  it('offers only what this account has a use for', () => {
    expect(draw()).not.toContain('فرستادن دوباره‌ی ایمیل تأیید');
    expect(draw({ verified: false })).toContain('فرستادن دوباره‌ی ایمیل تأیید');
    const suspended = draw({ suspended: true, verified: false, sessions: 0 });
    expect(suspended).toContain('فعال کردن دوباره‌ی حساب');
    expect(suspended).not.toContain('تعلیق حساب');
    expect(suspended).not.toContain('فرستادن دوباره‌ی ایمیل تأیید');
    expect(suspended).toContain('اکنون از هیچ دستگاهی وارد نیست');
    expect(suspended.match(/<button/g)).toHaveLength(2);
  });

  it('says why a person may do nothing, and offers no button', () => {
    const said = (
      ['not_linked', 'link_closed', 'own_account', 'owner_only', 'deleted'] as ConsoleMemberActing[]
    ).map((acting) => {
      const html = draw({ acting });
      expect(html, acting).not.toContain('<button');
      return html;
    });
    expect(new Set(said).size).toBe(said.length);
    expect(said[0]).toContain('حساب مدیر سایت شما به این کنسول وصل نشده است');
  });

  it('says what happened in one live place, with the address apart to be copied', () => {
    const html = draw({}, { error: null, done: 'ایمیل این عضو:', email: 'sara@example.org' });
    expect(html).toMatch(/role="status"[^>]*>.*sara@example\.org/);
    expect(html).toContain('پنهان کن');
    // A refusal belongs to the form it was given to: with none open there is none to read.
    expect(draw({}, { error: 'نشد', done: null })).not.toContain('نشد');
  });

  it('names each button by what it shows and what it opens', () => {
    expect(draw()).toMatch(/>حساب را تعلیق کن…<span class="sr-only"> تعلیق حساب<\/span>/);
    expect(draw()).toMatch(/>پایان بده…<span class="sr-only"> پایان دادن به همه‌ی ورودها<\/span>/);
    expect(draw()).not.toContain('aria-label=');
  });
});

describe('an open form', () => {
  const form = (key: string, over: Partial<MemberActionsView> = {}) => {
    const view = {
      id: ID,
      acting: 'ready',
      suspended: false,
      verified: true,
      sessions: 2,
      ...over,
    };
    const row = rowsOf(view as MemberActionsView, CONSOLE_T.fa).find((r) => r.key === key)!;
    return renderToStaticMarkup(
      <ActionForm
        row={row}
        id={ID}
        state={NOTHING}
        run={() => undefined}
        busy={false}
        close={() => undefined}
      />,
    );
  };

  it('sends what it does, on whom and why', () => {
    for (const key of ['address', 'sessions', 'suspend']) {
      const html = form(key);
      expect(html).toContain(`name="do" value="${key}"`);
      expect(html).toContain(`name="member" value="${ID}"`);
      expect(html).toMatch(/<textarea[^>]*name="reason"[^>]*required/);
    }
  });

  it('asks the console password for a change of status, and for nothing else', () => {
    const field = /<input[^>]*name="password"[^>]*>/.exec(form('suspend'))?.[0] ?? '';
    expect(field).toContain('type="password"');
    expect(field).toContain('required');
    expect(form('reopen', { suspended: true })).toContain('name="password"');
    for (const key of ['address', 'sessions']) expect(form(key)).not.toContain('password');
  });

  it('says who will read the reason', () => {
    expect(form('suspend')).toContain('همین متن برای خود عضو ایمیل می‌شود');
    const unconfirmed = form('suspend', { verified: false });
    expect(unconfirmed).not.toContain('ایمیل می‌شود');
    expect(unconfirmed).toContain('خبری به او نمی‌رسد');
    expect(form('address')).not.toContain('خود عضو');
  });
});

describe('an action sent', () => {
  it('goes to its own route with the reason, and the password only where it is asked', async () => {
    await act('address', ok({ email: 'sara@example.org' }), { password: 'p' });
    await act('sessions', ok({ sessions_ended: 2 }));
    await act('verification', ok({ sent: true }));
    await act('suspend', ok({ member_told: 'sent' }), { password: 'p' });
    await act('reopen', ok({ member_told: 'sent' }), { password: 'p' });
    const reason = 'به خواست خودش';
    expect(world.posted).toEqual([
      { path: `members/${ID}/address`, body: { reason } },
      { path: `members/${ID}/sessions/end`, body: { reason } },
      { path: `members/${ID}/verification`, body: { reason } },
      { path: `members/${ID}/status`, body: { reason, status: 'suspended', password: 'p' } },
      { path: `members/${ID}/status`, body: { reason, status: 'active', password: 'p' } },
    ]);
    expect(world.read).toBe(5);
    expect((await act('delete', ok({}))).error).toContain('نمی‌شناسد');
    expect(world.posted).toHaveLength(5);
  });

  it('says what became of the member, and whether they were told', async () => {
    expect(await act('address', ok({ email: 'sara@example.org' }))).toEqual({
      error: null,
      done: 'ایمیل این عضو:',
      email: 'sara@example.org',
    });
    expect((await act('sessions', ok({ sessions_ended: 2 }))).done).toContain('۲ ورود بسته شد');
    expect((await act('verification', ok({ sent: false }))).error).toContain('نرفت');
    const told = async (member_told: string) =>
      (await act('suspend', ok({ member_told }))).done ?? '';
    expect(await told('sent')).toContain('دلیل برای او ایمیل شد');
    expect(await told('not_sent')).toContain('خودتان به او بگویید');
    expect(await told('unverified')).toContain('تأیید نشده بود');
  });

  it('says why it was refused, in words to act on', async () => {
    const why = async (name: string, answer: Answer) => (await act(name, answer)).error ?? '';
    expect(await why('suspend', refused(400, { fields: { password: 'x' } }))).toContain(
      'رمز کنسول درست نیست',
    );
    expect(await why('address', refused(400, { fields: { reason: 'x' } }))).toContain('دلیل را');
    expect(await why('address', refused(403))).toContain('اجازه‌ی این کار را ندارید');
    expect(await why('sessions', refused(409))).toContain('وضعیت این عضو عوض شده');
    expect(await why('verification', refused(409))).toContain('در ۲۴ ساعت گذشته سه بار');
    expect(await why('address', refused(429, { message: 'That is the most' }))).toContain('سقف');
    expect(
      await why('suspend', refused(429, { message: 'Too many wrong passwords. Try' })),
    ).toContain('یک ربع');
    expect(await why('address', refused(0))).toContain('انجام نشد');
    expect(world.read).toBe(0);
    // The fifth wrong password ends the session: there is nothing left to show it on.
    await expect(act('suspend', refused(401))).rejects.toThrow('TO /login');
  });
});
