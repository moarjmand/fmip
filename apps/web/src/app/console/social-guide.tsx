import type { ReactNode } from 'react';
import { useT } from '#console-t';

/**
 * The «شبکه‌های اجتماعی» tab's own guide (T-2138): what every part of the page
 * does, the one-time set-up, the slots and validity, the gates, the two-person
 * rule, automation and what to do when something goes wrong, for the two
 * console people. Folded by default so the queue stays first; static text that
 * restates the rules of D-427 and its amendments, nothing read from the view.
 */

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <details className="border-t border-default py-1 first:border-t-0">
    <summary className="flex min-h-touch cursor-pointer items-center font-bold">{title}</summary>
    <div className="flex flex-col gap-2 pb-3 text-sm leading-7">{children}</div>
  </details>
);

const List = ({ children, ordered = false }: { children: ReactNode; ordered?: boolean }) =>
  ordered ? (
    <ol className="flex list-decimal flex-col gap-1 ps-5 [&:lang(fa)]:[list-style-type:persian]">
      {children}
    </ol>
  ) : (
    <ul className="flex list-disc flex-col gap-1 ps-5">{children}</ul>
  );

const En = ({ children }: { children: ReactNode }) => (
  <bdi dir="ltr" lang="en">
    {children}
  </bdi>
);

/** The five slots, London and Tehran (Tehran keeps +03:30 all year; London moves in late March and late October). */
export const GUIDE_SLOTS: readonly [string, string, string][] = [
  ['08:30', '12:00', '11:00'],
  ['12:00', '15:30', '14:30'],
  ['16:30', '20:00', '19:00'],
  ['19:00', '22:30', '21:30'],
  ['21:45', '01:15', '00:15'],
];

