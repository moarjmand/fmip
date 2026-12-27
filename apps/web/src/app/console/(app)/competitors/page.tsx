import type { Metadata } from 'next';
import { ViewTabs } from '../../competitor-chips';
import { DueView } from '../../competitor-due';
import { GalleryView } from '../../competitor-gallery';
import { ManageView } from '../../competitor-manage';
import { NotesView } from '../../competitor-notes';
import { PickTray } from '../../competitor-picks';
import { SavedView } from '../../competitor-saved';
import { QuickAdd } from '../../competitor-quick-add';
import { SubjectsView } from '../../competitor-subjects';
import { addGroups, competitorsQueryOf, duePages, tehranDay } from '../../competitor-words';
import { Card, PageTitle } from '../../ui';
import { consoleBase } from '@/lib/console-base';
import {
  consoleCompetitorComparisons,
  consoleCompetitorNotes,
  consoleCompetitors,
} from '@/lib/console-competitors';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('رقیب‌ها', 'Competitors') };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * What the competitors' sites and accounts look like (T-2376, D-620), in the
 * pictures we took of them: to look at, to set side by side with ours, and to
 * write down what each teaches. No page of theirs is ever opened from here by
 * the server, or framed.
 */
export default async function ConsoleCompetitorsPage({ searchParams }: Props) {
  const t = await consoleT();
  const query = competitorsQueryOf(await searchParams);
  const [answer, notes, saved, base] = await Promise.all([
    consoleCompetitors(),
    query.view === 'notes' ? consoleCompetitorNotes() : null,
    query.view === 'saved' ? consoleCompetitorComparisons() : null,
    consoleBase(),
  ]);
  const title = (
    <PageTitle
      note={t(
        'سایت و شبکه‌های اجتماعی رقیب‌ها، در عکس‌هایی که خودمان گرفته‌ایم. دو تا چهار عکس را انتخاب کنید تا کنار هم ببینید.',
        'The competitors’ sites and social accounts, in pictures we took ourselves. Choose two to four to see them side by side.',
      )}
    >
      {t('رقیب‌ها', 'Competitors')}
    </PageTitle>
  );
  if (!answer.ok || notes?.ok === false || saved?.ok === false) {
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
  }
  const { data } = answer;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        {title}
        <QuickAdd
          base={base}
          today={tehranDay(data.generated_at)}
          groups={addGroups(data.competitors, t)}
        />
      </div>
      <ViewTabs
        view={query.view}
        counts={{
          due: duePages(data.competitors).length,
          notes: data.notes,
          saved: data.comparisons,
        }}
      />
      {query.view === 'gallery' && <GalleryView base={base} data={data} query={query} />}
      {query.view === 'subjects' && <SubjectsView base={base} data={data} query={query} />}
      {query.view === 'due' && <DueView data={data} />}
      {notes?.ok === true && <NotesView base={base} answer={notes.data} query={query} />}
      {saved?.ok === true && <SavedView base={base} answer={saved.data} />}
      {query.view === 'manage' && <ManageView data={data} />}
      <PickTray base={base} />
    </>
  );
}
