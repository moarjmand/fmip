import type { Metadata } from 'next';
import { consoleCrewContacts } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { CrewBack, CrewContacts, CrewUnread } from '../../../../crew-page';
import { CREW_CONTACTS_TITLE } from '../../../../crew-words';
import { PageTitle } from '../../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(CREW_CONTACTS_TITLE) };
}

/** The members the crew may speak with (T-2465, D-658 point 6). */
export default async function ConsoleCrewContactsPage() {
  const t = await consoleT();
  const result = await consoleCrewContacts();
  return (
    <>
      <CrewBack />
      <PageTitle
        note={t(
          'ربات‌ها فقط به این عضوها پیام می‌دهند و پاسخ می‌دهند، و فقط حرف این‌ها به مدل زبانی می‌رسد. عضو تازه‌ی سایت خودش به این فهرست نمی‌آید.',
          'The robots write to and answer these members alone, and only their words reach the language model. A new member of the site does not come on the list by itself.',
        )}
      >
        {t(CREW_CONTACTS_TITLE)}
      </PageTitle>
      {result.ok ? <CrewContacts data={result.data} /> : <CrewUnread />}
    </>
  );
}
