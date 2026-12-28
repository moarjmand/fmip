import type { ConsoleRobot, ConsoleRobotCall, ConsoleRobotOutcome } from '@fmip/contracts';
import { CONSOLE_ROBOTS_ALL } from '@fmip/contracts/console';
import { type ConsoleT, type Words, plural } from '@/lib/console-lang';
import type { RobotAct, RobotSection, SiteOffer } from './site-offers';

/**
 * The words of the console's page of the site's robots (T-2363, D-615), in
 * both of its languages, and what may be done to one of them or to all. The
 * person who reads them is not an engineer.
 */

export const ROBOTS_PATH = '/robots';
export const ROBOTS_TITLE: Words = { fa: 'ربات‌های سایت', en: 'Site robots' };

/** Each robot by the word of its username; English is its account's own name. */
const NAMES: Record<string, string> = {
  homeside: 'ربات میزبان',
  form: 'ربات فرم',
  ledger: 'ربات رده‌بندی',
  skeptic: 'ربات محتاط',
  coin: 'ربات سکه',
  wall: 'ربات دیوار',
  underdog: 'ربات ضعیف‌نواز',
  deadlock: 'ربات مساوی',
  goals: 'ربات گل‌دوست',
  'fresh-legs': 'ربات نفس‌تازه',
  memory: 'ربات حافظه',
  chances: 'ربات موقعیت',
};
export const robotName = (
  robot: Pick<ConsoleRobot, 'name' | 'display_name'>,
  t: ConsoleT,
): string => (t.lang === 'fa' ? (NAMES[robot.name] ?? robot.display_name) : robot.display_name);

/** The robot that tosses a coin: what no rule should do worse than. */
export const BASELINE = 'coin';

/**
 * Under so many settled picks a share says nothing yet: at thirty, a robot
 * that is right half the time is still anywhere from a third to two thirds.
 */
export const ENOUGH_SETTLED = 30;

/** Why a robot had no pick; the rules' own words, and the three of the job. */
export const ROBOT_REASONS: Record<string, Words> = {
  neutral_ground: { fa: 'زمین بی‌طرف بود', en: 'Neutral ground' },
  ground_not_known: {
    fa: 'از داده‌ها معلوم نبود زمین مال کیست',
    en: 'Our records could not tell whose ground it was',
  },
  too_few_matches: { fa: 'بازی کافی از دو تیم نداشتیم', en: 'Too few matches in our records' },
  too_few_meetings: { fa: 'دیدار کافی میان دو تیم نداشتیم', en: 'Too few meetings of the two' },
  no_table: { fa: 'جدولی برای مقایسه نبود', en: 'There was no table to compare' },
  not_agreed: { fa: 'نشانه‌ها یک تیم را نشان نمی‌دادند', en: 'The signs did not agree on a side' },
  too_even: { fa: 'دو تیم خیلی نزدیک بودند', en: 'The two sides were too even' },
  no_sign_of_a_draw: { fa: 'نشانه‌ای از مساوی نبود', en: 'There was no sign of a draw' },
  rested_alike: {
    fa: 'دو تیم به یک اندازه استراحت کرده بودند',
    en: 'Both sides were rested alike',
  },
  chances_not_measured: {
    fa: 'گل مورد انتظار به‌اندازه‌ی کافی اندازه‌گیری نشده بود',
    en: 'Expected goals were not measured often enough',
  },
  late: { fa: 'تا یک ساعت پیش از بازی نوبتش نشد', en: 'Not reached an hour before kick-off' },
  sides_turned: {
    fa: 'میزبان و مهمان بازی پس از آن اصلاح شد',
    en: 'Home and away were corrected after it looked',
  },
  locked: { fa: 'بازی دیگر پیش‌بینی نمی‌پذیرفت', en: 'The match took no more predictions' },
};
export const robotReason = (reason: string, t: ConsoleT): string =>
  t.or(ROBOT_REASONS[reason], reason);

