import type { Metadata } from 'next';
import { consoleCrew, consoleCrewActs } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { CrewJournal, journalQuery, journalView } from '../../../../crew-journal';
import { CrewBack } from '../../../../crew-page';
import { CREW_JOURNAL_PATH, CREW_JOURNAL_TITLE, crewName } from '../../../../crew-words';
import { PageTitle } from '../../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(CREW_JOURNAL_TITLE) };
}

/** What all of the crew did (T-2465), the newest first. */
export default async function ConsoleCrewJournalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await consoleT();
  const view = journalView(await searchParams);
  const [crew, acts] = await Promise.all([consoleCrew(), consoleCrewActs(journalQuery(view))]);
  // Without the crew's names a line says the name on the list.
  const names = new Map(
    (crew.ok ? crew.data.members : []).map((one) => [one.name, crewName(one, t)]),
  );
  return (
    <>
      <CrewBack />
      <PageTitle
        note={t(
          'هر کاری که ربات‌ها کردند یا نکردند، با پاسخ سایت. حرف هیچ عضوی این‌جا نیست.',
          'Everything the robots did or did not do, with the site’s answer. No member’s words are here.',
        )}
      >
        {t(CREW_JOURNAL_TITLE)}
      </PageTitle>
      <CrewJournal
        data={acts.ok ? acts.data : null}
        view={view}
        path={CREW_JOURNAL_PATH}
        names={names}
      />
    </>
  );
}
