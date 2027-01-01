import type {
  ConsoleCrewMark,
  ConsoleCrewMember,
  ConsoleCrewOutcome,
  ConsoleCrewResponse,
  ConsoleCrewTrouble,
} from '@fmip/contracts';
import { CONSOLE_CREW_ALL } from '@fmip/contracts/console';
import { type ConsoleT, type Words, plural } from '@/lib/console-lang';
import { ROBOTS_PATH } from './robot-words';
import type { CrewSection, CrewSwitch, SiteOffer } from './site-offers';

/**
 * The words of the console's page of the robot crew (T-2465, D-658), in both of
 * its languages. A code of the journal that has no word here is shown as it is:
 * a new refusal of the site is what the crew is there to find.
 */

export const CREW_PATH = `${ROBOTS_PATH}/crew`;
export const CREW_CONTACTS_PATH = `${CREW_PATH}/contacts`;
export const CREW_JOURNAL_PATH = `${CREW_PATH}/journal`;
export const CREW_TITLE: Words = { fa: 'گروه ربات‌ها', en: 'The crew' };
export const CREW_CONTACTS_TITLE: Words = {
  fa: 'با چه کسانی حرف می‌زنند',
  en: 'Whom they speak with',
};
export const CREW_JOURNAL_TITLE: Words = { fa: 'دفتر کارهای گروه', en: 'The crew’s journal' };
export const PREDICTORS_TITLE: Words = { fa: 'پیش‌بینی‌کننده‌ها', en: 'Predictors' };

/** Both of its names are its own; its page is in one of them. */
export const crewName = (
  one: Pick<ConsoleCrewMember, 'display_name' | 'display_name_fa'>,
  t: ConsoleT,
): string => (t.lang === 'fa' ? one.display_name_fa : one.display_name);

const LANGUAGE_NAMES: Record<NonNullable<ConsoleCrewMember['language']>, Words> = {
  fa: { fa: 'فارسی', en: 'Persian' },
  en: { fa: 'انگلیسی', en: 'English' },
};

/** A dash where its persona does not say. */
export const languageWords = (language: ConsoleCrewMember['language'], t: ConsoleT): string =>
  language === null ? '—' : t(LANGUAGE_NAMES[language]);

export const CREW_OUTCOMES: Record<ConsoleCrewOutcome, Words> = {
  done: { fa: 'انجام شد', en: 'Done' },
  refused: { fa: 'سایت نپذیرفت', en: 'Refused' },
  failed: { fa: 'خطا داد', en: 'Failed' },
  skipped: { fa: 'انجام نداد', en: 'Not done' },
  waiting: { fa: 'در نوبت', en: 'Waiting' },
};

export const CREW_ACTS: Record<string, Words> = {
  read_home: { fa: 'خواندن صفحه‌ی اول', en: 'Reading the home page' },
  read_match: { fa: 'خواندن صفحه‌ی بازی', en: 'Reading a match' },
  read_story: { fa: 'خواندن خبر', en: 'Reading a story' },
  read_table: { fa: 'خواندن جدول', en: 'Reading a table' },
  read_team: { fa: 'خواندن صفحه‌ی تیم', en: 'Reading a team page' },
  read_player: { fa: 'خواندن صفحه‌ی بازیکن', en: 'Reading a player page' },
  read_notifications: { fa: 'خواندن اعلان‌ها', en: 'Reading notifications' },
  search: { fa: 'جست‌وجو', en: 'Searching' },
  follow: { fa: 'دنبال کردن', en: 'Following' },
  follow_member: { fa: 'دنبال کردن عضو', en: 'Following a member' },
  save_story: { fa: 'ذخیره‌ی خبر', en: 'Saving a story' },
  edit_profile: { fa: 'ویرایش نمایه', en: 'Editing the profile' },
  predict: { fa: 'پیش‌بینی', en: 'Predicting' },
  change_prediction: { fa: 'تغییر پیش‌بینی', en: 'Changing a prediction' },
  post_panel: { fa: 'نوشتن در گفت‌وگوی بازی', en: 'Posting in match talk' },
  reply_panel: { fa: 'پاسخ در گفت‌وگوی بازی', en: 'Replying in match talk' },
  react_panel: { fa: 'واکنش در گفت‌وگوی بازی', en: 'Reacting in match talk' },
  write_analysis: { fa: 'نوشتن تحلیل', en: 'Writing an analysis' },
  friend_request: { fa: 'درخواست دوستی', en: 'Asking to be friends' },
  answer_requests: { fa: 'پاسخ به درخواست‌ها', en: 'Answering requests' },
  direct_message: { fa: 'پیام خصوصی', en: 'Private message' },
  create_group: { fa: 'ساختن گروه', en: 'Making a group' },
  join_group: { fa: 'پیوستن به گروه', en: 'Joining a group' },
  invite_to_group: { fa: 'دعوت به گروه', en: 'Inviting to a group' },
  group_message: { fa: 'پیام در گروه', en: 'Group message' },
  open_thread: { fa: 'باز کردن رشته در گروه', en: 'Opening a thread in a group' },
  create_poll: { fa: 'ساختن نظرسنجی', en: 'Making a poll' },
  vote_poll: { fa: 'رأی در نظرسنجی', en: 'Voting in a poll' },
};

