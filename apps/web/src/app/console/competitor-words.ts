import type {
  Competitor,
  CompetitorDevice,
  CompetitorField,
  CompetitorNoteKind,
  CompetitorPage,
  CompetitorPageKind,
  CompetitorPicture,
  CompetitorPictureOf,
  CompetitorTopic,
  CoverageState,
} from '@fmip/contracts';
import {
  COMPETITOR_COMPARE_MAX,
  COMPETITOR_DEVICES,
  COMPETITOR_FIELDS,
  COMPETITOR_TOPICS,
  competitorKeepDays,
} from '@fmip/contracts/console';
import type { ConsoleT, Words } from '@/lib/console-lang';

/** The words and the addresses of the page of competitors (T-2376, D-620). Pure. */

export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
export const LINK = `text-accent underline underline-offset-4 ${FOCUS}`;

export const FIELD_WORDS: Record<CompetitorField, Words> = {
  persian: { fa: 'فارسی‌زبان‌ها', en: 'Persian sites' },
  scores: { fa: 'نتیجه‌ی زنده', en: 'Live scores' },
  statistics: { fa: 'آمار و تحلیل', en: 'Statistics' },
  predictions: { fa: 'پیش‌بینی', en: 'Predictions' },
  media: { fa: 'رسانه‌ها', en: 'Newsrooms' },
};

export const TOPIC_WORDS: Record<CompetitorTopic, Words> = {
  home: { fa: 'صفحه‌ی اول', en: 'Home page' },
  today: { fa: 'بازی‌های روز', en: "Today's matches" },
  match: { fa: 'بازی هفته', en: 'Match of the week' },
  competition: { fa: 'صفحه‌ی لیگ', en: 'League page' },
  team: { fa: 'صفحه‌ی تیم', en: 'Team page' },
  player: { fa: 'صفحه‌ی بازیکن', en: 'Player page' },
  news: { fa: 'خبر', en: 'News' },
  predictions: { fa: 'پیش‌بینی و آمار', en: 'Predictions and stats' },
  store: { fa: 'صفحه‌ی اپ', en: 'App page' },
  account: { fa: 'حساب شبکه‌ی اجتماعی', en: 'Social account' },
  other: { fa: 'صفحه‌ی دیگر', en: 'Another page' },
};

export const KIND_WORDS: Record<CompetitorPageKind, Words> = {
  site: { fa: 'سایت', en: 'Site' },
  app: { fa: 'اپ', en: 'App' },
  instagram: { fa: 'اینستاگرام', en: 'Instagram' },
  x: { fa: 'ایکس', en: 'X' },
  telegram: { fa: 'تلگرام', en: 'Telegram' },
  youtube: { fa: 'یوتیوب', en: 'YouTube' },
  tiktok: { fa: 'تیک‌تاک', en: 'TikTok' },
  facebook: { fa: 'فیس‌بوک', en: 'Facebook' },
  threads: { fa: 'تردز', en: 'Threads' },
  aparat: { fa: 'آپارات', en: 'Aparat' },
};

export const DEVICE_WORDS: Record<CompetitorDevice, Words> = {
  phone: { fa: 'گوشی', en: 'Phone' },
  desktop: { fa: 'رایانه', en: 'Computer' },
};

export const NOTE_WORDS: Record<CompetitorNoteKind, Words & { mark: string }> = {
  strength: { fa: 'خوب است', en: 'Works well', mark: '＋' },
  weakness: { fa: 'ضعف دارد', en: 'Weak', mark: '－' },
  idea: { fa: 'ایده برای ما', en: 'Idea for us', mark: '✦' },
  remark: { fa: 'نکته', en: 'Remark', mark: '•' },
};

/** The coverage state as a word beside its shape, never a colour alone (rule 3). */
export const COVERAGE_WORDS: Record<CoverageState, Words & { shape: string; tone: string }> = {
  available: { fa: 'تازه', en: 'Recent', shape: '●', tone: 'text-fg' },
  delayed: { fa: 'قدیمی', en: 'Old', shape: '◐', tone: 'text-warning' },
  limited: { fa: 'فقط لینک', en: 'Link only', shape: '↗', tone: 'text-muted' },
  not_supplied: { fa: 'بدون عکس', en: 'No picture', shape: '○', tone: 'text-muted' },
};

/** The competitor's name as the reader knows it. */
export const nameOf = (one: Pick<Competitor, 'name' | 'name_fa'>, t: ConsoleT): string =>
  t.lang === 'fa' ? (one.name_fa ?? one.name) : one.name;

