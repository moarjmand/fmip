import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPETITOR_TOPICS } from '@fmip/contracts/console';
import { CONSOLE_T } from '@/lib/console-lang';
import {
  COMPARISONS,
  COMPETITORS,
  NOTES,
  OURS,
  THEIRS,
  THEIRS_BEFORE,
  WIDE,
  pageAnswer,
  pictureOf,
  uuid,
} from './competitors.fixture';
import { followed, moved } from './competitor-compare';
import {
  addGroups,
  addTarget,
  compareHref,
  comparedIds,
  comparedWords,
  COVERAGE_WORDS,
  competitorsHref,
  competitorsQueryOf,
  duePages,
  firstPages,
  galleryOf,
  hostOf,
  likelyDevice,
  refusalWords,
  shownPicture,
  tehranDay,
} from './competitor-words';
import { areaBetween } from './competitor-viewer';

/**
 * The console's page of competitors (T-2376 to T-2378, D-620): the pictures
 * are ours and private, a page without one says so and is never drawn as if
 * it had (rule 3), an old one is called old (rule 4), and a comparison is all
 * in its address.
 */

type Answer = { ok: boolean; status: number; data?: unknown };
const state = vi.hoisted(() => ({
  list: null as Answer | null,
  page: null as Answer | null,
  pictures: null as Answer | null,
  notes: null as Answer | null,
  saved: null as Answer | null,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined }),
  useSearchParams: () => null,
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/console-base', () => ({
  consoleBase: () => Promise.resolve('/console'),
  consoleUrl: (path: string) => Promise.resolve(path),
}));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-competitor-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    saveCompetitor: action,
    archiveCompetitor: action,
    addCompetitorPage: action,
    editCompetitorPage: action,
    archiveCompetitorPage: action,
    askForPicture: action,
    removeCompetitorPicture: action,
    addCompetitorNote: action,
    removeCompetitorNote: action,
    requestFromNote: action,
    saveComparison: action,
    removeComparison: action,
  };
});
vi.mock('@/lib/console-competitors', () => ({
  consoleCompetitors: () => Promise.resolve(state.list),
  consoleCompetitorPage: () => Promise.resolve(state.page),
  consoleCompetitorPictures: () => Promise.resolve(state.pictures),
  consoleCompetitorNotes: () => Promise.resolve(state.notes),
  consoleCompetitorComparisons: () => Promise.resolve(state.saved),
}));

const ok = (data: unknown): Answer => ({ ok: true, status: 200, data });
const down: Answer = { ok: false, status: 503 };

async function list(query: Record<string, string> = {}): Promise<string> {
  const { default: Page } = await import('./(app)/competitors/page');
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }));
}
async function one(query: Record<string, string> = {}): Promise<string> {
  const { default: Page } = await import('./(app)/competitors/[id]/page');
  return renderToStaticMarkup(
    await Page({ params: Promise.resolve({ id: uuid(20) }), searchParams: Promise.resolve(query) }),
  );
}
async function compare(query: Record<string, string>): Promise<string> {
  const { default: Page } = await import('./(app)/competitors/compare/page');
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }));
}

beforeEach(() => {
  state.list = ok(COMPETITORS);
  state.page = ok(pageAnswer());
  state.pictures = ok({ generated_at: '', pictures: [pictureOf(OURS), pictureOf(THEIRS)] });
  state.notes = ok(NOTES);
  state.saved = ok(COMPARISONS);
});

