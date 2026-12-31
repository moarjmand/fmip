import type { Metadata } from 'next';
import { consoleCrew } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { CrewBack, CrewUnread } from '../../../../crew-page';
import { CrewRemovalPage } from '../../../../crew-removal-page';
import { CREW_REMOVAL_NOTE, CREW_REMOVAL_TITLE } from '../../../../crew-removal-words';
import { PageTitle } from '../../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(CREW_REMOVAL_TITLE) };
}

/** Taking away what the crew did (T-2466, D-658 point 9). */
export default async function ConsoleCrewRemovalPage() {
  const t = await consoleT();
  const result = await consoleCrew();
  return (
    <>
      <CrewBack />
      <PageTitle note={t(CREW_REMOVAL_NOTE)}>{t(CREW_REMOVAL_TITLE)}</PageTitle>
      {result.ok ? <CrewRemovalPage data={result.data} /> : <CrewUnread />}
    </>
  );
}
