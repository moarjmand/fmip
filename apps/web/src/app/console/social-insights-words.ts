import type {
  SocialCompareBy,
  SocialCounting,
  SocialFigure,
  SocialGroupKey,
  SocialInsightAtWeek,
  SocialInsightComparison,
  SocialInsightSubject,
  SocialLossCause,
  SocialMedium,
  SocialNetwork,
  SocialReadRefusal,
  SocialReadingState,
  SocialTangle,
} from '@fmip/contracts';
import { SOCIAL_DIRECTION_FROM } from '@fmip/contracts/console';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * The words of the page on how the social posts were received (T-2334,
 * D-603), each in both of the console's languages. A count is never named
 * without what it counts, and a missing one always with why.
 */

/** The page's order: the network with the counts first. The marks and the tables keep to it. */
export const NETWORK_ORDER: readonly SocialNetwork[] = ['instagram', 'x'];
export const NETWORK_NAME: Record<SocialNetwork, string> = { instagram: 'Instagram', x: 'X' };

export const SUBJECT_WORDS: Record<SocialInsightSubject, Words> = {
  forecast_pre_match: { fa: 'پیش‌بینی مدل', en: 'Model forecast' },
  model_verdict: { fa: 'بررسی مدل پس از بازی', en: 'Post-match model review' },
  result: { fa: 'نتیجه‌ی بازی', en: 'Match result' },
  weekly_model_check: { fa: 'بررسی هفتگی مدل', en: 'Weekly model review' },
};
export const MEDIUM_WORDS: Record<SocialMedium, Words> = {
  card: { fa: 'کارت', en: 'Card' },
  clip: { fa: 'کلیپ', en: 'Clip' },
};

/** A count's name, and what it counts. */
export const FIGURE_WORDS: Record<SocialFigure, { name: Words; means: Words }> = {
  reach: {
    name: { fa: 'افرادی که دیدند', en: 'People reached' },
    means: { fa: 'هر نفر یک بار', en: 'Each person once' },
  },
  impressions: {
    name: { fa: 'دفعات نمایش', en: 'Impressions' },
    means: { fa: 'دیدن دوباره‌ی یک نفر هم شمرده می‌شود', en: 'The same person again counts again' },
  },
  views: {
    name: { fa: 'بازدید', en: 'Views' },
    means: { fa: 'شمارش خود شبکه', en: 'As the network counts them' },
  },
  likes: { name: { fa: 'پسند', en: 'Likes' }, means: { fa: '', en: '' } },
  comments: { name: { fa: 'دیدگاه', en: 'Comments' }, means: { fa: '', en: '' } },
  shares: {
    name: { fa: 'فرستاده برای دیگران', en: 'Shares' },
    means: { fa: 'پست را برای کسی فرستادند', en: 'Sent on to someone' },
  },
  reposts: {
    name: { fa: 'بازنشر', en: 'Reposts' },
    means: { fa: 'در صفحه‌ی خودشان گذاشتند', en: 'Posted again by others' },
  },
  saves: { name: { fa: 'ذخیره', en: 'Saves' }, means: { fa: '', en: '' } },
  clicks: { name: { fa: 'کلیک', en: 'Clicks' }, means: { fa: '', en: '' } },
  follows: {
    name: { fa: 'دنبال‌کننده‌ی تازه', en: 'New followers' },
    means: { fa: 'شبکه به این پست نسبت داده', en: 'Credited to this post by the network' },
  },
  watch_avg_ms: {
    name: { fa: 'میانگین تماشا', en: 'Average watch time' },
    means: { fa: 'برای هر نفر', en: 'Per viewer' },
  },
  watch_total_ms: {
    name: { fa: 'کل زمان تماشا', en: 'Total watch time' },
    means: { fa: 'همه‌ی بیننده‌ها با هم', en: 'All viewers together' },
  },
};

