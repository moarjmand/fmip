import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { consoleCrewActs, consoleCrewMember } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { journalQuery, journalView } from '../../../../crew-journal';
import { CrewBack, CrewMemberPage, CrewUnread } from '../../../../crew-page';
import { CREW_TITLE, crewName } from '../../../../crew-words';
import { PageTitle } from '../../../../ui';

interface Asked {
  params: Promise<{ name: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('یکی از گروه ربات‌ها', 'One of the crew') };
}

/** One of the crew (T-2465): how it stands, who it is and what it did. */
export default async function ConsoleCrewMemberPage({ params, searchParams }: Asked) {
  const t = await consoleT();
  const { name } = await params;
  const view = journalView(await searchParams);
  const [result, acts] = await Promise.all([
    consoleCrewMember(name),
    consoleCrewActs(journalQuery(view, name)),
  ]);
  if (result.status === 404) notFound();
  const username = result.ok ? result.data.member.username : null;
  const note = result.ok ? (
    <>
      {t('ربات گروه، برچسب‌دار', 'A robot of the crew, labelled')}
      {username !== null && (
        <>
          {t.comma}
          <bdi dir="ltr">@{username}</bdi>
        </>
      )}
    </>
  ) : undefined;
  return (
    <>
      <CrewBack />
      <PageTitle note={note}>
        {result.ok ? crewName(result.data.member, t) : t(CREW_TITLE)}
      </PageTitle>
      {result.ok ? (
        <CrewMemberPage data={result.data} acts={acts.ok ? acts.data : null} view={view} />
      ) : (
        <CrewUnread />
      )}
    </>
  );
}
