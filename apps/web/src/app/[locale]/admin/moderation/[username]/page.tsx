import type { Metadata } from 'next';
import { isRobotMember } from '@fmip/contracts';
import Link from '@/components/ui/link';
import { redirect } from 'next/navigation';
import { MemberAppeals } from '@/components/member-appeals';
import { MemberItems } from '@/components/member-items';
import { MemberModerationHistoryView } from '@/components/member-moderation-history';
import { fetchMe, fetchMemberModerationHistory } from '@/lib/api';
import { pageMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { Notice } from '@/components/ui';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; username: string }>;
}): Promise<Metadata> {
  const { locale, username } = await params;
  return pageMetadata({
    locale,
    path: `/admin/moderation/${username}`,
    title: 'Moderation history',
    description: 'Reports, decisions and restrictions for one member.',
    index: false,
  });
}

/**
 * One member's moderation history (T-611), over `GET /admin/moderation/members/:username`.
 * The role is the API's to check; a 403 is said, a 404 is said, and neither is
 * shown as a clean record.
 */
export default async function MemberModerationPage({
  params,
}: {
  params: Promise<{ locale: string; username: string }>;
}) {
  const { locale, username: raw } = await params;
  const username = decodeURIComponent(raw);
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  if (me === null) {
    redirect(`/${locale}/login?next=/${locale}/admin/moderation/${encodeURIComponent(username)}`);
  }

  const result = await fetchMemberModerationHistory(username, cookie);

  return (
    // T-2102: the moderation pages are written in English only; under /fa they
    // still read left to right. Members' own words set their direction themselves.
    <main dir="ltr" lang="en" className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <p className="text-sm">
        <Link href={`/${locale}/admin/moderation`} className="underline">
          ← Moderation queue
        </Link>
      </p>
      <h1 className="text-2xl font-semibold">
        <Link href={`/${locale}/u/${encodeURIComponent(username)}`} className="underline">
          <bdi dir="ltr">@{username}</bdi>
        </Link>
      </h1>

      {result.ok ? (
        <>
          <MemberModerationHistoryView locale={locale} history={result.data} />
          {/* T-2078: one item at a time, by a decision naming it. */}
          {/* A robot writes no message and no post: nothing to take down (D-650). */}
          {!isRobotMember(username.toLowerCase()) && (
            <MemberItems
              locale={locale}
              username={username}
              items={result.data.recent_items}
              reports={result.data.reports_about_them}
            />
          )}
          {/* T-1973 (D-464): their appeals, read by a person. */}
          <section className="flex flex-col gap-2" data-testid="moderation-history-appeals">
            <h2 className="text-lg font-semibold">Their appeals</h2>
            <MemberAppeals locale={locale} appeals={result.data.appeals} />
          </section>
        </>
      ) : result.status === 403 ? (
        <Notice tone="warning" data-testid="moderation-history-forbidden">
          A member&apos;s moderation history needs the moderator or administrator role.
        </Notice>
      ) : result.status === 404 ? (
        <Notice tone="warning" data-testid="moderation-history-missing">
          There is no member with that username.
        </Notice>
      ) : (
        <Notice tone="danger" data-testid="moderation-history-unreachable">
          This history cannot be shown right now.
        </Notice>
      )}
    </main>
  );
}
