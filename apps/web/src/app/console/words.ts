import type { ConsoleCommandKind, ConsoleHeartbeat } from '@fmip/contracts';
import { CONSOLE_SYNC_TIME_ZONE, consolePcState } from '@fmip/contracts/console';
import { CONSOLE_T, type ConsoleT, type Words } from '@/lib/console-lang';
import { TAPPED_REASONS } from './site-words';

/**
 * The console's words for what reaches it in English (T-1725, D-352): the
 * API's error messages, the audit trail's actions and system reasons, the
 * computer's command outcomes and who decided. Each known English sentence
 * has its Persian; an unknown one falls back to a Persian sentence for its
 * kind, never to the English. A page read in English (T-2299, D-584) shows the
 * known ones as they were sent, which is plain English already, but for the few
 * that name a field or a code.
 */

const fa = (n: string) => CONSOLE_T.fa.n(Number(n));

/**
 * What a form says once its command is queued (T-1906, D-456). A time is
 * named only when one can be: the schedule's next sync while the computer is
 * syncing. With the computer silent or never seen, the command waits until
 * it is back and no time is promised (design spec, section 6); with a sync
 * overdue inside its grace, or the heartbeat unread, "the next sync" stands
 * without a time.
 */
export function queuedWords(heartbeat: ConsoleHeartbeat | null, now: Date, t: ConsoleT): string {
  const plain = t(
    'ثبت شد. رایانه در هم‌گام‌سازی بعدی آن را انجام می‌دهد.',
    'Saved. The computer does it at its next sync.',
  );
  if (heartbeat === null) return plain;
  const pc = consolePcState(heartbeat.loaded_at, now);
  if (pc.state === 'silent' || pc.state === 'never')
    return t(
      'ثبت شد. دستور در صف می‌ماند تا رایانه برگردد.',
      'Saved. The command waits in the queue until the computer is back.',
    );
  if (pc.dueSlot !== null) return plain;
  return t(
    `ثبت شد. رایانه در هم‌گام‌سازی بعدی (حدود ${t.clock(pc.nextSlot)}) آن را انجام می‌دهد.`,
    `Saved. The computer does it at its next sync (about ${t.clock(pc.nextSlot)}).`,
  );
}

/** A day, YYYY-MM-DD, as «۱۲ آذر»; the text as it is when it is not a day. */
function faDay(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(date.getTime())
    ? iso
    : CONSOLE_T.fa.date(date, {
        timeZone: CONSOLE_SYNC_TIME_ZONE,
        day: 'numeric',
        month: 'long',
      });
}

/** A finding's status and severity where a refusal names them (T-1908); `ui.tsx` has the page's own. */
const CLOSED_WORDS: Record<string, string> = {
  fixed: 'رفع شده',
  wontfix: 'رفع نمی‌شود',
  duplicate: 'تکراری',
  rejected: 'رد شده',
};
const SEVERE_WORDS: Record<string, string> = {
  critical: 'بحرانی',
  major: 'مهم',
  minor: 'جزئی',
  info: 'اطلاع',
};

