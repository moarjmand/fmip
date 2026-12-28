import type { ConsoleSiteResponse } from '@fmip/contracts';
import { CONSOLE_SITE_ACTIONS } from '@fmip/contracts/console';
import type * as ReactModule from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_T, type ConsoleLang, consoleLangOf } from '@/lib/console-lang';
import { ConsoleLangProvider } from './lang-context';
import { SITE_MATCH, SITE_NOW, SITE_STORY, siteAnswer, siteInTrouble } from './site.fixture';
import type { SiteChangeState, SiteFound } from './site-offers';

/**
 * The page «مدیریت سایت» (T-2306, D-590): each setting says how it stands,
 * what it usually is and who changed it; a change says what it will do before
 * it is sent; unread, read-only, refused and changed meanwhile are each said.
 */

type Answer = { ok: boolean; status: number; data?: unknown; error?: unknown };
const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };
const world = vi.hoisted(() => ({
  state: { error: null, done: null, section: null, conflict: false } as unknown,
  found: { typed: '', error: null, found: null } as unknown,
  answer: null as unknown,
  asked: [] as { path: string; body: unknown }[],
  read: 0,
  /** The change a form was opened for, when the page has since been read again. */
  opened: null as unknown,
  /** The language the browser asks for; undefined is one that never chose. */
  lang: undefined as 'en' | undefined,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: world.lang }) }),
}));

vi.mock('react', async (original) => {
  const react = await original<typeof ReactModule>();
  return {
    ...react,
    useActionState: (_: unknown, first: object) => [
      'typed' in first ? world.found : world.state,
      () => undefined,
      false,
    ],
    useState: (first: unknown) => {
      const state = react.useState(first);
      return world.opened !== null && typeof first === 'object' && first !== null && 'act' in first
        ? [world.opened, () => undefined]
        : state;
    },
  };
});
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
vi.mock('@/lib/console-api', () => ({
  consoleCall: (path: string, init: { body?: unknown } = {}) => {
    world.asked.push({ path, body: init.body });
    return Promise.resolve(world.answer);
  },
}));

const { SiteSettings } = await import('./site-settings');
const { SiteChangeForm, SiteForms } = await import('./site-change');
const { clearOffer, featureOffer, languageOffer, showOffer, signupsOffer, switchOffer } =
  await import('./site-offers');
const { changeWords } = await import('./site-words');
const { auditActionWords, auditReasonWords } = await import('./words');
const { changeSite, findForSite } = await import('@/lib/console-site-actions');

const fa = CONSOLE_T.fa;
const draw = (data: ConsoleSiteResponse = siteAnswer(), web = { noindex: false, contact: true }) =>
  renderToStaticMarkup(
    <ConsoleLangProvider lang={consoleLangOf(world.lang)}>
      <SiteSettings
        data={data}
        web={web}
        ready={['en', 'fa', 'es']}
        site="https://site.test"
        now={new Date(SITE_NOW)}
      />
    </ConsoleLangProvider>,
  );
const text = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*aria-expanded[^>]*>(.*?)<\/button>/g)].map((m) =>
    text(m[1]!).trim(),
  );

beforeEach(() => {
  world.state = NOTHING;
  world.found = { typed: '', error: null, found: null } satisfies SiteFound;
  world.asked = [];
  world.read = 0;
  world.opened = null;
  world.lang = undefined;
});

