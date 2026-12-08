import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { redirect } from 'next/navigation';
import { MatchNotesAdmin } from '@/components/match-notes-admin';
import { fetchFixtureNotes, fetchMe } from '@/lib/api';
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
    path: '/admin/match-notes',
    title: 'Match notes',
    description: "An editor's sourced notes on match pages.",
    index: false,
  });
}

/**
 * An editor's sourced notes on match pages (T-1987, D-473), over the audited
 * API. The role is the API's to check; a 403 is said rather than shown as an
 * empty list. The notes shown on match pages by default; `?withdrawn=1` the
 * withdrawn ones, a list of their own.
 */
export default async function MatchNotesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ withdrawn?: string | string[] }>;
}) {
  const { locale } = await params;
  const { withdrawn } = await searchParams;
  const showing = withdrawn === '1' ? 'withdrawn' : 'shown';
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  if (me === null) redirect(`/${locale}/login?next=/${locale}/admin/match-notes`);

  const result = await fetchFixtureNotes(cookie, showing);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <p className="text-sm">
        <Link href={`/${locale}/admin`} className="underline">
          ← Admin
        </Link>
      </p>
      <h1 className="text-2xl font-semibold">Match notes</h1>

      {result.ok || result.status !== 403 ? (
        <MatchNotesAdmin
          locale={locale}
          showing={showing}
          notes={result.ok ? result.data.notes : []}
          more={result.ok && result.data.more}
          reachable={result.ok}
        />
      ) : (
        <Notice tone="warning" data-testid="match-notes-forbidden">
          Writing a note on a match page needs the editor or administrator role.
        </Notice>
      )}
    </main>
  );
}