/** The API's console messages (`agents-console.controller.ts`, `console-rules.ts`). */
const API_MESSAGES: [RegExp, (m: RegExpExecArray) => string][] = [
  // T-2277: another person's change came first.
  [
    /^This card was changed after you opened it\.$/,
    () =>
      'پس از باز کردن این کارت، کس دیگری آن را تغییر داده است. نوشته‌تان را بردارید، صفحه را تازه کنید و دوباره ذخیره کنید.',
  ],
  // T-1908: the refusals of a finding's triage (T-1907 made them; D-456 point 2).
  [
    /^Only the console's owner may triage a security finding\.$/,
    () =>
      'تصمیم درباره‌ی یافته‌ی امنیتی فقط با حساب مالک کنسول (نگهدارنده) است؛ این حساب نمی‌تواند آن را قبول یا رد کند یا به تعویق بیندازد.',
  ],
  [
    /^This finding already has a command waiting\.$/,
    () =>
      'برای این یافته یک دستور در انتظار رایانه است؛ تا انجام شود یا از آن انصراف دهید، دستور دیگری ثبت نمی‌شود.',
  ],
  [
    /^This finding is closed \(([\w-]+)\)\.$/,
    (m) =>
      `این یافته بسته است (${CLOSED_WORDS[m[1]!] ?? 'بسته'}) و از کنسول تصمیم تازه‌ای نمی‌گیرد.`,
  ],
  // T-2230: the refusals of a move between the two decision desks.
  [
    /^It is on that desk already\.$/,
    () => 'از پیش در همان صفحه است؛ شاید نفر دیگر زودتر آن را منتقل کرده.',
  ],
  [
    /^It is answered already; the answer waits for the computer\.$/,
    () => 'پاسخ این مورد ثبت شده و منتظر رایانه است؛ دیگر منتقل نمی‌شود.',
  ],
  [
    /^A security finding stays with the owner\.$/,
    () => 'یافته‌ی امنیتی منتقل نمی‌شود: تصمیمش فقط با مالک کنسول است.',
  ],
  [
    /^This finding no longer waits for a decision\.$/,
    () => 'این یافته دیگر منتظر تصمیم نیست؛ صفحه را تازه کنید.',
  ],
  [/^No such desk\.$/, () => 'چنین صفحه‌ی تصمیمی نیست.'],
  [
    /^That is the most moves between the desks an hour allows/,
    () => 'به سقف انتقال‌های یک ساعت رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  [/^No such finding\.$/, () => 'این یافته در آخرین هم‌گام‌سازی نیست؛ صفحه را تازه کنید.'],
  [
    /^Say why it is rejected, in (\d+) characters or more\.$/,
    (m) => `دلیل رد را بنویسید (دست‌کم ${fa(m[1]!)} نویسه).`,
  ],
  [/^Snooze until a day after today, YYYY-MM-DD\.$/, () => 'روز تعویق باید بعد از امروز باشد.'],
  [
    /^A (?:(critical|major|minor|info) )?finding is snoozed for (\d+) days at most: until (\S+) or sooner\.$/,
    (m) =>
      `${m[1] === undefined ? 'یافته' : `یافته‌ی ${SEVERE_WORDS[m[1]] ?? ''}`} حداکثر ${fa(m[2]!)} روز به تعویق می‌افتد: تا ${faDay(m[3]!)} یا زودتر.`,
  ],
  [/^No such command\.$/, () => 'این دستور دیگر در صف نیست؛ صفحه را تازه کنید.'],
  [
    /^The computer has already taken this command\.$/,
    () => 'رایانه این دستور را برداشته است؛ دیگر نمی‌شود از آن انصراف داد.',
  ],
  [/^Sign in to the console\.$/, () => 'وارد کنسول شوید.'],
  // The pre-launch checklist (T-1840, D-428).
  [/^An item needs its text\.$/, () => 'متن مورد را بنویسید.'],
  [
    /^An item's text is at most (\d+) characters\.$/,
    (m) => `متن مورد حداکثر ${fa(m[1]!)} نویسه است.`,
  ],
  [/^A note needs its text\.$/, () => 'متن یادداشت را بنویسید.'],
  [/^A note is at most (\d+) characters\.$/, (m) => `یادداشت حداکثر ${fa(m[1]!)} نویسه است.`],
  [/^Say why the item is removed\.$/, () => 'دلیل حذف را بنویسید.'],
  [/^A reason is at most (\d+) characters\.$/, (m) => `دلیل حداکثر ${fa(m[1]!)} نویسه است.`],
  [/^No such console account\.$/, () => 'این حساب در کنسول نیست یا غیرفعال شده است.'],
  [/^No such checklist item\.$/, () => 'این مورد دیگر در فهرست نیست؛ صفحه را تازه کنید.'],
  [/^No such (checklist )?section\.$/, () => 'این بخش در فهرست نیست.'],
  [
    /^That is the most checklist changes an hour allows/,
    () => 'به سقف تغییرهای یک ساعت فهرست رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  // The business model canvas (T-1856, D-441).
  [
    /^A card needs its text in Persian or English\.$/,
    () => 'متن کارت را دست‌کم به یکی از دو زبان بنویسید.',
  ],
  [
    /^A card's (Persian|English) (text|note) is at most (\d+) characters\.$/,
    (m) =>
      `${m[2] === 'text' ? 'متن' : 'یادداشت'} ${m[1] === 'Persian' ? 'فارسی' : 'انگلیسی'} کارت حداکثر ${fa(m[3]!)} نویسه است.`,
  ],
  [
    /^A card's source is at most (\d+) characters\.$/,
    (m) => `منبع کارت حداکثر ${fa(m[1]!)} نویسه است.`,
  ],
  [/^No such canvas card\.$/, () => 'این کارت دیگر روی بوم نیست؛ صفحه را تازه کنید.'],
  [/^That card is on the canvas, not in the bin\.$/, () => 'این کارت روی بوم است، نه در سطل.'],
  [
    /^That is the most canvas changes an hour allows/,
    () => 'به سقف تغییرهای یک ساعت بوم رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  [
    /^Wrong name or password/,
    () => 'نام کاربری یا رمز درست نیست، یا این نام پس از چند تلاش ناموفق مدتی قفل شده است.',
  ],
  [/^This invitation is used or has expired\.$/, () => 'این دعوت استفاده شده یا وقتش گذشته است.'],
  [/^This invitation link is not whole\.$/, () => 'لینک دعوت کامل نیست.'],
  [
    /^A name of 3 to 32 /,
    () => 'نام کاربری: ۳ تا ۳۲ نویسه از حرف کوچک انگلیسی، رقم، نقطه، خط تیره یا زیرخط.',
  ],
  [
    /^A password of (\d+) to (\d+) characters\.$/,
    (m) => `رمز باید ${fa(m[1]!)} تا ${fa(m[2]!)} نویسه باشد.`,
  ],
  [/^That name is taken/, () => 'این نام کاربری گرفته شده است؛ نام دیگری انتخاب کنید.'],
  [/^No such card\.$/, () => 'چنین کارتی نیست.'],
  [/^No such agent\.$/, () => 'چنین عاملی نیست.'],
  [/^No such open decision\.$/, () => 'چنین تصمیم بازی نیست.'],
  [/^before is a message id\.$/, () => 'نشانی پیام‌های قدیمی‌تر درست نیست.'],
  [
    /^That is the most messages/,
    () => 'به سقف پیام‌های یک ساعت به عامل‌ها رسیده‌اید؛ کمی بعد بفرستید.',
  ],
  [/^Say what to do\.$/, () => 'دستور را بگویید.'],
  [/^Not a command the console knows\.$/, () => 'کنسول این دستور را نمی‌شناسد.'],
  [/^Give a reason, up to (\d+) characters\.$/, (m) => `دلیل را بنویسید (تا ${fa(m[1]!)} نویسه).`],
  [/^Every value must be text\.$/, () => 'همه‌ی مقدارها باید متن باشند.'],
  // T-1880: the commands' limits, and the push service a browser may name.
  [
    /^A command carries up to (\d+) values of (\d+) characters\.$/,
    (m) => `هر دستور حداکثر ${fa(m[1]!)} مقدار دارد و هر مقدار تا ${fa(m[2]!)} نویسه است.`,
  ],
  [
    /^That is the most commands an hour allows/,
    () => 'به سقف دستورهای یک ساعت رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  [
    /^That is the most immediate runs an hour allows/,
    () => 'به سقف اجراهای فوری یک ساعت رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  [
    /^This agent already has a run waiting\.$/,
    () =>
      'برای این عامل یک اجرای فوری در صف است؛ تا رایانه آن را برندارد، اجرای دیگری ثبت نمی‌شود.',
  ],
  [
    /^That is the most test messages an hour allows/,
    () => 'به سقف پیام‌های آزمایشی یک ساعت رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  [
    /^endpoint is the https:\/\/ address of a browser's push service\.$/,
    () =>
      'نشانی اعلانی که این مرورگر داد از سرویس‌های اعلان شناخته‌شده نیست؛ یادآور روی این مرورگر روشن نشد.',
  ],
  [/^Choose an answer\.$/, () => 'یک گزینه را انتخاب کنید.'],
  [/^Not a model the agents run on\.$/, () => 'عامل‌ها با این مدل کار نمی‌کنند.'],
  [/^Not a schedule the daily run knows\.$/, () => 'اجرای روزانه این برنامه را نمی‌شناسد.'],
  [/^Write a message\.$/, () => 'پیامی بنویسید.'],
  [/^A message is at most (\d+) characters\.$/, (m) => `پیام حداکثر ${fa(m[1]!)} نویسه است.`],
  [/^Send the card\.$/, () => 'کارت را بفرستید.'],
  [/^A title, up to 200 characters\.$/, () => 'عنوان لازم است (تا ۲۰۰ نویسه).'],
  [/^The text is too long\.$/, () => 'متن خیلی بلند است.'],
  [/^Not a column of the board\.$/, () => 'این ستون در تابلو نیست.'],
  [/^A position is a whole number\.$/, () => 'جایگاه باید عدد صحیح باشد.'],
  [/^Up to ten labels of 40 characters\.$/, () => 'حداکثر ده برچسب، هرکدام تا ۴۰ نویسه.'],
  [/^An assignee is a name\.$/, () => 'مسئول باید یک نام باشد.'],
  [/^A due date is YYYY-MM-DD\.$/, () => 'موعد باید به شکل YYYY-MM-DD باشد.'],
  [/^A new card needs a title and a column\.$/, () => 'کارت تازه عنوان و ستون می‌خواهد.'],
  // Teammate requests (T-1728): `request-rules.ts` and the controller.
  [/^No such request\.$/, () => 'چنین درخواستی نیست.'],
  [/^Give the request a title\.$/, () => 'عنوان درخواست را بنویسید.'],
  [/^A title is at most (\d+) characters\.$/, (m) => `عنوان حداکثر ${fa(m[1]!)} نویسه است.`],
  [/^The details are text\.$/, () => 'جزئیات باید متن باشد.'],
  [/^The details are at most (\d+) characters\.$/, (m) => `جزئیات حداکثر ${fa(m[1]!)} نویسه است.`],
  [/^A priority is normal or high\.$/, () => 'اولویت باید عادی یا فوری باشد.'],
  [/^Say what to change\.$/, () => 'بگویید چه چیزی عوض شود.'],
  [/^The action is cancel or reopen\.$/, () => 'فقط لغو یا بازگشایی ممکن است.'],
  [/^execute is true or false\.$/, () => 'علامت اجرا درست فرستاده نشد.'],
  [
    /^Choose agree, disagree or another view\.$/,
    () => 'یکی از «موافقم»، «مخالفم» یا «نظر دیگر» را انتخاب کنید.',
  ],
  [/^The decision text is text\.$/, () => 'متن تصمیم باید متن باشد.'],
  [
    /^The decision text is at most (\d+) characters\.$/,
    (m) => `متن تصمیم حداکثر ${fa(m[1]!)} نویسه است.`,
  ],
  [/^Write your view when you choose another view\.$/, () => 'برای «نظر دیگر» نظرتان را بنویسید.'],
  [/^Not a status a request has\.$/, () => 'چنین وضعیتی برای درخواست نیست.'],
  [
    /^A closed request is reopened before it is edited\.$/,
    () => 'این درخواست بسته است؛ برای ویرایش اول آن را بازگشایی کنید.',
  ],
  [/^This request is closed already\.$/, () => 'این درخواست از قبل بسته است.'],
  [/^This request is open already\.$/, () => 'این درخواست از قبل باز است.'],
  [/^This request waits for a decision first\.$/, () => 'این درخواست اول منتظر تصمیم است.'],
  [
    /^A closed request is reopened before it is run\.$/,
    () => 'این درخواست بسته است؛ برای اجرا اول آن را بازگشایی کنید.',
  ],
  [/^This request has no open question\.$/, () => 'این درخواست پرسش بازی ندارد.'],
  [
    /^That is the most changes to the requests/,
    () => 'به سقف تغییرهای یک ساعت در درخواست‌ها رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  // Pictures on a request (T-1731): `request-images.ts`, the store, the routes.
  [/^No such picture\.$/, () => 'چنین تصویری نیست.'],
  [
    /^A request holds at most (\d+) pictures\.$/,
    (m) => `هر درخواست حداکثر ${fa(m[1]!)} تصویر دارد.`,
  ],
  [
    /^A closed request is reopened before its pictures change\.$/,
    () => 'این درخواست بسته است؛ برای تغییر تصویرها اول آن را بازگشایی کنید.',
  ],
  [/^The picture is empty\.$/, () => 'فایل تصویر خالی است.'],
  [/^A picture is at most (\d+) MB\.$/, (m) => `هر تصویر حداکثر ${fa(m[1]!)} مگابایت است.`],
  [
    /^HEIC pictures cannot be read here\./,
    () =>
      'تصویرهای آیفون با قالب اچ‌ئی‌آی‌سی اینجا خوانده نمی‌شوند؛ از آن اسکرین‌شات بگیرید یا جی‌پگ بفرستید.',
  ],
  [
    /^Only PNG, JPEG, WebP and GIF pictures/,
    () => 'فقط تصویرهای پی‌ان‌جی، جی‌پگ، وب‌پی و گیف پذیرفته می‌شود.',
  ],
  [
    /^Your other pictures are still being stored/,
    () => 'تصویرهای قبلی هنوز در حال ذخیره‌اند؛ این یکی را چند ثانیه‌ی دیگر دوباره بفرستید.',
  ],
  [/^The picture could not be read\.$/, () => 'این تصویر خوانده نشد؛ شاید فایل خراب است.'],
  [
    /^The picture has too many pixels\.$/,
    () => 'این تصویر بیش از اندازه بزرگ است؛ نسخهٔ کوچک‌تری بفرستید.',
  ],
  [/^A caption is text\.$/, () => 'توضیح تصویر باید متن باشد.'],
  [
    /^A caption is at most (\d+) characters\.$/,
    (m) => `توضیح تصویر حداکثر ${fa(m[1]!)} نویسه است.`,
  ],
  [/^Send the picture's own bytes/, () => 'فایل تصویر درست فرستاده نشد.'],
  [/^Send JSON\.$/, () => 'درخواست درست فرستاده نشد.'],
  [/^This upload is not from the console\.$/, () => 'این بارگذاری از صفحهٔ کنسول نیامده است.'],
  [
    /^That is the most pictures an hour allows/,
    () => 'به سقف تصویرهای یک ساعت رسیده‌اید؛ کمی بعد دوباره امتحان کنید.',
  ],
  // The social tab (T-1836): `social-console.controller.ts`.
  [/^No such post\.$/, () => 'چنین پستی نیست.'],
  [/^No such kind\.$/, () => 'چنین نوع پستی نیست.'],
  [/^This post is not waiting for approval\.$/, () => 'این پست دیگر منتظر تأیید نیست.'],
  [
    /^You edited this caption; the other console person approves it\.$/,
    () => 'کپشن این پست را شما ویرایش کرده‌اید؛ تأییدش با نفر دیگر کنسول است.',
  ],
  [
    /^A gate fails now: (.*)\.$/,
    (m) =>
      `این پست اکنون از شرط‌ها نمی‌گذرد: ${m[1]!
        .split(/,\s*/)
        .filter((g) => g !== '')
        .map((g) => SOCIAL_GATE_WORDS[g]?.fa ?? g)
        .join('، ')}.`,
  ],
  [/^Give a reason\.$/, () => 'دلیل را بنویسید.'],
  [/^A reason is at most (\d+) characters\.$/, (m) => `دلیل حداکثر ${fa(m[1]!)} نویسه است.`],
  [
    /^Only a post with no answer from the network is settled\.$/,
    () => 'فقط پستی که شبکه به آن پاسخی نداده تعیین وضعیت می‌شود.',
  ],
  [/^Choose published or refused\.$/, () => '«منتشر شد» یا «منتشر نشد» را انتخاب کنید.'],
  [/^Give the reference of the published post\.$/, () => 'شناسه‌ی پست منتشرشده را بنویسید.'],
  [/^That reference is too long\.$/, () => 'این شناسه خیلی بلند است.'],
  [/^It is already so\.$/, () => 'همین حالا هم همین‌طور است.'],
  [/^stop is true or false\.$/, () => 'فرمان توقف درست فرستاده نشد.'],
  // What is generated (T-2144, D-522).
  [/^(clips_on|cards_on) is true or false\.$/, () => 'کلید درست فرستاده نشد.'],
  [/^pairs_off lists only /, () => 'نوع یا شبکه‌ی ناشناخته‌ای فرستاده شد.'],
  [/^A choice is skip, add or null\.$/, () => 'انتخاب بازی درست فرستاده نشد.'],
  [/^No such match\.$/, () => 'این بازی پیدا نشد.'],
  // How many posts a day (T-2276, D-567).
  [/^A daily limit is 2, 3, 4 or 5\.$/, () => 'تعداد پست در روز باید از ۲ تا ۵ باشد.'],
  [/^limits names a number for a network\.$/, () => 'تعداد پست در روز درست فرستاده نشد.'],
  [
    /^Only the console owner changes a level\.$/,
    () => 'فقط مالک کنسول سطح خودکارسازی را عوض می‌کند.',
  ],
  [/^A level is approval or automatic\.$/, () => 'سطح باید «تأیید دستی» یا «خودکار» باشد.'],
  [
    /^A kind is raised only after 14 clean posts in a row\.$/,
    () => 'این نوع فقط پس از ۱۴ پست پاک پشت‌سرهم خودکار می‌شود.',
  ],
  [
    /^Publishing is stopped; resume it before raising a level\.$/,
    () => 'ارسال متوقف است؛ پیش از خودکار کردن، ارسال را از سر بگیرید.',
  ],
  [/^Give this change a reason of its own\.$/, () => 'برای این تغییر دلیل تازه‌ای بنویسید.'],
  [/^Write the caption\.$/, () => 'متن پست را بنویسید.'],
  [/^The caption is too long for its network\.$/, () => 'متن برای این شبکه بلند است.'],
  [
    /^Only the words may change/,
    () => 'فقط کلمه‌ها عوض می‌شوند؛ عدد، نام تیم، مدل، نتیجه‌ی بررسی و پیوند ثابت می‌مانند.',
  ],
  [
    /^A caption names no other prediction\.$/,
    () => 'متن پست پیش‌بینی دیگری جز مدل را نام نمی‌برد.',
  ],
  [/^The caption touches a sensitive topic\.$/, () => 'متن پست به موضوع حساسی می‌پردازد.'],
  [/^That is not a key/, () => 'این کلید درست نیست: بدون فاصله و حداکثر ۱۰۲۴ نویسه.'],
  [
    /^The server cannot seal a key/,
    () => 'سرور نمی‌تواند کلید را رمز کند (رمز نشست تنظیم نشده است).',
  ],
  [/^No key is set\.$/, () => 'کلیدی تنظیم نشده است.'],
  [
    /^Only the console owner sets or clears the publisher key\.$/,
    () => 'فقط مالک کنسول کلید Buffer را وارد یا پاک می‌کند.',
  ],
];

/** The social posts' gates (D-427 point 3), as an approval's refusal names them. */
export const SOCIAL_GATE_WORDS: Record<string, Words> = {
  fixture_status: { fa: 'وضعیت بازی', en: 'match status' },
  coverage: { fa: 'پوشش داده', en: 'data coverage' },
  freshness: { fa: 'تازگی داده', en: 'data freshness' },
  score_dispute: { fa: 'اختلاف در نتیجه', en: 'disputed result' },
  forecast_shown: { fa: 'پیش‌بینی نمایش‌داده‌شده عوض شده', en: 'the forecast shown has changed' },
  evaluation_stored: { fa: 'ارزیابی ذخیره‌شده', en: 'stored evaluation' },
  one_product: { fa: 'یک محصول در هر پست', en: 'one product per post' },
};

const hasLatin = (text: string) => /[A-Za-z]{2,}/.test(text);

/** The API's messages that name a field or a code, for a page in English; the others read well as sent. */
const PLAINER_MESSAGES: [RegExp, (m: RegExpExecArray) => string][] = [
  [
    /^A gate fails now: (.*)\.$/,
    (m) =>
      `This post does not pass its checks now: ${m[1]!
        .split(/,\s*/)
        .filter((g) => g !== '')
        .map((g) => SOCIAL_GATE_WORDS[g]?.en ?? g)
        .join(', ')}.`,
  ],
  [/^before is a message id\.$/, () => 'The address of the older messages is not right.'],
  [
    /^endpoint is the https:\/\/ address of a browser's push service\.$/,
    () =>
      'The notification address this browser gave is not of a known service; reminders were not switched on in this browser.',
  ],
  [/^execute is true or false\.$/, () => 'The run mark was not sent correctly.'],
  [/^stop is true or false\.$/, () => 'The stop command was not sent correctly.'],
  [/^(clips_on|cards_on) is true or false\.$/, () => 'The switch was not sent correctly.'],
  [/^pairs_off lists only /, () => 'An unknown kind or network was sent.'],
  [/^A choice is skip, add or null\.$/, () => 'The choice of match was not sent correctly.'],
  [
    /^limits names a number for a network\.$/,
    () => 'The number of posts a day was not sent correctly.',
  ],
  [/^Send the card\.$/, () => 'The card was not sent.'],
  [/^Send JSON\.$/, () => 'The request was not sent correctly.'],
  [/^Send the picture's own bytes/, () => 'The picture file was not sent correctly.'],
];

/** An API error for a form: its words, or the form's own when the message is unknown. */
export function apiErrorWords(message: string | undefined, fallback: string, t: ConsoleT): string {
  if (message === undefined || message === '') return fallback;
  if (t.lang === 'en')
    for (const [pattern, words] of PLAINER_MESSAGES) {
      const match = pattern.exec(message);
      if (match !== null) return words(match);
    }
  for (const [pattern, words] of API_MESSAGES) {
    const match = pattern.exec(message);
    if (match !== null) return t.lang === 'fa' ? words(match) : message;
  }
  return hasLatin(message) ? fallback : message;
}

export const COMMAND_WORDS: Record<ConsoleCommandKind, Words> = {
  'agent.pause': { fa: 'توقف', en: 'Pause' },
  'agent.resume': { fa: 'ادامه', en: 'Resume' },
  'agent.run': { fa: 'اجرای فوری', en: 'Run now' },
  'agent.model': { fa: 'تغییر مدل', en: 'Change model' },
  'agent.schedule': { fa: 'تغییر برنامه', en: 'Change schedule' },
  'decision.answer': { fa: 'پاسخ به تصمیم', en: 'Answer a decision' },
  // T-1907: a finding's triage; the buttons themselves are T-1908's.
  'finding.accept': { fa: 'قبول یافته', en: 'Accept a finding' },
  'finding.reject': { fa: 'رد یافته', en: 'Reject a finding' },
  'finding.snooze': { fa: 'به تعویق انداختن یافته', en: 'Snooze a finding' },
};

const SCHEDULES: Record<string, string> = {
  daily: 'روزانه',
  weekly: 'هفتگی',
  monthly: 'ماهانه',
  'on-demand': 'هر وقت خواسته شود',
};

/** The computer's outcome of a command; the publisher writes Persian since D-352, older rows are English. */
export function outcomeWords(outcome: string, t: ConsoleT): string {
  if (t.lang === 'en') return outcome;
  const legacy: [RegExp, (m: RegExpExecArray) => string][] = [
    [/^Paused/, () => 'متوقف شد: اجرای روزانه از آن می‌گذرد.'],
    [/^Resumed/, () => 'ادامه دارد: اجرای روزانه دوباره اجرایش می‌کند.'],
    [/^Runs on (\S+) from its next run\.$/, (m) => `از اجرای بعدی با ${m[1]} کار می‌کند.`],
    [/^Scheduled (\S+)\.$/, (m) => `برنامه: ${SCHEDULES[m[1]!] ?? m[1]}.`],
    [/^Waiting for the next sync/, () => 'منتظر هم‌گام‌سازی بعدی برای شروع.'],
    // T-1908: the computer's outcomes of a finding's triage (T-1907 writes them in English).
    [/^Rejected, with the reason\.$/, () => 'رد شد، با دلیلش.'],
    [
      /^Snoozed until (\S+); it is open again from that day\.$/,
      (m) => `تا ${faDay(m[1]!)} به تعویق افتاد؛ از آن روز دوباره باز است.`,
    ],
    [
      /^Planned; it already has the task (T-\d+)\.$/,
      (m) => `پذیرفته شد؛ ردیف کار ${m[1]} را از پیش دارد.`,
    ],
    [
      /^Planned already; its task row is being made\.$/,
      () => 'از پیش پذیرفته شده؛ ردیف کارش در حال ساخت است.',
    ],
    [
      /^Planned; its task is drafted privately/,
      () => 'پذیرفته شد؛ کارش به‌صورت خصوصی روی رایانه‌ی نگهدارنده پیش‌نویس شد.',
    ],
    [/^Planned; task (T-\d+)/, (m) => `پذیرفته شد؛ ردیف کار ${m[1]} ساخته شد.`],
    [
      /^Planned; no task was made/,
      () => 'پذیرفته شد، ولی ردیف کار ساخته نشد؛ رایانه دوباره تلاش می‌کند.',
    ],
    [/^Withdrawn on the console\.$/, () => 'با انصراف در کنسول از صف برداشته شد.'],
    [/^The computer could not write it/, () => 'رایانه نتوانست آن را روی یافته بنویسد.'],
    [/^No finding \S+ on the computer\.$/, () => 'این یافته روی رایانه پیدا نشد.'],
    [
      /^Only the console's owner may triage a security finding\.$/,
      () => 'رایانه آن را نپذیرفت: تصمیم یافته‌ی امنیتی فقط با مالک کنسول است.',
    ],
    [/^Answer recorded/, () => 'پاسخ برای اجرای روزانه ثبت شد.'],
    [/^No agent (\S+) on the computer\.$/, (m) => `عاملی به نام ${m[1]} روی رایانه نیست.`],
  ];
  for (const [pattern, words] of legacy) {
    const match = pattern.exec(outcome);
    if (match !== null) return words(match);
  }
  return outcome;
}

/** Who decided: the desk, either console person by name, or an agent; anything else as it is. */
export function deciderWords(by: string | null, t: ConsoleT): string {
  if (by === null || by === '') return '';
  if (/^the decision desk$/i.test(by)) return t('میز تصمیم', 'the decision desk');
  // The two people by name, as their desks are (T-2230); the snapshot has the account's display name.
  if (/^(maintainer\b|mostafa$)/i.test(by)) return t('مصطفی', 'Mostafa');
  if (/^(teammate\b|mohammad$|هم‌تیمی$)/i.test(by)) return t('محمد', 'Mohammad');
  if (/^agent\b/i.test(by)) return t('یک عامل', 'an agent');
  return by;
}

const AUDIT_ACTIONS: Record<string, Words> = {
  // T-1908: a triage command taken back before the computer took it.
  'command.finding_withdraw': { fa: 'انصراف از دستور یافته', en: 'Finding command withdrawn' },
  'console.sign_in': { fa: 'ورود', en: 'Signed in' },
  'console.sign_in_failed': { fa: 'ورود ناموفق', en: 'Failed sign-in' },
  'console.locked': { fa: 'قفل شدن نام', en: 'Name locked' },
  'console.invitation_accepted': {
    fa: 'باز کردن حساب با دعوت',
    en: 'Account opened by invitation',
  },
  'desk.moved': { fa: 'انتقال میان دو صفحه‌ی تصمیم', en: 'Moved between the two decision desks' },
  'board.card_created': { fa: 'کارت تازه', en: 'New card' },
  'board.card_changed': { fa: 'تغییر کارت', en: 'Card changed' },
  'board.card_archived': { fa: 'بایگانی کارت', en: 'Card archived' },
  'chat.message_posted': { fa: 'پیام به عامل', en: 'Message to an agent' },
  'request.created': { fa: 'درخواست تازه', en: 'New request' },
  'request.edited': { fa: 'ویرایش درخواست', en: 'Request edited' },
  'request.cancelled': { fa: 'لغو درخواست', en: 'Request cancelled' },
  'request.reopened': { fa: 'بازگشایی درخواست', en: 'Request reopened' },
  'request.execute_requested': { fa: 'علامت «اجرا شود»', en: 'Marked to run' },
  'request.execute_withdrawn': { fa: 'برداشتن علامت اجرا', en: 'Run mark withdrawn' },
  'request.asked': { fa: 'پرسش برای هم‌تیمی', en: 'Question for the teammate' },
  'request.decided': { fa: 'تصمیم روی درخواست', en: 'Decision on a request' },
  'request.result': { fa: 'نتیجه‌ی درخواست', en: 'Request result' },
  'request.image_added': { fa: 'افزودن تصویر به درخواست', en: 'Picture added to a request' },
  'request.image_removed': { fa: 'حذف تصویر درخواست', en: 'Picture removed from a request' },
  'request.image_captioned': { fa: 'توضیح تصویر درخواست', en: 'Picture caption changed' },
  'calendar.event_created': { fa: 'رویداد تازه در تقویم', en: 'New calendar event' },
  'calendar.event_changed': { fa: 'ویرایش رویداد تقویم', en: 'Calendar event edited' },
  'calendar.event_deleted': { fa: 'حذف رویداد تقویم', en: 'Calendar event deleted' },
  'calendar.subscription_added': { fa: 'اشتراک تازه', en: 'New subscription' },
  'calendar.subscription_changed': { fa: 'تغییر اشتراک', en: 'Subscription changed' },
  'calendar.reminders_on': { fa: 'روشن کردن یادآور در مرورگر', en: 'Reminders on in a browser' },
  'calendar.push_test': { fa: 'پیام آزمایشی یادآور', en: 'Test reminder' },
  'calendar.reminders_off': { fa: 'خاموش کردن یادآور در مرورگر', en: 'Reminders off in a browser' },
  'requests.alerts_on': {
    fa: 'روشن کردن اعلان درخواست‌های تازه',
    en: 'New-request notifications on',
  },
  'requests.alerts_off': {
    fa: 'خاموش کردن اعلان درخواست‌های تازه',
    en: 'New-request notifications off',
  },
  // T-2335: what people write down about the posts, under names of its own (D-602).
  'social_learning.mark': { fa: 'نظر درباره‌ی پست', en: 'Mark on a post' },
  'social_learning.unmark': { fa: 'برداشتن نظر', en: 'Mark taken back' },
  'social_learning.experiment_start': { fa: 'آزمایش تازه', en: 'New experiment' },
  'social_learning.experiment_end': { fa: 'پایان آزمایش', en: 'Experiment ended' },
  'social_learning.followers': { fa: 'تعداد دنبال‌کننده‌ها', en: 'Number of followers' },
  'social_learning.reading': { fa: 'کلید خواندن آمار', en: 'Switch of the counts' },
  'social_learning.readings_deleted': {
    fa: 'پاک کردن آمار پست‌ها',
    en: 'Posts’ counts deleted',
  },
  // The social posts (T-1836, D-427): a person's actions and the job's own.
  'social.approve': { fa: 'تأیید پست', en: 'Post approved' },
  'social.reject': { fa: 'رد پست', en: 'Post rejected' },
  'social.edit': { fa: 'ویرایش متن پست', en: 'Post text edited' },
  'social.settle': { fa: 'تعیین وضعیت پست بی‌پاسخ', en: 'Unanswered post settled' },
  'social.kill': { fa: 'کلید توقف ارسال', en: 'Publishing stop switch' },
  'social.level': { fa: 'تغییر سطح خودکارسازی', en: 'Automation level changed' },
  'social.generation': { fa: 'کلیدهای تولید', en: 'Generation switches' },
  'social.generation_match': { fa: 'انتخاب بازی برای تولید', en: 'Match chosen for generation' },
  'social.daily_limit': { fa: 'تعداد پست در روز', en: 'Posts per day' },
  'social.credential': { fa: 'کلید Buffer', en: 'Buffer key' },
  'social.claim': { fa: 'گرفتن نوبت انتشار', en: 'Publishing slot claimed' },
  'social.finish': { fa: 'پاسخ شبکه', en: 'Answer from the network' },
  'social.unanswered': {
    fa: 'پست بی‌پاسخ پس از یک ساعت خطا حساب شد',
    en: 'Post unanswered for an hour, counted as an error',
  },
  'social.recount': {
    fa: 'شمارش دوباره‌ی پست‌های پاک',
    en: 'Clean posts counted again',
  },
  'social.expire': { fa: 'منقضی شدن پست', en: 'Post expired' },
  'social.supersede': { fa: 'جایگزینی پست', en: 'Post replaced' },
  // The clips (T-1938, T-1942, D-454): the job's own steps, each audited.
  'social.video_queue': { fa: 'کلیپ در صف ساخت', en: 'Clip queued' },
  'social.video_start': { fa: 'شروع ساخت کلیپ', en: 'Clip started' },
  'social.video_rendered': { fa: 'کلیپ ساخته شد', en: 'Clip made' },
  'social.video_fail': {
    fa: 'ساخت کلیپ ناموفق؛ کارت به‌جای آن',
    en: 'Clip failed; the card goes instead',
  },
  'social.video_discard': { fa: 'کنار گذاشتن کلیپ', en: 'Clip discarded' },
  'social.video_file_delete': { fa: 'پاک شدن فایل کلیپ', en: 'Clip file deleted' },
  'social.video_file_restore': { fa: 'ساخت دوباره‌ی فایل کلیپ', en: 'Clip file made again' },
  'social.withdraw': { fa: 'پس گرفتن تأیید', en: 'Approval withdrawn' },
  'social.sensitive': { fa: 'علامت موضوع حساس', en: 'Marked as sensitive' },
  'console.owner_set': { fa: 'تعیین مالک کنسول', en: 'Console owner set' },
  // The site's settings (T-2304, D-590).
  'site.switch_paused': {
    fa: 'توقف گفت‌وگو یا بحث سایت',
    en: 'Site chat or discussion paused',
  },
  'site.switch_resumed': {
    fa: 'باز کردن گفت‌وگو یا بحث سایت',
    en: 'Site chat or discussion opened',
  },
  // The site's robots (T-2363, D-615).
  'robots.stopped': { fa: 'توقف ربات‌های سایت', en: 'Site robots stopped' },
  'robots.started': { fa: 'روشن کردن ربات‌های سایت', en: 'Site robots started' },
  'robots.hidden': { fa: 'پنهان کردن ربات‌های سایت', en: 'Site robots hidden' },
  // The robot crew (T-2464, D-658).
  'crew.stopped': { fa: 'توقف گروه ربات‌ها', en: 'Robot crew stopped' },
  'crew.started': { fa: 'روشن کردن گروه ربات‌ها', en: 'Robot crew started' },
  'crew.contact_added': {
    fa: 'افزودن به فهرست گفت‌وگوی ربات‌ها',
    en: 'Added to the crew’s contacts',
  },
  'crew.contact_removed': {
    fa: 'برداشتن از فهرست گفت‌وگوی ربات‌ها',
    en: 'Taken off the crew’s contacts',
  },
  'crew.removal_started': { fa: 'برچیدن کارهای ربات‌ها', en: 'Removal of the crew’s acts' },
  'crew.removal_given_up': {
    fa: 'رها کردن برچیدن کارهای ربات‌ها',
    en: 'Removal of the crew’s acts given up',
  },
  'site.signups_closed': { fa: 'بستن ثبت‌نام سایت', en: 'Site sign-ups closed' },
  'site.signups_opened': { fa: 'باز کردن ثبت‌نام سایت', en: 'Site sign-ups opened' },
  'site.story_hidden': { fa: 'پنهان کردن خبر سایت', en: 'Site story hidden' },
  'site.story_shown': { fa: 'نشان دادن دوباره‌ی خبر سایت', en: 'Site story shown again' },
  'site.match_featured': { fa: 'بازی ویژه‌ی صفحه‌ی اول', en: 'Home page match featured' },
  'site.feature_ended': { fa: 'برداشتن بازی ویژه', en: 'Featured match taken off' },
  'site.language_held': { fa: 'کنار گذاشتن زبان سایت', en: 'Site language set aside' },
  'site.language_released': {
    fa: 'عرضه‌ی دوباره‌ی زبان سایت',
    en: 'Site language offered again',
  },
  'site.order_saved': { fa: 'ترتیب رقابت‌های سایت', en: 'Site competition order' },
  // T-1880: the account commands of the server's command line.
  'console.invitation_created': { fa: 'ساخت دعوت‌نامه', en: 'Invitation made' },
  'console.user_disabled': { fa: 'غیرفعال کردن حساب', en: 'Account disabled' },
  'console.user_enabled': { fa: 'فعال کردن دوباره‌ی حساب', en: 'Account enabled again' },
  'console.sessions_ended': { fa: 'پایان دادن به نشست‌های حساب', en: 'Account sessions ended' },
  // T-2502 (D-662): the practice page of the forecast model.
  'practice.run': { fa: 'اجرای تمرین مدل', en: 'Practice run' },
  'practice.setting_frozen': {
    fa: 'قفل کردن یک تنظیم تمرین برای بازی‌های آینده',
    en: 'Practice setting frozen for matches to come',
  },
  'practice.setting_stopped': {
    fa: 'متوقف کردن یک تنظیم قفل‌شده‌ی تمرین',
    en: 'Frozen practice setting stopped',
  },
  'practice.verdict_made': {
    fa: 'داوری یک تنظیم قفل‌شده‌ی تمرین',
    en: 'Frozen practice setting judged',
  },
  // T-2378: the page of competitors.
  'competitor.added': { fa: 'رقیب تازه', en: 'New competitor' },
  'competitor.changed': { fa: 'تغییر رقیب', en: 'Competitor changed' },
  'competitor.page_added': { fa: 'صفحه‌ی تازه‌ی رقیب', en: 'New competitor page' },
  'competitor.page_changed': { fa: 'تغییر صفحه‌ی رقیب', en: 'Competitor page changed' },
  'competitor.picture_added': { fa: 'عکس تازه از رقیب', en: 'New competitor picture' },
  'competitor.picture_asked': { fa: 'خواستن عکس تازه از رقیب', en: 'Competitor picture asked for' },
  'competitor.picture_removed': { fa: 'برداشتن عکس رقیب', en: 'Competitor picture taken away' },
  'competitor.pictures_expired': {
    fa: 'پایان نگهداری عکس‌های رقیب',
    en: 'Competitor pictures expired',
  },
  'competitor.note_added': {
    fa: 'یادداشت تازه روی عکس رقیب',
    en: 'Remark on a competitor picture',
  },
  'competitor.note_changed': { fa: 'تغییر یادداشت عکس رقیب', en: 'Competitor remark changed' },
  'competitor.note_removed': { fa: 'پاک کردن یادداشت عکس رقیب', en: 'Competitor remark deleted' },
  'competitor.compared': { fa: 'ذخیره‌ی مقایسه‌ی رقیب‌ها', en: 'Comparison saved' },
  'competitor.comparison_changed': { fa: 'تغییر مقایسه‌ی رقیب‌ها', en: 'Comparison changed' },
  'competitor.comparison_removed': { fa: 'پاک کردن مقایسه‌ی رقیب‌ها', en: 'Comparison deleted' },
  // The site's members (T-2288).
  'member.email_lookup': {
    fa: 'جست‌وجوی عضو سایت با ایمیل',
    en: 'Site member looked up by e-mail',
  },
  'member.status': {
    fa: 'تعلیق یا فعال کردن حساب عضو سایت',
    en: 'Site member suspended or reopened',
  },
  'member.sessions_ended': {
    fa: 'پایان دادن به ورودهای عضو سایت',
    en: 'Site member signed out everywhere',
  },
  'member.verification_resent': {
    fa: 'فرستادن دوباره‌ی ایمیل تأیید عضو',
    en: 'Member’s verification e-mail sent again',
  },
  'member.address_shown': { fa: 'دیدن ایمیل کامل عضو سایت', en: 'Site member’s full e-mail shown' },
  // T-2289: the site account behind a console account, and the password asked again.
  'console.member_linked': {
    fa: 'وصل کردن حساب مدیر سایت',
    en: 'Site administrator account linked',
  },
  'console.member_unlinked': {
    fa: 'جدا کردن حساب مدیر سایت',
    en: 'Site administrator account unlinked',
  },
  'console.password_refused': {
    fa: 'رمز نادرست، وقتی کنسول دوباره آن را پرسید',
    en: 'Wrong password when the console asked for it again',
  },
  // T-1994 (D-475): a section the agents' team added to its own review.
  'checklist.section_created': {
    fa: 'بخش تازه در فهرست راه‌اندازی',
    en: 'New launch checklist section',
  },
  'checklist.item_created': {
    fa: 'مورد تازه در فهرست راه‌اندازی',
    en: 'New launch checklist item',
  },
  'checklist.item_changed': {
    fa: 'تغییر مورد فهرست راه‌اندازی',
    en: 'Launch checklist item changed',
  },
  'checklist.item_moved': {
    fa: 'جابه‌جایی مورد فهرست راه‌اندازی',
    en: 'Launch checklist item moved',
  },
  'checklist.item_removed': {
    fa: 'حذف مورد از فهرست راه‌اندازی',
    en: 'Launch checklist item removed',
  },
  'checklist.note_added': {
    fa: 'یادداشت روی مورد فهرست راه‌اندازی',
    en: 'Note on a launch checklist item',
  },
  'canvas.card_created': { fa: 'کارت تازه در بوم کسب‌وکار', en: 'New business canvas card' },
  'canvas.card_changed': { fa: 'تغییر کارت بوم کسب‌وکار', en: 'Business canvas card changed' },
  'canvas.card_moved': { fa: 'جابه‌جایی کارت بوم کسب‌وکار', en: 'Business canvas card moved' },
  'canvas.card_removed': { fa: 'حذف کارت از بوم کسب‌وکار', en: 'Business canvas card removed' },
  'canvas.card_restored': {
    fa: 'بازگرداندن کارت به بوم کسب‌وکار',
    en: 'Business canvas card restored',
  },
};

/** An audit row's action in words (`command.agent_pause` from `COMMAND_WORDS`); an unknown one keeps its id. */
export function auditActionWords(action: string, t: ConsoleT): { words: string; known: boolean } {
  const command = /^command\.(.+)$/.exec(action)?.[1]?.replace('_', '.');
  const words =
    AUDIT_ACTIONS[action] ??
    (command !== undefined ? COMMAND_WORDS[command as ConsoleCommandKind] : undefined);
  return words === undefined ? { words: action, known: false } : { words: t(words), known: true };
}

/** A checklist change's fields (T-1840), as `changed status, assigned` names them. */
const CHANGE_WORDS: Record<string, string> = {
  retitled: 'متن',
  sectioned: 'بخش',
  status: 'وضعیت',
  assigned: 'مسئول',
};

/** A canvas card's fields (T-1856), as `changed tag, text_en` names them. */
const CANVAS_FIELD_WORDS: Record<string, string> = {
  block: 'بخش',
  tag: 'برچسب',
  text_fa: 'متن فارسی',
  text_en: 'متن انگلیسی',
  note_fa: 'یادداشت فارسی',
  note_en: 'یادداشت انگلیسی',
  source: 'منبع',
};

/** Why a post is rejected: the design's chips; the person's note follows. */
export const REJECT_REASONS = [
  { fa: 'داده‌ی نادرست', en: 'Wrong data' },
  { fa: 'متن یا لحن', en: 'Text or tone' },
  { fa: 'بازی مهم نیست', en: 'Not an important match' },
  { fa: 'تکراری', en: 'Duplicate' },
  { fa: 'دیگر', en: 'Other' },
];

/** What the findings page writes as the reason of an acceptance or a snooze. */
export const TRIAGE_REASONS = {
  accept: { fa: 'قبول از صفحه‌ی یافته‌ها', en: 'Accepted from the findings page' },
  snooze: { fa: 'تعویق از صفحه‌ی یافته‌ها', en: 'Snoozed from the findings page' },
} satisfies Record<string, Words>;

/**
 * The reasons the API writes itself; a person's own reason is shown as written.
 * A reason the console wrote for a person is stored in Persian whichever
 * language they read, so one choice is one reason in the audit; the English
 * console words it again here.
 */
export function auditReasonWords(reason: string, t: ConsoleT): string {
  if (t.lang === 'en') {
    const stored = [...REJECT_REASONS, ...Object.values(TRIAGE_REASONS), ...TAPPED_REASONS].find(
      ({ fa }) => reason === fa || reason.startsWith(`${fa}: `),
    );
    if (stored !== undefined) return stored.en + reason.slice(stored.fa.length);
    return reason.replace(/^locked until \S+(?=;|$)/, 'locked for a while after failed tries');
  }
  const system: [RegExp, (m: RegExpExecArray) => string][] = [
    [/^signed in$/, () => 'وارد شد'],
    [/^post marked on the analytics page$/, () => 'در صفحه‌ی بازخورد پست‌ها'],
    [/^mark taken back$/, () => 'نظر برداشته شد'],
    [/^the matches it waited for are played$/, () => 'بازی‌هایی که منتظرشان بود انجام شد'],
    [/^experiment written down before it starts$/, () => 'پیش از شروع نوشته شد'],
    [/^experiment ended with its conclusion$/, () => 'با نتیجه پایان یافت'],
    [/^read off the network's page$/, () => 'از صفحه‌ی خودمان در شبکه خوانده شد'],
    [/^looked up by a whole address$/, () => 'با ایمیل کامل'],
    [/^withdrawn on the console$/, () => 'انصراف در کنسول'],
    [/^wrong name or password$/, () => 'نام یا رمز نادرست'],
    [/^wrong password before an action on a member$/, () => 'پیش از کار روی یک عضو'],
    [/^wrong password before opening sign-ups$/, () => 'پیش از باز کردن ثبت‌نام'],
    [
      /^locked until \S+; \d+ session\(s\) ended$/,
      () => 'قفل پس از چند رمز نادرست؛ ورودهای باز همین نام بسته شد',
    ],
    [/^locked until (.+)$/, () => 'قفل تا مدتی پس از چند تلاش ناموفق'],
    [/^account opened for (.+)$/, (m) => `حساب برای ${m[1]} باز شد`],
    [/^invitation made for (.+)$/, (m) => `دعوت‌نامه برای ${m[1]} ساخته شد`],
    [/^card added$/, () => 'کارت اضافه شد'],
    [/^moved from (\S+), filed for (.+)$/, (m) => `آورده‌شده از ${m[1]} به نام ${m[2]}`],
    [/^moved from (.+)$/, (m) => `آورده‌شده از ${m[1]}`],
    [/^card changed$/, () => 'کارت تغییر کرد'],
    [/^card archived$/, () => 'کارت بایگانی شد'],
    [/^message to the agent$/, () => 'پیام به عامل'],
    [/^request added$/, () => 'درخواست ثبت شد'],
    [/^request edited$/, () => 'درخواست ویرایش شد'],
    [/^request cancelled$/, () => 'درخواست لغو شد'],
    [/^request reopened$/, () => 'درخواست بازگشایی شد'],
    [/^marked to run now$/, () => 'برای اجرا علامت خورد'],
    [/^run mark withdrawn$/, () => 'علامت اجرا برداشته شد'],
    [/^question put on the maintainer's word$/, () => 'پرسش به گفتهٔ نگهدارنده گذاشته شد'],
    [/^decision recorded$/, () => 'تصمیم ثبت شد'],
    [/^result written$/, () => 'نتیجه نوشته شد'],
    [/^picture added$/, () => 'تصویر اضافه شد'],
    [/^picture removed$/, () => 'تصویر حذف شد'],
    [/^picture caption changed$/, () => 'توضیح تصویر تغییر کرد'],
    [/^event added$/, () => 'رویداد اضافه شد'],
    [/^event edited$/, () => 'رویداد ویرایش شد'],
    [/^event deleted$/, () => 'رویداد حذف شد'],
    [/^import-calendar, filed for (.+)$/, (m) => `بارگذاری فهرست اشتراک‌ها به نام ${m[1]}`],
    [/^reminders switched on in a browser$/, () => 'یادآور در یک مرورگر روشن شد'],
    [/^test message asked$/, () => 'پیام آزمایشی خواسته شد'],
    [/^reminders switched off in a browser$/, () => 'یادآور در یک مرورگر خاموش شد'],
    [/^new-request notifications switched on$/, () => 'اعلان درخواست‌های تازه روشن شد'],
    [/^new-request notifications switched off$/, () => 'اعلان درخواست‌های تازه خاموش شد'],
    // The social posts (T-1836): the reasons the store and the job write.
    [/^approved by a person, its gates passing$/, () => 'با تأیید یک نفر، شرط‌ها برقرار'],
    [/^the publisher key was entered$/, () => 'کلید وارد شد'],
    [/^became sensitive after approval$/, () => 'پس از تأیید حساس شد'],
    [/^its validity ended$/, () => 'زمان اعتبارش گذشت'],
    [/^publishing was stopped$/, () => 'ارسال متوقف شد'],
    [/^edited: (.+)$/, (m) => `ویرایش شد: ${m[1]}`],
    [/^\w+ is automatic: a clean template post$/, () => 'این نوع خودکار است؛ پست قالبی پاک'],
    [/^claimed slot (\d) of ([\d-]+)$/, (m) => `نوبت ${fa(m[1]!)} از روز ${m[2]}`],
    [/^item added$/, () => 'مورد اضافه شد'],
    [
      // Only the API's own list of fields; a person's own reason is shown as written.
      /^changed ((?:retitled|sectioned|status|assigned)(?:, (?:retitled|sectioned|status|assigned))*)$/,
      (m) =>
        `تغییر ${m[1]!
          .split(', ')
          .map((k) => CHANGE_WORDS[k] ?? k)
          .join('، ')}`,
    ],
    [/^moved up$/, () => 'یک جا بالاتر رفت'],
    [/^moved down$/, () => 'یک جا پایین‌تر رفت'],
    [/^note added$/, () => 'یادداشت اضافه شد'],
    [/^card added$/, () => 'کارت اضافه شد'],
    [/^card removed$/, () => 'کارت به سطل رفت'],
    [/^card restored$/, () => 'کارت از سطل برگشت'],
    [
      // Only the API's own list of fields; a person's own reason is shown as written.
      /^changed ((?:block|tag|text_fa|text_en|note_fa|note_en|source)(?:, (?:block|tag|text_fa|text_en|note_fa|note_en|source))*)$/,
      (m) =>
        `تغییر ${m[1]!
          .split(', ')
          .map((k) => CANVAS_FIELD_WORDS[k] ?? k)
          .join('، ')}`,
    ],
  ];
  for (const [pattern, words] of system) {
    const match = pattern.exec(reason);
    if (match !== null) return words(match);
  }
  return reason;
}