export const CREW_MISSIONS: Record<string, Words> = {
  match_talk: { fa: 'گفت‌وگوی بازی', en: 'Match talk' },
  predictions: { fa: 'پیش‌بینی', en: 'Predictions' },
  live_match: { fa: 'بازی زنده', en: 'Live matches' },
  lower_leagues: { fa: 'لیگ‌های پایین‌تر', en: 'Lower leagues' },
  following: { fa: 'دنبال کردن', en: 'Following' },
  tables_and_numbers: { fa: 'جدول و عدد', en: 'Tables and numbers' },
  odd_input: { fa: 'ورودی‌های عجیب', en: 'Odd input' },
  messages: { fa: 'پیام خصوصی', en: 'Private messages' },
  many_competitions: { fa: 'رقابت‌های زیاد', en: 'Many competitions' },
  news: { fa: 'خبر', en: 'News' },
  persian_pages: { fa: 'صفحه‌های فارسی', en: 'Persian pages' },
  groups: { fa: 'گروه‌ها', en: 'Groups' },
  analyses: { fa: 'تحلیل', en: 'Analyses' },
  first_steps: { fa: 'قدم‌های اول', en: 'First steps' },
};

export const CREW_LEANS: Record<string, Words> = {
  attack: { fa: 'حمله', en: 'Attack' },
  defence: { fa: 'دفاع', en: 'Defence' },
  favourite: { fa: 'تیم قوی‌تر', en: 'The favourite' },
  home: { fa: 'میزبان', en: 'The home side' },
  underdog: { fa: 'تیم ضعیف‌تر', en: 'The underdog' },
  draw: { fa: 'مساوی', en: 'A draw' },
  form: { fa: 'فرم', en: 'Form' },
  table: { fa: 'جدول', en: 'The table' },
  coin: { fa: 'سکه', en: 'A coin' },
};

export const CREW_HABITS: Record<string, Words> = {
  predict: { fa: 'پیش‌بینی', en: 'Predicting' },
  talk: { fa: 'گفت‌وگو', en: 'Talking' },
  social: { fa: 'معاشرت', en: 'Social' },
  groups: { fa: 'گروه', en: 'Groups' },
  read: { fa: 'خواندن', en: 'Reading' },
};

/** Why a text was dropped by the check of its words (T-2456); in the journal with `words_` before it. */
const DROPPED: Record<string, Words> = {
  betting: { fa: 'حرف شرط‌بندی', en: 'betting words' },
  claims_a_life: {
    fa: 'ادعای آدم بودن یا دیدن بازی',
    en: 'it claimed to be human or to have watched',
  },
  beyond_our_facts: { fa: 'چیزی که در داده‌هایش نیست', en: 'something not in its facts' },
  figure_not_given: { fa: 'عددی که در داده‌هایش نیست', en: 'a figure not in its facts' },
  name_not_given: { fa: 'نامی که در داده‌هایش نیست', en: 'a name not in its facts' },
  insult: { fa: 'توهین', en: 'an insult' },
  harmful: { fa: 'حرف آسیب‌زا', en: 'harmful words' },
  asks_for_private: { fa: 'خواستن اطلاعات شخصی', en: 'it asked for something private' },
  link_or_address: { fa: 'پیوند یا نشانی', en: 'a link or an address' },
  repeats_itself: { fa: 'تکراری', en: 'it repeated itself' },
  speaks_as_a_tool: { fa: 'مثل ابزار حرف زده', en: 'it spoke like a tool' },
  too_long: { fa: 'خیلی بلند', en: 'too long' },
  empty: { fa: 'خالی', en: 'empty' },
  wrong_language: { fa: 'زبان اشتباه', en: 'the wrong language' },
};

