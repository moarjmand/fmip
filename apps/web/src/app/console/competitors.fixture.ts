import type {
  Competitor,
  CompetitorComparisonsResponse,
  CompetitorDevice,
  CompetitorNote,
  CompetitorNotesResponse,
  CompetitorPage,
  CompetitorPageResponse,
  CompetitorPicture,
  CompetitorPictureOf,
  CompetitorsResponse,
} from '@fmip/contracts';

/** A list of competitors for the specs (T-2376, D-620): three of them, four pictures. */

export const COMPETITORS_NOW = '2026-12-27T09:00:00.000Z';
export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const note = (over: Partial<CompetitorNote> = {}): CompetitorNote => ({
  id: uuid(900),
  picture_id: uuid(100),
  kind: 'idea',
  body: 'بازی‌های زنده بالای همه دیده می‌شوند.',
  area: { x: 0.1, y: 0.05, w: 0.5, h: 0.1 },
  request_id: null,
  written_by: 'مصطفی',
  written_at: '2026-12-26T10:00:00.000Z',
  ...over,
});

export const picture = (
  n: number,
  page: number,
  over: Partial<CompetitorPicture> = {},
): CompetitorPicture => ({
  id: uuid(n),
  page_id: uuid(page),
  device: 'phone',
  seen_on: '2026-12-26',
  fresh: true,
  note: 'چیدمان بالای صفحه',
  added_by: 'محمد',
  added_at: '2026-12-26T09:00:00.000Z',
  expires_on: '2027-06-24',
  state: 'kept',
  removed_on: null,
  removed_by: null,
  removed_why: null,
  width: 1080,
  height: 4200,
  thumb_width: 480,
  thumb_height: 600,
  notes: [],
  ...over,
});

const NONE: Record<CompetitorDevice, null> = { phone: null, desktop: null };

export const page = (
  n: number,
  competitor: number,
  over: Partial<CompetitorPage> = {},
): CompetitorPage => ({
  id: uuid(n),
  competitor_id: uuid(competitor),
  kind: 'site',
  topic: 'home',
  label: null,
  url: 'https://www.example.org/',
  mode: 'by_hand',
  terms_note: null,
  terms_read_on: null,
  terms_read_by: null,
  coverage: 'not_supplied',
  latest: { ...NONE },
  kept: 0,
  gone: 0,
  due: null,
  archived: false,
  ...over,
});

const one = (n: number, over: Partial<Competitor>): Competitor => ({
  id: uuid(n),
  name: 'Rival',
  name_fa: 'رقیب',
  field: 'scores',
  summary: null,
  summary_en: null,
  is_us: false,
  main: true,
  archived: false,
  pages: [],
  ...over,
});

export const OURS = picture(100, 10, { notes: [note()] });
export const THEIRS = picture(101, 20, { seen_on: '2026-12-25', note: 'نوار بازی‌های زنده' });
export const THEIRS_BEFORE = picture(102, 20, { seen_on: '2026-11-20', fresh: false });
export const WIDE = picture(103, 21, {
  device: 'desktop',
  seen_on: '2026-11-10',
  fresh: false,
  width: 1440,
  height: 3000,
});

export const COMPETITORS: CompetitorsResponse = {
  generated_at: COMPETITORS_NOW,
  competitors: [
    one(1, {
      name: 'Stadiomind',
      name_fa: 'استادیومایند',
      field: 'persian',
      is_us: true,
      pages: [
        page(10, 1, { coverage: 'available', latest: { phone: OURS, desktop: null }, kept: 1 }),
      ],
    }),
    one(2, {
      name: 'First Rival',
      name_fa: 'رقیب یکم',
      summary: 'صفحه‌ی بازی‌اش را می‌خوانیم.',
      summary_en: 'We read its match page.',
      pages: [
        page(20, 2, {
          coverage: 'available',
          latest: { phone: THEIRS, desktop: null },
          kept: 2,
          due: { why: 'asked', asked_by: 'محمد', asked_at: '2026-12-26T09:00:00.000Z' },
        }),
        page(21, 2, {
          topic: 'match',
          coverage: 'delayed',
          latest: { phone: null, desktop: WIDE },
          kept: 1,
          due: { why: 'old', asked_by: null, asked_at: null },
        }),
        page(22, 2, { topic: 'news' }),
        page(23, 2, {
          kind: 'x',
          topic: 'account',
          mode: 'link_only',
          coverage: 'limited',
          url: 'https://x.com/example',
        }),
      ],
    }),
    one(3, {
      name: 'Second Rival',
      name_fa: 'رقیب دوم',
      field: 'media',
      main: false,
      pages: [page(30, 3, { url: 'https://second.example.org/' })],
    }),
  ],
  storage: { bytes: 12 * 1024 * 1024, limit: 1024 * 1024 * 1024, pictures: 4 },
  comparisons: 1,
  notes: 3,
};

/** A picture as it stands apart from its page. */
export function pictureOf(it: CompetitorPicture): CompetitorPictureOf {
  for (const competitor of COMPETITORS.competitors)
    for (const its of competitor.pages)
      if (its.id === it.page_id) return { ...it, competitor, page: its };
  throw new Error('No such page in the fixture');
}

export function pageAnswer(over: Partial<CompetitorPageResponse> = {}): CompetitorPageResponse {
  const competitor = COMPETITORS.competitors[1]!;
  return {
    generated_at: COMPETITORS_NOW,
    competitor,
    page: competitor.pages[0]!,
    pictures: [
      { ...THEIRS, notes: [note({ id: uuid(901), picture_id: THEIRS.id, kind: 'strength' })] },
      THEIRS_BEFORE,
      picture(104, 20, {
        state: 'removed',
        removed_on: '2026-12-20',
        removed_by: 'محمد',
        removed_why: 'چهره‌ی یک کاربر دیده می‌شد',
      }),
    ],
    ...over,
  };
}

export const NOTES: CompetitorNotesResponse = {
  generated_at: COMPETITORS_NOW,
  notes: [
    { ...note(), picture: pictureOf(OURS) },
    {
      ...note({ id: uuid(902), kind: 'weakness', body: 'نوشته‌ها ریز است.', request_id: uuid(5) }),
      picture: pictureOf({ ...THEIRS, state: 'expired' }),
    },
  ],
};

export const COMPARISONS: CompetitorComparisonsResponse = {
  generated_at: COMPETITORS_NOW,
  comparisons: [
    {
      id: uuid(700),
      title: 'صفحه‌ی اول ما و رقیب یکم',
      conclusion: 'بازی‌های زنده را بالاتر بیاوریم.',
      created_by: 'مصطفی',
      created_at: '2026-12-26T11:00:00.000Z',
      updated_at: '2026-12-26T11:00:00.000Z',
      pictures: [pictureOf(OURS), pictureOf(THEIRS)],
    },
  ],
};
