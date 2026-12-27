import type {
  ConsoleSiteCompetition,
  ConsoleSiteMark,
  ConsoleSiteMatch,
  ConsoleSiteOrderResponse,
  ConsoleSiteResponse,
  ConsoleSiteStory,
} from '@fmip/contracts';

/** Made-up settings for the specs and the screenshots (T-2306): real competitions, nobody real. */

export const SITE_NOW = '2026-12-27T09:00:00.000Z';
export const before = (minutes: number): string =>
  new Date(Date.parse(SITE_NOW) - minutes * 60_000).toISOString();
export const after = (minutes: number): string => before(-minutes);
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const mark = (minutes: number, reason: string, by = 'sample_admin'): ConsoleSiteMark => ({
  by,
  at: before(minutes),
  reason,
});

export const SITE_MATCH: ConsoleSiteMatch = {
  id: id(700),
  home: { id: id(701), name: 'پرسپولیس' },
  away: { id: id(702), name: 'استقلال' },
  competition: { id: id(710), name: 'لیگ برتر خلیج فارس' },
  kickoff_at: after(26 * 60),
};
export const SITE_STORY: ConsoleSiteStory = {
  id: id(720),
  headline: 'خبر نمونه‌ای که به خواست ناشر پنهان شد',
  source: 'خبرگزاری نمونه',
  published_at: before(300),
  hidden: mark(180, 'به خواست خود ناشر'),
};

const names = [
  ['لیگ برتر خلیج فارس', 'ایران'],
  ['لیگ قهرمانان اروپا', null],
  ['لیگ برتر انگلستان', 'انگلستان'],
  ['لالیگا', 'اسپانیا'],
  ['سری آ', 'ایتالیا'],
  ['بوندسلیگا', 'آلمان'],
  ['لوشامپیونه', 'فرانسه'],
  ['لیگ نخبگان آسیا', null],
] as const;
export const SITE_COMPETITIONS: ConsoleSiteCompetition[] = names.map(([name, country], index) => ({
  id: id(800 + index),
  name,
  country: country === null ? null : { id: id(900 + index), name: country },
  inactive: false,
}));

/** The site as it usually is: nothing paused, hidden or held. */
export function siteAnswer(over: Partial<ConsoleSiteResponse> = {}): ConsoleSiteResponse {
  return {
    generated_at: SITE_NOW,
    acting: 'ready',
    owner: true,
    switches: [
      {
        name: 'chat',
        paused: false,
        reason: 'پایان آزمایش',
        changed_by: 'sample_admin',
        changed_at: before(21 * 24 * 60),
      },
      { name: 'panel', paused: false, reason: null, changed_by: null, changed_at: null },
    ],
    hidden_stories: [],
    features: [],
    languages: [
      { locale: 'fa', held: null, released: null },
      { locale: 'es', held: null, released: null },
      { locale: 'de', held: null, released: null },
    ],
    orders: [
      {
        locale: null,
        own: true,
        placed: 16,
        total: 49,
        first: SITE_COMPETITIONS.slice(0, 3),
        changed: mark(77 * 24 * 60, 'لیگ برتر ایران اول بیاید'),
      },
      {
        locale: 'en',
        own: true,
        placed: 16,
        total: 49,
        first: SITE_COMPETITIONS.slice(1, 4),
        changed: mark(78 * 24 * 60, 'برای خواننده‌ی انگلیسی'),
      },
    ],
    signups: { state: 'open', last: null },
    server: {
      email: 'on',
      push: 'on',
      channel_post: 'on',
      written_text: 'on',
    },
    changes: [
      {
        ...mark(21 * 24 * 60, 'پایان آزمایش'),
        action: 'incident.resume',
        about: 'chat',
        entities: [],
        locale: null,
        count: 1,
      },
      {
        ...mark(21 * 24 * 60 + 9, 'آزمایش کلید'),
        action: 'incident.pause',
        about: 'chat',
        entities: [],
        locale: null,
        count: 1,
      },
      {
        ...mark(77 * 24 * 60, 'لیگ برتر ایران اول بیاید'),
        action: 'catalog.competition_order_set',
        about: null,
        entities: [],
        locale: null,
        count: 7,
      },
    ],
    ...over,
  };
}

/** The default order: five placed, three not, and the list before the last change (T-2307). */
export function orderAnswer(
  over: Partial<ConsoleSiteOrderResponse> = {},
): ConsoleSiteOrderResponse {
  const ids = SITE_COMPETITIONS.map((one) => one.id);
  return {
    generated_at: SITE_NOW,
    locale: null,
    own: true,
    placed: SITE_COMPETITIONS.slice(0, 5),
    unplaced: SITE_COMPETITIONS.slice(5),
    last: {
      ...mark(77 * 24 * 60, 'لیگ برتر ایران اول بیاید'),
      count: 3,
      before: [ids[1]!, ids[2]!, ids[0]!, ids[3]!, ids[4]!],
    },
    ...over,
  };
}

/** The same site in the middle of something: all that can be changed is. */
export const siteInTrouble = (over: Partial<ConsoleSiteResponse> = {}): ConsoleSiteResponse => {
  const usual = siteAnswer();
  return siteAnswer({
    switches: [
      {
        name: 'chat',
        paused: true,
        reason: 'موج هرزنامه',
        changed_by: 'sample_admin',
        changed_at: before(23),
      },
      usual.switches![1]!,
    ],
    signups: { state: 'closed', last: mark(41, 'حساب‌های ساختگی') },
    hidden_stories: [SITE_STORY],
    features: [
      {
        match: SITE_MATCH,
        note: 'شهرآورد تهران، بازی بزرگ هفته',
        by: 'sample_admin',
        featured_at: before(60),
        ends_at: after(47 * 60),
      },
    ],
    languages: usual.languages!.map((one) =>
      one.locale === 'es' ? { ...one, held: mark(50, 'چند واژه‌ی نادرست') } : one,
    ),
    changes: [
      {
        ...mark(23, 'موج هرزنامه'),
        action: 'incident.pause',
        about: 'chat',
        entities: [],
        locale: null,
        count: 1,
      },
      {
        ...mark(41, 'حساب‌های ساختگی'),
        action: 'signups.close',
        about: null,
        entities: [],
        locale: null,
        count: 1,
      },
      {
        ...mark(50, 'چند واژه‌ی نادرست'),
        action: 'locale.hold',
        about: 'es',
        entities: [],
        locale: null,
        count: 1,
      },
      {
        ...mark(60, 'بازی بزرگ هفته'),
        action: 'homepage_feature.feature',
        about: null,
        entities: [SITE_MATCH.home!, SITE_MATCH.away!],
        locale: null,
        count: 1,
      },
      {
        ...mark(180, 'به خواست خود ناشر'),
        action: 'story.hide',
        about: SITE_STORY.headline,
        entities: [],
        locale: null,
        count: 1,
      },
      ...usual.changes!,
    ],
    ...over,
  });
};