/** Why an act was not done, or what it met. */
export const CREW_REASONS: Record<string, Words> = {
  rate_limited: { fa: 'بیش از حد پشت سر هم', en: 'Too many in a row' },
  enough_for_today: { fa: 'برای امروز بس است', en: 'Enough for today' },
  its_turn_is_over: { fa: 'نوبت دیگران است', en: 'It is the others’ turn' },
  too_soon: { fa: 'هنوز زود است', en: 'Too soon' },
  too_late: { fa: 'دیر شده بود', en: 'It was too late' },
  stopped: { fa: 'متوقف شده بود', en: 'It had been stopped' },
  cut_off: { fa: 'نیمه‌کاره ماند', en: 'It was cut off' },
  site_fault: { fa: 'سایت خطا داد', en: 'The site broke' },
  own_fault: { fa: 'خود ربات خطا کرد', en: 'The robot itself broke' },
  no_answer: { fa: 'سایت پاسخی نداد', en: 'The site gave no answer' },
  let_in: {
    fa: 'دری که باید بسته می‌بود باز بود',
    en: 'A door that should be shut was open',
  },
  no_model: { fa: 'مدل زبانی وصل نیست', en: 'There is no language model' },
  model_failed: { fa: 'مدل زبانی پاسخ نداد', en: 'The language model did not answer' },
  model_failing: { fa: 'مدل زبانی پاسخ نمی‌دهد', en: 'The language model is not answering' },
  no_calls_left: { fa: 'درخواست‌های امروز تمام شد', en: 'No calls are left today' },
  no_tokens_left: { fa: 'توکن‌های امروز تمام شد', en: 'No tokens are left today' },
  not_on_the_list: { fa: 'در فهرست گفت‌وگو نیست', en: 'Not on the contact list' },
  another_language: { fa: 'زبانش فرق داشت', en: 'Another language' },
  posting_paused: { fa: 'نوشتن در سایت متوقف است', en: 'Posting is paused' },
  robot_not_open: { fa: 'برای ربات باز نیست', en: 'Not open to robots' },
  no_match: { fa: 'بازی مناسبی نبود', en: 'There was no match for it' },
  no_story: { fa: 'خبری نبود', en: 'There was no story' },
  no_player: { fa: 'بازیکنی پیدا نشد', en: 'No player was found' },
  no_team: { fa: 'تیمی پیدا نشد', en: 'No team was found' },
  no_competition: { fa: 'رقابتی پیدا نشد', en: 'No competition was found' },
  nobody_to_write_to: { fa: 'کسی برای پیام نبود', en: 'Nobody to write to' },
  nobody_to_invite: { fa: 'کسی برای دعوت نبود', en: 'Nobody to invite' },
  nobody_to_ask: { fa: 'کسی برای درخواست نبود', en: 'Nobody to ask' },
  nobody_to_answer: { fa: 'کسی برای پاسخ نبود', en: 'Nobody to answer' },
  nothing_to_react_to: { fa: 'چیزی برای واکنش نبود', en: 'Nothing to react to' },
  nothing_to_open: { fa: 'رشته‌ای برای باز کردن نبود', en: 'No thread to open' },
  nothing_to_ask: { fa: 'چیزی برای پرسیدن نبود', en: 'Nothing to ask' },
  no_open_poll: { fa: 'نظرسنجی بازی نبود', en: 'No poll was open' },
  no_open_pick: { fa: 'پیش‌بینی بازی نداشت', en: 'It had no pick still open' },
  no_open_conversation: { fa: 'گفت‌وگوی بازی باز نبود', en: 'No match talk was open' },
  conversation_too_long: {
    fa: 'گفت‌وگو آن‌قدر بلند است که به آدم‌ها واگذار شد',
    en: 'The talk is so long that it was left to people',
  },
  no_request: { fa: 'درخواستی نبود', en: 'There was no request' },
  request_sent: { fa: 'درخواست پیش‌تر فرستاده شده', en: 'It had asked already' },
  request_received: {
    fa: 'درخواست از آن سو رسیده است',
    en: 'The other had asked already',
  },
  written_already: { fa: 'پیش‌تر نوشته است', en: 'It had written already' },
  predicted_already: { fa: 'پیش‌تر پیش‌بینی کرده است', en: 'It had predicted already' },
  keeps_its_pick: { fa: 'پیش‌بینی‌اش را نگه داشت', en: 'It kept its pick' },
  follows_them_all: { fa: 'همه را دنبال می‌کند', en: 'It follows them all' },
  no_group_to_join: { fa: 'گروهی برای پیوستن نبود', en: 'No group to join' },
  in_no_group: { fa: 'در گروهی نیست', en: 'It is in no group' },
  has_its_group: { fa: 'گروه خودش را دارد', en: 'It has its group' },
  enough_groups: { fa: 'گروه کافی ساخته‌اند', en: 'They have made enough groups' },
  enough_of_us: { fa: 'ربات کافی آن‌جاست', en: 'Enough robots are there' },
  no_such_act: { fa: 'این کار دیگر نیست', en: 'There is no such act any more' },
  ...Object.fromEntries(
    Object.entries(DROPPED).map(([key, { fa, en }]) => [
      `words_${key}`,
      { fa: `متنش رد شد: ${fa}`, en: `Its text was rejected: ${en}` },
    ]),
  ),
  // The writer's own two, before the check of the words.
  too_long: { fa: 'متنش رد شد: خیلی بلند', en: 'Its text was rejected: too long' },
  empty: { fa: 'متنش خالی بود', en: 'Its text was empty' },
};

