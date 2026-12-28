import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import type { ConsoleMemberModeration, ConsoleMemberResponse } from '@fmip/contracts';
import { CONSOLE_MEMBER_HISTORY_SHOWN } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleMember } from '@/lib/console-api';
import { MemberActions } from '../../../member-actions';
import { siteUrl } from '@/lib/seo';
import {
  ANSWER_WORDS,
  MAIL_WORDS,
  OUTCOME_WORDS,
  REASON_WORDS,
  SCOPE_WORDS,
  historyWords,
  isModeration,
  joinedWords,
  languageWords,
  memberMarks,
  nameWords,
  roleWords,
  sinceWords,
} from '../../../member-words';
import { Badge, Card, PageTitle, Stat } from '../../../ui';
import { useT } from '#console-t';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import { written } from '../../../markdown';

/** No name here: a browser keeps its tabs' titles in its history. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('عضو سایت', 'Site member') };
}

type Props = { params: Promise<{ id: string }> };

const LINK =
  'inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/**
 * One member of the site (T-2288, D-575): how the account stands, what waits
 * on a person, what they do on the site in counts, and what moderators and
 * administrators did, and what may be done (T-2289, `MemberActions`). Their
 * address is masked, and no device, message, single prediction or reporter is
 * named. A part that could not be read says so.
 */
