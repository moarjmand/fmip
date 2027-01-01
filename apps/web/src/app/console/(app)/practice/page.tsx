import type { Metadata } from 'next';
import { PracticeDesk } from '../../practice-dials';
import { PracticeRuns } from '../../practice-runs';
import { PRACTICE_PATH, PRACTICE_TITLE, matchesWords } from '../../practice-words';
import { Card, PageTitle } from '../../ui';
import { consoleBase } from '@/lib/console-base';
import { consolePractice, consolePracticeRun, consolePracticeRuns } from '@/lib/console-practice';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t(PRACTICE_TITLE) };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * The practice page of the forecast model (T-2504, D-662): how much of each
 * kind of data's learned effect to use, tried on past matches. It is apart
 * from the site's own model, and nothing of it is served to a visitor.
 */
export default async function ConsolePracticePage({ searchParams }: Props) {
  const t = await consoleT();
  const { from, before } = await searchParams;
  // A run to start from, and an older page of the list: both are in the address.
  const older = typeof before === 'string' && /^[1-9]\d{0,8}$/.test(before) ? Number(before) : null;
  const [answer, start, list, base] = await Promise.all([
    consolePractice(),
    typeof from === 'string' ? consolePracticeRun(from) : null,
    older === null ? null : consolePracticeRuns(older),
    consoleBase(),
  ]);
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
  // Another table's dials may lack a kind of data this one has.
  const keys = edition.families.map((family) => family.key);
  const opened =
    start?.ok === true && keys.every((key) => start.data.dials[key] !== undefined)
      ? Object.fromEntries(keys.map((key) => [key, start.data.dials[key]!]))
      : undefined;
  const runs = list?.ok === true ? list.data.runs : answer.data.runs;
  const next =
    list?.ok === true
      ? list.data.before
      : runs.length > 0 && runs.at(-1)!.number > 1
        ? runs.at(-1)!.number
        : null;
  return (
    <>
      {title}
      <p className="text-sm text-muted">
        {t(
          `جدول ${t.n(edition.number)}: ${matchesWords(edition.matches, t)} لیگ از ${first ?? ''} تا ${last ?? ''}، در ${t.n(edition.competitions.length)} لیگ. هر بازی فقط با آنچه پیش از روز خودش معلوم بود پیش‌بینی شده است.`,
          `Table ${t.n(edition.number)}: ${matchesWords(edition.matches, t)} from ${first ?? ''} to ${last ?? ''}, in ${t.n(edition.competitions.length)} leagues. Each was forecast with what was known before its own day alone.`,
        )}
      </p>
      <PracticeDesk
        key={opened === undefined ? 'machine' : String(from)}
        edition={edition}
        page={answer.data}
        opened={opened}
      />
      <Card
        title={t(
          `همه‌ی اجراها (${t.n(answer.data.count)})`,
          `All the runs (${t.n(answer.data.count)})`,
        )}
      >
        {list?.ok === false ? (
          <p role="alert" className="text-sm text-danger">
            {t(
              'اجراهای قدیمی‌تر خوانده نشدند؛ کمی بعد دوباره امتحان کنید.',
              'The older runs could not be read; try again shortly.',
            )}
          </p>
        ) : (
          <PracticeRuns
            base={base}
            runs={runs}
            edition={edition}
            older={next === null ? null : `${PRACTICE_PATH}?before=${String(next)}`}
          />
        )}
      </Card>
    </>
  );
}