export function SocialGuide() {
  const t = useT();
  return (
    <section
      className="rounded-card border border-default bg-surface p-4 md:p-5"
      aria-labelledby="social-guide"
    >
      <details>
        <summary className="flex min-h-touch cursor-pointer flex-wrap items-center gap-2">
          <h2 id="social-guide" className="text-base font-bold">
            {t('راهنمای کامل این صفحه', 'Full guide to this page')}
          </h2>
          <span className="text-xs text-muted">
            {t('(برای باز و بسته کردن بزنید)', '(tap to open and close)')}
          </span>
        </summary>

        <div className="mt-2 flex flex-col">
          <Section title={t('۱. این صفحه چه می‌کند؟', '1. What does this page do?')}>
            <p>
              {t('سایت از داده‌ی خودش پست انگلیسی برای', 'The site makes English posts for')}{' '}
              <En>X</En> {t('و', 'and')} <En>Instagram</En>{' '}
              {t(
                'می‌سازد. هر پست یک کارت تصویری و یک متن دارد. پست‌ها از راه',
                'from its own data. Each post has a card image and a text. Posts are published through',
              )}{' '}
              <En>Buffer</En>{' '}
              {t(
                'منتشر می‌شوند و این صفحه جایی است که آن‌ها را می‌بینید، تأیید یا رد می‌کنید و همه‌چیز را کنترل می‌کنید.',
                'and this page is where you see them, approve or reject them, and control everything.',
              )}
            </p>
            <p>{t('مسیر هر پست:', 'The path of each post:')}</p>
            <List ordered>
              <li>
                {t(
                  'کار زمان‌بندی‌شده‌ی سرور هر پنج دقیقه بازی‌ها را نگاه می‌کند و برای بازی‌های واجد شرایط پیش‌نویس می‌سازد (متن و کارت از داده‌ی همان لحظه ساخته و منجمد می‌شوند).',
                  'The server’s scheduled job looks at the matches every five minutes and makes drafts for the eligible ones (the text and card are built from the data of that moment and frozen).',
                )}
              </li>
              <li>
                {t(
                  'پیش‌نویس در «صف تأیید» همین صفحه منتظر می‌ماند.',
                  'The draft waits in the “Approval queue” on this page.',
                )}
              </li>
              <li>
                {t(
                  'یکی از دو حساب کنسول آن را تأیید یا رد می‌کند (یا متنش را ویرایش می‌کند).',
                  'One of the two console accounts approves or rejects it (or edits its text).',
                )}
              </li>
              <li>
                {t('پست تأییدشده در اولین نوبت آزاد به', 'An approved post is sent to')}{' '}
                <En>Buffer</En> {t('فرستاده می‌شود و', 'at the first free slot, and')}{' '}
                <En>Buffer</En>{' '}
                {t(
                  'همان لحظه آن را در شبکه منتشر می‌کند.',
                  'publishes it on the network right away.',
                )}
              </li>
              <li>
                {t(
                  'نتیجه در «تاریخچه‌ی انتشار» و هر کار شما در «کارنامه» ثبت می‌شود.',
                  'The result is recorded in “Publishing history”, and each of your actions in the “Log”.',
                )}
              </li>
            </List>
            <p className="text-muted">
              {t(
                'فعلاً فقط انگلیسی (تصمیم D-521). کانال تلگرام فارسی کار جدای خودش را دارد و از این صفحه رد نمی‌شود.',
                'English only for now (decision D-521). The Persian Telegram channel has its own separate task and does not go through this page.',
              )}
            </p>
          </Section>

          <Section title={t('۲. راه‌اندازی یک‌باره (انجام شده است)', '2. One-time setup (done)')}>
            <List ordered>
              <li>
                {t('در', 'In')} <En>Buffer</En> {t('دو کانال', 'the two channels')} <En>X</En>{' '}
                {t('و', 'and')} <En>Instagram</En>{' '}
                {t(
                  'وصل باشند. اینستاگرام باید حساب حرفه‌ای (',
                  'must be connected. Instagram must be a professional account (',
                )}
                <En>Business</En> {t('یا', 'or')} <En>Creator</En>
                {t(') باشد.', ').')}
              </li>
              <li>
                {t('کلید', 'The')} <En>API</En> {t('از', 'key is taken from')}{' '}
                <En>publish.buffer.com/settings/api</En>{' '}
                {t(
                  'گرفته و در کارت «کلید Buffer» در زبانه‌ی «تنظیمات» ذخیره شود. کلید رمزشده نگه داشته می‌شود و هیچ‌جا نمایش داده نمی‌شود.',
                  'and saved in the “Buffer key” card on the “Settings” tab. The key is kept encrypted and is never shown anywhere.',
                )}
              </li>
              <li>
                {t(
                  'با «از سرگیری ارسال» و نوشتن یک دلیل، ارسال روشن شود. تا کسی پستی را تأیید نکند، چیزی منتشر نمی‌شود.',
                  'Turn sending on with “Resume sending” and a written reason. Nothing is published until someone approves a post.',
                )}
              </li>
              <li>
                {t('در بیوی حساب', 'In the bio of the')} <En>X</En>{' '}
                {t(
                  'یک خط بنویسید که این حساب پست‌های داده‌محور Stadiomind را منتشر می‌کند و چه کسی آن را اداره می‌کند.',
                  'account, write a line saying that this account publishes Stadiomind’s data-driven posts and who runs it.',
                )}
              </li>
            </List>
            <p className="text-muted">
              {t('درباره‌ی برچسب «', 'About the “')}
              <En>Automated</En>
              {t('» در', '” label on')} <En>X</En>
              {t(': قانون', ': the rules of')} <En>X</En>{' '}
              {t(
                'این برچسب را برای حساب‌هایی می‌خواهد که خودشان با',
                'ask for this label on accounts that post by themselves through the',
              )}{' '}
              <En>API</En>{' '}
              {t(
                'ایکس، بدون انسان، پست می‌فرستند (ربات). گزینه‌ی آن در تنظیمات همه‌ی حساب‌ها دیده نمی‌شود. تا وقتی هر پست را یکی از شما تأیید می‌کند لازم نیست. پیش از اینکه نوعی از پست‌ها را «خودکار» کنید، قانون فعلی',
                'API of X, with no human (bots). Not every account shows the option in its settings. While one of you approves each post, it is not needed. Before you make a type of post “Automatic”, read the current rules of',
              )}{' '}
              <En>X</En> {t('را دوباره بخوانید.', 'again.')}
            </p>
          </Section>

          <Section title={t('۳. بخش‌های صفحه', '3. Parts of the page')}>
            <List>
              <li>
                {t(
                  <>
                    <b>نوار قرمز بالای صفحه:</b> فقط وقتی دیده می‌شود که ارسال متوقف است، یا{' '}
                  </>,
                  <>
                    <b>Red bar at the top of the page:</b> shown only when sending is stopped,
                    or{' '}
                  </>,
                )}
                <En>Buffer</En>{' '}
                {t(
                  'کلید را نپذیرفته، یا کلید خوانده نمی‌شود، یا کانال یکی از شبکه‌ها در آن آماده نیست. در سه حالت اول هیچ پستی منتشر نمی‌شود؛ در حالت آخر فقط همان شبکه از کار می‌ماند و نوار می‌گوید چه باید کرد.',
                  'has not accepted the key, or the key cannot be read, or a network’s channel there is not ready. In the first three cases no post is published; in the last only that network stops, and the bar says what to do.',
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>نوار خلاصه (در همه‌ی زبانه‌ها):</b> «ارسال خودکار: فعال / متوقف»، کلید قطع
                    اضطراری؛ هر دو حساب کنسول می‌توانند آن را بزنند و دلیل لازم است. توقف صف را پاک
                    نمی‌کند؛ هر نوعی که خودکار شده بود به «تأیید دستی» برمی‌گردد و پست‌های
                    تأییدشده‌ی منتظر به صف تأیید برمی‌گردند. کنارش: آنچه اکنون ساخته می‌شود و
                    نوبت‌های امروزِ هر شبکه (روز به وقت لندن). شمار منتظر تأیید کنار نام زبانه‌ی «صف
                    تأیید» است.
                  </>,
                  <>
                    <b>Summary strip (on every tab):</b> “Automatic sending: active / stopped”, the
                    emergency kill switch; both console accounts can use it, and a reason is
                    required. Stopping does not clear the queue; every type that had been made
                    automatic goes back to “Manual approval”, and approved posts still waiting go
                    back to the approval queue. Beside it: what is being generated now and today’s
                    slots of each network (day in London time). The number waiting for approval is
                    beside the name of the “Approval queue” tab.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>زبانه‌ی «صف تأیید»:</b> میز انتشار است: فهرست پست‌های در صف (زودترین انقضا
                    اول)، خود پست همان‌طور که در
                  </>,
                  <>
                    <b>“Approval queue” tab:</b> the publishing desk: the queued posts (soonest to
                    expire first), the post itself as
                  </>,
                )}{' '}
                <En>X</En> {t('یا', 'or')} <En>Instagram</En>{' '}
                {t(
                  'دیده می‌شود، و کنارش آنچه بررسی شده و دکمه‌ی تأیید. روی گوشی دکمه‌ی تأیید همیشه پایین صفحه است. جزئیاتش در بخش ۴.',
                  'will show it, and beside it what was checked and the approve button. On a phone the approve button is always at the bottom of the page. Details are in section 4.',
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>زبانه‌ی «تولید»:</b> توقف همه‌ی تولید، کلید ساخت کلیپ و کلید ساخت کارت، اینکه
                    هر نوع پست در کدام شبکه ساخته شود، و بازی‌های دیروز و امروز با «حذف از تولید» و
                    «افزودن به تولید». هر تغییر دلیل می‌خواهد و در کارنامه می‌ماند. این کلیدها
                    انتشار را متوقف نمی‌کنند؛ فقط ساختن پیش‌نویس تازه را.
                  </>,
                  <>
                    <b>“Generation” tab:</b> stopping all generation, the switch for making clips
                    and the switch for making cards, which network each type of post is made for,
                    and yesterday’s and today’s matches with “Remove from generation” and “Add to
                    generation”. Every change needs a reason and stays in the log. These switches do
                    not stop publishing; only the making of new drafts.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>زبانه‌ی «مصرف منابع»:</b> کلیپ‌ها، زمان ساخت، پردازنده و حافظه‌ی کانتینر
                    ساخت، فضای دیسک، پیش‌نویس‌ها و فراخوانی‌های
                  </>,
                  <>
                    <b>“Resource use” tab:</b> clips, render time, CPU and memory of the render
                    container, disk space, drafts and the calls to
                  </>,
                )}{' '}
                <En>Buffer</En>{' '}
                {t(
                  'برای امروز، ۷ یا ۳۰ روز. هر عدد می‌گوید اندازه‌گیری‌شده است یا نه؛ چیزی که ثبت نمی‌شود صفر نشان داده نمی‌شود.',
                  'for today, 7 or 30 days. Each number says whether it is measured; what is not recorded is not shown as zero.',
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>زبانه‌ی «تنظیمات»:</b> «سطح خودکارسازی هر نوع» (جزئیاتش در بخش ۸)، «کلید
                    Buffer» (ذخیره، جایگزینی یا پاک کردن؛ باید «تنظیم‌شده در … توسط …» نشان بدهد) و
                    «وضعیت ارسال» (کلید، کار پنج‌دقیقه‌ای سرور، آخرین انتشار و تلاش هر شبکه، و
                    اگر{' '}
                  </>,
                  <>
                    <b>“Settings” tab:</b> “Automation level of each type” (details in section 8),
                    “Buffer key” (save, replace or delete; it should show “Set on … by …”) and
                    “Sending status” (the key, the server’s five-minute job, the last publish and
                    attempt on each network, and if{' '}
                  </>,
                )}
                <En>Buffer</En>{' '}
                {t('خواسته باشد صبر کنیم، تا کِی).', 'has asked us to wait, until when).')}
              </li>
              <li>
                {t(
                  <>
                    <b>زبانه‌ی «تاریخچه و کارنامه»:</b> پست‌های منتشرشده، ردشده، منقضی‌شده و
                    جایگزین‌شده، روز به روز و با پالایش وضعیت، با پیوند کارت و صفحه‌ی بازی؛ و هر کار
                    (تأیید، رد، ویرایش، کلید، توقف، سطح، تولید) با زمان، شخص، دلیل و مقدار قبلی.
                    پاک‌شدنی نیست.
                  </>,
                  <>
                    <b>“History and log” tab:</b> published, rejected, expired and superseded posts,
                    day by day with a status filter, with links to the card and the match page; and
                    every action (approval, rejection, edit, key, stop, level, generation) with
                    time, person, reason and previous value. It cannot be deleted.
                  </>,
                )}
              </li>
            </List>
          </Section>

          <Section title={t('۴. کار با صف تأیید', '4. Working with the approval queue')}>
            <p>
              {t(
                'هر بار یک پست باز است؛ با «قبلی» و «بعدی» یا از فهرست جابه‌جا شوید. متن و کلیپ هر دو شبکه با هم دیده می‌شود، چون یک تأیید هر دو را می‌فرستد. برای هر پست این‌ها را می‌بینید:',
                'One post is open at a time; move with “Previous” and “Next” or from the list. The text and clip of both networks are shown together, because one approval sends both. For each post you see:',
              )}
            </p>
            <List>
              <li>
                {t(
                  <>
                    <b>کارت:</b> همان تصویری که
                  </>,
                  <>
                    <b>Card:</b> the same image that
                  </>,
                )}{' '}
                <En>Buffer</En> {t('منتشر می‌کند.', 'publishes.')}
              </li>
              <li>
                {t(
                  <>
                    <b>نشان نوع:</b> «پیش‌بینی مدل پیش از بازی»، «بررسی مدل پس از بازی» یا «نتیجه‌ی
                    بازی». روی پیش‌بینی نوشته «باید پیش از شروع بازی منتشر شود».
                  </>,
                  <>
                    <b>Type badge:</b> “Pre-match model forecast”, “Post-match model review” or
                    “Match result”. A forecast says “Must be published before kick-off”.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>زمان‌ها:</b> شروع بازی، زمان ساخت پیش‌نویس و «اعتبار تا» (بعد از آن پست خودش
                    منقضی می‌شود).
                  </>,
                  <>
                    <b>Times:</b> kick-off, when the draft was made, and “valid until” (after that
                    the post expires by itself).
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>متن هر شبکه:</b> با شمارش نویسه (
                  </>,
                  <>
                    <b>Each network’s text:</b> with a character count (
                  </>,
                )}
                <En>X</En> {t('حداکثر ۲۸۰،', 'at most 280,')} <En>Instagram</En>{' '}
                {t('۲۱۹۶).', '2196).')}
              </li>
              <li>
                {t(
                  <>
                    <b>«موضوع حساس»</b> (سیاست، حادثه، درگذشت، تبعیض، خشونت، شرط‌بندی، یا خبرهایی که
                    خوانده نشد): با دقت بخوانید و اگر مطمئن نیستید رد کنید. چنین پستی هرگز خودکار
                    نمی‌رود.
                  </>,
                  <>
                    <b>“Sensitive topic”</b> (politics, accident, death, discrimination, violence,
                    betting, or news that could not be read): read carefully and reject it if you
                    are not sure. Such a post never goes out automatically.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>«شرط‌هایی که برقرار نبود»:</b> یعنی یکی از شرط‌های کیفیت (بخش ۶) در آخرین
                    بررسی رد شده است.
                  </>,
                  <>
                    <b>“Checks that did not pass”:</b> means one of the quality checks (section 6)
                    failed in the last run.
                  </>,
                )}
              </li>
            </List>
            <p>{t('کارهایی که می‌توانید بکنید:', 'What you can do:')}</p>
            <List>
              <li>
                {t(
                  <>
                    <b>«تأیید و ارسال به Buffer»:</b> شبکه‌هایی که تیک دارند تأیید می‌شوند. اگر فقط
                    یکی را می‌خواهید، تیک دیگری را بردارید. پیش از تأیید، عدد و نتیجه را با «صفحه‌ی
                    بازی» مقایسه کنید.
                  </>,
                  <>
                    <b>“Approve and send to Buffer”:</b> the ticked networks are approved. If you
                    want only one, untick the other. Before approving, compare the figure and result
                    with the “Match page”.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>«رد با دلیل»:</b> یکی از دلیل‌ها (داده‌ی نادرست، متن یا لحن، بازی مهم نیست،
                    تکراری، دیگر) و یک توضیح کوتاه. پست ردشده دیگر برنمی‌گردد.
                  </>,
                  <>
                    <b>“Reject with a reason”:</b> one of the reasons (wrong data, text or tone, not
                    an important match, duplicate, other) and a short note. A rejected post does not
                    come back.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>«ویرایش متن»:</b> فقط کلمه‌ها عوض می‌شوند. خط‌هایی که عدد، نام تیم، نام مدل،
                    نتیجه‌ی بررسی یا پیوند دارند قفل‌اند. دلیل ویرایش لازم است.{' '}
                    <b>پستی که یک نفر ویرایش کند باید نفر دیگر تأیید کند</b> (قانون دو نفر)، و
                    رشته‌ی پست‌های پاک آن نوع صفر می‌شود.
                  </>,
                  <>
                    <b>“Edit text”:</b> only the wording changes. Lines with a number, team name,
                    model name, review result or link are locked. A reason for the edit is required.{' '}
                    <b>A post edited by one person must be approved by the other</b> (two-person
                    rule), and that type’s run of clean posts goes back to zero.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>«بی‌پاسخ از شبکه»:</b> یعنی
                  </>,
                  <>
                    <b>“No answer from the network”:</b> means
                  </>,
                )}{' '}
                <En>Buffer</En>{' '}
                {t(
                  'دیر جواب داد. سرور آن را دوباره نمی‌فرستد؛ خودش تا ۴۸ ساعت در',
                  'answered late. The server does not send it again; it searches',
                )}{' '}
                <En>Buffer</En>{' '}
                {t(
                  'می‌گردد و وقتی پست را پیدا کند، «منتشر شد» را با شناسه و نشانی پست (یا «منتشر نشد») ثبت می‌کند. کاری لازم نیست؛ فقط اگر تا ۴۸ ساعت چیزی پیدا نشد، فرم «ثبت دستی» زیر همان پست باز می‌شود.',
                  'itself for up to 48 hours and, when it finds the post, records “Published” with the post’s id and address (or “Not published”). There is nothing to do; only if nothing is found within 48 hours does the “Manual entry” form open under that post.',
                )}
              </li>
            </List>
            <p className="text-muted">
              {t(
                'لازم نیست همه‌ی صف را تأیید کنید. هر شبکه در روز بیش از «تعداد پست در روز» (تب «تولید») پست نمی‌گیرد؛ پست‌های مهم‌تر را تأیید کنید و بقیه خودشان منقضی می‌شوند.',
                'You do not have to approve the whole queue. No network gets more posts a day than “Posts per day” (the “Generation” tab); approve the more important ones and the rest expire by themselves.',
              )}
            </p>
          </Section>

          <Section title={t('۵. نوبت‌ها، ترتیب و زمان اعتبار', '5. Slots, order and validity')}>
            <p>
              {t(
                'هر شبکه در هر روز (به وقت لندن) پنج نوبت دارد و در هر نوبت حداکثر یک پست. چند نوبت پر شود، با «تعداد پست در روز» در تب «تولید» است: سقفی از ۲ تا ۵ برای هر شبکه. بین ۲۳:۰۰ تا ۰۷:۰۰ لندن هیچ پستی نمی‌رود.',
                'Each network has five slots a day (London time), with at most one post in each. How many slots are filled is set by “Posts per day” on the “Generation” tab: a cap of 2 to 5 for each network. No post goes out between 23:00 and 07:00 London time.',
              )}
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <thead className="text-xs text-muted">
                  <tr>
                    <th className="py-1 text-start font-normal">{t('لندن', 'London')}</th>
                    <th className="py-1 text-start font-normal">
                      {t('تهران (تا اواخر مارس)', 'Tehran (until late March)')}
                    </th>
                    <th className="py-1 text-start font-normal">
                      {t(
                        'تهران (اواخر مارس تا اواخر اکتبر)',
                        'Tehran (late March to late October)',
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {GUIDE_SLOTS.map(([london, winter, summer]) => (
                    <tr key={london} className="border-t border-default">
                      <td className="py-1 pe-3">{t.digits(london)}</td>
                      <td className="py-1 pe-3">{t.digits(winter)}</td>
                      <td className="py-1">{t.digits(summer)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <List>
              <li>
                {t(
                  'سرور هر پنج دقیقه نگاه می‌کند: اگر زمان آخرین نوبتِ گذشته رسیده و آن نوبت امروز هنوز خالی است، اولین پست تأییدشده را همان لحظه می‌فرستد. پس پستی که مثلاً ساعت ۱۴:۴۰ لندن تأیید شود، اگر نوبت ۱۲:۰۰ خالی مانده باشد، ظرف پنج دقیقه می‌رود؛ وگرنه تا ۱۶:۳۰ صبر می‌کند.',
                  'The server checks every five minutes: if the time of the latest past slot has come and that slot is still empty today, it sends the first approved post right away. So a post approved at, say, 14:40 London goes within five minutes if the 12:00 slot is still empty; otherwise it waits until 16:30.',
                )}
              </li>
              <li>
                {t(
                  'نوبتی که گذشته و نوبت بعدی‌اش هم رسیده، دیگر جبران نمی‌شود. یعنی اگر تا ۱۲:۰۰ چیزی تأیید نشود، نوبت ۰۸:۳۰ آن روز از دست رفته است.',
                  'A slot that has passed, once the next one has also arrived, is not made up. So if nothing is approved by 12:00, that day’s 08:30 slot is lost.',
                )}
              </li>
              <li>
                {t(
                  'اگر چند پست تأییدشده منتظر باشند، ترتیب این است: اول بررسی پیش‌بینی‌ای که در همان شبکه منتشر شده، حتی اگر سقف روز پر باشد (تا پنج پست)؛ بعد مسابقه‌ی مهم‌تر (ترتیب مسابقات سایت انگلیسی)، بازی حذفی، تیم‌هایی که در خبرهای انگلیسی دو هفته‌ی گذشته بیشتر نامشان آمده، بازی زودتر و در آخر نوع پست. ترتیب بازی‌های هر روز یک بار در آغاز همان روز ثابت می‌شود.',
                  'If several approved posts are waiting, the order is: first the review of a forecast published on that same network, even if the day’s cap is full (up to five posts); then the more important competition (the competition order of the English site), a knockout match, the teams named more often in the last two weeks’ English news, the earlier match, and last the type of post. The order of each day’s matches is fixed once, at the start of that day.',
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>اعتبار:</b> پیش‌بینی تا لحظه‌ی شروع بازی معتبر است. بررسی مدل و نتیجه تا ساعت
                    ۱۶:۳۰ لندنِ روز بعد از ساختشان معتبرند، تا پست‌های بازی‌های شب بتوانند صبح فردا
                    بروند. بعد از آن «منقضی شد».
                  </>,
                  <>
                    <b>Validity:</b> a forecast is valid until kick-off. A model review and a result
                    are valid until 16:30 London on the day after they were made, so posts for night
                    matches can go out the next morning. After that, “Expired”.
                  </>,
                )}
              </li>
              <li>
                {t(
                  'اگر داده‌ی پیش‌بینی بعد از ساخت پیش‌نویس عوض شود، پیش‌نویس قدیمی «جایگزین شد» و پیش‌نویس تازه می‌آید.',
                  'If the forecast data changes after a draft is made, the old draft is “Superseded” and a new draft arrives.',
                )}
              </li>
            </List>
          </Section>

          <Section title={t('۶. شرط‌های کیفیت', '6. Quality checks')}>
            <p>
              {t(
                'هر پست یک بار هنگام ساخت و یک بار درست پیش از ارسال بررسی می‌شود. اگر در لحظه‌ی ارسال یکی برقرار نباشد، پست منتشر نمی‌شود و منقضی یا جایگزین می‌شود:',
                'Each post is checked once when it is made and once just before sending. If one check fails at the time of sending, the post is not published and expires or is superseded:',
              )}
            </p>
            <List>
              <li>
                {t(
                  <>
                    <b>وضعیت بازی:</b> پیش‌بینی فقط پیش از شروع، نتیجه و بررسی فقط بعد از پایان.
                  </>,
                  <>
                    <b>Match status:</b> a forecast only before kick-off; a result and review only
                    after the final whistle.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>پوشش داده:</b> داده‌ی لازم برای این بازی واقعاً موجود باشد.
                  </>,
                  <>
                    <b>Data coverage:</b> the data needed for this match really is there.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>تازگی داده:</b> برای پیش‌بینی، فهرست بازی‌ها در شش ساعت گذشته خوانده شده
                    باشد؛ برای نتیجه و بررسی، نتیجه‌ی بازی دست‌کم ۳۰ دقیقه بی‌تغییر مانده باشد.
                  </>,
                  <>
                    <b>Data freshness:</b> for a forecast, the fixture list was read in the last six
                    hours; for a result and review, the match result has been unchanged for at least
                    30 minutes.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>اختلاف در نتیجه:</b> اگر نتیجه‌ی این بازی محل اختلاف علامت خورده باشد، پست
                    نمی‌رود.
                  </>,
                  <>
                    <b>Disputed result:</b> if this match’s result is marked as disputed, the post
                    does not go out.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>پیش‌بینی نمایش‌داده‌شده:</b> عددهای پست همان باشند که الان روی سایت است.
                  </>,
                  <>
                    <b>The forecast shown:</b> the post’s numbers are the ones on the site now.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>ارزیابی ذخیره‌شده:</b> «بررسی مدل» فقط وقتی که ارزیابی آن بازی ثبت شده باشد.
                  </>,
                  <>
                    <b>Stored evaluation:</b> a “model review” only when that match’s evaluation has
                    been recorded.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>یک محصول در هر پست:</b> مدل آماری، تحلیل بنیان‌گذار و نظر جمع هرگز در یک پست
                    قاطی نمی‌شوند.
                  </>,
                  <>
                    <b>One product per post:</b> the statistical model, the founder’s analysis and
                    the community’s view are never mixed in one post.
                  </>,
                )}
              </li>
            </List>
          </Section>

          <Section title={t('۷. انواع پست', '7. Types of post')}>
            <List>
              <li>
                {t(
                  <>
                    <b>پیش‌بینی مدل پیش از بازی:</b> احتمال برد، تساوی و باخت از نگاه مدل آماری، با
                    نام و نسخه‌ی مدل. باید پیش از شروع بازی برود.
                  </>,
                  <>
                    <b>Pre-match model forecast:</b> the statistical model’s win, draw and loss
                    probabilities, with the model’s name and version. It must go out before
                    kick-off.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>بررسی مدل پس از بازی:</b> «آیا مدل درست گفت؟» با نتیجه‌ی بازی، انتخاب مدل و
                    درصدش.
                  </>,
                  <>
                    <b>Post-match model review:</b> “Did the model get it right?” with the match
                    result, the model’s pick and its percentage.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>نتیجه‌ی بازی:</b> نتیجه‌ی نهایی و رقابت؛ هیچ پیش‌بینی‌ای در آن نیست.
                  </>,
                  <>
                    <b>Match result:</b> the final score and competition; there is no forecast in
                    it.
                  </>,
                )}
              </li>
            </List>
            <p className="text-muted">
              {t('متن', 'The')} <En>X</En>{' '}
              {t('پیوند صفحه‌ی بازی را دارد؛ در', 'text has the match page link; on')}{' '}
              <En>Instagram</En>{' '}
              {t(
                'پیوند داخل متن کار نمی‌کند و نیامده است.',
                'a link inside the text does not work, so it is left out.',
              )}
            </p>
          </Section>

          <Section title={t('۸. خودکار کردن', '8. Going automatic')}>
            <List>
              <li>
                {t(
                  'برای هر نوع پست شمارنده‌ای هست: «پست پاک پشت‌سرهم». پست پاک یعنی بدون ویرایش تأیید و بدون خطا منتشر شده. رد کردن، ویرایش یا خطای ارسال شمارنده را صفر می‌کند. جواب دیر Buffer خطا نیست: شمارنده دست نمی‌خورد تا معلوم شود پست رفته است؛ اگر رفته باشد پاک حساب می‌شود، و اگر تا یک ساعت معلوم نشود خطا.',
                  'Each type of post has a counter: “clean posts in a row”. A clean post is one approved without editing and published without an error. A rejection, an edit or a sending error resets the counter to zero. A late answer from Buffer is no error: the counter waits until it is known whether the post went out. If it did, it is clean; if nobody knows after an hour, it is an error.',
                )}
              </li>
              <li>
                {t(
                  <>
                    وقتی به ۱۴ برسد، نشان «آماده‌ی خودکار شدن» می‌آید. فقط <b>مالک کنسول</b>{' '}
                    می‌تواند با نوشتن دلیل آن نوع را «خودکار» کند و «ثبت سطح» را بزند.
                  </>,
                  <>
                    When it reaches 14, the “Ready to go automatic” badge appears. Only the{' '}
                    <b>console owner</b> can make that type “Automatic”, by writing a reason and
                    pressing “Save level”.
                  </>,
                )}
              </li>
              <li>
                {t(
                  'در سطح خودکار، پیش‌نویس‌های سالم آن نوع بدون انتظار در نوبت می‌روند. پست حساس حتی در سطح خودکار منتظر تأیید می‌ماند.',
                  'At the automatic level, sound drafts of that type go into a slot without waiting. A sensitive post waits for approval even at the automatic level.',
                )}
              </li>
              <li>
                {t(
                  'اگر ارسال یک پستِ خودکار خطا بدهد، آن نوع خودبه‌خود به «تأیید دستی» برمی‌گردد. توقف کل ارسال هم همه‌ی نوع‌ها را به تأیید دستی برمی‌گرداند.',
                  'If sending an automatic post fails, that type goes back to “Manual approval” by itself. Stopping all sending also puts every type back to manual approval.',
                )}
              </li>
              <li>
                {t(
                  'پیشنهاد: اول «نتیجه‌ی بازی» را خودکار کنید (هیچ پیش‌بینی‌ای ندارد)، بعد بقیه.',
                  'Suggestion: make “Match result” automatic first (it has no forecast), then the others.',
                )}
              </li>
            </List>
          </Section>

          <Section title={t('۹. روال روزانه‌ی پیشنهادی', '9. Suggested daily routine')}>
            <List ordered>
              <li>
                {t(
                  'صبح، پیش از نوبت ۰۸:۳۰ لندن، صف را باز کنید.',
                  'In the morning, before the 08:30 London slot, open the queue.',
                )}
              </li>
              <li>
                {t(
                  'اول پیش‌بینی‌های بازی‌های امروز را ببینید (پیش از شروع بازی منقضی می‌شوند).',
                  'Look at today’s match forecasts first (they expire at kick-off).',
                )}
              </li>
              <li>
                {t(
                  'به تعداد سقف روز، پست‌های مهم‌تر هر شبکه را با «صفحه‌ی بازی» مقایسه و تأیید کنید؛ بقیه را رها کنید یا رد کنید.',
                  'Up to the day’s cap, compare each network’s more important posts with the “Match page” and approve them; leave or reject the rest.',
                )}
              </li>
              <li>
                {t(
                  'عصر و شب یک بار دیگر برای نتیجه‌ها و بررسی‌های مدل سر بزنید.',
                  'Check once more in the afternoon and at night for results and model reviews.',
                )}
              </li>
              <li>
                {t(
                  '«وضعیت ارسال» و «تاریخچه» را نگاه کنید: پست «بی‌پاسخ از شبکه» خودکار تعیین وضعیت می‌شود؛ فقط اگر پس از ۴۸ ساعت هنوز در صف بود، آن را با صفحه‌ی',
                  'Look at “Sending status” and “History”: a post with “No answer from the network” is settled automatically; only if it is still in the queue after 48 hours, record it by hand using the',
                )}{' '}
                <En>Buffer</En> {t('دستی ثبت کنید.', 'page.')}
              </li>
              <li>
                {t(
                  <>برای پیشنهاد اینکه کدام پست‌ها اول تأیید شوند، می‌توانید از عامل </>,
                  <>For advice on which posts to approve first, you can ask the </>,
                )}
                <En>social-media</En>{' '}
                {t(
                  'گزارش بخواهید؛ آن عامل هرگز خودش تأیید یا منتشر نمی‌کند.',
                  'agent for a report; that agent never approves or publishes by itself.',
                )}
              </li>
            </List>
          </Section>

          <Section title={t('۱۰. وقتی مشکلی پیش آمد', '10. When something goes wrong')}>
            <List>
              <li>
                {t(
                  <>
                    <b>پست اشتباه منتشر شد:</b> فوراً «توقف همه‌ی ارسال‌ها» را بزنید، پست را در
                    خود{' '}
                  </>,
                  <>
                    <b>A wrong post was published:</b> press “Stop all sending” at once, delete the
                    post on{' '}
                  </>,
                )}
                <En>X</En> {t('یا', 'or')} <En>Instagram</En> {t('(یا', '(or')} <En>Buffer</En>
                {t(') پاک کنید، و دلیل را بنویسید.', ') itself, and write down the reason.')}
              </li>
              <li>
                {t(
                  <>
                    <b>«Buffer کلید را نپذیرفت»:</b> در
                  </>,
                  <>
                    <b>“Buffer did not accept the key”:</b> in
                  </>,
                )}{' '}
                <En>Buffer</En>{' '}
                {t(
                  'کلید تازه بسازید و با «جایگزینی کلید» وارد کنید.',
                  'make a new key and enter it with “Replace key”.',
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>«کلید ذخیره‌شده خوانده نمی‌شود»:</b> کلید را دوباره وارد کنید.
                  </>,
                  <>
                    <b>“The stored key cannot be read”:</b> enter the key again.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>«ارسال نشد؛ در نوبت بعدی دوباره»:</b> شبکه پست را نپذیرفت؛ نوبت پس داده شد و
                    در نوبت بعدی دوباره امتحان می‌شود. اگر تکرار شد، اتصال کانال در
                  </>,
                  <>
                    <b>“Not sent; again in the next slot”:</b> the network did not accept the post;
                    the slot was given back and it is tried again in the next slot. If it repeats,
                    check the channel connection in
                  </>,
                )}{' '}
                <En>Buffer</En> {t('را بررسی کنید.', '.')}
              </li>
              <li>
                {t(
                  <>
                    <b>«Buffer خواسته تا … صبر کنیم»:</b> محدودیت سرعت
                  </>,
                  <>
                    <b>“Buffer has asked us to wait until …”:</b> the rate limit of
                  </>,
                )}{' '}
                <En>Buffer</En>
                {t('؛ کاری لازم نیست.', '; there is nothing to do.')}
              </li>
              <li>
                {t(
                  <>
                    <b>«کار زمان‌بندی‌شده: خاموش»:</b> روی این سرور هیچ پستی ساخته یا فرستاده
                    نمی‌شود؛ به تیم فنی خبر دهید.
                  </>,
                  <>
                    <b>“Scheduled job: off”:</b> no post is made or sent on this server; tell the
                    technical team.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>هیچ چیزی منتشر نمی‌شود:</b> به ترتیب ببینید ارسال فعال است، کلید «تنظیم‌شده»
                    است، پستی تأیید شده، ساعت لندن در بازه‌ی ۰۷:۰۰ تا ۲۳:۰۰ است و نوبت امروز پر
                    نشده.
                  </>,
                  <>
                    <b>Nothing is being published:</b> check in order that sending is active, the
                    key is “Set”, a post has been approved, London time is between 07:00 and 23:00,
                    and today’s slots are not full.
                  </>,
                )}
              </li>
            </List>
          </Section>

          <Section title={t('۱۱. پست‌های ویدیویی', '11. Video posts')}>
            <p>
              {t(
                'برای پیش‌بینی پیش از بازی و نتیجه‌ی بازی، به‌جای کارت می‌شود یک کلیپ کوتاه ساخت. کلیپ فقط از نوشته، عدد و نوار ساخته می‌شود؛ بی‌عکس، بی‌نشان باشگاه و بی‌تصویر ساختگی. هر بازی در هر شبکه یا پست ویدیو دارد یا پست کارت، هیچ‌وقت هر دو.',
                'For a pre-match forecast and a match result, a short clip can be made instead of a card. The clip is made only of text, numbers and bars; no photos, no club crests and no artificial imagery. Each match on each network has either a video post or a card post, never both.',
              )}
            </p>
            <List>
              <li>
                {t(
                  <>
                    <b>کلیپ چطور به صف می‌رسد:</b> کلیپ روی سرور خود ما ساخته می‌شود، فقط در
                    ساعت‌های آرام (۰۶:۰۰ تا ۰۸:۱۵ لندن، یا وقتی هیچ بازی‌ای در جریان نیست) و
                    یکی‌یکی. تا ساخته نشود پستی در صف نمی‌آید. اگر ساختن شکست بخورد یا دیر شود، همان
                    پست با کارت می‌آید.
                  </>,
                  <>
                    <b>How a clip reaches the queue:</b> the clip is rendered on our own server,
                    only in quiet hours (06:00 to 08:15 London, or when no match is in play), one at
                    a time. No post appears in the queue until it is made. If rendering fails or
                    runs late, the same post comes with a card.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>در صف چه می‌بینید:</b> خود کلیپ با دکمه‌ی پخش، قاب آن (
                  </>,
                  <>
                    <b>What you see in the queue:</b> the clip itself with a play button, its frame
                    (
                  </>,
                )}
                <En>Instagram</En> <En>9:16</En>
                {t('،', ',')} <En>X</En> <En>4:5</En>
                {t(
                  ')، مدت و حجم، صحنه‌ها، و این‌که فیلم‌نامه «قالب ثابت» است یا «نوشته‌ی مدل زبانی». زیر «داده‌هایی که کلیپ از آن ساخته شد» همه‌ی عددها و نام‌های روی کلیپ را می‌بینید؛ پیش از تأیید با صفحه‌ی بازی مقایسه کنید.',
                  '), length and size, scenes, and whether the script is “Fixed template” or “Written by a language model”. Under “The data the clip was made from” you see all the numbers and names on the clip; compare them with the match page before approving.',
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>تأیید، رد و ویرایش:</b> مثل کارت است. ویرایش فقط متن پست را عوض می‌کند، نه
                    خود کلیپ را. کلیپ تا پیش از تأیید فقط در همین کنسول دیده می‌شود.
                  </>,
                  <>
                    <b>Approving, rejecting and editing:</b> the same as for a card. Editing changes
                    only the post’s text, not the clip itself. Until approved, a clip is visible
                    only in this console.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>خودکار شدن:</b> هر نوع ویدیو سطح و شمارش ۱۴ پست پاک خودش را دارد و فقط مالک
                    کنسول آن را خودکار می‌کند. کلیپی که فیلم‌نامه‌اش را مدل زبانی نوشته هرگز خودکار
                    منتشر نمی‌شود.
                  </>,
                  <>
                    <b>Going automatic:</b> each video type has its own level and count of 14 clean
                    posts, and only the console owner makes it automatic. A clip whose script a
                    language model wrote is never published automatically.
                  </>,
                )}
              </li>
              <li>
                {t(
                  <>
                    <b>پس از انتشار:</b> فایل کلیپ سی روز پس از پایان کار پستش پاک می‌شود؛ تصویر
                    شاخص و سابقه‌اش می‌ماند.
                  </>,
                  <>
                    <b>After publishing:</b> the clip file is deleted thirty days after its post is
                    finished with; the thumbnail and its record stay.
                  </>,
                )}
              </li>
            </List>
          </Section>
        </div>
      </details>
    </section>
  );
}
