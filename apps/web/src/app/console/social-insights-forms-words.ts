import type {
  SocialExperiment,
  SocialExperimentResult,
  SocialInsightSpread,
  SocialMarkAbout,
  SocialMarkVerdict,
} from '@fmip/contracts';
import {
  SOCIAL_COMPARE_UNTIL_DAYS,
  SOCIAL_DIRECTION_FROM,
  SOCIAL_EXPERIMENT_AHEAD_DAYS,
  SOCIAL_EXPERIMENT_DAYS,
  SOCIAL_EXPERIMENT_TEXT_MAX,
  SOCIAL_EXPERIMENT_TITLE_MAX,
  SOCIAL_FOLLOWERS_BACK_DAYS,
  SOCIAL_NOTE_MAX,
  SOCIAL_READING_REASON_MAX,
  SOCIAL_TIME_ZONE,
  wallClock,
} from '@fmip/contracts/console';
import { CONSOLE_T, plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { ratioWords, tangleList } from './social-insights-words';

/** The words of what a person writes down about the social posts (T-2335, D-602), in both languages. */

export const VERDICT_WORDS: Record<SocialMarkVerdict, Words> = {
  good: { fa: 'خوب', en: 'Good' },
  weak: { fa: 'ضعیف', en: 'Weak' },
};
export const ABOUT_WORDS: Record<SocialMarkAbout, Words> = {
  match: { fa: 'انتخاب بازی', en: 'The choice of match' },
  angle: { fa: 'حرف اصلی پست', en: 'What the post says' },
  caption: { fa: 'متن کنار پست', en: 'The caption' },
  readability: { fa: 'خوانایی روی گوشی', en: 'How it reads on a phone' },
  clip_pace: { fa: 'شروع یا سرعت کلیپ', en: 'The clip’s opening or pace' },
  timing: { fa: 'زمان انتشار', en: 'When it went out' },
  wrong_fact: { fa: 'اشتباه، قدیمی یا نام نادرست', en: 'Something wrong, old or misnamed' },
};

const fa = (n: number) => CONSOLE_T.fa.n(n);
const text = (most: number): Words => ({
  fa: `۳ تا ${fa(most)} نویسه، بدون نشانه‌های پنهان`,
  en: `3 to ${CONSOLE_T.en.n(most)} characters of plain text`,
});
const says = (name: Words, rule: Words): Words => ({
  fa: `${name.fa}: ${rule.fa}.`,
  en: `${name.en}: ${rule.en}.`,
});

/** What each field asks for, said when the API refuses it. */
const FIELD_WORDS: Record<string, Words> = {
  verdict: { fa: 'خوب یا ضعیف را انتخاب کنید.', en: 'Choose good or weak.' },
  about: { fa: 'بگویید چه چیزی باعثش شد.', en: 'Say what made it so.' },
  note: says({ fa: 'یادداشت', en: 'Note' }, text(SOCIAL_NOTE_MAX)),
  network: { fa: 'شبکه را انتخاب کنید.', en: 'Choose the network.' },
  title: says({ fa: 'نام', en: 'Name' }, text(SOCIAL_EXPERIMENT_TITLE_MAX)),
  change: says({ fa: 'تغییر', en: 'Change' }, text(SOCIAL_EXPERIMENT_TEXT_MAX)),
  expected: says({ fa: 'انتظار', en: 'What is expected' }, text(SOCIAL_EXPERIMENT_TEXT_MAX)),
  conclusion: says({ fa: 'نتیجه', en: 'Conclusion' }, text(SOCIAL_EXPERIMENT_TEXT_MAX)),
  from: {
    fa: `روز شروع: از فردا تا ${fa(SOCIAL_EXPERIMENT_AHEAD_DAYS)} روز دیگر.`,
    en: `First day: from tomorrow to ${SOCIAL_EXPERIMENT_AHEAD_DAYS} days ahead.`,
  },
  until: {
    fa: `آزمایش ${fa(SOCIAL_EXPERIMENT_DAYS.least)} تا ${fa(SOCIAL_EXPERIMENT_DAYS.most)} روز طول می‌کشد؛ روز پایان را عوض کنید.`,
    en: `An experiment takes ${SOCIAL_EXPERIMENT_DAYS.least} to ${SOCIAL_EXPERIMENT_DAYS.most} days; change its last day.`,
  },
  day: {
    fa: `روز: امروز یا یکی از ${fa(SOCIAL_FOLLOWERS_BACK_DAYS)} روز گذشته.`,
    en: `Day: today, or one of the last ${SOCIAL_FOLLOWERS_BACK_DAYS}.`,
  },
  followers: { fa: 'تعداد را به شکل عدد کامل بنویسید.', en: 'Write the number in full.' },
  reason: says({ fa: 'دلیل', en: 'Reason' }, text(SOCIAL_READING_REASON_MAX)),
};
/** Null for a name the page has no words for, whatever it is. */
const wordsOf = (words: Record<string, Words>, key: string | undefined, t: ConsoleT) =>
  key !== undefined && Object.hasOwn(words, key) ? t(words[key]!) : null;
export const fieldWords = (name: string | undefined, t: ConsoleT): string | null =>
  wordsOf(FIELD_WORDS, name, t);

export const FORM_WORDS = {
  signedOut: {
    fa: 'ورود شما به کنسول تمام شده؛ دوباره وارد شوید.',
    en: 'You are signed out of the console; sign in again.',
  },
  tooMany: {
    fa: 'در این ساعت به سقف رسید؛ ساعت بعد دوباره امتحان کنید.',
    en: 'This hour’s limit is reached; try again next hour.',
  },
  /** The connection was cut or the server failed: it may have been done all the same. */
  noAnswer: {
    fa: 'از سرور پاسخی نیامد و معلوم نیست انجام شد یا نه؛ صفحه را دوباره باز کنید و ببینید.',
    en: 'No answer came from the server, so it may or may not be done; open the page again to see.',
  },
} satisfies Record<string, Words>;

/** The API's refusals that say more than "not saved". */
const REFUSALS: Record<string, Words> = {
  'No such published post.': {
    fa: 'این پست در میان پست‌های منتشرشده نیست.',
    en: 'This post is not among the published ones.',
  },
  'You have no mark on this post.': {
    fa: 'شما برای این پست نظری ندارید.',
    en: 'You have no mark on this post.',
  },
  'No such experiment.': { fa: 'این آزمایش پیدا نشد.', en: 'This experiment was not found.' },
  'This network has an experiment that is not ended yet.': {
    fa: 'این شبکه یک آزمایش باز دارد؛ اول نتیجه‌ی آن را بنویسید.',
    en: 'This network has an open experiment; write down its conclusion first.',
  },
  'This experiment has ended already.': {
    fa: 'این آزمایش قبلاً پایان یافته است.',
    en: 'This experiment has ended already.',
  },
  'Reading is on already.': {
    fa: 'خواندن همین حالا روشن است.',
    en: 'Reading is on already.',
  },
  'Reading is off already.': {
    fa: 'خواندن همین حالا خاموش است.',
    en: 'Reading is off already.',
  },
};
export const refusalWords = (message: string | undefined, t: ConsoleT): string | null =>
  wordsOf(REFUSALS, message, t);

/** «پیش از آن: ۱۲ پست، میانه ۶۰»; the posts without a count are said to be that. */
function sideWords(published: number, s: SocialInsightSpread, when: Words, t: ConsoleT): string {
  const without = published - s.posts;
  const [faMore, enMore] =
    without === 0
      ? ['', '']
      : [` (${t.n(without)} بی عدد روز هفتم)`, ` (${t.n(without)} with no seventh-day count)`];
  return t(
    `${when.fa}: ${t.n(published)} پست${faMore}${s.median === null ? '' : `، میانه ${t.n(s.median)}`}`,
    `${when.en}: ${plural(published, 'post')}${enMore}${s.median === null ? '' : `, middle ${t.n(s.median)}`}`,
  );
}

/** Where an experiment stands, in a few words. */
export const RESULT_NAME: Record<SocialExperimentResult['state'], Words> = {
  planned: { fa: 'هنوز شروع نشده', en: 'Not begun yet' },
  not_run: { fa: 'اجرا نشد', en: 'Not run' },
  running: { fa: 'در جریان', en: 'Running' },
  counting: { fa: 'تمام شده، در حال شمارش', en: 'Over, still counting' },
  up: { fa: 'پس از تغییر بیشتر دیده شد', en: 'Seen more after the change' },
  down: { fa: 'پس از تغییر کمتر دیده شد', en: 'Seen less after the change' },
  no_clear_difference: { fa: 'فرق روشنی نداشت', en: 'No clear difference' },
  too_few: { fa: 'پست کافی نداشت', en: 'Too few posts' },
  not_counted: { fa: 'عدد کافی ندارد', en: 'Too few counts' },
  unsure: { fa: 'نمی‌شود گفت', en: 'Cannot be said' },
};

/** A moment's day in London, the posting day. */
export const londonDay = (iso: string): string => wallClock(new Date(iso), SOCIAL_TIME_ZONE).date;

/** The last day an experiment really ran: the day it was ended, when that came before its own last. */
export function ranUntil(e: Pick<SocialExperiment, 'from' | 'until' | 'ended_at'>): string {
  const ended = e.ended_at === null ? e.until : londonDay(e.ended_at);
  return ended >= e.from && ended < e.until ? ended : e.until;
}
const daysIn = (from: string, until: string): number =>
  Math.round((Date.parse(until) - Date.parse(from)) / 86_400_000) + 1;

/** What its posts allow to be said, and what they do not; each side with the days it was counted over. */
export function resultWords(
  experiment: Pick<SocialExperiment, 'from' | 'until' | 'ended_at' | 'baseline' | 'result'>,
  t: ConsoleT,
): string {
  const { result, baseline } = experiment;
  switch (result.state) {
    case 'planned':
      return t('از روز شروعش پست‌ها شمرده می‌شوند.', 'Its posts are counted from its first day.');
    case 'not_run':
      return t(
        'پیش از روز شروعش پایان یافت، پس چیزی نشان نمی‌دهد.',
        'It was ended before its first day, so it shows nothing.',
      );
    case 'running':
      return t(
        `نتیجه ${t.n(SOCIAL_COMPARE_UNTIL_DAYS)} روز پس از روز پایان خوانده می‌شود.`,
        `Its result can be read ${plural(SOCIAL_COMPARE_UNTIL_DAYS, 'day')} after its last day.`,
      );
    case 'counting':
      return t(
        `پست‌های آخرش هنوز هفت‌روزه نشده‌اند؛ نتیجه از ${t.when(result.from, false)} خوانده می‌شود.`,
        `Its last posts are not seven days old; the result can be read from ${t.when(result.from, false)}.`,
      );
    default: {
      const { published, before, during, tangled } = result;
      const [earlier, its] = [
        daysIn(baseline.from, baseline.until),
        daysIn(experiment.from, ranUntil(experiment)),
      ];
      const ago = {
        fa: `${t.n(earlier)} روز پیش از آن (از ${t.when(baseline.from, false)})`,
        en: `The ${plural(earlier, 'day')} before (from ${t.when(baseline.from, false)})`,
      };
      const own = { fa: `${t.n(its)} روز آزمایش`, en: `its ${plural(its, 'day')}` };
      const groups = `${sideWords(published.before, before, ago, t)}${t('؛ ', '; ')}${sideWords(published.during, during, own, t)}.`;
      const ratio = ratioWords(result.ratio, t);
      const more =
        result.state === 'up' || result.state === 'down'
          ? t(
              `${ratio === null ? '' : ` میانه ${ratio} شد.`} این «پس از» تغییر است، نه حتماً «به خاطر» آن: ${tangled.length === 0 ? 'بازی‌ها هم فرق داشتند' : `دو طرف در ${tangleList(tangled, t)} هم فرق دارند`}.`,
              `${ratio === null ? '' : ` The middle became ${ratio} what it was.`} This is “after” the change, not surely “because of” it: ${tangled.length === 0 ? 'the matches differed too' : `the two sides also differ in ${tangleList(tangled, t)}`}.`,
            )
          : result.state === 'too_few'
            ? t(
                ` از هر طرف دست‌کم ${t.n(SOCIAL_DIRECTION_FROM)} پست لازم است.`,
                ` At least ${t.n(SOCIAL_DIRECTION_FROM)} posts are needed on each side.`,
              )
            : result.state === 'not_counted'
              ? before.posts + during.posts > 0
                ? t(
                    ` بعضی از این پست‌ها عدد روز هفتم ندارند؛ از هر طرف دست‌کم ${t.n(SOCIAL_DIRECTION_FROM)} پست با آن عدد لازم است.`,
                    ` Some of these posts have no seventh-day count; at least ${t.n(SOCIAL_DIRECTION_FROM)} with one are needed on each side.`,
                  )
                : t(
                    ' این پست‌ها منتشر شدند، ولی شبکه عددی برایشان نداده یا به‌موقع خوانده نشده؛ پس چیزی نمی‌شود گفت.',
                    ' These posts went out, but the network gave no count for them or it was not read in time, so nothing can be said.',
                  )
              : result.state === 'unsure'
                ? t(
                    ' صفرهای زیادی هست که شاید «گزارش‌نشده» باشند.',
                    ' Too many zeros may mean “not reported”.',
                  )
                : '';
      return `${groups}${more}`;
    }
  }
}