export const OUTCOME_FILTERS: Record<ConsoleRobotOutcome | 'all', Words> = {
  all: { fa: 'همه', en: 'All' },
  picked: { fa: 'پیش‌بینی کرد', en: 'Predicted' },
  passed: { fa: 'نظر نداد', en: 'Passed' },
  missed: { fa: 'جا ماند', en: 'Missed' },
};

export const RESULT_WORDS: Record<'exact' | 'right' | 'wrong' | 'void' | 'waiting', Words> = {
  exact: { fa: 'نتیجه‌ی دقیق', en: 'Exact score' },
  right: { fa: 'درست', en: 'Right' },
  wrong: { fa: 'نادرست', en: 'Wrong' },
  void: { fa: 'بی‌نتیجه', en: 'Void' },
  waiting: { fa: 'منتظر نتیجه', en: 'Waiting for the result' },
};
/** How a pick came out; null for a match it did not pick. */
export function resultOf(call: ConsoleRobotCall): keyof typeof RESULT_WORDS | null {
  if (call.pick === null) return null;
  if (call.result === null) return 'waiting';
  if (call.result.kind === 'void') return 'void';
  if (call.result.score_right) return 'exact';
  return call.result.outcome_right ? 'right' : 'wrong';
}

export const CHANGE_WORDS: Record<string, Words> = {
  created: { fa: 'ساخته شد', en: 'Made' },
  started: { fa: 'روشن شد', en: 'Started' },
  stopped: { fa: 'متوقف شد', en: 'Stopped' },
  hidden: { fa: 'پنهان شد', en: 'Hidden' },
  rule_changed: { fa: 'قاعده‌اش عوض شد', en: 'Its rule was changed' },
};

/** One tap in place of a sentence; stored in Persian (D-584), so `site-words.ts` lists them too. */
export const ROBOT_CHANGE_REASONS: Record<'robot-stop' | 'robot-hide', readonly Words[]> = {
  'robot-stop': [
    { fa: 'پیش‌بینی‌های عجیب', en: 'Odd picks' },
    { fa: 'خطای داده', en: 'A data error' },
  ],
  'robot-hide': [
    { fa: 'شکایت کاربر', en: 'A member’s complaint' },
    { fa: 'خطای داده', en: 'A data error' },
  ],
};

/** A rule as it is read; a score in it never breaks across two lines. */
export const ruleWords = (rule: { en: string; fa: string }, t: ConsoleT): string =>
  (t.lang === 'fa' ? rule.fa : rule.en).replace(/(?<=\p{Nd})–(?=\p{Nd})/gu, '\u2060–\u2060');

/** Where what became of a change is said: beside the robot it was made to, or beside all of them. */
export const robotSection = (target: string): RobotSection => `robot-${target}`;

