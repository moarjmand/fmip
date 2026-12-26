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
import { Badge, Card, PageTitle, fa, when } from '../../ui';

export const metadata: Metadata = { title: 'کاربران سایت' };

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
  const query = membersQueryOf(await searchParams);
  const result = await consoleMembers(membersQuery(query));
  if (!result.ok) {
    return (
      <>
        <PageTitle>کاربران سایت</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            فهرست عضوها خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که عضوی نیست. کمی بعد صفحه را دوباره باز
            کنید.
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
      <PageTitle note="حساب‌های سایت و وضعیت هر کدام. ایمیل کامل، دستگاه و پیام کسی اینجا نشان داده نمی‌شود.">
        کاربران سایت
      </PageTitle>

      <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3" aria-label="در یک نگاه">
        <Tile filter="all" query={query} label="عضو" value={fa(counts.all)}>
          {counts.new === 0
            ? 'در ۷ روز گذشته کسی عضو نشده'
            : `${fa(counts.new)} نفر در ۷ روز گذشته`}
        </Tile>
        <Tile filter="active" query={query} label="به سایت آمده" value={fa(counts.active)}>
          با حساب خود، در ۷ روز گذشته
        </Tile>
        <Tile filter="predicted" query={query} label="پیش‌بینی کرده" value={fa(counts.predicted)}>
          در ۷ روز گذشته
        </Tile>
        <Tile
          filter="review"
          query={query}
          label="نیازمند بررسی"
          value={fa(counts.review)}
          tone={counts.review > 0 ? 'text-danger' : 'text-fg'}
        >
          {counts.review > 0 ? 'گزارش یا اعتراض بی‌پاسخ' : 'گزارش یا اعتراض بی‌پاسخی نیست'}
        </Tile>
      </ul>

      <MemberSearch query={query.q} />

      <section aria-label="فهرست عضوها" className="flex flex-col gap-3">
        <nav aria-label="کدام عضوها">
          <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
            {CHIPS.map((filter) => (
              <li key={filter} className="flex-none">
                <Link
                  href={membersHref({ q: query.q, sort: query.sort, filter })}
                  aria-current={query.filter === filter ? 'true' : undefined}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm ${FOCUS} ${query.filter === filter ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
                >
                  {FILTER_WORDS[filter].chip}
                  <span className="text-xs tabular-nums">{fa(counts[filter])}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <p className="text-sm text-muted">
            {FILTER_WORDS[query.filter].what}
            {query.q !== '' && (
              <>
                {' '}
                جست‌وجوی «<bdi>{query.q}</bdi>»: {fa(data.total)} نفر.{' '}
                <Link
                  href={membersHref({ filter: query.filter, sort: query.sort })}
                  className="text-accent underline underline-offset-4"
                >
                  پاک کردن جست‌وجو
                </Link>
              </>
            )}
          </p>
          {data.total > 1 && (
            <nav aria-label="ترتیب" className="flex flex-wrap items-center gap-x-4 text-sm">
              <span className="text-xs text-caption">ترتیب:</span>
              {CONSOLE_MEMBER_SORTS.map((sort) => (
                <Link
                  key={sort}
                  href={membersHref({ q: query.q, filter: query.filter, sort })}
                  aria-current={query.sort === sort ? 'true' : undefined}
                  className={`inline-flex min-h-9 items-center ${FOCUS} ${query.sort === sort ? 'font-bold text-fg' : 'text-muted underline underline-offset-4 hover:text-fg'}`}
                >
                  {SORT_WORDS[sort]}
                </Link>
              ))}
            </nav>
          )}
        </div>

        {data.members.length === 0 ? (
          <Card>
            <p className="text-sm text-muted">
              {query.q !== ''
                ? 'عضوی با این جست‌وجو پیدا نشد.'
                : narrowed
                  ? 'اکنون هیچ عضوی در این دسته نیست.'
                  : 'هنوز کسی عضو نشده است.'}
            </p>
          </Card>
        ) : (
          <Members members={data.members} now={now} />
        )}
        <Pager
          page={data.page}
          pages={data.pages}
          hrefOf={(page) => membersHref({ ...query, page })}
          label="صفحه‌های فهرست عضوها"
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
  const { name, handle } = nameWords(member);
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
  const marks = memberMarks(member);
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
  return iso === null ? (
    <span>{words}</span>
  ) : (
    <time dateTime={iso} title={when(iso)}>
      {words}
    </time>
  );
}

/** A table from 768px; under it a card a member, with the same facts under their names. */
function Members({ members, now }: { members: ConsoleMemberRow[]; now: Date }) {
  const head = 'px-3 py-2 text-xs font-normal text-caption';
  const cell = 'px-3 py-1.5 align-middle';
  return (
    <>
      <div className="hidden overflow-x-auto rounded-card border border-default bg-surface md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">عضوهای سایت</caption>
          <thead>
            <tr>
              <th scope="col" className={`${head} text-start`}>
                عضو
              </th>
              <th scope="col" className={`${head} text-start`}>
                وضعیت
              </th>
              <th scope="col" className={`${head} text-start`}>
                آخرین بازدید
              </th>
              <th scope="col" className={`${head} text-start`}>
                عضو از
              </th>
              <th scope="col" className={`${head} text-end`}>
                پیش‌بینی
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
                  {memberMarks(member).length === 0 ? (
                    <span className="text-muted">عادی</span>
                  ) : (
                    <Marks member={member} />
                  )}
                </td>
                <td className={`${cell} whitespace-nowrap text-muted`}>
                  <Time iso={member.last_seen_at} words={sinceWords(member.last_seen_at, now)} />
                </td>
                <td className={`${cell} whitespace-nowrap text-muted`}>
                  <Time iso={member.created_at} words={joinedWords(member.created_at)} />
                </td>
                <td className={`${cell} text-end tabular-nums`}>{fa(member.predictions)}</td>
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
              <Fact name="آخرین بازدید">
                <Time iso={member.last_seen_at} words={sinceWords(member.last_seen_at, now)} />
              </Fact>
              <Fact name="عضو از">
                <Time iso={member.created_at} words={joinedWords(member.created_at)} />
              </Fact>
              <Fact name="پیش‌بینی">{fa(member.predictions)}</Fact>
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