export const CREW_STOPPED_WORDS: Record<
  NonNullable<ConsoleCrewResponse['words']['stopped']>,
  Words
> = {
  no_calls_left: { fa: 'درخواست‌های امروز تمام شد.', en: 'No calls are left today.' },
  no_tokens_left: { fa: 'توکن‌های امروز تمام شد.', en: 'No tokens are left today.' },
  model_failing: {
    fa: 'مدل زبانی پاسخ نمی‌دهد؛ بعداً دوباره امتحان می‌شود.',
    en: 'The language model is not answering; it is tried again later.',
  },
};

export const CREW_CHANGES: Record<ConsoleCrewMark['change'], Words> = {
  created: { fa: 'ساخته شد', en: 'Made' },
  started: { fa: 'روشن شد', en: 'Started' },
  stopped: { fa: 'متوقف شد', en: 'Stopped' },
  persona_changed: { fa: 'شخصیتش عوض شد', en: 'Its persona was changed' },
};

export const TROUBLE_KINDS: Record<ConsoleCrewTrouble['kind'], Words> = {
  failed: { fa: 'خطا', en: 'Fault' },
  refused: { fa: 'رد', en: 'Refusal' },
  not_seen: { fa: 'پیدا نشد', en: 'Not found' },
  slow: { fa: 'کندی', en: 'Slow' },
};

export function troubleWords(one: ConsoleCrewTrouble, act: string, t: ConsoleT): string {
  switch (one.kind) {
    case 'failed':
      return t(`«${act}» خطا داد`, `“${act}” failed`);
    case 'refused':
      return t(`سایت «${act}» را نپذیرفت`, `The site refused “${act}”`);
    case 'not_seen':
      return t(
        `«${act}» انجام شد، اما دوباره که نگاه کرد آن‌جا نبود`,
        `“${act}” was done, but a second look did not find it`,
      );
    case 'slow': {
      const seconds = t.n((one.took_ms ?? 0) / 1000, { maximumFractionDigits: 1 });
      return t(`«${act}» کند بود: تا ${seconds} ثانیه`, `“${act}” was slow: up to ${seconds} s`);
    }
  }
}

/** One tap in place of a sentence; stored in Persian (D-584), so `site-words.ts` lists them too. */
export const CREW_CHANGE_REASONS: readonly Words[] = [
  { fa: 'نوشته‌های نامناسب', en: 'Unsuitable words' },
  { fa: 'خطای سایت', en: 'A fault of the site' },
];

/** The hour's ceiling of changes (`console_site_change`): more in one go could not all be made. */
export const CREW_ADD_MAX = 20;

export const crewSection = (target: string): CrewSection => `crew-${target}`;