/** The changes of one robot, or of all. */
export function robotOffer(
  act: RobotAct,
  about: { target: string; name: string; seen: string },
  t: ConsoleT,
): SiteOffer {
  const { target, name, seen } = about;
  const all = target === CONSOLE_ROBOTS_ALL;
  const shared = {
    // Stopping and starting one are the two ways of the same switch: an open form then says so when
    // the page is read again under it. Of all of them, both are offered at once.
    key: act === 'robot-hide' || all ? `${act}-${target}` : `robot-switch-${target}`,
    section: robotSection(target),
    about: name,
    target,
    act,
  } as const;
  switch (act) {
    case 'robot-stop':
      return {
        ...shared,
        danger: true,
        button: all ? t('همه را متوقف کن…', 'Stop them all…') : t('متوقف کن…', 'Stop…'),
        confirm: t(
          all
            ? 'همه‌ی ربات‌ها متوقف شوند؟ حداکثر ده دقیقه‌ی دیگر می‌ایستند و از آن پس، تا وقتی دوباره روشن نشوند، برای هیچ بازی تازه‌ای پیش‌بینی نمی‌کنند. پیش‌بینی‌های قبلی می‌ماند و درست و نادرستشان مثل همیشه حساب می‌شود.'
            : `«${name}» متوقف شود؟ حداکثر ده دقیقه‌ی دیگر می‌ایستد و از آن پس، تا وقتی دوباره روشن نشود، برای هیچ بازی تازه‌ای پیش‌بینی نمی‌کند. پیش‌بینی‌های قبلی می‌ماند و درست و نادرستشان مثل همیشه حساب می‌شود.`,
          `Stop ${all ? 'all the robots' : name}? Within ten minutes the work ends, and no new match is predicted until ${all ? 'they are' : 'it is'} started again. Earlier picks stay, and are judged by the results as always.`,
        ),
        submit: all ? t('همه را متوقف کن', 'Stop them all') : t('متوقف کن', 'Stop'),
        reasons: ROBOT_CHANGE_REASONS[act].map((reason) => t(reason)),
      };
    case 'robot-start':
      return {
        ...shared,
        seen,
        button: all ? t('همه را روشن کن…', 'Start them all…') : t('روشن کن…', 'Start…'),
        confirm: t(
          `${all ? 'همه‌ی ربات‌های متوقف روشن شوند' : `«${name}» روشن شود`}؟ پیش‌بینی بازی‌های یک روز آینده حداکثر ده دقیقه‌ی دیگر شروع می‌شود. هر چه از بازدیدکننده‌ها پنهان است، پنهان می‌ماند.`,
          `Start ${all ? 'all the robots that are stopped' : name}? Within ten minutes the matches of the next day are being predicted. What is hidden from visitors stays hidden.`,
        ),
        submit: all ? t('همه را روشن کن', 'Start them all') : t('روشن کن', 'Start'),
      };
    case 'robot-hide':
      return {
        ...shared,
        danger: true,
        button: all ? t('همه را پنهان کن…', 'Hide them all…') : t('پنهان کن…', 'Hide…'),
        confirm: t(
          `${all ? 'همه‌ی ربات‌ها، با هم،' : `«${name}»`} از بازدیدکننده‌های سایت پنهان ${all ? 'شوند' : 'شود'}؟ پنهان کردن جلوی پیش‌بینی را نمی‌گیرد و چیزی را پاک نمی‌کند، پس بعداً می‌شود دوباره نشان داد؛ ولی نه از این صفحه، بلکه با تأیید مدیر پروژه و به دست کسی که سرور را اداره می‌کند.`,
          `Hide ${all ? 'all the robots, at once,' : name} from the site’s visitors? Hiding does not stop the predictions and deletes nothing, so showing again stays possible: not from this page, but on the project owner’s word, by whoever runs the server.`,
        ),
        submit: all ? t('همه را پنهان کن', 'Hide them all') : t('پنهان کن', 'Hide'),
        reasons: ROBOT_CHANGE_REASONS[act].map((reason) => t(reason)),
      };
  }
}

/** What is said once it is made; `count` when it was asked for all of them. */
export const ROBOT_DONE: Record<RobotAct, (count: number | null, t: ConsoleT) => string> = {
  'robot-stop': (count, t) =>
    count === null
      ? t(
          'متوقف شد. حداکثر تا ده دقیقه‌ی دیگر آخرین کارش هم تمام می‌شود.',
          'Stopped. Within ten minutes its last look is over too.',
        )
      : t(
          `${t.n(count)} ربات متوقف شد. حداکثر تا ده دقیقه‌ی دیگر آخرین کارشان هم تمام می‌شود.`,
          `${plural(count, 'robot')} stopped. Within ten minutes their last look is over too.`,
        ),
  'robot-start': (count, t) =>
    count === null
      ? t(
          'روشن شد. حداکثر تا ده دقیقه‌ی دیگر شروع می‌کند.',
          'Started. It begins within ten minutes.',
        )
      : t(
          `${t.n(count)} ربات روشن شد. حداکثر تا ده دقیقه‌ی دیگر شروع می‌کنند.`,
          `${plural(count, 'robot')} started. They begin within ten minutes.`,
        ),
  'robot-hide': (count, t) =>
    count === null
      ? t('از بازدیدکننده‌ها پنهان شد.', 'Hidden from visitors.')
      : t(
          `${t.n(count)} ربات از بازدیدکننده‌ها پنهان شد.`,
          `${plural(count, 'robot')} hidden from visitors.`,
        ),
};
