import type { SocialConsoleView, SocialNotReadyReason } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SOCIAL_VIDEO_VIEW, SOCIAL_VIEW, VIDEO_CLIP_IG, VIDEO_CLIP_X } from './social.fixture';
import { SOCIAL_TABS, SocialTab, generationWords, historyDays, socialTabOf } from './social';
import { deskOrder, lastDecision, timeLeft } from './social-desk';
import { KIND_WORDS, UnknownPost, queueItems } from './social-parts';
import { apiErrorWords, auditActionWords } from './words';
import { CONSOLE_T } from '@/lib/console-lang';

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/console-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    approveSocial: action,
    rejectSocial: action,
    editSocial: action,
    settleSocial: action,
    setSocialSwitch: action,
    setSocialGeneration: action,
    setSocialDailyLimits: action,
    chooseSocialMatch: action,
    setSocialLevel: action,
    setSocialKey: action,
    clearSocialKey: action,
  };
});

/** Every tab of the page (T-2147) as one markup, so each assertion finds its part. */
const page = (view: SocialConsoleView = SOCIAL_VIEW, base = '') =>
  [
    ...SOCIAL_TABS.map(([tab]) =>
      renderToStaticMarkup(<SocialTab view={view} base={base} tab={tab} />),
    ),
    // The desk shows one post at a time (T-2214): each one, by its address.
    ...queueItems(view.queue).map((item) => desk(view, base, item.key)),
  ].join('');
const desk = (view: SocialConsoleView, base = '', item?: string) =>
  renderToStaticMarkup(<SocialTab view={view} base={base} item={item} />);

/** Whether one `<input>` of the markup carries every one of the attributes (in any order). */
const input = (html: string, ...attrs: string[]) =>
  [...html.matchAll(/<input[^>]*>/g)].some((m) => attrs.every((a) => m[0].includes(a)));

/** The markup of every `<form>`: what a person can post. */
const forms = (html: string) => [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]);

