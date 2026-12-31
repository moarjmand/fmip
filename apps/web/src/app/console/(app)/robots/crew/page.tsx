import type { Metadata } from 'next';
import { consoleCrew, consoleSnapshot } from '@/lib/console-api';
import { consoleT } from '@/lib/console-t-server';
import { CrewOverview, CrewUnread } from '../../../crew-page';
import { CrewVoice } from '../../../crew-voice';
import { CREW_TITLE } from '../../../crew-words';
import { ROBOTS_TITLE } from '../../../robot-words';
import { RobotsTabs } from '../../../robots-tabs';
import { PageTitle } from '../../../ui';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await consoleT())(CREW_TITLE) };
}

/** The crew (T-2465, D-658): the twenty robots that use the site as members do. */
export default async function ConsoleCrewPage() {
  const t = await consoleT();
  const [result, snapshot] = await Promise.all([consoleCrew(), consoleSnapshot()]);
  return (
    <>
      <PageTitle
        note={t(
          'بیست ربات برچسب‌دار که مثل عضوها از همه‌ی سایت استفاده می‌کنند: پیش‌بینی، گفت‌وگو، دنبال کردن، گروه و پیام خصوصی. در امتیاز، جدول برترها و آمار مردم شمرده نمی‌شوند.',
          'Twenty labelled robots that use the whole site as members do: predictions, talk, follows, groups and private messages. They are counted in no rating, board or number about people.',
        )}
      >
        {t(ROBOTS_TITLE)}
      </PageTitle>
      <RobotsTabs current="crew" />
      {result.ok ? (
        <CrewOverview data={result.data} snapshot={snapshot.ok ? snapshot.data.snapshot : null} />
      ) : (
        <>
          <CrewUnread />
          {/* What they said last is another file: it can be read when their list cannot. */}
          <CrewVoice snapshot={snapshot.ok ? snapshot.data.snapshot : null} />
        </>
      )}
    </>
  );
}