/** Stopping and starting one of them, or all. */
export function crewOffer(
  act: CrewSwitch,
  about: { target: string; name: string; seen: string },
  t: ConsoleT,
): SiteOffer {
  const { target, name, seen } = about;
  const all = target === CONSOLE_CREW_ALL;
  const shared = {
    key: all ? `${act}-${target}` : `crew-switch-${target}`,
    section: crewSection(target),
    about: name,
    target,
    act,
  } as const;
  return act === 'crew-stop'
    ? {
        ...shared,
        danger: true,
        button: all ? t('همه را متوقف کن…', 'Stop them all…') : t('متوقف کن…', 'Stop…'),
        confirm: t(
          all
            ? 'همه‌ی گروه متوقف شوند؟ از همین حالا کار تازه‌ای شروع نمی‌کنند و کار نیمه‌تمام تا یک دقیقه‌ی دیگر تمام می‌شود. آن‌چه نوشته‌اند روی سایت می‌ماند.'
            : `«${name}» متوقف شود؟ از همین حالا کار تازه‌ای شروع نمی‌کند و کار نیمه‌تمامش تا یک دقیقه‌ی دیگر تمام می‌شود. آن‌چه نوشته است روی سایت می‌ماند.`,
          `Stop ${all ? 'the whole crew' : name}? Nothing new is begun from now on, and what is under way ends within a minute. What ${all ? 'they' : 'it'} wrote stays on the site.`,
        ),
        submit: all ? t('همه را متوقف کن', 'Stop them all') : t('متوقف کن', 'Stop'),
        reasons: CREW_CHANGE_REASONS.map((reason) => t(reason)),
      }
    : {
        ...shared,
        seen,
        button: all ? t('همه را روشن کن…', 'Start them all…') : t('روشن کن…', 'Start…'),
        confirm: t(
          `${all ? 'همه‌ی ربات‌های متوقف گروه روشن شوند' : `«${name}» روشن شود`}؟ تا ده دقیقه‌ی دیگر برنامه‌ی امروز چیده می‌شود و هر کار در ساعت خودش انجام می‌شود. از همین حالا بازدیدکننده‌های سایت ${all ? 'آن‌ها' : 'آن'} را با برچسب ربات می‌بینند.`,
          `Start ${all ? 'all of the crew that are stopped' : name}? The day is planned within ten minutes, and each act is done at its own hour. From now on visitors of the site see ${all ? 'them' : 'it'}, labelled as ${all ? 'robots' : 'a robot'}.`,
        ),
        submit: all ? t('همه را روشن کن', 'Start them all') : t('روشن کن', 'Start'),
      };
}

/** Taking a member off the list of those the crew may speak with. */
export const contactOffer = (username: string, t: ConsoleT): SiteOffer => ({
  key: `crew-contact-${username}`,
  section: crewSection('contacts'),
  about: `@${username}`,
  target: username,
  act: 'crew-contact-remove',
  danger: true,
  button: t('از فهرست بردار…', 'Take off the list…'),
  confirm: t(
    `از این پس ربات‌ها به @${username} پیام نمی‌دهند و پاسخش را نمی‌دهند، و حرفش به مدل زبانی نمی‌رسد. آن‌چه پیش‌تر نوشته شده می‌ماند.`,
    `From now on the robots neither write to @${username} nor answer, and their words do not reach the language model. What was written before stays.`,
  ),
  submit: t('از فهرست بردار', 'Take off the list'),
});

/** After a start the first thing is a plan; the first act may be hours away. */
const CREW_PLANNED: Words = {
  fa: 'تا ده دقیقه‌ی دیگر برنامه‌ی امروز چیده می‌شود و هر کار در ساعت خودش انجام می‌شود؛ اولین کار شاید چند ساعت دیگر باشد.',
  en: 'The day is planned within ten minutes, and each act is done at its own hour; the first may be hours away.',
};

/** What is said once a switch was made; the acts still under way after a stop are named. */
export function crewDone(
  act: CrewSwitch,
  /** `underWay` null: they are stopped, and what is still under way could not be read. */
  made: { changed: number; underWay: number | null; all: boolean },
  t: ConsoleT,
): string {
  const { changed, underWay, all } = made;
  if (act === 'crew-start')
    return all
      ? t(
          `${t.n(changed)} ربات روشن شد. ${t(CREW_PLANNED)}`,
          `${plural(changed, 'robot')} started. ${t(CREW_PLANNED)}`,
        )
      : t(`روشن شد. ${t(CREW_PLANNED)}`, `Started. ${t(CREW_PLANNED)}`);
  const stopped = all
    ? t(`${t.n(changed)} ربات متوقف شد.`, `${plural(changed, 'robot')} stopped.`)
    : t('متوقف شد.', 'Stopped.');
  if (underWay === null)
    return t(
      `${stopped} این‌که کاری هنوز در راه است خوانده نشد؛ اگر باشد خودش تمام می‌شود.`,
      `${stopped} Whether anything is still under way could not be read; if so, it ends by itself.`,
    );
  return underWay === 0
    ? t(`${stopped} هیچ کاری در راه نیست.`, `${stopped} Nothing is under way.`)
    : t(
        `${stopped} ${t.n(underWay)} کار هنوز در راه است و خودش تمام می‌شود.`,
        `${stopped} ${plural(underWay, 'act')} still under way, ending by itself.`,
      );
}
