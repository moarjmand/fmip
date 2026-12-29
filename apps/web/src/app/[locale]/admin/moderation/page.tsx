import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { redirect } from 'next/navigation';
import { GroupModerationQueue } from '@/components/group-moderation';
import { IncidentSwitches } from '@/components/incident-switches';
import { MemberAppeals } from '@/components/member-appeals';
import { ModerationQueue } from '@/components/moderation-queue';
import { fetchAdminIncident, fetchMe, fetchModerationQueue } from '@/lib/api';
import { pageMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { Notice } from '@/components/ui';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return pageMetadata({
    locale,
    path: '/admin/moderation',
    title: 'Moderation queue',
    description: 'Open reports, grouped by member.',
    index: false,
  });
}

/**
 * The moderation queue on the web (blueprint 16, T-610), over the API of T-212.
 *
 * The role is checked by the API, not here: a page that decided for itself who
 * may moderate would be a second gate, and the one in the browser is the one
 * that goes stale. A member without the role gets 403 and is told so.
 */
export default async function ModerationPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  if (me === null) redirect(`/${locale}/login?next=/${locale}/admin/moderation`);

  const [result, incident] = await Promise.all([
    fetchModerationQueue(cookie),
    // Administrators only (T-2016, D-488); a moderator's 403 leaves it out.
    fetchAdminIncident(cookie),
  ]);

  return (
    // T-2102: the moderation pages are written in English only; under /fa they
    // still read left to right. Members' own words set their direction themselves.
    <main dir="ltr" lang="en" className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <p className="text-sm">
        <Link href={`/${locale}/admin`} className="underline">
          ← Admin
        </Link>
      </p>
      <h1 className="text-2xl font-semibold">Reports waiting for a decision</h1>

      {incident.ok && <IncidentSwitches pageLocale={locale} incident={incident.data} />}

      {result.ok || result.status !== 403 ? (
        <ModerationQueue
          locale={locale}
          subjects={result.ok ? result.data.subjects : []}
          assistant={result.ok ? result.data.assistant : { state: 'absent' }}
          openTotal={result.ok ? result.data.open_total : 0}
          byRobots={result.ok ? result.data.open_by_robots : 0}
          reachable={result.ok}
        />
      ) : null}

      {result.ok && (
        <section className="flex flex-col gap-3" data-testid="moderation-groups-section">
          <h2 className="text-lg font-semibold">Reports about groups</h2>
          <GroupModerationQueue locale={locale} groups={result.data.groups} />
        </section>
      )}

      {result.ok && (
        // T-1973: members' appeals of sanctions and decisions, read here.
        <section className="flex flex-col gap-3" data-testid="moderation-appeals-section">
          <h2 className="text-lg font-semibold">Appeals from members</h2>
          <MemberAppeals locale={locale} appeals={result.data.appeals} showMember />
        </section>
      )}

      {result.ok || result.status !== 403 ? null : (
        // "You may not see this" and "nothing is waiting" are different facts.
        <Notice tone="warning" data-testid="moderation-queue-forbidden">
          The moderation queue needs the moderator or administrator role.
        </Notice>
      )}
    </main>
  );
}
