import type { Metadata } from 'next';
import { PracticeDesk } from '../../practice-dials';
import { PracticePlaces } from '../../practice-places';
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
        'یک مدل تمرینی، جدا از مدل سایت. درجه‌ها را عوض کنید، «اجرا» را بزنید و ببینید بازی‌های گذشته بهتر پیش‌بینی می‌شدند یا بدتر. داور آخر بازی‌های آینده‌اند.',
        'A practice model, apart from the site’s. Move the dials, press Run, and see whether past matches would have been forecast better or worse. Coming matches are the last judge.',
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
        <Card title={t('هنوز داده‌ی تمرین آماده نیست', 'No practice data yet')}>
          <p className="max-w-measure text-sm text-muted">
            {t(
              'داده‌ی بازی‌های گذشته هنوز ساخته نشده است، پس درجه‌ای هم برای چرخاندن نیست. ساختنش کار سرور است و چند دقیقه طول می‌کشد.',
              'The data of past matches is not made yet, so there is no dial to turn. Making it is the server’s work and takes a few minutes.',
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
  // The dials one came with stay through the pages of the list.
  const kept = opened === undefined ? '' : `from=${encodeURIComponent(String(from))}`;
  const at = (query: string): string =>
    [query, kept].some(Boolean)
      ? `${PRACTICE_PATH}?${[kept, query].filter(Boolean).join('&')}`
      : PRACTICE_PATH;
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
          `داده‌ی تمرین، نسخه‌ی ${t.n(edition.number)}: ${matchesWords(edition.matches, t)} از ${t.n(edition.competitions.length)} لیگ، از ${first ?? ''} تا ${last ?? ''}. هر بازی فقط با اطلاعات پیش از روز خودش پیش‌بینی شده است.`,
          `Practice data, version ${t.n(edition.number)}: ${matchesWords(edition.matches, t)} in ${t.n(edition.competitions.length)} leagues, from ${first ?? ''} to ${last ?? ''}. Each was forecast with what was known before its own day alone.`,
        )}
      </p>
      {start !== null && opened === undefined && (
        <p role="status" className="text-sm text-warning">
          {t(
            'اجرایی که از آن آمدید خوانده نشد یا از داده‌ی دیگری است؛ صفحه با تنظیم ماشین باز شده است.',
            'The run you came from could not be read, or is of other data; the page is open on the machine’s setting.',
          )}
        </p>
      )}
      <PracticeDesk
        key={`${String(edition.number)} ${opened === undefined ? 'machine' : String(from)}`}
        base={base}
        edition={edition}
        page={answer.data}
        opened={opened}
      />
      <PracticePlaces base={base} places={answer.data.places} ended={answer.data.ended} />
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
            older={next === null ? null : at(`before=${String(next)}`)}
            newest={older === null ? null : at('')}
          />
        )}
      </Card>
    </>
  );
}