/** What a post's sheet names, so a count the network leaves out is said to be missing. */
export const EXPECTED: Record<SocialNetwork, Record<SocialMedium, readonly SocialFigure[]>> = {
  instagram: {
    card: ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'follows'],
    clip: ['reach', 'views', 'watch_avg_ms', 'likes', 'comments', 'shares', 'saves', 'follows'],
  },
  x: {
    card: ['impressions', 'likes', 'comments', 'reposts', 'clicks'],
    clip: ['impressions', 'views', 'likes', 'comments', 'reposts', 'clicks'],
  },
};

/** A length of time: seconds under two minutes, minutes under two hours, then hours. */
export function lengthWords(ms: number, t: ConsoleT): string {
  if (ms < 120_000) {
    const s = t.n(ms / 1000, { maximumFractionDigits: 1 });
    return t(`${s} ثانیه`, `${s} s`);
  }
  if (ms < 7_200_000) {
    const m = t.n(Math.round(ms / 60_000));
    return t(`${m} دقیقه`, `${m} min`);
  }
  const hours = Math.round(ms / 3_600_000);
  return hours < 72
    ? t(`${t.n(hours)} ساعت`, plural(hours, 'hour'))
    : t(`${t.n(Math.round(hours / 24))} روز`, plural(Math.round(hours / 24), 'day'));
}
export const minutesWords = (minutes: number, t: ConsoleT): string =>
  lengthWords(minutes * 60_000, t);

export const figureValue = (figure: SocialFigure, value: number, t: ConsoleT): string =>
  figure === 'watch_avg_ms' || figure === 'watch_total_ms' ? lengthWords(value, t) : t.n(value);

/**
 * Digits of one width in a column of numbers, in English only: the Persian face's own tabular
 * digits stand far apart (measured: ten of ۱ are 2.3 times as wide), so 20 reads as 2 and 0.
 */
export const NUMBERS = '[&:lang(en)]:tabular-nums';

/** Why a post that was approved did not go out, and what it means. */
export const LOSS_WORDS: Record<SocialLossCause, { name: Words; means: Words }> = {
  too_late: {
    name: { fa: 'دیر تأیید شد', en: 'Approved too late' },
    means: {
      fa: 'وقتی تأیید شد، تا پایان اعتبارش نوبت انتشار آزادی نمانده بود.',
      en: 'When it was approved, no publishing slot was left before it expired.',
    },
  },
  crowded: {
    name: { fa: 'نوبت به پست‌های دیگر رسید', en: 'Other posts took the slots' },
    means: {
      fa: 'به‌موقع تأیید شد، ولی پست‌های دیگر همه‌ی نوبت‌های باقی‌مانده را گرفتند.',
      en: 'It was approved in time, and other posts took every slot that was left.',
    },
  },
  day_full: {
    name: { fa: 'سقف روزانه پر بود', en: 'The day’s limit was reached' },
    means: {
      fa: 'نوبت آزاد بود، ولی سقف پست آن روز پر شده بود.',
      en: 'A slot was free, but the day already had as many posts as its limit.',
    },
  },
  not_connected: {
    name: { fa: 'ارسال به شبکه ممکن نبود', en: 'The network could not be posted to' },
    means: {
      fa: 'کانال شبکه وصل نبود یا Buffer پاسخ نمی‌داد.',
      en: 'The network’s channel was not connected, or Buffer did not answer.',
    },
  },
  stopped: {
    name: { fa: 'ارسال متوقف بود', en: 'Sending was stopped' },
    means: {
      fa: 'یک نفر ارسال همه‌ی پست‌ها را متوقف کرده بود.',
      en: 'A person had stopped the sending of all posts.',
    },
  },
  forecast_changed: {
    name: { fa: 'پیش‌بینی مدل عوض شد', en: 'The model’s forecast changed' },
    means: {
      fa: 'پیش‌بینی تازه‌ای آمد و پست قدیمی کنار گذاشته شد.',
      en: 'A newer forecast came, and the old post was set aside.',
    },
  },
  check_failed: {
    name: { fa: 'بررسی پیش از ارسال ردش کرد', en: 'A check before sending refused it' },
    means: {
      fa: 'هنگام نوبتش، یکی از شرط‌های انتشار برقرار نبود.',
      en: 'When its turn came, one of the conditions for publishing did not hold.',
    },
  },
  network_refused: {
    name: { fa: 'شبکه نپذیرفت', en: 'The network refused it' },
    means: {
      fa: 'فرستاده شد و شبکه یا Buffer آن را رد کرد.',
      en: 'It was sent, and the network or Buffer refused it.',
    },
  },
  not_recorded: {
    name: { fa: 'علتش ثبت نشده', en: 'Cause not recorded' },
    means: {
      fa: 'نوبت آزاد بود و آنچه نگه می‌داریم نمی‌گوید چرا نرفت.',
      en: 'A slot was free, and what we keep does not say why it did not go.',
    },
  },
};