/** What a page is: its own label, else its subject; an account is named by its network. */
export function pageName(
  page: Pick<CompetitorPage, 'kind' | 'topic' | 'label'>,
  t: ConsoleT,
): string {
  if (page.label !== null) return page.label;
  return page.topic === 'account' ? t(KIND_WORDS[page.kind]) : t(TOPIC_WORDS[page.topic]);
}

/** Where the form that adds a picture stands on a page of a competitor. */
export const ADD_FORM = 'add-picture';

/** The day in Tehran, as a date field takes it. */
export const tehranDay = (at: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date(at));

/** A page's address as a person reads it: the host, and no `www.`. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** A day with its year: what is left of a picture stays here for years. */
export const dayWithYear = (day: string, t: ConsoleT): string =>
  t.date(new Date(day.length === 10 ? `${day}T12:00:00Z` : day), {
    timeZone: 'Asia/Tehran',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** What a picture shows, for one who cannot see it: whose page, which, the width and the day. */
export function pictureWords(
  owner: Pick<Competitor, 'name' | 'name_fa'>,
  page: Pick<CompetitorPage, 'kind' | 'topic' | 'label'>,
  picture: Pick<CompetitorPicture, 'device' | 'seen_on' | 'note'>,
  t: ConsoleT,
): string {
  const day = t.when(picture.seen_on, false);
  const device = t(DEVICE_WORDS[picture.device]);
  return t(
    `${pageName(page, t)} ${nameOf(owner, t)} روی ${device}، ${day}: ${picture.note}`,
    `${nameOf(owner, t)}, ${pageName(page, t)} on a ${device.toLowerCase()}, ${day}: ${picture.note}`,
  );
}

// --- The addresses ---------------------------------------------------------------

export const COMPETITOR_VIEWS = ['gallery', 'subjects', 'due', 'notes', 'saved', 'manage'] as const;
export type CompetitorView = (typeof COMPETITOR_VIEWS)[number];

export const VIEW_WORDS: Record<CompetitorView, Words> = {
  gallery: { fa: 'گالری', en: 'Gallery' },
  subjects: { fa: 'کنار ما', en: 'Beside ours' },
  due: { fa: 'نوبت عکس', en: 'Due' },
  notes: { fa: 'یادداشت‌ها و ایده‌ها', en: 'Notes and ideas' },
  saved: { fa: 'مقایسه‌های ذخیره‌شده', en: 'Saved comparisons' },
  manage: { fa: 'فهرست رقیب‌ها', en: 'The list' },
};

export interface CompetitorsQuery {
  view: CompetitorView;
  field: CompetitorField | null;
  topic: CompetitorTopic | null;
  device: CompetitorDevice | null;
  /** Only the pages that hold a picture. */
  held: boolean;
  /** The notes of one kind. */
  note: CompetitorNoteKind | null;
}

type Params = Record<string, string | string[] | undefined>;

const known = <T extends string>(value: unknown, list: readonly T[]): T | null =>
  typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : null;

export function competitorsQueryOf(params: Params): CompetitorsQuery {
  return {
    view: known(params['view'], COMPETITOR_VIEWS) ?? 'gallery',
    field: known(params['field'], COMPETITOR_FIELDS),
    topic: known(params['topic'], COMPETITOR_TOPICS),
    device: known(params['device'], COMPETITOR_DEVICES),
    held: params['held'] === '1',
    note: known(params['note'], Object.keys(NOTE_WORDS) as CompetitorNoteKind[]),
  };
}

/** The page's own path for a query: what is the default is left out. */
export function competitorsHref(query: Partial<CompetitorsQuery> = {}): string {
  const out = new URLSearchParams();
  if (query.view !== undefined && query.view !== 'gallery') out.set('view', query.view);
  if (query.field != null) out.set('field', query.field);
  if (query.topic != null) out.set('topic', query.topic);
  if (query.device != null) out.set('device', query.device);
  if (query.held === true) out.set('held', '1');
  if (query.note != null) out.set('note', query.note);
  const text = out.toString();
  return `/competitors${text === '' ? '' : `?${text}`}`;
}

export const pageHref = (pageId: string, pictureId?: string): string =>
  `/competitors/${pageId}${pictureId === undefined ? '' : `?picture=${pictureId}`}`;

/** One page a picture can be added to, as a list to choose from names it. */
export interface AddTarget {
  id: string;
  url: string;
  words: string;
  keepDays: number;
  account: boolean;
}
export interface AddGroup {
  words: string;
  pages: AddTarget[];
}

/** How a comparison is looked at: each picture by itself, or one over the other. */
export interface CompareLook {
  /** The panes scroll each by itself; together unless said. */
  apart: boolean;
  over: boolean;
}

/** What a comparison is called: its subject and width too, where the pictures share them. */
export function comparedWords(
  pictures: readonly Pick<CompetitorPictureOf, 'page' | 'device'>[],
  t: ConsoleT,
): string {
  const topics = new Set(pictures.map((one) => one.page.topic));
  const devices = new Set(pictures.map((one) => one.device));
  return [
    t('مقایسه', 'Side by side'),
    ...(topics.size === 1 ? [...topics].map((topic) => t(TOPIC_WORDS[topic])) : []),
    ...(devices.size === 1 ? [...devices].map((device) => t(DEVICE_WORDS[device])) : []),
  ].join(t.comma);
}

/** The pages a picture may be added to: the ones due first, then each competitor's. */
export function addGroups(competitors: readonly Competitor[], t: ConsoleT): AddGroup[] {
  const target = (page: CompetitorPage, words: string): AddTarget => ({
    id: page.id,
    url: page.url,
    words,
    keepDays: competitorKeepDays(page.kind),
    account: page.topic === 'account',
  });
  const due = duePages(competitors);
  const first = new Set(due.map(({ page }) => page.id));
  return [
    {
      words: t('عکس تازه می‌خواهند', 'They want a new picture'),
      pages: due.map(({ competitor, page }) =>
        target(page, `${nameOf(competitor, t)}${t.comma}${pageName(page, t)}`),
      ),
    },
    ...competitors
      .filter((one) => !one.archived)
      .map((competitor) => ({
        words: nameOf(competitor, t),
        pages: competitor.pages
          .filter((page) => page.mode === 'by_hand' && !page.archived && !first.has(page.id))
          .map((page) => target(page, pageName(page, t))),
      })),
  ].filter((group) => group.pages.length > 0);
}

/** The page chosen in the list of pages, if one is. */
export const addTarget = (groups: readonly AddGroup[], id: string): AddTarget | undefined =>
  groups.flatMap((group) => group.pages).find((page) => page.id === id);

/** Pictures side by side, in their order: the whole comparison is in its address. */
export function compareHref(
  ids: readonly string[],
  saved: string | null = null,
  look: CompareLook = { apart: false, over: false },
): string {
  const more = [
    ...(saved === null ? [] : [`saved=${saved}`]),
    ...(look.apart ? ['apart=1'] : []),
    ...(look.over ? ['over=1'] : []),
  ];
  return `/competitors/compare?${[`p=${ids.join(',')}`, ...more].join('&')}`;
}

const PICTURE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The ids of an address, each once and four at most. */
export function comparedIds(value: string | string[] | undefined): string[] {
  const text = Array.isArray(value) ? value.join(',') : (value ?? '');
  return [...new Set(text.split(',').filter((id) => PICTURE_ID.test(id)))].slice(
    0,
    COMPETITOR_COMPARE_MAX,
  );
}

/** Where the console's pages reach a picture: under the base, never the API. */
export const pictureSrc = (base: string, id: string, thumb = false): string =>
  `${base}/competitor-pictures/${id}${thumb ? '?size=thumb' : ''}`;

// --- What the views show ------------------------------------------------------------

/** The picture that stands for a page: of the width asked for, else the newest of either. */
export function shownPicture(
  page: CompetitorPage,
  device: CompetitorDevice | null,
): CompetitorPicture | null {
  if (device !== null) return page.latest[device];
  const { phone, desktop } = page.latest;
  if (phone === null || desktop === null) return phone ?? desktop;
  return desktop.seen_on > phone.seen_on ? desktop : phone;
}

/** The competitors and pages a gallery shows: nothing put away, and only what was asked for. */
export function galleryOf(
  competitors: readonly Competitor[],
  query: Pick<CompetitorsQuery, 'field' | 'topic' | 'device' | 'held'>,
): { competitor: Competitor; pages: CompetitorPage[] }[] {
  return competitors
    .filter((one) => !one.archived && (query.field === null || one.field === query.field))
    .map((competitor) => ({
      competitor,
      pages: competitor.pages.filter(
        (page) =>
          !page.archived &&
          (query.topic === null || page.topic === query.topic) &&
          (!query.held || shownPicture(page, query.device) !== null),
      ),
    }))
    .filter(({ pages }) => pages.length > 0);
}

/** Every page wanting a new picture: asked for first, then the old ones, ours among them. */
export function duePages(
  competitors: readonly Competitor[],
): { competitor: Competitor; page: CompetitorPage }[] {
  return competitors
    .filter((one) => !one.archived)
    .flatMap((competitor) =>
      competitor.pages
        .filter((page) => !page.archived && page.due !== null)
        .map((page) => ({ competitor, page })),
    )
    .sort((a, b) => Number(b.page.due!.why === 'asked') - Number(a.page.due!.why === 'asked'));
}

/**
 * The first pictures to take when nobody has asked for any: our own page and
 * the main rivals', the subjects a visit starts with.
 */
export function firstPages(
  competitors: readonly Competitor[],
  limit = 12,
): { competitor: Competitor; page: CompetitorPage }[] {
  const topics: CompetitorTopic[] = ['home', 'match', 'today'];
  const open = competitors.filter((one) => !one.archived && one.main);
  return topics
    .flatMap((topic) =>
      open.flatMap((competitor) =>
        competitor.pages
          .filter(
            (page) => page.topic === topic && page.coverage === 'not_supplied' && !page.archived,
          )
          .map((page) => ({ competitor, page })),
      ),
    )
    .slice(0, limit);
}

/** The width a picture was most likely taken at, from its shape; the person can change it. */
export function likelyDevice(width: number, height: number): CompetitorDevice {
  return height >= width * 1.5 && width <= 1320 && width !== 1280 ? 'phone' : 'desktop';
}

/** Whole megabytes, for the room the pictures take. */
export const megabytes = (bytes: number): number => Math.round(bytes / 1024 / 1024);

/** The API's refusals, whose English is their own words. */
export const COMPETITOR_REFUSALS: readonly (readonly [RegExp, string])[] = [
  [/^Another competitor has this name\.$/, 'رقیب دیگری همین نام را دارد.'],
  [/^This competitor already has this address/, 'این رقیب همین نشانی را زیر همین موضوع دارد.'],
  [/^Our own site stays\.$/, 'سایت خودمان کنار گذاشته نمی‌شود.'],
  [
    /^This address belongs to another kind of page/,
    'این نشانی از نوع دیگری است؛ آن را به‌عنوان صفحه‌ی تازه اضافه کنید.',
  ],
  [/^This page still holds pictures/, 'این صفحه هنوز عکس دارد؛ اول عکس‌هایش را بردارید.'],
  [/^Only a link is kept for this page/, 'از این صفحه فقط لینک نگه می‌داریم و عکس نمی‌پذیرد.'],
  [/^This page is put away\.$/, 'این صفحه کنار گذاشته شده است.'],
  [/^This competitor is put away/, 'این رقیب کنار گذاشته شده است؛ اول برش گردانید.'],
  [
    /^Your other pictures are still being stored/,
    'عکس‌های قبلی هنوز در حال ذخیره‌اند؛ این یکی را بعد از آن‌ها بفرستید.',
  ],
  [/^This very picture is already here\.$/, 'همین عکس قبلاً اضافه شده است.'],
  [/^The room for pictures is full/, 'جای عکس‌ها پر است؛ اول چند عکس را بردارید.'],
  [/^This picture is gone already\.$/, 'این عکس دیگر اینجا نیست.'],
  [/^This idea is a request already\.$/, 'این ایده پیش از این درخواست شده است.'],
  [/^The picture is too tall/, 'عکس بیش از حد بلند است؛ همان بخشی را که مهم است ببرید و بفرستید.'],
  [/^A whole https address/, 'نشانی کامل یک صفحه‌ی عمومی که با https شروع شود.'],
  [/^The day you saw it\.$/, 'روزی را که صفحه را دیدید بنویسید.'],
  [/^That day has not come\.$/, 'این روز هنوز نرسیده است.'],
  [/^Pictures of this page are kept/, 'این عکس از مدت نگهداری این صفحه قدیمی‌تر است.'],
  [/^\d* ?to \d different pictures\.$/, 'دو تا چهار عکس متفاوت انتخاب کنید.'],
  [
    /^That is the most pictures an hour allows\./,
    'به سقف عکس‌های این ساعت رسیدید؛ کمی بعد ادامه دهید.',
  ],
  [
    /^That is the most changes an hour allows\./,
    'به سقف تغییرهای این ساعت رسیدید؛ کمی بعد ادامه دهید.',
  ],
  [/^This is needed\.$/, 'این را هم پر کنید.'],
  [/^Choose one of the list\.$/, 'یکی از گزینه‌ها را انتخاب کنید.'],
  [/^Nothing to change\.$/, 'چیزی عوض نشده است.'],
  [/^At most (\d+) characters\.$/, 'این متن بلندتر از حد مجاز است.'],
  [/^At least (\d+) characters\.$/, 'این متن خیلی کوتاه است.'],
  [/^No such thing here\.$/, 'این مورد دیگر اینجا نیست.'],
];

/** The refusal in the reader's language, or the form's own sentence for one we do not know. */
export function refusalWords(message: string | undefined, fallback: string, t: ConsoleT): string {
  if (message === undefined || message === '') return fallback;
  const found = COMPETITOR_REFUSALS.find(([pattern]) => pattern.test(message));
  if (found === undefined) return fallback;
  return t.lang === 'fa' ? found[1] : message;
}