describe('how each setting stands (T-2306)', () => {
  it('says what it does, what it usually is, and who changed it last', () => {
    const html = text(draw());
    for (const words of [
      'گفت‌وگوی عضوها باز',
      'پیام‌های خصوصی و گروهی',
      'پیش‌فرض: باز.',
      'sample_admin',
      'پایان آزمایش',
      'هنوز تغییری ثبت نشده است.',
      'ثبت‌نام باز',
      'هیچ خبری پنهان نیست',
      '۱۶ از ۴۹ رقابت جا دارد',
      'اول‌ها: لیگ برتر خلیج فارس',
      'ترتیب رقابت‌ها: ۷ رقابت جابه‌جا شد',
      'اکنون چیزی متوقف، بسته، پنهان یا کنار گذاشته نشده است.',
    ])
      expect(html, words).toContain(words);
  });

  it('puts what is not as usual first, each with a link to its row', () => {
    const html = draw(siteInTrouble());
    const notices = html.slice(0, html.indexOf('<nav'));
    for (const [words, target] of [
      ['گفت‌وگوی عضوها متوقف است', 'setting-chat'],
      ['ثبت‌نام بسته است', 'setting-signups'],
      ['۱ خبر پنهان است', 'setting-stories'],
      ['اسپانیایی کنار گذاشته شده است', 'setting-language-es'],
    ] as const) {
      expect(notices, words).toContain(words);
      expect(notices).toContain(`href="#${target}"`);
      expect(html).toContain(`id="${target}"`);
    }
    expect(text(html)).toContain('از ۲۳ دقیقه پیش متوقف است.');
    expect(text(html)).toContain('از ۴۱ دقیقه پیش بسته است.');
    for (const link of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${link[1]}"`);
  });

  it('says a part was not read, and never that it is off or empty', () => {
    const html = draw(
      siteAnswer({
        switches: null,
        signups: null,
        hidden_stories: null,
        features: null,
        languages: null,
        orders: null,
        server: null,
        changes: null,
      }),
    );
    expect(html.match(/نه این‌که خاموش است/g)!.length).toBe(11);
    for (const words of ['خاموش<', 'بسته<', 'هیچ خبری پنهان نیست', 'هیچ بازی‌ای<'])
      expect(html, words).not.toContain(words);
    expect(text(html)).not.toContain('اکنون چیزی متوقف');
  });

  it('names a state of the server without its value, and marks an unusual one', () => {
    const html = draw(siteAnswer({ server: { ...siteAnswer().server!, email: 'off' } }), {
      noindex: true,
      contact: false,
    });
    const said = text(html);
    for (const words of ['جست‌وجو بسته', 'تماس تنظیم نشده', 'ایمیل خاموش'])
      expect(said, words).toContain(words);
    expect(html).not.toMatch(/SIGNUPS|SITE_|SMTP|@[a-z]/);
  });

  it('says who closed sign-ups, and offers nothing under what the server closed', () => {
    const last = { by: 'sample_admin', at: SITE_NOW, reason: 'پایان حمله' };
    const html = draw(siteAnswer({ signups: { state: 'closed_on_server', last } }));
    expect(html).toContain('href="#setting-signups"');
    expect(text(html)).toContain('روی سرور بسته شده است و از این صفحه باز نمی‌شود.');
    expect(text(html)).toContain('پایان حمله');
    expect(buttons(html).join(' ')).not.toContain('ثبت‌نام');
    const open = text(draw(siteAnswer({ signups: { state: 'open', last } })));
    expect(open).toContain('پایان حمله');
    expect(open).not.toContain('ثبت‌نام بسته است');
  });

  it('lists only the languages that are ready or held, and names the rest', () => {
    const html = text(draw());
    expect(html).toContain('فارسی عرضه می‌شود');
    expect(html).toContain('هنوز عرضه نمی‌شوند: آلمانی.');
  });
});

describe('who may change it (T-2306)', () => {
  it('offers one button for each, with what it is about', () => {
    expect(buttons(draw())).toEqual([
      'متوقف کن… گفت‌وگوی عضوها',
      'متوقف کن… بحث عمومی بازی‌ها',
      'ببند… ثبت‌نام',
      'کنار بگذار… فارسی',
      'کنار بگذار… اسپانیایی',
    ]);
    expect(buttons(draw(siteInTrouble()))).toEqual([
      'دوباره باز کن… گفت‌وگوی عضوها',
      'متوقف کن… بحث عمومی بازی‌ها',
      'دوباره باز کن… ثبت‌نام',
      `دوباره نشان بده… ${SITE_STORY.headline}`,
      'بردار… پرسپولیس – استقلال',
      'کنار بگذار… فارسی',
      'دوباره عرضه کن… اسپانیایی',
    ]);
  });

  it('is read only without an administrator behind the account, and says why', () => {
    for (const [acting, words] of [
      ['not_linked', 'هنوز حساب مدیر سایت شما به این کنسول وصل نشده است'],
      ['link_closed', 'دیگر مدیر فعال سایت نیست'],
      [null, 'خوانده نشد که شما می‌توانید'],
    ] as const) {
      const html = draw(siteInTrouble({ acting }));
      expect(html, String(acting)).toContain(words);
      expect(buttons(html)).toEqual([]);
      expect(html).not.toContain('role="search"');
    }
  });

  it("leaves a language to the console's owner", () => {
    const html = draw(siteAnswer({ owner: false }));
    expect(buttons(html)).toHaveLength(3);
    expect(html).toContain('کنار گذاشتن یک زبان با مالک کنسول است.');
  });
});

describe('a change (T-2306)', () => {
  const form = (offer: Parameters<typeof SiteChangeForm>[0]['offer']) =>
    renderToStaticMarkup(
      <SiteForms>
        <SiteChangeForm offer={offer} close={() => undefined} />
      </SiteForms>,
    );
  const usual = siteAnswer();
  const trouble = siteInTrouble();

  it('says what will happen, and when, before it is sent', () => {
    const pause = form(switchOffer(usual.switches![0]!, fa));
    expect(pause).toContain('تا حدود ۵ ثانیه‌ی دیگر هیچ‌کس پیام');
    expect(pause).toContain('چیزی پاک نمی‌شود');
    expect(pause).toContain('گفت‌وگو را متوقف کن');
    expect(pause.match(/aria-pressed="false"/g)).toHaveLength(3);
    expect(pause).toContain('name="reason"');
    expect(pause).not.toContain('name="seen"');

    const feature = form(featureOffer(SITE_MATCH, fa));
    expect(feature).toContain('name="note"');
    expect(feature).toContain('همین نوشته در همه‌ی');
    // Sent from the form's own state: a list goes back to its first choice after an answer.
    expect(feature).toMatch(/<input type="hidden" name="hours" value="\d+"/);
    expect(feature).not.toMatch(/<select[^>]*name=/);
  });

  it('closes sign-ups with a reason, and opens them with the console password too', () => {
    const close = form(signupsOffer(usual.signups!, fa)!);
    expect(close).toContain('از همین حالا کسی نمی‌تواند حساب تازه بسازد');
    expect(close).toContain('عضوهای فعلی مثل همیشه وارد می‌شوند');
    expect(close.match(/aria-pressed="false"/g)).toHaveLength(4);
    expect(close).not.toMatch(/type="password"|name="seen"/);
    const open = form(signupsOffer(trouble.signups!, fa)!);
    expect(open).toMatch(/<input[^>]*type="password"[^>]*autoComplete="current-password"/i);
    expect(open).toContain(`name="seen" value="${trouble.signups!.last!.at}"`);
    expect(open).toContain('ثبت‌نام را باز کن');
    // No other change asks for it, or it would be typed out of habit.
    for (const offer of [
      switchOffer(trouble.switches![0]!, fa),
      showOffer(SITE_STORY, fa),
      languageOffer(
        trouble.languages!.find((one) => one.held !== null)!,
        fa,
      ),
    ])
      expect(form(offer), offer.act).not.toContain('type="password"');
  });

  it('offers a time that lasts until the match is over, and says when none does', () => {
    const kickoff = Date.parse(SITE_MATCH.kickoff_at);
    const early = 'پیش از پایان بازی تمام می‌شود';
    for (const [before, chosen, short] of [
      [2, 24, false],
      [22, 48, false],
      [43, 48, false],
      [46, 72, false],
      [400, 336, true],
      [-5, 24, false],
    ] as const) {
      const html = form(featureOffer(SITE_MATCH, fa, kickoff - before * 3_600_000));
      expect(/<option value="(\d+)" selected/.exec(html)?.[1], String(before)).toBe(String(chosen));
      expect(html.includes(early), String(before)).toBe(short);
    }
  });

  it('never becomes the opposite change when the page is read again under it', () => {
    const [open] = usual.switches!;
    const [paused] = trouble.switches!;
    const spanish = trouble.languages!.find((one) => one.held !== null)!;
    for (const [opened, offered] of [
      [switchOffer(open!, fa), switchOffer(paused!, fa)],
      [switchOffer(paused!, fa), switchOffer({ ...paused!, changed_at: SITE_NOW }, fa)],
      [languageOffer({ ...spanish, held: null }, fa), languageOffer(spanish, fa)],
      [signupsOffer(usual.signups!, fa)!, signupsOffer(trouble.signups!, fa)!],
    ] as const) {
      world.opened = opened;
      const html = form(offered);
      expect(html).toContain('این تنظیم در این فاصله عوض شده است');
      expect(html).toContain(opened.confirm);
      // «بستن» alone would read as closing sign-ups.
      expect(html).toContain('>بستن فرم<');
      expect(html).not.toContain('>بستن<');
      // Nothing is left to send it with.
      expect(html).not.toContain('type="submit"');
    }
  });

  it('says what setting a language aside does to its pages and to searches', () => {
    const persian = languageOffer({ locale: 'fa', held: null } as never, fa).confirm;
    expect(persian).toContain('با نشانی خودشان خوانده می‌شوند');
    expect(persian).toContain('از گوگل و جست‌وجوهای دیگر کنار می‌روند');
    expect(persian).not.toContain('به انگلیسی پاسخ');
  });

  it('names the change it takes back', () => {
    const [chat] = trouble.switches!;
    const spanish = trouble.languages!.find((one) => one.held !== null)!;
    for (const [offer, seen] of [
      [switchOffer(chat!, fa), chat!.changed_at],
      [showOffer(SITE_STORY, fa), SITE_STORY.hidden!.at],
      [clearOffer(trouble.features![0]!, fa), trouble.features![0]!.featured_at],
      [languageOffer(spanish, fa), spanish.held!.at],
    ] as const)
      expect(form(offer), offer.act).toContain(`name="seen" value="${seen}"`);
  });

  const send = (fields: Record<string, string>, answer: Answer) => {
    world.answer = answer;
    const data = new FormData();
    for (const [key, value] of Object.entries({ reason: 'موج هرزنامه', ...fields }))
      data.set(key, value);
    return changeSite(NOTHING, data);
  };
  const ok: Answer = { ok: true, status: 200, data: { changed_at: SITE_NOW } };
  const refused = (status: number, error: unknown = null): Answer => ({
    ok: false,
    status,
    error,
  });

  it('sends each to its own route, with only what that one takes', async () => {
    const seen = SITE_NOW;
    for (const [fields, path, body] of [
      [{ do: 'pause', target: 'chat', seen }, 'site/switches/chat/pause', {}],
      [{ do: 'resume', target: 'chat', seen }, 'site/switches/chat/resume', { seen }],
      [{ do: 'close', target: 'signups', password: 'x' }, 'site/signups/close', {}],
      [
        { do: 'open', target: 'signups', seen, password: ' a pass ' },
        'site/signups/open',
        { seen, password: ' a pass ' },
      ],
      [{ do: 'hide', target: 'a' }, 'site/stories/a/hide', {}],
      [{ do: 'show', target: 'a', seen }, 'site/stories/a/show', { seen }],
      [
        { do: 'feature', target: 'm', note: 'شهرآورد', hours: '48' },
        'site/matches/m/feature',
        { note: 'شهرآورد', hours: 48 },
      ],
      [{ do: 'clear', target: 'm', seen }, 'site/matches/m/clear', { seen }],
      [{ do: 'hold', target: 'fa' }, 'site/languages/fa/hold', {}],
      [{ do: 'release', target: '../x', seen }, 'site/languages/..%2Fx/release', { seen }],
    ] as [Record<string, string>, string, object][]) {
      const state = await send({ section: 'urgent', ...fields }, ok);
      expect(state, path).toMatchObject({ error: null, section: 'urgent', conflict: false });
      expect(state.done, path).toBeTruthy();
      expect(world.asked.at(-1)).toEqual({ path, body: { reason: 'موج هرزنامه', ...body } });
    }
    expect(world.read).toBe(10);
  });

  it('knows no other change, whatever name is sent', async () => {
    for (const act of ['signups', 'constructor', '__proto__', ''])
      expect((await send({ do: act, target: 'x' }, ok)).error, act).toContain('نمی‌شناسد');
    expect(world.asked).toEqual([]);
  });

  it('puts each refusal into words of its own, and reads the page again when it had changed', async () => {
    const pause = { do: 'pause', target: 'chat', section: 'urgent' };
    const said: (string | null)[] = [];
    const forPassword: boolean[] = [];
    for (const answer of [
      refused(400, { fields: { reason: 'x' } }),
      refused(400, { fields: { note: 'x' } }),
      refused(403),
      refused(404),
      refused(429),
      refused(429, { message: 'Too many wrong passwords.' }),
      refused(400, { fields: { password: 'x' } }),
      refused(500),
    ]) {
      const state = await send(pause, answer);
      said.push(state.error);
      forPassword.push(state.password === true);
    }
    expect(new Set(said).size).toBe(8);
    // Where the hand goes back to: the password's own two, and no other.
    expect(forPassword).toEqual([false, false, false, false, false, true, true, false]);
    expect(world.read).toBe(0);
    const stale = await send(pause, refused(409));
    expect(stale).toMatchObject({ conflict: true, section: 'urgent', done: null });
    expect(stale.error).toContain('در این فاصله عوض شده است');
    expect(world.read).toBe(1);
    await expect(send(pause, refused(401))).rejects.toThrow('TO /login');
  });

  it('says what became of it at the head of its own part', () => {
    world.state = { error: null, done: 'ثبت شد.', section: 'languages', conflict: false };
    const html = draw();
    const part = html.slice(
      html.indexOf('id="section-languages"'),
      html.indexOf('id="section-server"'),
    );
    expect(part).toContain('ثبت شد.');
    expect(html.match(/ثبت شد\./g)).toHaveLength(1);
  });
});

describe('finding a story or a match (T-2306)', () => {
  const look = (kind: string, q: string, answer: Answer) => {
    world.answer = answer;
    const data = new FormData();
    data.set('kind', kind);
    data.set('q', q);
    return findForSite({ typed: '', error: null, found: null }, data);
  };

  it('offers what was found, and not a story hidden already', async () => {
    const shown = { ...SITE_STORY, id: 'other', hidden: null };
    const stories = await look('story', ' نمونه ', {
      ok: true,
      status: 200,
      data: { stories: [SITE_STORY, shown] },
    });
    expect(world.asked[0]!.path).toBe(`site/stories?q=${encodeURIComponent('نمونه')}&locale=fa`);
    expect(stories.found!.map((row) => [row.mark, row.offer?.act])).toEqual([
      ['پنهان است', undefined],
      [null, 'hide'],
    ]);
    const matches = await look('match', 'پرس', {
      ok: true,
      status: 200,
      data: { matches: [SITE_MATCH] },
    });
    expect(matches.found![0]).toMatchObject({
      title: 'پرسپولیس – استقلال',
      offer: { act: 'feature', target: SITE_MATCH.id },
    });
    world.found = matches;
    expect(buttons(draw())).toContain('ویژه کن… پرسپولیس – استقلال');
  });

  it('puts no more of a link into the address of the search than it needs', async () => {
    const none = { ok: true, status: 200, data: { stories: [] } };
    const page = `https://site.test/fa/news/story/${SITE_STORY.id}`;
    for (const typed of [
      `https://me:secret@site.test/fa/news/story/${SITE_STORY.id}?token=1#x`,
      `site.test/fa/news/story/${SITE_STORY.id}?token=1`,
      `خبر مهم امروز https://site.test/fa/news/story/${SITE_STORY.id}?token=1`,
    ])
      await look('story', typed, none);
    expect(world.asked.map((one) => one.path)).toEqual(
      Array(3).fill(`site/stories?q=${encodeURIComponent(page)}&locale=fa`),
    );
    for (const typed of [
      'https://other.test/x?token=1',
      'https://',
      'sara@example.test',
      'site.test/fa/reset?token=1',
      'fa/reset?token=1',
      'تیتر https://site.test/fa/reset?token=1',
    ])
      expect((await look('story', typed, none)).error, typed).toContain('همین سایت');
    expect((await look('match', 'sara＠example.test', none)).error).toContain('نام یک تیم');
    expect(world.asked).toHaveLength(3);
    // A question in a headline is not an address.
    await look('story', 'Will Messi play the 1/8 final?', none);
    expect(world.asked).toHaveLength(4);
  });

  it('asks for more than one letter, and says when the search did not answer', async () => {
    expect((await look('match', 'x', { ok: true, status: 200 })).error).toContain('دو حرف');
    expect(world.asked).toEqual([]);
    const error = { ok: false, status: 400, error: null };
    expect((await look('story', 'https://other.test/fa/news/story/x', error)).error).toContain(
      'همین سایت',
    );
    expect((await look('story', 'xx', { ...error, status: 503 })).error).toContain('پاسخ نمی‌دهد');
  });
});

describe('every change has its words', () => {
  it("in the console's own audit, a wrong password with what it was for", () => {
    for (const lang of ['fa', 'en'] satisfies ConsoleLang[]) {
      const t = CONSOLE_T[lang];
      for (const action of ['site.signups_closed', 'site.signups_opened'])
        expect(auditActionWords(action, t).known, `${lang} ${action}`).toBe(true);
    }
    const said = ['an action on a member', 'opening sign-ups'].map((purpose) =>
      auditReasonWords(`wrong password before ${purpose}`, CONSOLE_T.fa),
    );
    expect(said).toEqual(['پیش از کار روی یک عضو', 'پیش از باز کردن ثبت‌نام']);
  });

  it('in the history too', () => {
    const html = text(draw(siteInTrouble()));
    for (const words of [
      'توقف گفت‌وگوی عضوها',
      'بسته شدن ثبت‌نام',
      'کنار گذاشتن اسپانیایی',
      'ویژه شدن بازی: پرسپولیس – استقلال',
      `پنهان شدن خبر: ${SITE_STORY.headline}`,
    ])
      expect(html, words).toContain(words);
    for (const lang of ['fa', 'en'] satisfies ConsoleLang[]) {
      const said = CONSOLE_SITE_ACTIONS.map(
        (action) => changeWords({ ...siteInTrouble().changes![0]!, action }, CONSOLE_T[lang]).words,
      );
      expect(new Set(said).size, lang).toBe(CONSOLE_SITE_ACTIONS.length);
    }
  });
});

describe('in English (T-2299, D-584)', () => {
  beforeEach(() => {
    world.lang = 'en';
  });
  const send = (fields: Record<string, string>) => {
    world.answer = { ok: true, status: 200, data: { changed_at: SITE_NOW } };
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return changeSite(NOTHING, data);
  };

  it('says the same, and gives what the data names its own direction', () => {
    const html = draw(siteInTrouble());
    const said = text(html);
    for (const words of [
      'Members’ chat: paused',
      '1 story hidden',
      'Paused 23 minutes ago.',
      'Closed 41 minutes ago.',
      'Sign-ups closed',
      'Fake accounts',
      'Default: open.',
      '16 of 49 competitions placed',
      'Spanish set aside',
      'Not fully translated, so not offered yet: German.',
    ])
      expect(said, words).toContain(words);
    expect(html).toContain('<bdi dir="rtl">پرسپولیس – استقلال</bdi>');
    expect(html).toContain('href="https://site.test/en/admin/news-sources"');
  });

  it('records a ready reason in Persian, and reads it back in English', async () => {
    const pause = { do: 'pause', target: 'chat', section: 'urgent' };
    expect((await send({ ...pause, reason: 'Spam' })).done).toContain('about 5 seconds');
    await send({ ...pause, reason: 'Spam in tonight’s match' });
    expect(world.asked.map((one) => (one.body as { reason: string }).reason)).toEqual([
      'هرزنامه',
      'Spam in tonight’s match',
    ]);
    const { switches } = siteInTrouble();
    const html = draw(siteAnswer({ switches: [{ ...switches![0]!, reason: 'هرزنامه' }] }));
    expect(html).toContain('>Spam</bdi>');
    expect(auditReasonWords('هرزنامه', CONSOLE_T.en)).toBe('Spam');
  });

  it('asks the search for names in the language of the page', async () => {
    world.answer = { ok: true, status: 200, data: { matches: [SITE_MATCH] } };
    const data = new FormData();
    data.set('kind', 'match');
    data.set('q', 'Persepolis');
    const { found } = await findForSite({ typed: '', error: null, found: null }, data);
    expect(world.asked[0]!.path).toBe('site/matches?q=Persepolis&locale=en');
    expect(found![0]!.offer!.button).toBe('Feature…');
  });
});