/** Why the counts could not be read, and what happens next. */
export const REFUSAL_WORDS: Record<SocialReadRefusal, Words> = {
  not_set: {
    fa: 'کلید Buffer وارد نشده است. کلید در تنظیمات شبکه‌های اجتماعی وارد می‌شود.',
    en: 'No Buffer key is entered. It is entered in the social media settings.',
  },
  unreadable: {
    fa: 'کلید ذخیره‌شده‌ی Buffer باز نمی‌شود و باید دوباره وارد شود.',
    en: 'The stored Buffer key does not open and has to be entered again.',
  },
  rejected: {
    fa: 'Buffer این کلید را نمی‌شناسد. باید کلید تازه‌ای وارد شود.',
    en: 'Buffer does not know this key. A new one has to be entered.',
  },
  no_permission: {
    fa: 'کلید Buffer درست است ولی اجازه‌ی خواندن آمار را ندارد. باید کلیدی با این اجازه ساخته و وارد شود.',
    en: 'The Buffer key works, but may not read the counts. A key with that permission has to be made and entered.',
  },
  paused: {
    fa: 'Buffer خواسته است کمی صبر کنیم. سرور خودش دوباره می‌پرسد.',
    en: 'Buffer asked us to wait. The server asks again by itself.',
  },
  unreachable: {
    fa: 'Buffer پاسخ نداد. سرور خودش دوباره می‌پرسد.',
    en: 'Buffer did not answer. The server asks again by itself.',
  },
  refused: {
    fa: 'Buffer این درخواست را رد کرد. سرور خودش دوباره می‌پرسد.',
    en: 'Buffer refused the request. The server asks again by itself.',
  },
  unexpected: {
    fa: 'پاسخ Buffer آن چیزی نبود که سرور می‌شناسد. اگر تکرار شود، خواندن آمار باید در کد اصلاح شود.',
    en: 'Buffer’s answer was not one the server knows. If it goes on, the reading has to be corrected in the code.',
  },
};

/** Why a post shows no counts. */
export const NO_COUNTS_WORDS: Record<Exclude<SocialReadingState, 'counted'>, Words> = {
  none_yet: {
    fa: 'Buffer هنوز آماری برای این پست ندارد؛ معمولاً یک روز پس از انتشار می‌رسد.',
    en: 'Buffer has no counts for this post yet; they usually come a day after it is published.',
  },
  none_given: {
    fa: 'دو روز گذشته بود و Buffer آماری برای این پست نداشت.',
    en: 'Two days had passed, and Buffer had no counts for this post.',
  },
  undated: {
    fa: 'Buffer آماری داد که زمانش معلوم نبود، پس نشان داده نمی‌شود.',
    en: 'Buffer gave counts without their time, so they are not shown.',
  },
  not_listed: {
    fa: 'این پست در فهرست Buffer پیدا نشد.',
    en: 'This post was not found in Buffer’s list.',
  },
  not_read: {
    fa: 'آمار این پست هنوز خوانده نشده است.',
    en: 'This post’s counts have not been read yet.',
  },
};
/** The same in a list's cell. */
export const NO_COUNTS_SHORT: Record<Exclude<SocialReadingState, 'counted'>, Words> = {
  none_yet: { fa: 'هنوز آماری نرسیده', en: 'No counts yet' },
  none_given: { fa: 'آماری داده نشد', en: 'No counts given' },
  undated: { fa: 'آمار بی‌زمان', en: 'Counts with no time' },
  not_listed: { fa: 'در Buffer پیدا نشد', en: 'Not found in Buffer' },
  not_read: { fa: 'خوانده نشده', en: 'Not read' },
};