export default async function ConsoleMemberPage({ params }: Props) {
  const t = await consoleT();
  const { id } = await params;
  const result = await consoleMember(id);
  if (!result.ok && result.status === 404) notFound();
  if (!result.ok) {
    return (
      <>
        <Back />
        <PageTitle>{t('عضو سایت', 'Site member')}</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'اطلاعات این عضو اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.',
              'This member’s details cannot be read right now; open the page again shortly.',
            )}
          </p>
        </Card>
      </>
    );
  }
  const { data } = result;
  const { member } = data;
  const deleted = member.status === 'deleted';
  const marks = memberMarks(member, t);
  const { name, handle } = nameWords(member, t);
  // The moderators' decisions are listed with their reports; twice would be noise.
  const history =
    data.moderation === null
      ? data.history
      : (data.history?.filter((entry) => !isModeration(entry.action)) ?? null);
  return (
    <>
      <Back />
      <header className="flex flex-col gap-2">
        <div className="flex flex-col">
          <h1 className="text-xl font-bold break-words text-fg">
            <bdi>{name}</bdi>
          </h1>
          {handle !== null && (
            <bdi dir="ltr" className="self-start text-sm text-muted">
              {handle}
            </bdi>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="flex flex-wrap gap-1">
            {marks.length === 0 ? (
              <Badge>{t('عادی', 'Normal')}</Badge>
            ) : (
              marks.map((mark) => (
                <Badge key={mark.key} tone={mark.tone}>
                  {mark.words}
                </Badge>
              ))
            )}
          </span>
          {member.status === 'active' && (
            <a
              href={`${siteUrl()}/${t.lang}/u/${member.username}`}
              target="_blank"
              rel="noreferrer"
              className={LINK}
            >
              {t('صفحه‌ی او در سایت', 'Their page on the site')}
            </a>
          )}
        </div>
      </header>

      <Waiting member={member} />

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Account data={data} />
        <Card title={t('فعالیت', 'Activity')}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label={t('پیش‌بینی، همه', 'Predictions, all')} value={t.n(member.predictions)} />
            <Stat
              label={t('پیش‌بینی، ۲۸ روز', 'Predictions, 28 days')}
              value={t.n(data.activity.predictions_28d)}
            />
            {/* Deletion clears these: a nought then would be a made-up one (rule 3). */}
            {!deleted && (
              <>
                <Stat label={t('دنبال‌شده', 'Following')} value={t.n(data.activity.follows)} />
                <Stat label={t('دوست', 'Friends')} value={t.n(data.activity.friends)} />
                <Stat label={t('گروه', 'Groups')} value={t.n(data.activity.groups)} />
              </>
            )}
          </div>
          <p className="mt-3 text-sm text-muted">
            {data.activity.last_predicted_at === null
              ? t('هنوز پیش‌بینی‌ای نکرده است.', 'Has made no prediction yet.')
              : t(
                  `آخرین پیش‌بینی: ${t.when(data.activity.last_predicted_at)}.`,
                  `Last prediction: ${t.when(data.activity.last_predicted_at)}.`,
                )}{' '}
            {t(
              'فقط شمارش‌ها اینجاست؛ خود پیش‌بینی‌ها و پیام‌ها نشان داده نمی‌شوند.',
              'Only counts are here; the predictions and messages themselves are not shown.',
            )}
          </p>
        </Card>
      </div>

      {!deleted && (
        <Card title={t('اقدام‌ها', 'Actions')}>
          <MemberActions
            view={{
              id: member.id,
              acting: data.acting,
              suspended: member.status === 'suspended',
              verified: member.email_verified,
              sessions: data.sessions,
            }}
          />
        </Card>
      )}

      <Card title={t('گزارش‌ها و محدودیت‌ها', 'Reports and restrictions')}>
        {data.moderation === null ? (
          <p role="alert" className="text-sm text-danger">
            {t(
              'گزارش‌ها و محدودیت‌های این عضو خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که چیزی نیست.',
              'This member’s reports and restrictions could not be read; that means we do not know, not that there is nothing.',
            )}
          </p>
        ) : (
          <Moderation moderation={data.moderation} />
        )}
      </Card>

      <Card title={t('کارهایی که روی این حساب شده', 'Actions taken on this account')}>
        {history === null ? (
          <p role="alert" className="text-sm text-danger">
            {t(
              'کارنامه‌ی این حساب خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که کاری نشده.',
              'This account’s log could not be read; that means we do not know, not that nothing was done.',
            )}
          </p>
        ) : history.length === 0 ? (
          <p className="text-sm text-muted">
            {t(
              'جز آنچه بالا آمده، کاری روی این حساب ثبت نشده است.',
              'Apart from what is shown above, no action on this account is recorded.',
            )}
          </p>
        ) : (
          <ul className="flex flex-col">
            {history.map((entry, i) => {
              const words = historyWords(entry.action, entry.status, t);
              return (
                <Entry key={`${entry.at}-${i}`} at={entry.at} text={entry.reason}>
                  {words ?? <bdi dir="ltr">{entry.action}</bdi>}
                  <span className="font-normal text-muted">
                    {' '}
                    ·{' '}
                    {entry.actor === null ? (
                      t('خود عضو', 'The member')
                    ) : (
                      <bdi dir="ltr">{entry.actor}</bdi>
                    )}
                  </span>
                </Entry>
              );
            })}
          </ul>
        )}
        {(data.history?.length ?? 0) >= CONSOLE_MEMBER_HISTORY_SHOWN && (
          <p className="mt-3 text-sm text-muted">
            {t(
              <>فقط {t.n(CONSOLE_MEMBER_HISTORY_SHOWN)} کار آخر خوانده شده است.</>,
              <>Only the last {plural(CONSOLE_MEMBER_HISTORY_SHOWN, 'action')} have been read.</>,
            )}
          </p>
        )}
      </Card>
      {deleted && (
        <p className="text-sm text-muted">
          {t(
            'این حساب حذف شده است: نام، ایمیل، ورودها، دنبال‌شده‌ها و دوستی‌هایش پاک شده‌اند. آنچه مانده برای درست ماندن نتیجه‌ها و کارنامه‌هاست.',
            'This account is deleted: its name, e-mail, sign-ins, follows and friendships are erased. What remains keeps results and track records correct.',
          )}
        </p>
      )}
    </>
  );
}

function Back() {
  const t = useT();
  return (
    <Link href="/members" className={`${LINK} self-start`}>
      {t('همه‌ی کاربران', 'All members')}
    </Link>
  );
}

/** What a person has to answer, said before anything else. */
function Waiting({ member }: { member: ConsoleMemberResponse['member'] }) {
  const t = useT();
  if (member.open_reports + member.open_appeals === 0) return null;
  const waits = [
    member.open_reports > 0
      ? t(`${t.n(member.open_reports)} گزارش`, `${plural(member.open_reports, 'report')}`)
      : null,
    member.open_appeals > 0
      ? t(`${t.n(member.open_appeals)} اعتراض`, `${plural(member.open_appeals, 'appeal')}`)
      : null,
  ].filter((words) => words !== null);
  return (
    <section
      aria-label={t('منتظر پاسخ', 'Waiting for an answer')}
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card border border-danger bg-surface p-4"
    >
      <p className="text-sm font-bold text-fg">
        {t(<>{waits.join(' و ')} بی‌پاسخ مانده است.</>, <>Unanswered: {waits.join(' and ')}.</>)}
      </p>
      <a
        href={`${siteUrl()}/${t.lang}/admin/moderation`}
        target="_blank"
        rel="noreferrer"
        className={LINK}
      >
        {t('رسیدگی در بخش ناظران سایت', 'Handle it in the site’s moderator area')}
      </a>
    </section>
  );
}

function Account({ data }: { data: ConsoleMemberResponse }) {
  const t = useT();
  const { member } = data;
  const now = new Date(data.generated_at);
  const mail = data.verification_mail;
  return (
    <Card title={t('حساب', 'Account')}>
      <dl className="flex flex-col text-sm">
        <Line name={t('ایمیل', 'E-mail')}>
          {data.email_masked === null ? (
            t('پاک شده است', 'Erased')
          ) : (
            <>
              <bdi dir="ltr" className="break-all">
                {data.email_masked}
              </bdi>
              <span className="block text-xs text-muted">
                {data.email_verified_at === null
                  ? t('تأیید نشده', 'Not verified')
                  : t(
                      `تأییدشده در ${t.when(data.email_verified_at, false)}`,
                      `Verified on ${t.when(data.email_verified_at, false)}`,
                    )}
              </span>
            </>
          )}
        </Line>
        {data.email_verified_at === null && data.email_masked !== null && (
          <Line name={t('ایمیل تأیید', 'Verification e-mail')}>
            {mail === null
              ? t(
                  'سابقه‌ای نیست؛ سابقه‌ی فرستادن حدود یک هفته نگه داشته می‌شود',
                  'No record; records of sending are kept for about a week',
                )
              : t(
                  `${t(MAIL_WORDS[mail.outcome])}، ${t.when(mail.at)}`,
                  `${t(MAIL_WORDS[mail.outcome])}, ${t.when(mail.at)}`,
                )}
          </Line>
        )}
        <Line name={t('عضو از', 'Member since')}>{joinedWords(member.created_at, t)}</Line>
        {member.status !== 'deleted' && (
          <>
            <Line name={t('آخرین بازدید', 'Last seen')}>
              {member.last_seen_at === null ? (
                t('بازدیدی نگه داشته نشده است', 'No visit is kept')
              ) : (
                <>
                  {sinceWords(member.last_seen_at, now, t)}
                  <span className="block text-xs text-muted">{t.when(member.last_seen_at)}</span>
                </>
              )}
            </Line>
            <Line name={t('ورودهای باز', 'Open sign-ins')}>
              {data.sessions === 0
                ? t('ندارد', 'None')
                : t(
                    `${t.n(data.sessions)} دستگاه یا مرورگر`,
                    `${plural(data.sessions, 'device or browser', 'devices or browsers')}`,
                  )}
            </Line>
            <Line name={t('اعلان', 'Notifications')}>
              {data.push_devices === 0
                ? t('روشن نکرده است', 'Has not turned them on')
                : t(
                    `روی ${t.n(data.push_devices)} دستگاه روشن`,
                    `On for ${plural(data.push_devices, 'device')}`,
                  )}
            </Line>
            <Line name={t('زبان', 'Language')}>
              {data.language === null
                ? t('پاک شده است', 'Erased')
                : languageWords(data.language, t)}
            </Line>
            <Line name={t('نقش در سایت', 'Role on the site')}>
              {data.role_grants.length === 0 ? (
                t('ندارد', 'None')
              ) : (
                <ul className="flex flex-col gap-1">
                  {data.role_grants.map((grant) => (
                    <li key={grant.role}>
                      {roleWords(grant.role, t)}
                      <span className="block text-xs text-muted">
                        {t(
                          <>از {t.when(grant.granted_at, false)}</>,
                          <>since {t.when(grant.granted_at, false)}</>,
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Line>
          </>
        )}
      </dl>
    </Card>
  );
}

function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 border-t border-default py-2 first:border-t-0 first:pt-0 last:pb-0">
      <dt className="text-muted">{name}</dt>
      <dd className="min-w-0 text-fg">{children}</dd>
    </div>
  );
}

function Entry({
  at,
  text,
  answer,
  dayOnly = false,
  children,
}: {
  at: string;
  text?: string;
  answer?: string;
  /** `at` is a day: no hour is known, and none is made up. */
  dayOnly?: boolean;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <li className="flex flex-col gap-0.5 border-t border-default py-2.5 text-sm first:border-t-0 first:pt-0 last:pb-0">
      <p className="font-bold text-fg">{children}</p>
      {text !== undefined && text !== '' && (
        <p className="break-words whitespace-pre-line text-muted" {...written(text)}>
          {text}
        </p>
      )}
      {answer !== undefined && (
        <p className="break-words whitespace-pre-line text-muted">
          {t(
            <>
              پاسخ: <bdi>{answer}</bdi>
            </>,
            <>
              Answer: <bdi>{answer}</bdi>
            </>,
          )}
        </p>
      )}
      <time dateTime={at} className="text-xs text-caption">
        {t.when(at, !dayOnly)}
      </time>
    </li>
  );
}

function Moderation({ moderation }: { moderation: ConsoleMemberModeration }) {
  const t = useT();
  const { reports, decisions, sanctions, appeals } = moderation;
  if (reports.length + decisions.length + sanctions.length + appeals.length === 0)
    return (
      <p className="text-sm text-muted">
        {t(
          'گزارش، محدودیت یا تصمیمی درباره‌ی این عضو نیست.',
          'There is no report, restriction or decision about this member.',
        )}
      </p>
    );
  return (
    <div className="flex flex-col gap-5">
      {appeals.length > 0 && (
        <Part title={t('اعتراض‌های او', 'Their appeals')} count={appeals.length}>
          {appeals.map((appeal) => (
            <Entry
              key={appeal.id}
              at={appeal.created_at}
              text={appeal.body ?? undefined}
              answer={appeal.answer?.reason}
            >
              {appeal.answer !== null ? (
                t(ANSWER_WORDS[appeal.answer.outcome])
              ) : (
                <span className="text-danger">
                  {appeal.overdue
                    ? t(
                        'بی‌پاسخ؛ از مهلت قول‌داده‌شده گذشته',
                        'Unanswered; past the promised deadline',
                      )
                    : t('بی‌پاسخ', 'Unanswered')}
                </span>
              )}
            </Entry>
          ))}
        </Part>
      )}
      {reports.length > 0 && (
        <Part title={t('گزارش‌ها درباره‌ی او', 'Reports about them')} count={reports.length}>
          {reports.map((report, i) => (
            <Entry key={`${report.day}-${i}`} at={report.day} dayOnly>
              {t(REASON_WORDS[report.reason])}{' '}
              {report.answered ? (
                <span className="font-normal text-muted">{t('(رسیدگی شده)', '(handled)')}</span>
              ) : (
                <span className="text-danger">{t('(بی‌پاسخ)', '(unanswered)')}</span>
              )}
            </Entry>
          ))}
        </Part>
      )}
      {sanctions.length > 0 && (
        <Part title={t('محدودیت‌ها', 'Restrictions')} count={sanctions.length}>
          {sanctions.map((sanction) => (
            <Entry
              key={sanction.id}
              at={sanction.starts_at}
              text={sanction.lift_reason ?? undefined}
            >
              {t(SCOPE_WORDS[sanction.scope])}{' '}
              <span className={`font-normal ${sanction.active ? 'text-warning' : 'text-muted'}`}>
                {sanction.lifted_at !== null
                  ? t(
                      `(برداشته شد، ${t.when(sanction.lifted_at, false)})`,
                      `(lifted, ${t.when(sanction.lifted_at, false)})`,
                    )
                  : sanction.ends_at === null
                    ? t('(بی‌پایان)', '(no end)')
                    : sanction.active
                      ? t(`(تا ${t.when(sanction.ends_at)})`, `(until ${t.when(sanction.ends_at)})`)
                      : t('(تمام شده)', '(ended)')}
              </span>
            </Entry>
          ))}
        </Part>
      )}
      {decisions.length > 0 && (
        <Part title={t('تصمیم‌ها', 'Decisions')} count={decisions.length}>
          {decisions.map((decision) => (
            <Entry key={decision.id} at={decision.created_at} text={decision.reason}>
              {t(OUTCOME_WORDS[decision.outcome])}
              <span className="font-normal text-muted">
                {' '}
                · <bdi dir="ltr">{decision.moderator}</bdi>
              </span>
            </Entry>
          ))}
        </Part>
      )}
    </div>
  );
}

function Part({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const t = useT();
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-bold text-muted">
        {title} ({t.n(count)})
      </h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}
