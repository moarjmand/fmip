import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import type { ConsoleMemberFilter, ConsoleMemberRow } from '@fmip/contracts';
import { CONSOLE_MEMBER_SORTS } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleMembers } from '@/lib/console-api';
import { MemberSearch } from '../../member-search';
import {
  FILTER_WORDS,
  type MembersPageQuery,
  SORT_WORDS,
  joinedWords,
  memberMarks,
  membersHref,
  membersQuery,
  membersQueryOf,
  sinceWords,
  nameWords,
} from '../../member-words';
import { Pager } from '../../pager';
import { Badge, Card, PageTitle } from '../../ui';
import { useT } from '#console-t';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('کاربران سایت', 'Site members') };
}

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The filters with no tile of their own, and the way back to everyone. */
const CHIPS: ConsoleMemberFilter[] = [
  'all',
  'new',
  'unverified',
  'no_prediction',
  'quiet',
  'restricted',
  'roles',
  'deleted',
];

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/**
 * Who has an account on the site (T-2288, D-575): how many and how each
 * stands, the ones waiting on a person first to find, and the way to each
 * member's page. Every number is the length of the list it opens. An address
 * is never here: a whole one can be looked up, and opens its member.
 */
export default async function ConsoleMembersPage({ searchParams }: Props) {
  const t = await consoleT();
  const query = membersQueryOf(await searchParams);
  const result = await consoleMembers(membersQuery(query));
  if (!result.ok) {
    return (
      <>
        <PageTitle>{t('کاربران سایت', 'Site members')}</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'فهرست عضوها خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که عضوی نیست. کمی بعد صفحه را دوباره باز کنید.',
              'The member list could not be read; that means we do not know, not that there are no members. Open the page again shortly.',
            )}
          </p>
        </Card>
      </>
    );
  }
  const { data } = result;
  const now = new Date(data.generated_at);
  const { counts } = data;
  const narrowed = query.q !== '' || query.filter !== 'all';
  return (
    <>
      <PageTitle
        note={t(
          'حساب‌های سایت و وضعیت هر کدام. ایمیل کامل، دستگاه و پیام کسی اینجا نشان داده نمی‌شود.',
          'The site’s accounts and how each one stands. No one’s full e-mail, devices or messages are shown here.',
        )}
      >
        {t('کاربران سایت', 'Site members')}
      </PageTitle>

      <ul
        className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3"
        aria-label={t('در یک نگاه', 'At a glance')}
      >
        <Tile filter="all" query={query} label={t('عضو', 'Members')} value={t.n(counts.all)}>
          {counts.new === 0
            ? t('در ۷ روز گذشته کسی عضو نشده', 'No one joined in the last 7 days')
            : t(
                `${t.n(counts.new)} نفر در ۷ روز گذشته`,
                `${plural(counts.new, 'person', 'people')} in the last 7 days`,
              )}
        </Tile>
        <Tile
          filter="active"
          query={query}
          label={t('به سایت آمده', 'Came to the site')}
          value={t.n(counts.active)}
        >
          {t('با حساب خود، در ۷ روز گذشته', 'With their account, in the last 7 days')}
        </Tile>
        <Tile
          filter="predicted"
          query={query}
          label={t('پیش‌بینی کرده', 'Made a prediction')}
          value={t.n(counts.predicted)}
        >
          {t('در ۷ روز گذشته', 'In the last 7 days')}
        </Tile>
        <Tile
          filter="review"
          query={query}
          label={t('نیازمند بررسی', 'Needs review')}
          value={t.n(counts.review)}
          tone={counts.review > 0 ? 'text-danger' : 'text-fg'}
        >
          {counts.review > 0
            ? t('گزارش یا اعتراض بی‌پاسخ', 'Report or appeal unanswered')
            : t('گزارش یا اعتراض بی‌پاسخی نیست', 'No report or appeal is unanswered')}
        </Tile>
      </ul>

      <MemberSearch query={query.q} />

      <section aria-label={t('فهرست عضوها', 'Member list')} className="flex flex-col gap-3">
        <nav aria-label={t('کدام عضوها', 'Which members')}>
          <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
            {CHIPS.map((filter) => (
              <li key={filter} className="flex-none">
                <Link
                  href={membersHref({ q: query.q, sort: query.sort, filter })}
                  aria-current={query.filter === filter ? 'true' : undefined}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm ${FOCUS} ${query.filter === filter ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
                >
                  {t(FILTER_WORDS[filter].chip)}
                  <span className="text-xs tabular-nums">{t.n(counts[filter])}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <p className="text-sm text-muted">
            {t(FILTER_WORDS[query.filter].what)}
            {query.q !== '' && (
              <>
                {' '}
                {t(
                  <>
                    جست‌وجوی «<bdi>{query.q}</bdi>»: {t.n(data.total)} نفر.{' '}
                    <Link
                      href={membersHref({ filter: query.filter, sort: query.sort })}
                      className="text-accent underline underline-offset-4"
                    >
                      پاک کردن جست‌وجو
                    </Link>
                  </>,
                  <>
                    Search for “<bdi>{query.q}</bdi>”: {plural(data.total, 'person', 'people')}.{' '}
                    <Link
                      href={membersHref({ filter: query.filter, sort: query.sort })}
                      className="text-accent underline underline-offset-4"
                    >
                      {' '}
                      Clear search{' '}
                    </Link>
                  </>,
                )}
              </>
            )}
          </p>
          {data.total > 1 && (
            <nav
              aria-label={t('ترتیب', 'Order')}
              className="flex flex-wrap items-center gap-x-4 text-sm"
            >
              <span className="text-xs text-caption">{t('ترتیب:', 'Order:')}</span>
              {CONSOLE_MEMBER_SORTS.map((sort) => (
                <Link
                  key={sort}
                  href={membersHref({ q: query.q, filter: query.filter, sort })}
                  aria-current={query.sort === sort ? 'true' : undefined}
                  className={`inline-flex min-h-9 items-center ${FOCUS} ${query.sort === sort ? 'font-bold text-fg' : 'text-muted underline underline-offset-4 hover:text-fg'}`}
                >
                  {t(SORT_WORDS[sort])}
                </Link>
              ))}
            </nav>
          )}
        </div>

        {data.members.length === 0 ? (
          <Card>
            <p className="text-sm text-muted">
              {query.q !== ''
                ? t('عضوی با این جست‌وجو پیدا نشد.', 'No member was found for this search.')
                : narrowed
                  ? t(
                      'اکنون هیچ عضوی در این دسته نیست.',
                      'There is no member in this group right now.',
                    )
                  : t('هنوز کسی عضو نشده است.', 'No one has joined yet.')}
            </p>
          </Card>
        ) : (
          <Members members={data.members} now={now} />
        )}
        <Pager
          page={data.page}
          pages={data.pages}
          hrefOf={(page) => membersHref({ ...query, page })}
          label={t('صفحه‌های فهرست عضوها', 'Member list pages')}
        />
      </section>
    </>
  );
}

/** A figure that opens the list it counts. */
function Tile({
  filter,
  query,
  label,
  value,
  tone = 'text-fg',
  children,
}: {
  filter: ConsoleMemberFilter;
  query: Required<MembersPageQuery>;
  label: string;
  value: string;
  tone?: string;
  children: ReactNode;
}) {
  const current = query.filter === filter && query.q === '';
  return (
    <li>
      <Link
        href={membersHref({ filter })}
        aria-current={current ? 'true' : undefined}
        className={`flex h-full flex-col rounded-card border bg-surface p-3 hover:bg-surface-raised md:p-4 ${FOCUS} ${current ? 'border-fg' : 'border-default'}`}
      >
        <span className="text-sm font-semibold text-muted">{label}</span>
        <span className={`text-2xl font-bold tabular-nums md:text-3xl ${tone}`}>{value}</span>
        <span className="mt-1 text-xs text-muted">{children}</span>
      </Link>
    </li>
  );
}

function Name({ member }: { member: ConsoleMemberRow }) {
  const t = useT();
  const { name, handle } = nameWords(member, t);
  return (
    <Link
      href={`/members/${member.id}`}
      className={`group flex min-h-touch max-w-full flex-col justify-center ${FOCUS}`}
    >
      <bdi className="self-start max-w-full truncate font-bold text-fg group-hover:underline">
        {name}
      </bdi>
      {handle !== null && (
        <bdi dir="ltr" className="self-start truncate text-xs text-muted">
          {handle}
        </bdi>
      )}
    </Link>
  );
}

function Marks({ member }: { member: ConsoleMemberRow }) {
  const t = useT();
  const marks = memberMarks(member, t);
  if (marks.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {marks.map((mark) => (
        <Badge key={mark.key} tone={mark.tone}>
          {mark.words}
        </Badge>
      ))}
    </span>
  );
}

function Time({ iso, words }: { iso: string | null; words: string }) {
  const t = useT();
  return iso === null ? (
    <span>{words}</span>
  ) : (
    <time dateTime={iso} title={t.when(iso)}>
      {words}
    </time>
  );
}

/** A table from 768px; under it a card a member, with the same facts under their names. */
function Members({ members, now }: { members: ConsoleMemberRow[]; now: Date }) {
  const t = useT();
  const head = 'px-3 py-2 text-xs font-normal text-caption';
  const cell = 'px-3 py-1.5 align-middle';
  return (
    <>
      <div className="hidden overflow-x-auto rounded-card border border-default bg-surface md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('عضوهای سایت', 'Site members')}</caption>
          <thead>
            <tr>
              <th scope="col" className={`${head} text-start`}>
                {t('عضو', 'Member')}
              </th>
              <th scope="col" className={`${head} text-start`}>
                {t('وضعیت', 'Status')}
              </th>
              <th scope="col" className={`${head} text-start`}>
                {t('آخرین بازدید', 'Last seen')}
              </th>
              <th scope="col" className={`${head} text-start`}>
                {t('عضو از', 'Member since')}
              </th>
              <th scope="col" className={`${head} text-end`}>
                {t('پیش‌بینی', 'Predictions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.id} className="border-t border-default hover:bg-surface-raised">
                <th scope="row" className={`${cell} max-w-60 text-start font-normal`}>
                  <Name member={member} />
                </th>
                <td className={cell}>
                  {memberMarks(member, t).length === 0 ? (
                    <span className="text-muted">{t('عادی', 'Normal')}</span>
                  ) : (
                    <Marks member={member} />
                  )}
                </td>
                <td className={`${cell} whitespace-nowrap text-muted`}>
                  <Time iso={member.last_seen_at} words={sinceWords(member.last_seen_at, now, t)} />
                </td>
                <td className={`${cell} whitespace-nowrap text-muted`}>
                  <Time iso={member.created_at} words={joinedWords(member.created_at, t)} />
                </td>
                <td className={`${cell} text-end tabular-nums`}>{t.n(member.predictions)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="flex flex-col gap-2 md:hidden">
        {members.map((member) => (
          <li key={member.id} className="rounded-card border border-default bg-surface p-3">
            <Name member={member} />
            <Marks member={member} />
            <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
              <Fact name={t('آخرین بازدید', 'Last seen')}>
                <Time iso={member.last_seen_at} words={sinceWords(member.last_seen_at, now, t)} />
              </Fact>
              <Fact name={t('عضو از', 'Member since')}>
                <Time iso={member.created_at} words={joinedWords(member.created_at, t)} />
              </Fact>
              <Fact name={t('پیش‌بینی', 'Predictions')}>{t.n(member.predictions)}</Fact>
            </dl>
          </li>
        ))}
      </ul>
    </>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-caption">{name}</dt>
      <dd className="text-fg">{children}</dd>
    </div>
  );
}