export const COUNTING_WORDS: Record<SocialCounting, Words> = {
  going: { fa: 'هنوز بیشتر می‌شود', en: 'Still counting' },
  ended: { fa: 'شمارش نهایی', en: 'Final count' },
  cut_short: {
    fa: 'شمارش تمام شده، ولی آخرش خوانده نشد؛ شاید بیشتر بوده',
    en: 'Counting has ended and its end was not read; it may have had more',
  },
};

/** Why a post is not among those compared, or since when it can be; `reading`: whether counts are read now. */
export function atWeekWords(at: SocialInsightAtWeek, t: ConsoleT, reading: boolean): string {
  switch (at.state) {
    case 'known':
      return t(`${t.n(at.value)} در روز هفتم`, `${t.n(at.value)} on the seventh day`);
    case 'counting':
      if (!reading)
        return t(
          'هنوز هفت‌روزه نشده و خواندن آمار خاموش است؛ تا روشن نشود با بقیه مقایسه نمی‌شود.',
          'Not seven days old yet, and reading is off; it is not compared with the rest until that is on.',
        );
      return t(
        `از ${t.when(at.from, false)} با پست‌های دیگر مقایسه می‌شود.`,
        `Compared with the other posts from ${t.when(at.from, false)}.`,
      );
    case 'late':
      return t(
        'نخستین بار پس از روز نهم خوانده شد، پس با بقیه مقایسه نمی‌شود.',
        'First read after its ninth day, so it is not compared with the rest.',
      );
    case 'unsure':
      return t(
        'صفر روز هفتم شاید «گزارش‌نشده» باشد، پس در مقایسه‌ها عددی ندارد.',
        'Its zero on the seventh day may mean “not reported”, so it has no number in the comparisons.',
      );
    case 'not_supplied':
      return t(
        'این شبکه نمی‌گوید چند نفر دیدند، پس مقایسه نمی‌شود.',
        'The network does not say how many saw it, so it is not compared.',
      );
    case 'not_counted':
      return t(
        'در روز هفتم و هشتم خوانده نشد، پس مقایسه نمی‌شود.',
        'Not read on its seventh or eighth day, so it is not compared.',
      );
  }
}