describe('the addresses', () => {
  it('reads a query and writes the same one back, without its defaults', () => {
    expect(competitorsHref(competitorsQueryOf({}))).toBe('/competitors');
    for (const href of [
      '/competitors?view=subjects&topic=match&device=desktop',
      '/competitors?field=scores&held=1',
      '/competitors?view=notes&note=idea',
    ]) {
      const query = Object.fromEntries(new URL(href, 'https://c.test').searchParams);
      expect(competitorsHref(competitorsQueryOf(query))).toBe(href);
    }
    expect(competitorsQueryOf({ view: 'nothing', field: 'x', device: ['a'] })).toEqual(
      competitorsQueryOf({}),
    );
  });

  it('takes at most four pictures of an address, each once, and nothing else', () => {
    const ids = [1, 2, 3, 4, 5].map(uuid);
    expect(comparedIds(ids.join(','))).toEqual(ids.slice(0, 4));
    expect(comparedIds(`${ids[0]},${ids[0]},../x,`)).toEqual([ids[0]]);
    expect(comparedIds(undefined)).toEqual([]);
    expect(compareHref([ids[0]!, ids[1]!])).toBe(`/competitors/compare?p=${ids[0]},${ids[1]}`);
    expect(compareHref([ids[0]!, ids[1]!], ids[2], { apart: true, over: true })).toBe(
      `/competitors/compare?p=${ids[0]},${ids[1]}&saved=${ids[2]}&apart=1&over=1`,
    );
  });

  it('takes a day from Tehran, where it turns before the server does', () => {
    expect(tehranDay('2026-12-27T20:00:00.000Z')).toBe('2026-12-27');
    expect(tehranDay('2026-12-27T21:00:00.000Z')).toBe('2026-12-28');
  });

  it('names a page by its host', () => {
    expect(hostOf('https://www.example.org/a/b')).toBe('example.org');
    expect(hostOf('not an address')).toBe('not an address');
  });
});

describe('what is shown', () => {
  it('stands the newest picture for a page, or the one of the width asked for', () => {
    const both = {
      ...COMPETITORS.competitors[1]!.pages[0]!,
      latest: { phone: THEIRS, desktop: { ...WIDE, seen_on: '2026-12-27' } },
    };
    expect(shownPicture(both, null)?.id).toBe(WIDE.id);
    expect(shownPicture(both, 'phone')?.id).toBe(THEIRS.id);
  });

  it('leaves out what was put away, and with “held” what has no picture', () => {
    const away = COMPETITORS.competitors.map((it) => ({ ...it, archived: it.id === uuid(3) }));
    const query = { field: null, topic: null, device: null, held: false } as const;
    expect(galleryOf(away, query).map((row) => row.competitor.id)).toEqual([uuid(1), uuid(2)]);
    const held = galleryOf(COMPETITORS.competitors, { ...query, held: true });
    expect(held.flatMap((row) => row.pages.map((it) => it.id))).toEqual([
      uuid(10),
      uuid(20),
      uuid(21),
    ]);
  });

  it('puts what somebody asked for before what is only old', () => {
    expect(duePages(COMPETITORS.competitors).map((it) => it.page.id)).toEqual([uuid(20), uuid(21)]);
  });

  it('starts with the main ones that have no picture, and never a link-only page', () => {
    const bare = COMPETITORS.competitors.map((it) => ({
      ...it,
      pages: it.pages.map((p) => ({ ...p, coverage: 'not_supplied' as const })),
    }));
    expect(firstPages(bare).map((it) => it.page.id)).toEqual([uuid(10), uuid(20), uuid(21)]);
    expect(firstPages(COMPETITORS.competitors)).toEqual([]);
  });

  it('guesses the device from the shape', () => {
    expect(likelyDevice(1170, 2532)).toBe('phone');
    expect(likelyDevice(1440, 900)).toBe('desktop');
    // A whole page of a computer's window is tall as well.
    expect(likelyDevice(1440, 6000)).toBe('desktop');
  });
});

