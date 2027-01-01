import type { Metadata } from 'next';
import { PracticeDesk } from '../../practice-dials';
import { PRACTICE_TITLE, matchesWords } from '../../practice-words';
import { Card, PageTitle } from '../../ui';
import { consolePractice } from '@/lib/console-practice';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t(PRACTICE_TITLE) };
}

/**
 * The practice page of the forecast model (T-2504, D-662): how much of each
 * kind of data's learned effect to use, tried on past matches. It is apart
 * from the site's own model, and nothing of it is served to a visitor.
 */
export default async function ConsolePracticePage() {
  const t = await consoleT();
  const answer = await consolePractice();
  const title = (
    <PageTitle
      note={t(
        'یک مدل ساده‌ی تمرین، جدا از مدل سایت: برای هر داده می‌گویید چقدر از اثری که ماشین پیدا کرده به کار برود و نتیجه را روی بازی‌های گذشته می‌بینید. گذشته تمرین است؛ داور بازی‌های آینده‌اند.',
        'A simple practice model, apart from the site’s: you say how much of each learned effect is used and see it on past matches. The past is practice; coming matches judge.',
      )}
    >
      {t(PRACTICE_TITLE)}
    </PageTitle>
  );
  if (!answer.ok)
    return (
      <>
        {title}
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'این بخش خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که خالی است. کمی بعد صفحه را دوباره باز کنید.',
              'This part could not be read; that means we do not know, not that it is empty. Open the page again shortly.',
            )}
          </p>
        </Card>
      </>
    );
  const { edition } = answer.data;
  if (edition === null)
    return (
      <>
        {title}
        <Card title={t('هنوز جدولی نیست', 'No table yet')}>
          <p className="max-w-measure text-sm text-muted">
            {t(
              'جدول بازی‌های گذشته هنوز ساخته نشده است، پس درجه‌ای هم برای چرخاندن نیست. ساختنش کار سرور است و چند دقیقه طول می‌کشد.',
              'The table of past matches is not made yet, so there is no dial to turn. Making it is the server’s work and takes a few minutes.',
            )}
          </p>
        </Card>
      </>
    );
  const day = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } as const;
  const [first, last] = [edition.first_day, edition.last_day].map((one) =>
    t.date(new Date(`${one}T12:00:00Z`), day),
  );
  return (
    <>
      {title}
      <p className="text-sm text-muted">
        {t(
          `جدول ${t.n(edition.number)}: ${matchesWords(edition.matches, t)} لیگ از ${first ?? ''} تا ${last ?? ''}، در ${t.n(edition.competitions.length)} لیگ. هر بازی فقط با آنچه پیش از روز خودش معلوم بود پیش‌بینی شده است.`,
          `Table ${t.n(edition.number)}: ${matchesWords(edition.matches, t)} from ${first ?? ''} to ${last ?? ''}, in ${t.n(edition.competitions.length)} leagues. Each was forecast with what was known before its own day alone.`,
        )}
      </p>
      <PracticeDesk edition={edition} page={answer.data} />
    </>
  );
}