/** What two groups are compared by, as a question. */
export const COMPARE_WORDS: Record<SocialCompareBy, Words> = {
  medium: { fa: 'کارت یا کلیپ؟', en: 'Card or clip?' },
  moment: { fa: 'پیش از بازی یا پس از آن؟', en: 'Before the match or after it?' },
  subject: { fa: 'کدام موضوع؟', en: 'Which subject?' },
  time: { fa: 'کدام ساعت روز؟', en: 'What time of day?' },
  match: { fa: 'بازی‌های بزرگ یا بقیه؟', en: 'Big matches or the others?' },
  day: { fa: 'وسط هفته یا آخر هفته؟', en: 'Weekday or weekend?' },
};
export const GROUP_WORDS: Record<SocialGroupKey, Words> = {
  card: { fa: 'کارت', en: 'Cards' },
  clip: { fa: 'کلیپ', en: 'Clips' },
  before: { fa: 'پیش از بازی', en: 'Before the match' },
  after: { fa: 'پس از بازی', en: 'After the match' },
  forecast_pre_match: SUBJECT_WORDS.forecast_pre_match,
  model_verdict: SUBJECT_WORDS.model_verdict,
  result: SUBJECT_WORDS.result,
  weekly_model_check: SUBJECT_WORDS.weekly_model_check,
  morning: { fa: 'صبح (تا ۱۲ لندن)', en: 'Morning (to 12:00 London)' },
  afternoon: { fa: 'بعدازظهر (۱۲ تا ۱۷ لندن)', en: 'Afternoon (12:00 to 17:00 London)' },
  evening: { fa: 'عصر و شب (از ۱۷ لندن)', en: 'Evening (from 17:00 London)' },
  top: { fa: 'پنج رقابت اول سایت', en: 'The site’s top five competitions' },
  other: { fa: 'رقابت‌های دیگر', en: 'Other competitions' },
  weekday: { fa: 'دوشنبه تا جمعه', en: 'Monday to Friday' },
  weekend: { fa: 'شنبه و یکشنبه', en: 'Saturday and Sunday' },
};
/** The other differences between two groups, inside «در … هم فرق دارند». */
export const TANGLE_WORDS: Record<SocialTangle, Words> = {
  medium: { fa: 'کارت یا کلیپ بودن', en: 'card or clip' },
  moment: { fa: 'پیش یا پس از بازی بودن', en: 'before or after the match' },
  subject: { fa: 'موضوع', en: 'subject' },
  time: { fa: 'ساعت انتشار', en: 'time of day' },
  match: { fa: 'بزرگی بازی', en: 'size of the match' },
  day: { fa: 'روز هفته', en: 'day of the week' },
  period: { fa: 'زمان انتشار (هفته‌های متفاوت)', en: 'period (other weeks)' },
  competition: { fa: 'رقابت', en: 'competition' },
};
export const tangleList = (tangled: readonly SocialTangle[], t: ConsoleT): string =>
  tangled.map((k) => t(TANGLE_WORDS[k])).join(t(' و ', ', '));

/** «×۲٫۱»-like ratios only where they say something. */
export const ratioWords = (ratio: number | null, t: ConsoleT): string | null =>
  ratio === null
    ? null
    : t(
        `${t.n(ratio, { maximumFractionDigits: 1 })} برابر`,
        `${t.n(ratio, { maximumFractionDigits: 1 })} times`,
      );

/** What two groups' posts allow to be said, in one or two sentences. */
export function verdictWords(c: SocialInsightComparison, t: ConsoleT): string {
  const [a, b] = c.groups;
  const [first, second] = [t(GROUP_WORDS[a.key]), t(GROUP_WORDS[b.key])];
  switch (c.verdict) {
    case 'too_few':
      return t(
        `هنوز زود است: از هر گروه دست‌کم ${t.n(SOCIAL_DIRECTION_FROM)} پست هفت‌روزه لازم است.`,
        `Too early to say: each group needs at least ${plural(SOCIAL_DIRECTION_FROM, 'post')} seven days old.`,
      );
    case 'unsure':
      return t(
        'نمی‌شود گفت: صفرهای زیادی هست که شاید «گزارش‌نشده» باشند.',
        'Cannot be said: too many zeros here may mean “not reported”.',
      );
    case 'no_clear_difference':
      return t('فرق روشنی ندارند.', 'No clear difference.');
    case 'higher': {
      const wins = t.percent(Math.round((c.wins ?? 0) * 100));
      const said = t(
        `«${first}» بیشتر دیده شد: در ${wins} از جفت‌های ممکن از «${second}» جلوتر است.`,
        `“${first}” were seen more: ahead of “${second}” in ${wins} of all possible pairs.`,
      );
      if (c.tangled.length > 0) {
        return t(
          `${said} ولی این دو گروه در ${tangleList(c.tangled, t)} هم فرق دارند، پس علتش معلوم نیست.`,
          `${said} But the two also differ in ${tangleList(c.tangled, t)}, so the reason is not known.`,
        );
      }
      return c.strong
        ? said
        : t(
            `${said} تعداد پست‌ها هنوز برای پیشنهاد کم است.`,
            `${said} There are still too few posts to suggest anything.`,
          );
    }
  }
}
