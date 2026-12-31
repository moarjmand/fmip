import { MemberWords } from '@/components/member-words';
import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { GatePage } from '@/components/gate-card';
import type { GroupSummary } from '@fmip/contracts';
import { fetchGroupInvites, fetchGroups, fetchMe, fetchMyGroups } from '@/lib/api';
import { languageName } from '@/lib/group-about';
import { DEFAULT_LOCALE, type Locale, UNFINISHED_LOCALES, isLocale } from '@/i18n/locales';
import { type MessageKey, attribute, t } from '@/i18n/messages';
import { pageMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';
import { MemberName } from '@/components/member-name';
import { RobotsBeside } from '@/components/robots-beside';
import { Translated } from '@/components/translated';
import { Button, Notice, TextField, controlClasses } from '@/components/ui';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return pageMetadata({
    locale,
    path: '/groups',
    title: `${t(resolved, 'groupsPage.title')} · Stadiomind`,
  });
}

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

const VISIBILITY: Record<string, MessageKey> = {
  public: 'groupsPage.row.public',
  discoverable: 'groupsPage.row.discoverable',
  invite_only: 'groupsPage.row.invite_only',
};

/** The languages the filter offers: the site's own, as the news filter does. */
const LANGUAGES: readonly string[] = ['en', ...UNFINISHED_LOCALES];

function GroupRow({ group, locale }: { group: GroupSummary; locale: string }) {
  const lang = group.language ?? undefined;
  return (
    <li className="flex flex-col gap-1 border-s-2 border-s-default ps-3">
      <Link
        href={`/${locale}/groups/${encodeURIComponent(group.slug)}`}
        className="font-medium underline"
        lang={lang}
      >
        {group.name}
      </Link>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="groups.memberCount" count={group.member_count} />
        <RobotsBeside locale={locale} count={group.robot_count} /> ·{' '}
        {VISIBILITY[group.visibility] === undefined ? (
          group.visibility
        ) : (
          <Translated locale={locale} message={VISIBILITY[group.visibility]!} />
        )}
        {group.language !== null && <> · {languageName(locale, group.language)}</>}
        {group.favourite !== null && <> · {group.favourite.name}</>}
      </p>
      {group.description !== null && (
        <MemberWords text={group.description} className="text-sm" lang={lang} />
      )}
    </li>
  );
}

/**
 * The group directory (blueprint 8.2, T-242).
 *
 * **What is here is what can be found.** An invite-only group is absent — not
 * hidden by a filter on this page, but absent from the answer and from the
 * index behind it (T-240). A discoverable one is here with its name, its
 * description and how many members it has, and nothing about who they are:
 * found, not read, which is the whole reason there are three visibilities and
 * not two.
 */
export default async function GroupsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  // A guest sees what the page is for and the two ways in (T-1736, D-358).
  if (me === null) return <GatePage locale={locale} route="/groups" />;

  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const search = attribute(resolved, 'groupsPage.search');
  const term = first(query.q).trim();
  // The directory's filters (T-1022) go to the API as they came; what it
  // could read comes back in `filters`, and that is what the page shows.
  const filterQuery = {
    language: first(query.language).trim(),
    team: first(query.team).trim(),
    competition: first(query.competition).trim(),
  };
  const [found, mine, invites] = await Promise.all([
    fetchGroups(term, cookie, filterQuery),
    fetchMyGroups(cookie),
    fetchGroupInvites(cookie),
  ]);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-8 p-8">
      <h1 className="text-2xl font-semibold">
        <Translated locale={locale} message="groupsPage.title" />
      </h1>

      {invites.ok && invites.data.invites.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="group-invites">
          <h2 className="text-lg font-semibold">
            <Translated locale={locale} message="groupsPage.invited" />
          </h2>
          <ul className="flex flex-col gap-3">
            {invites.data.invites.map((invite) => (
              <li key={invite.group.slug} className="flex flex-col gap-1">
                <Link
                  href={`/${locale}/groups/${encodeURIComponent(invite.group.slug)}`}
                  className="font-medium underline"
                >
                  {invite.group.name}
                </Link>
                <p className="text-sm text-muted">
                  <Translated locale={locale} message="groupsPage.invitedBy" />{' '}
                  <MemberName locale={locale} member={{ username: invite.invited_by }} />
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2" data-testid="my-groups">
        <h2 className="text-lg font-semibold">
          <Translated locale={locale} message="groupsPage.yours" />
        </h2>
        {!mine.ok ? (
          <Notice tone="danger" data-testid="my-groups-unreachable">
            <Translated locale={locale} message="groupsPage.yoursUnreachable" />
          </Notice>
        ) : mine.data.groups.length === 0 ? (
          <p className="text-sm text-muted" data-testid="my-groups-none">
            <Translated locale={locale} message="groupsPage.yoursNone" />
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {mine.data.groups.map((group) => (
              <GroupRow key={group.slug} group={group} locale={locale} />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" data-testid="group-directory">
        <h2 className="text-lg font-semibold">
          <Translated locale={locale} message="groupsPage.find" />
        </h2>
        <form action={`/${locale}/groups`} className="flex flex-wrap items-center gap-2">
          {filterQuery.team !== '' && <input type="hidden" name="team" value={filterQuery.team} />}
          {filterQuery.competition !== '' && (
            <input type="hidden" name="competition" value={filterQuery.competition} />
          )}
          <label className="flex items-center gap-2 text-sm">
            <Translated locale={locale} message="groups.filter.language" />
            <select
              name="language"
              defaultValue={filterQuery.language}
              className={controlClasses('sm')}
              data-testid="group-language-filter"
            >
              {/* An <option> holds text, not markup, so the words come as text. */}
              <option value="">{t(resolved, 'groups.filter.anyLanguage')}</option>
              {LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {languageName(locale, language)}
                </option>
              ))}
            </select>
          </label>
          <TextField
            label={<Translated locale={locale} message="groupsPage.search" />}
            hideLabel
            id="group-search"
            name="q"
            type="search"
            size="sm"
            defaultValue={term}
            placeholder={search.text}
            lang={search.lang}
            data-testid="group-search"
          />
          <Button type="submit" variant="ghost" size="sm">
            <Translated locale={locale} message="messagesPage.search.submit" />
          </Button>
        </form>

        {found.ok && found.data.filters?.favourite != null && (
          <p className="text-sm" data-testid="group-favourite-filter">
            <Translated locale={locale} message="groups.filter.showing" />{' '}
            {found.data.filters.favourite.name} ·{' '}
            <Link href={`/${locale}/groups`} className="underline">
              <Translated locale={locale} message="groups.filter.clear" />
            </Link>
          </p>
        )}

        {!found.ok ? (
          <Notice tone="danger" data-testid="group-directory-unreachable">
            <Translated locale={locale} message="groupsPage.directoryUnreachable" />
          </Notice>
        ) : found.data.groups.length === 0 ? (
          <p className="text-sm text-muted" data-testid="group-directory-none">
            <Translated
              locale={locale}
              message={term === '' ? 'groupsPage.directoryNone' : 'groupsPage.directoryNoMatch'}
            />
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {found.data.groups.map((group) => (
              <GroupRow key={group.slug} group={group} locale={locale} />
            ))}
          </ul>
        )}
        <p className="text-sm text-muted" data-testid="group-directory-note">
          <Translated locale={locale} message="groupsPage.directoryNote" />
        </p>
      </section>
    </main>
  );
}