describe('the social tab (T-1836)', () => {
  it('shows each queue item once, with its card and both captions inside left-to-right blocks', () => {
    const html = page();
    expect(queueItems(SOCIAL_VIEW.queue)).toHaveLength(2);
    // The card route of T-1835, the same picture Buffer fetches.
    expect(html).toContain(`src="/social-card/${SOCIAL_VIEW.queue[0]!.id}/card.png"`);
    for (const post of SOCIAL_VIEW.queue) {
      const caption = post.body.split('\n')[0]!.replace(/&/g, '&amp;');
      expect(html).toMatch(new RegExp(`<pre dir="ltr" lang="en"[^>]*>${caption}`));
    }
    expect(html).toContain('موضوع حساس: شرط‌بندی');
    expect(html).toContain('تازگی داده');
    expect(html).toContain('باید پیش از شروع بازی منتشر شود');
  });

  it('counts today against the limit of each network, past it too, and each kind toward 14 clean posts', () => {
    const html = page();
    expect(html).toContain('۲ از ۴');
    // A published forecast's verdict may go past the limit (T-2276).
    expect(html).toContain('۳ از ۲');
    expect(html).toContain('پست پاک پشت‌سرهم: ۹ از ۱۴');
    expect(html).toContain('آماده‌ی خودکار شدن (۱۴ پست پاک)');
  });

  it('says which network nothing goes out on, since when, and what a person does, on every tab (T-2276)', () => {
    const withX = (reason: SocialNotReadyReason | null) =>
      renderToStaticMarkup(
        <SocialTab
          view={{
            ...SOCIAL_VIEW,
            health: {
              ...SOCIAL_VIEW.health,
              networks: SOCIAL_VIEW.health.networks.map((n) => ({
                ...n,
                readiness:
                  n.network === 'x'
                    ? {
                        reason,
                        since: '2026-11-16T09:05:00Z',
                        checked_at: '2026-11-16T09:55:00Z',
                      }
                    : null,
              })),
            },
          }}
          tab="gen"
        />,
      );
    const none = withX('channel_none');
    const banner = /<div role="alert" data-testid="network-x-not-ready"[\s\S]*?<\/div>/.exec(
      none,
    )![0];
    const text = banner.replace(/<[^>]+>/g, '');
    expect(text).toContain('X در Buffer وصل نیست؛ هیچ پستی به X نمی‌رود.');
    expect(text).toContain('X را دوباره وصل کنید');
    expect(text).toContain('نخستین بار ۲۵ آبان');
    expect(text).toContain('آخرین بررسی');
    expect(text).toContain('حدود هر دو ساعت دوباره از Buffer می‌پرسد');
    expect(none).not.toContain('network-instagram-not-ready');
    expect(withX('channel_many')).toContain('بیش از یک کانال');
    expect(withX('channel_paused')).toContain('در Buffer متوقف شده است');
    // Ready, or Buffer simply not answering: nothing for a person to do.
    for (const reason of [null, 'channel_unread', 'paused'] as const) {
      expect(withX(reason)).not.toContain('network-x-not-ready');
    }
  });

  it('gives the owner the level controls and both people the key field (the API refuses a level from the teammate anyway)', () => {
    const owner = page();
    expect(owner).toContain('name="level"');
    // The raise is open only from eligible: the forecast kind (9 of 14) has it disabled.
    const forecastLevel = forms(owner).find((f) => f.includes('value="forecast_pre_match"'))!;
    expect(input(forecastLevel, 'value="automatic"', 'disabled')).toBe(true);
    const verdictLevel = forms(owner).find((f) => f.includes('value="model_verdict"'))!;
    expect(input(verdictLevel, 'value="automatic"', 'disabled')).toBe(false);
    const keyForm = forms(owner).find((f) => f.includes('name="key"'))!;
    expect(input(keyForm, 'name="key"', 'type="password"')).toBe(true);
    expect(input(keyForm, 'name="key"', 'autoComplete="off"')).toBe(true);
    // Write-only: the field is never filled back.
    expect(input(keyForm, 'name="key"', 'value=')).toBe(false);

    const mate = page({ ...SOCIAL_VIEW, viewer: { name: 'مریم', owner: false } });
    expect(mate).not.toContain('name="level"');
    // The teammate owns the Buffer account and enters its key (the maintainer, 2026-11-16).
    expect(mate).toContain('name="key"');
    // Both accounts stop and resume publishing.
    expect(mate).toContain('توقف همه‌ی ارسال‌ها');
  });

  it('says who set the key and when, never the key', () => {
    const html = page();
    expect(html).toContain('توسط <bdi dir="ltr" lang="en">mostafa</bdi>');
    const rejected = page({
      ...SOCIAL_VIEW,
      key: { state: 'rejected', set_at: '2026-11-15T20:00:00Z', set_by: 'mostafa' },
      health: { ...SOCIAL_VIEW.health, key: 'rejected' },
    });
    expect(rejected).toContain('Buffer کلید را نپذیرفت؛ کلید را دوباره وارد کنید.');
    expect(rejected).toContain('role="alert"');
    expect(page({ ...SOCIAL_VIEW, key: { state: 'not_set' } })).toContain('تنظیم نشده است');
  });

  it('when stopped: an alert with who, when and why, approval off, and resume for either account', () => {
    const stopped: SocialConsoleView = {
      ...SOCIAL_VIEW,
      viewer: { name: 'مریم', owner: false },
      switch: {
        stopped: true,
        changed_at: '2026-11-16T09:00:00Z',
        changed_by: 'maryam',
        reason: 'بررسی متن‌ها',
      },
    };
    const html = page(stopped);
    expect(html).toContain('ارسال خودکار متوقف است');
    expect(html).toContain('بررسی متن‌ها');
    expect(html).toMatch(/<button type="button" disabled=""[^>]*>تأیید و ارسال به Buffer/);
    expect(forms(html).some((f) => f.includes('تأیید و ارسال به Buffer'))).toBe(false);
    expect(html).toContain('از سرگیری ارسال');
    expect(html).toContain('value="false"');
  });

  it('asks for a reason on every change it offers', () => {
    for (const form of forms(page())) {
      if (form.includes('name="key"') && !form.includes('name="reason"')) continue; // setting the key
      if (form.includes('تأیید و ارسال')) continue; // an approval takes none (D-427 point 8)
      expect(
        input(form, 'name="reason"', 'required') || input(form, 'name="note"', 'required'),
        form.slice(0, 160),
      ).toBe(true);
    }
  });

  it('settles an unknown post as published or not, and shows the history with its links', () => {
    const html = page();
    expect(html).toContain('بی‌پاسخ از شبکه');
    expect(html).toContain('name="state" value="published"');
    expect(html).toContain('https://traveltohormuz.ir/en/match/fx-2');
    expect(html).toContain('متن یا لحن: خط دوم بهتر شود');
    // The trail: Persian actions, the previous value as data.
    expect(html).toContain('رد پست');
    expect(html).toMatch(/<bdi dir="ltr" lang="en"[^>]*>state: pending_approval · clean_run: 9/);
  });

  it('says an empty queue, and an unread page, in Persian', async () => {
    expect(page({ ...SOCIAL_VIEW, queue: [] })).toContain('صف خالی است.');
    vi.resetModules();
    vi.doMock('@/lib/console-api', () => ({
      consoleSocial: async () => ({ ok: false, status: 0, error: null, setCookie: null }),
    }));
    const { default: Page } = await import('./(app)/social/page');
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('وضعیت پست‌ها اکنون خوانده نمی‌شود');
    vi.doUnmock('@/lib/console-api');
  });

  it("words the API's refusals in Persian, naming a failing gate", () => {
    expect(apiErrorWords('A gate fails now: freshness, coverage.', 'x', CONSOLE_T.fa)).toBe(
      'این پست اکنون از شرط‌ها نمی‌گذرد: تازگی داده، پوشش داده.',
    );
    expect(apiErrorWords('Only the console owner changes a level.', 'x', CONSOLE_T.fa)).toContain(
      'مالک',
    );
    expect(
      apiErrorWords('A kind is raised only after 14 clean posts in a row.', 'x', CONSOLE_T.fa),
    ).toContain('۱۴');
  });
});