describe('side by side', () => {
  it('keeps two days of one page level, and two sites at the same share of their length', () => {
    const lead = { top: 500, height: 2500, view: 500 };
    expect(followed(lead, { height: 4500, view: 500 }, true)).toBe(500);
    expect(followed(lead, { height: 4500, view: 500 }, false)).toBe(1000);
    expect(followed(lead, { height: 700, view: 500 }, true)).toBe(200);
    expect(followed({ top: 0, height: 400, view: 500 }, { height: 900, view: 500 }, false)).toBe(0);
  });

  it('moves a picture one place', () => {
    expect(moved(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
  });

  it('draws every picture with whose it is and the day, and the form that keeps it', async () => {
    const html = await compare({ p: `${OURS.id},${THEIRS.id}` });
    expect(html).toContain('استادیومایند');
    expect(html).toContain('رقیب یکم');
    expect(html).toContain(`/console/competitor-pictures/${OURS.id}`);
    expect(html).toContain(`name="pictures" value="${OURS.id},${THEIRS.id}"`);
    expect(html).toContain('با هم بالا و پایین شوند');
    // Both are a phone's, so they can lie one over the other.
    expect(html).toContain('روی هم');
  });

  it('says of each picture whether it is recent or old, and leads to one more', async () => {
    state.pictures = ok({
      generated_at: '',
      pictures: [pictureOf(OURS), pictureOf(THEIRS_BEFORE)],
    });
    const html = await compare({ p: `${OURS.id},${THEIRS_BEFORE.id}` });
    expect(html.match(/تازه<\/span>/g)?.length).toBe(1);
    expect(html.match(/قدیمی<\/span>/g)?.length).toBe(1);
    expect(html).toContain('افزودن عکس دیگر به مقایسه');
    const four = [OURS, THEIRS, THEIRS_BEFORE, WIDE];
    state.pictures = ok({ generated_at: '', pictures: four.map((it) => pictureOf(it)) });
    const full = await compare({ p: four.map((it) => it.id).join(',') });
    expect(full).not.toContain('افزودن عکس دیگر به مقایسه');
  });

  it('is called by the subject and the width its pictures share', () => {
    const [ours, theirs] = [pictureOf(OURS), pictureOf(THEIRS)];
    expect(comparedWords([ours, theirs], CONSOLE_T.fa)).toBe('مقایسه، صفحه‌ی اول، گوشی');
    const other = { page: { ...theirs.page, topic: 'news' as const }, device: 'desktop' as const };
    expect(comparedWords([ours, other], CONSOLE_T.fa)).toBe('مقایسه');
  });

  it('says what is gone instead of an empty pane, and what an address lacks', async () => {
    state.pictures = ok({
      generated_at: '',
      pictures: [pictureOf(OURS), pictureOf({ ...THEIRS, state: 'expired' })],
    });
    const html = await compare({ p: `${OURS.id},${THEIRS.id},${uuid(555)}` });
    expect(html).toContain('مدت نگهداری این عکس تمام شده');
    expect(html).not.toContain(`competitor-pictures/${THEIRS.id}`);
    expect(html).toContain('۱ عکس این نشانی دیگر اینجا نیست');
    expect(html).not.toContain('روی هم');
  });

  it('asks for a second picture, and never calls a failure an empty comparison', async () => {
    state.pictures = ok({ generated_at: '', pictures: [pictureOf(OURS)] });
    expect(await compare({ p: OURS.id })).toContain('دو تا چهار عکس لازم است');
    state.pictures = down;
    expect(await compare({ p: `${OURS.id},${THEIRS.id}` })).toContain('خوانده نشدند');
  });

  it('opens a saved comparison under its own title', async () => {
    const html = await compare({ p: `${OURS.id},${THEIRS.id}`, saved: uuid(700) });
    expect(html).toContain('صفحه‌ی اول ما و رقیب یکم');
    expect(html).toContain('بازی‌های زنده را بالاتر بیاوریم.');
    expect(html).not.toContain('با آنچه ذخیره شده یکی نیست');
    // A picture moved a place keeps the title, says what differs and leads back.
    state.pictures = ok({ generated_at: '', pictures: [pictureOf(THEIRS), pictureOf(OURS)] });
    const other = await compare({ p: `${THEIRS.id},${OURS.id}`, saved: uuid(700) });
    expect(other).toContain('صفحه‌ی اول ما و رقیب یکم');
    expect(other).toContain('با آنچه ذخیره شده یکی نیست');
    expect(other).toContain(`p=${OURS.id},${THEIRS.id}&amp;saved=${uuid(700)}`);
  });

  it('never offers to save again what it could not read, and says when it is saved no more', async () => {
    const query = { p: `${OURS.id},${THEIRS.id}`, saved: uuid(700) };
    state.saved = down;
    const unread = await compare(query);
    expect(unread).toContain('role="alert"');
    expect(unread).toContain('مقایسه‌ی ذخیره‌شده خوانده نشد');
    expect(unread).not.toContain('name="pictures"');
    state.saved = ok({ ...COMPARISONS, comparisons: [] });
    const gone = await compare(query);
    expect(gone).toContain('این مقایسه دیگر ذخیره نیست');
    expect(gone).toContain('name="pictures"');
  });

  it('opens as the address says it is looked at', async () => {
    const p = `${OURS.id},${THEIRS.id}`;
    expect(await compare({ p, apart: '1' })).toContain('aria-pressed="false"');
    const over = await compare({ p, over: '1' });
    expect(over).toContain('data-testid="overlaid"');
    // Each of the two still says whether it is recent.
    const shapes = [OURS, THEIRS].map(
      (one) => COVERAGE_WORDS[one.fresh ? 'available' : 'delayed'].shape,
    );
    const said = [...over.matchAll(/<span aria-hidden="true">([●◐])<\/span>/g)];
    expect(said.map((found) => found[1])).toEqual(shapes);
  });
});

describe('the page', () => {
  it('has one way in for a picture on every view: the due ones first, and never a link-only page', async () => {
    for (const view of ['gallery', 'subjects', 'due', 'notes', 'saved', 'manage'])
      expect(await list({ view })).toContain('aria-controls="quick-add"');
    const groups = addGroups(COMPETITORS.competitors, CONSOLE_T.fa);
    const due = duePages(COMPETITORS.competitors).map(({ page }) => page.id);
    expect(groups[0]?.words).toBe('عکس تازه می‌خواهند');
    expect(groups[0]?.pages.map((page) => page.id)).toEqual(due);
    const ids = groups.flatMap((group) => group.pages.map((page) => page.id));
    expect(new Set(ids).size).toBe(ids.length);
    const byHand = COMPETITORS.competitors
      .filter((it) => !it.archived)
      .flatMap((it) => it.pages.filter((page) => page.mode === 'by_hand' && !page.archived));
    expect([...ids].sort()).toEqual(byHand.map((page) => page.id).sort());
    // The picture goes to the page that was chosen, and to none before one is.
    for (const page of byHand)
      expect(addTarget(groups, page.id)).toMatchObject({ id: page.id, url: page.url });
    expect(addTarget(groups, '')).toBeUndefined();
  });

  it('shows each picture with its day, and folds away the pages without one', async () => {
    const html = await list();
    expect(html).toContain(`/console/competitor-pictures/${THEIRS.id}?size=thumb`);
    expect(html).toContain('۲ صفحه‌ی بدون عکس');
    expect(html).toContain('قدیمی');
    expect(html).toContain('فقط لینک');
    // An address opens in its own tab and learns nothing of the console.
    expect(html.match(/target="_blank"/g)?.length).toBe(
      html.match(/rel="noreferrer noopener"/g)?.length,
    );
    expect(html).not.toContain('<iframe');
  });

  it('calls a picture recent or old by its own day, not by a newer one of the other width', async () => {
    const [ours, theirs, third] = COMPETITORS.competitors;
    const both = {
      ...theirs!.pages[0]!,
      coverage: 'available' as const,
      latest: { phone: THEIRS_BEFORE, desktop: { ...WIDE, seen_on: '2026-12-26', fresh: true } },
    };
    state.list = ok({
      ...COMPETITORS,
      competitors: [
        // Of our own page there is a computer's picture alone.
        { ...ours!, pages: [{ ...ours!.pages[0]!, latest: { phone: null, desktop: WIDE } }] },
        { ...theirs!, pages: [both] },
        third!,
      ],
    });
    const asked: Record<string, string>[] = [
      { device: 'phone' },
      { view: 'subjects', topic: 'home' },
    ];
    for (const query of asked) {
      const html = await list(query);
      expect(html).toContain(`competitor-pictures/${THEIRS_BEFORE.id}`);
      expect(html).toContain('قدیمی');
      expect(html).not.toContain('تازه</span>');
    }
    expect(await list({ device: 'phone' })).toContain('روی گوشی عکسی ندارند');
    expect(await list({ view: 'subjects' })).toContain('از صفحه‌ی خودمان روی گوشی هنوز عکسی نیست');
    expect(await list({ device: 'desktop' })).toContain('تازه</span>');
  });

  it('gathers those with no picture in one list, below every one that has some', async () => {
    const [ours, theirs, third] = COMPETITORS.competitors;
    const bare = theirs!.pages.map((one) => ({ ...one, latest: { phone: null, desktop: null } }));
    state.list = ok({
      ...COMPETITORS,
      competitors: [{ ...theirs!, pages: bare }, ours!, { ...third!, pages: [] }],
    });
    const html = await list();
    const start = html.indexOf('هنوز عکسی ندارند');
    expect(start).toBeGreaterThan(html.indexOf(`competitor-pictures/${OURS.id}`));
    expect(html.slice(start)).toContain(theirs!.name_fa ?? theirs!.name);
    expect(html.slice(start)).toContain(bare[0]!.url);
    expect(html).not.toContain(`id="competitor-${theirs!.id}"`);
    expect(await list({ held: '1' })).not.toContain('هنوز عکسی ندارند');
  });

  it('says where to start while there is no picture', async () => {
    state.list = ok({
      ...COMPETITORS,
      storage: { ...COMPETITORS.storage, pictures: 0 },
      competitors: COMPETITORS.competitors.map((it) => ({
        ...it,
        pages: it.pages.map((p) => ({
          ...p,
          coverage: p.mode === 'link_only' ? 'limited' : 'not_supplied',
          latest: { phone: null, desktop: null },
          kept: 0,
          due: null,
        })),
      })),
    });
    const html = await list();
    expect(html).toContain('از این‌ها شروع کنید');
    expect(html).not.toContain('<img');
  });

  it('sets a subject’s pictures beside each other, ours first', async () => {
    const html = await list({ view: 'subjects', topic: 'home' });
    expect(html.indexOf(OURS.id)).toBeLessThan(html.indexOf(THEIRS.id));
    expect(html).toContain('انتخاب ۲ تای اول');
    expect(await list({ view: 'subjects', topic: 'team' })).toContain('هنوز عکسی از این موضوع');
  });

  it('lists what is due with the reason, the notes, what is saved, and the list itself', async () => {
    const due = await list({ view: 'due' });
    expect(due).toContain('<bdi>محمد</bdi> عکس تازه خواسته');
    const notes = await list({ view: 'notes' });
    expect(notes).toContain('درخواستش کن');
    expect(notes).toContain('درخواست شده است');
    expect(notes).toContain('عکس پاک شده');
    expect(await list({ view: 'notes', note: 'weakness' })).not.toContain('درخواستش کن');
    expect(await list({ view: 'saved' })).toContain('بازی‌های زنده را بالاتر بیاوریم.');
    const manage = await list({ view: 'manage' });
    expect(manage).toContain('۱۲ از ۱٬۰۲۴ مگابایت');
    // Our own site is never put away.
    expect(manage.match(/کنار گذاشتن این رقیب/g)).toHaveLength(2);
  });

  it('says it could not read, never that there is nothing', async () => {
    state.list = down;
    expect(await list()).toContain('یعنی نمی‌دانیم');
    state.list = ok(COMPETITORS);
    state.notes = down;
    expect(await list({ view: 'notes' })).toContain('یعنی نمی‌دانیم');
  });
});

describe('one page of a competitor', () => {
  it('shows the picture asked for, those before it, and what is left of a deleted one', async () => {
    const newest = await one();
    expect(newest).toContain(`src="/console/competitor-pictures/${THEIRS.id}"`);
    expect(newest).toContain('در گذر زمان');
    expect(newest).toContain('چهره‌ی یک کاربر دیده می‌شد');
    expect(newest).toContain('یادداشت ۱:');
    expect(await one({ picture: THEIRS_BEFORE.id })).toContain(
      `src="/console/competitor-pictures/${THEIRS_BEFORE.id}"`,
    );
  });

  it('calls the picture that is open recent or old, not the page', async () => {
    expect(await one({ picture: THEIRS.id })).toContain('تازه</span>');
    const before = await one({ picture: THEIRS_BEFORE.id });
    expect(before).toContain('قدیمی</span>');
    expect(before).not.toContain('تازه</span>');
    // The form is far below a picture: a button beside the zoom leads to it.
    expect(before).toContain('href="#add-picture"');
    expect(before).toContain('id="add-picture"');
  });

  it('names the picture it would delete, and says when the one asked for is gone', async () => {
    const html = await one({ picture: THEIRS_BEFORE.id });
    expect(html).toContain('برداشتن همیشگی عکس ۲۹ آبان، گوشی');
    expect(html).toContain(`name="id" value="${THEIRS_BEFORE.id}"`);
    expect(html).not.toContain('عکسی که باز کردید دیگر نیست');
    const gone = await one({ picture: uuid(104) });
    expect(gone).toContain('عکسی که باز کردید دیگر نیست');
    expect(gone).toContain('این تازه‌ترین عکس صفحه است');
    expect(gone).toContain('<details open=""');
  });

  it('takes no picture of a page kept as a link', async () => {
    const answer = pageAnswer();
    state.page = ok(
      pageAnswer({
        page: { ...answer.page, mode: 'link_only', coverage: 'limited' },
        pictures: [],
      }),
    );
    const html = await one();
    expect(html).toContain('فقط لینک نگه می‌داریم');
    expect(html).not.toContain('data-testid="add-picture"');
  });

  it('answers not found for one that is not there', async () => {
    state.page = { ok: false, status: 404 };
    await expect(one()).rejects.toThrow('NOT_FOUND');
  });
});

describe('small things', () => {
  it('draws a part from either corner, inside the picture, and none for a tap', () => {
    expect(areaBetween({ x: 0.8, y: 0.4 }, { x: 0.2, y: 0.1 })).toEqual({
      x: 0.2,
      y: 0.1,
      w: 0.6,
      h: 0.3,
    });
    expect(areaBetween({ x: 0.9, y: 0.9 }, { x: 1.4, y: 1.2 })).toEqual({
      x: 0.9,
      y: 0.9,
      w: 0.1,
      h: 0.1,
    });
    expect(areaBetween({ x: 0.5, y: 0.5 }, { x: 0.501, y: 0.5 })).toBeNull();
  });

  it('says a refusal in the reader’s language', () => {
    const message = 'This very picture is already here.';
    expect(refusalWords(message, 'نشد', CONSOLE_T.fa)).toBe('همین عکس قبلاً اضافه شده است.');
    expect(refusalWords(message, 'no', CONSOLE_T.en)).toBe(message);
    expect(refusalWords('Something else', 'نشد', CONSOLE_T.fa)).toBe('نشد');
    // As the API says it: with how long to wait after it.
    for (const what of ['pictures', 'changes'])
      expect(
        refusalWords(
          `That is the most ${what} an hour allows. Try again in 12 minutes.`,
          'نشد',
          CONSOLE_T.fa,
        ),
      ).toContain('به سقف');
  });

  it('has a subject for every topic the API knows', () => {
    for (const topic of COMPETITOR_TOPICS) expect(competitorsQueryOf({ topic }).topic).toBe(topic);
  });
});