describe('the publishing desk (T-2214)', () => {
  const [first, second] = deskOrder(queueItems(SOCIAL_VIEW.queue)) as [
    ReturnType<typeof queueItems>[number],
    ReturnType<typeof queueItems>[number],
  ];

  it('shows one post at a time, and the first one when the address names none or a decided one', () => {
    const open = desk(SOCIAL_VIEW, '/agents');
    expect(open.match(/data-testid="publish-desk"/g)).toHaveLength(1);
    expect(open).toContain(`۱ از ۲`);
    expect(desk(SOCIAL_VIEW, '/agents', 'gone:result')).toBe(open);
    const next = desk(SOCIAL_VIEW, '/agents', second.key);
    expect(next).toContain('۲ از ۲');
    // Both stand in the list, the one on show marked, each a link under the console's base.
    for (const item of [first, second])
      expect(next).toContain(`href="/agents/social?item=${encodeURIComponent(item.key)}"`);
    expect(next).toMatch(new RegExp(`aria-current="true" data-queue="${second.key}"`));
  });

  it('sends only what is on show, and puts what waits, nearest its end, first', () => {
    const approve = forms(desk(SOCIAL_VIEW, '', first.key)).find((f) =>
      f.includes('تأیید و ارسال'),
    )!;
    const ids = [...approve.matchAll(/name="id"[^>]* value="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(first.posts.filter((p) => p.state === 'pending_approval').map((p) => p.id));
    const [a, b] = SOCIAL_VIEW.queue.filter((p) => p.state === 'pending_approval');
    const made = (key: string, state: string, expires_at: string) => ({
      key,
      kind: 'result' as const,
      posts: [{ ...(b ?? a)!, state: state as 'approved', expires_at }],
    });
    expect(
      deskOrder([
        made('done', 'approved', '2026-11-16T08:00:00Z'),
        made('late', 'pending_approval', '2026-11-16T12:00:00Z'),
        made('soon', 'pending_approval', '2026-11-16T10:00:00Z'),
      ]).map((i) => i.key),
    ).toEqual(['soon', 'late', 'done']);
  });

  it('shows every network its approval sends, and each one’s own state in the list', () => {
    const post = SOCIAL_VIEW.queue.find((p) => p.state === 'pending_approval')!;
    const pair = [
      { ...post, id: 'a', network: 'x' as const, body: 'On X.' },
      { ...post, id: 'b', network: 'instagram' as const, body: 'On Instagram.' },
    ];
    const view = (second: object) => ({
      ...SOCIAL_VIEW,
      queue: [pair[0]!, { ...pair[1]!, ...second }],
    });
    const both = desk(view({}));
    for (const words of ['On X.', 'On Instagram.']) expect(both).toContain(words);
    // The same frozen card on both is drawn once in the post; the list has its own small one.
    expect(both.match(/src="\/social-card\/[ab]\/card\.png/g)).toHaveLength(2);
    const failed = desk(view({ state: 'unknown', last_error: 'no answer' }));
    expect(failed).toContain('no answer');
    expect(failed).toMatch(/text-danger"><bdi[^>]*>Instagram<\/bdi>: بی‌پاسخ از شبکه/);
    expect(input(failed, 'type="checkbox"', 'value="b"')).toBe(false);
  });

  it('says the newest decision for a few minutes, the job’s own never', () => {
    const post = SOCIAL_VIEW.queue[0]!;
    const now = new Date('2026-12-23T12:00:00Z');
    const by = (approved_by: string, approved_at: string) => ({
      ...post,
      approved_by,
      approved_at,
      decided_at: null,
    });
    const mine = by('Owner', '2026-12-23T11:55:00Z');
    expect(lastDecision([by('automation', '2026-12-23T11:59:00Z'), mine], now)).toBe(mine);
    expect(lastDecision([by('Owner', '2026-12-23T11:00:00Z')], now)).toBeNull();
    expect(lastDecision([{ ...mine, approved_by: null, approved_at: null }], now)).toBeNull();
  });

  it('says an edit as an edit, and the last decision over an empty queue too', () => {
    const post = {
      ...SOCIAL_VIEW.queue[0]!,
      state: 'rejected' as const,
      approved_by: null,
      decided_at: new Date().toISOString(),
    };
    const empty = (decided_reason: string) =>
      desk({ ...SOCIAL_VIEW, queue: [], history: [{ ...post, decided_reason }] });
    expect(empty('edited: shorter')).toContain('متن ویرایش شد');
    expect(empty('داده‌ی نادرست')).toMatch(/data-testid="last-decision"[\s\S]*رد شد/);
  });

  it('says what is left before a post lapses, and never a time that has passed as left', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    expect(timeLeft('2026-12-23T16:50:00Z', now, CONSOLE_T.fa)).toEqual({
      words: '۴ ساعت و ۵۰ دقیقه مانده',
      urgent: false,
    });
    expect(timeLeft('2026-12-23T12:45:00Z', now, CONSOLE_T.fa)).toEqual({
      words: '۴۵ دقیقه مانده',
      urgent: true,
    });
    expect(timeLeft('2026-12-26T12:00:00Z', now, CONSOLE_T.fa).words).toBe('۳ روز مانده');
    expect(timeLeft('2026-12-23T11:59:00Z', now, CONSOLE_T.fa)).toEqual({
      words: 'مهلت گذشته',
      urgent: true,
    });
  });

  it('puts the networks of one post on one line of the history, and filters it by outcome', () => {
    const post = SOCIAL_VIEW.history[0]!;
    const pair = [
      { ...post, id: 'a', network: 'x' as const },
      { ...post, id: 'b', network: 'instagram' as const },
      { ...post, id: 'c', network: 'x' as const },
    ];
    expect(
      historyDays(pair, CONSOLE_T.fa).map((d) => d.rows.map((row) => row.map((p) => p.id))),
    ).toEqual([[['a', 'b'], ['c']]]);
    const log = (show?: string) =>
      renderToStaticMarkup(
        <SocialTab
          view={{ ...SOCIAL_VIEW, history: [{ ...post, state: 'expired' }] }}
          tab="log"
          show={show}
        />,
      );
    expect(log()).toContain('منقضی شد');
    expect(log('published')).toContain('در تاریخچه‌ی اخیر پست «منتشرشده» نیست.');
  });
});

describe('a caption’s length (T-2205)', () => {
  const link = `https://traveltohormuz.ir/en/match/${'a'.repeat(80)}`;
  const captioned = (network: 'x' | 'instagram', body: string) => {
    const item = SOCIAL_VIEW.queue[0]!;
    return page({ ...SOCIAL_VIEW, queue: [{ ...item, network, body }] });
  };

  it('counts a link as X does, so a valid post never reads as over the limit', () => {
    expect(captioned('x', `${'b'.repeat(200)} ${link}`)).toContain('۲۲۴ از ۲۸۰ نویسه');
  });

  it('counts a line break as two on Instagram, of the 2,196 the API checks', () => {
    expect(captioned('instagram', 'ab\ncd')).toContain('۶ از ۲٬۱۹۶ نویسه');
  });
});

describe('a video post in the social tab (T-1940)', () => {
  const html = page(SOCIAL_VIDEO_VIEW, '/agents');
  const videos = [...html.matchAll(/<video[^>]*>/g)].map((m) => m[0]);

  it('plays each network’s clip from the console’s own address, with its poster', () => {
    expect(queueItems(SOCIAL_VIDEO_VIEW.queue)).toHaveLength(1);
    expect(new Set(videos).size).toBe(2);
    for (const id of [VIDEO_CLIP_X, VIDEO_CLIP_IG]) {
      const tag = videos.find((v) => v.includes(id))!;
      expect(tag).toContain(`src="/agents/social-video/${id}/video.mp4"`);
      expect(tag).toContain(`poster="/agents/social-video/${id}/poster.png"`);
      expect(tag).toContain('controls');
      expect(tag).toContain('preload="none"');
    }
    // Never the public address, which opens only on approval.
    expect(html).not.toContain('"/social-videos/');
    expect(html).toContain('۱۵ ثانیه');
    expect(html).toContain('مگابایت');
  });

  it('says in words who wrote the script: a template, or the language model', () => {
    expect(html).toContain('قالب ثابت');
    expect(html).toContain('نوشته‌ی مدل زبانی');
    expect(html).toContain('هرگز خودکار منتشر نمی‌شود');
    // The scenes in Persian; one the page has no word for stays as data, left to right.
    expect(html).toContain('سه احتمال مدل');
    expect(html).toMatch(/<bdi dir="ltr" lang="en">crowd<\/bdi>/);
    // The facts the clip was built from, folded, as data.
    expect(html).toContain('داده‌هایی که کلیپ از آن ساخته شد');
    expect(html).toContain('dixon-coles-elo@0.7.0');
  });

  it('approves, rejects and edits a video post as a card, and names the video kinds’ levels', () => {
    const posted = forms(html).join('');
    for (const post of SOCIAL_VIDEO_VIEW.queue) {
      expect(input(posted, 'type="checkbox"', 'name="id"', `value="${post.id}"`)).toBe(true);
      expect(input(posted, 'type="hidden"', 'name="id"', `value="${post.id}"`)).toBe(true);
    }
    for (const kind of [
      'video_matchday_preview',
      'video_full_time_result',
      'video_weekly_model_check',
    ] as const) {
      expect(html).toContain(KIND_WORDS[kind].fa);
      expect(input(posted, 'type="hidden"', 'name="kind"', `value="${kind}"`)).toBe(true);
    }
    // A clip whose file was deleted says so, and offers no player.
    expect(html).toContain('فایل این کلیپ سی روز پس از پایان کار پستش پاک شده است');
  });

  it('has Persian words for every step of a clip the trail may show', () => {
    for (const step of [
      'queue',
      'start',
      'rendered',
      'fail',
      'discard',
      'file_delete',
      'file_restore',
    ]) {
      const { words, known } = auditActionWords(`social.video_${step}`, CONSOLE_T.fa);
      expect(known, step).toBe(true);
      expect(words).not.toMatch(/[A-Za-z]/);
    }
  });

  it('draws the same page without the owner’s controls for the teammate', () => {
    const teammate = page({ ...SOCIAL_VIDEO_VIEW, viewer: { name: 'مریم', owner: false } });
    expect(input(forms(teammate).join(''), 'name="kind"', 'value="video_matchday_preview"')).toBe(
      false,
    );
    expect(teammate).toContain(KIND_WORDS.video_matchday_preview.fa);
  });
});

describe('the page in tabs (T-2147)', () => {
  it('shows one tab at a time, the queue by default, with the strip and the kill switch on every tab', () => {
    const only = (tab?: (typeof SOCIAL_TABS)[number][0]) =>
      renderToStaticMarkup(<SocialTab view={SOCIAL_VIEW} base="/agents" tab={tab} />);
    const queue = only();
    expect(queue).toContain('صف تأیید');
    expect(queue).not.toContain('چه چیزی ساخته شود');
    expect(queue).toMatch(/aria-current="page"[^>]*>صف تأیید/);
    for (const [tab] of SOCIAL_TABS) {
      const html = only(tab);
      // The kill switch never hides behind a tab (the maintainer, 2026-12-14).
      expect(html, tab).toContain('ارسال خودکار:');
      expect(html, tab).toContain('نوبت امروز (روز لندن)');
      expect(html, tab).toContain('href="/agents/social?tab=use"');
    }
    expect(only('gen')).toContain('چه چیزی ساخته شود');
    expect(only('use')).toContain('مصرف منابع');
    expect(only('set')).toContain('سطح خودکارسازی هر نوع');
    expect(only('log')).toContain('کارنامه');
  });

  it('words generation in the strip from the two switches and the server key', () => {
    const gen = (g: Partial<SocialConsoleView['generation']>) =>
      generationWords(
        { ...SOCIAL_VIEW, generation: { ...SOCIAL_VIEW.generation, ...g } },
        CONSOLE_T.fa,
      );
    expect(gen({})).toEqual({ words: 'کلیپ و کارت', stopped: false });
    expect(gen({ clips_on: false })).toEqual({ words: 'فقط کارت', stopped: false });
    expect(gen({ server_video: false })).toEqual({ words: 'فقط کارت', stopped: false });
    expect(gen({ cards_on: false })).toEqual({ words: 'فقط کلیپ', stopped: false });
    expect(gen({ clips_on: false, cards_on: false })).toEqual({ words: 'متوقف', stopped: true });
    expect(socialTabOf('nope')).toBe('queue');
  });
});

describe('a post Buffer left unanswered (T-2149)', () => {
  const unknown = SOCIAL_VIEW.queue.find((p) => p.state === 'unknown')!;
  const now = new Date('2026-11-16T10:00:00Z');

  it('says the system is looking it up, with the manual form folded away, while the window lasts', () => {
    const html = renderToStaticMarkup(
      <UnknownPost
        post={{
          ...unknown,
          lookup: { last_at: '2026-11-16T09:55:00Z', until: '2026-11-17T09:00:00Z' },
        }}
        now={now}
      />,
    );
    expect(html).toContain('سامانه خودش در');
    expect(html).toContain('کاری لازم نیست');
    expect(html).not.toMatch(/<details open/);
    expect(html).toContain('name="reason"');
  });

  it('opens the manual form once the window has passed with nothing found', () => {
    const html = renderToStaticMarkup(
      <UnknownPost
        post={{
          ...unknown,
          lookup: { last_at: '2026-11-16T09:00:00Z', until: '2026-11-16T09:30:00Z' },
        }}
        now={now}
      />,
    );
    expect(html).toContain('چیزی پیدا نکرد');
    expect(html).toMatch(/<details open/);
  });

  it('links a published post to its own page on the network when Buffer gave the address', () => {
    const published = {
      ...SOCIAL_VIEW.history[0]!,
      state: 'published' as const,
      provider_url: 'https://x.com/stadiomind/status/42',
    };
    const html = page({ ...SOCIAL_VIEW, history: [published] });
    expect(html).toContain('href="https://x.com/stadiomind/status/42"');
    expect(html).toContain('دیدن پست در');
  });
});

describe('a weekly model check in the queue (T-1937)', () => {
  it('names the week instead of a match, with no match link, and approves like any clip', () => {
    const clip = SOCIAL_VIDEO_VIEW.queue[0]!;
    const weekly = {
      ...clip,
      id: '99999999-9999-4999-8999-999999999999',
      kind: 'video_weekly_model_check' as const,
      fixture_id: null,
      subject_key: '2026-W49',
      payload: {
        kind: 'weekly_model_check' as const,
        week: { key: '2026-W49', from: '2026-11-30', to: '2026-12-06' },
        record: {
          product: 'statistical_model' as const,
          model: { name: 'dixon-coles-elo', versions: ['0.7.0'] },
          matches: 264,
          hits: 131,
          misses: 133,
          brier: 0.602,
        },
        kick_off: '2026-12-06T23:59:59.000Z',
      },
    };
    const html = renderToStaticMarkup(
      <SocialTab view={{ ...SOCIAL_VIDEO_VIEW, queue: [weekly] }} tab="queue" />,
    );
    expect(queueItems([weekly])[0]!.key).toBe('2026-W49:video_weekly_model_check');
    expect(html).toContain('Model check · 2026-W49');
    expect(html).toContain('بررسی هفتگی مدل آماری');
    expect(html).not.toContain('/en/match/null');
    expect(forms(html).some((f) => f.includes('تأیید و ارسال به Buffer'))).toBe(true);
  });
});
