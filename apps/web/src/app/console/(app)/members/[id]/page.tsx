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
import { Badge, Card, PageTitle, Stat, fa, when } from '../../../ui';

/** No name here: a browser keeps its tabs' titles in its history. */
export const metadata: Metadata = { title: 'عضو سایت' };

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
  const { id } = await params;
  const result = await consoleMember(id);
  if (!result.ok && result.status === 404) notFound();
  if (!result.ok) {
    return (
      <>
        <Back />
        <PageTitle>عضو سایت</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            اطلاعات این عضو اکنون خوانده نمی‌شود؛ کمی بعد صفحه را دوباره باز کنید.
          </p>
        </Card>
      </>
    );
  }
  const { data } = result;
  const { member } = data;
  const deleted = member.status === 'deleted';
  const marks = memberMarks(member);
  const { name, handle } = nameWords(member);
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
              <Badge>عادی</Badge>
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
              href={`${siteUrl()}/fa/u/${member.username}`}
              target="_blank"
              rel="noreferrer"
              className={LINK}
            >
              صفحه‌ی او در سایت
            </a>
          )}
        </div>
      </header>

      <Waiting member={member} />

      <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-5">
        <Account data={data} />
        <Card title="فعالیت">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="پیش‌بینی، همه" value={fa(member.predictions)} />
            <Stat label="پیش‌بینی، ۲۸ روز" value={fa(data.activity.predictions_28d)} />
            {/* Deletion clears these: a nought then would be a made-up one (rule 3). */}
            {!deleted && (
              <>
                <Stat label="دنبال‌شده" value={fa(data.activity.follows)} />
                <Stat label="دوست" value={fa(data.activity.friends)} />
                <Stat label="گروه" value={fa(data.activity.groups)} />
              </>
            )}
          </div>
          <p className="mt-3 text-sm text-muted">
            {data.activity.last_predicted_at === null
              ? 'هنوز پیش‌بینی‌ای نکرده است.'
              : `آخرین پیش‌بینی: ${when(data.activity.last_predicted_at)}.`}{' '}
            فقط شمارش‌ها اینجاست؛ خود پیش‌بینی‌ها و پیام‌ها نشان داده نمی‌شوند.
          </p>
        </Card>
      </div>

      {!deleted && (
        <Card title="اقدام‌ها">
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

      <Card title="گزارش‌ها و محدودیت‌ها">
        {data.moderation === null ? (
          <p role="alert" className="text-sm text-danger">
            گزارش‌ها و محدودیت‌های این عضو خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که چیزی نیست.
          </p>
        ) : (
          <Moderation moderation={data.moderation} />
        )}
      </Card>

      <Card title="کارهایی که روی این حساب شده">
        {history === null ? (
          <p role="alert" className="text-sm text-danger">
            کارنامه‌ی این حساب خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که کاری نشده.
          </p>
        ) : history.length === 0 ? (
          <p className="text-sm text-muted">جز آنچه بالا آمده، کاری روی این حساب ثبت نشده است.</p>
        ) : (
          <ul className="flex flex-col">
            {history.map((entry, i) => {
              const words = historyWords(entry.action, entry.status);
              return (
                <Entry key={`${entry.at}-${i}`} at={entry.at} text={entry.reason}>
                  {words ?? <bdi dir="ltr">{entry.action}</bdi>}
                  <span className="font-normal text-muted">
                    {' '}
                    · {entry.actor === null ? 'خود عضو' : <bdi dir="ltr">{entry.actor}</bdi>}
                  </span>
                </Entry>
              );
            })}
          </ul>
        )}
        {(data.history?.length ?? 0) >= CONSOLE_MEMBER_HISTORY_SHOWN && (
          <p className="mt-3 text-sm text-muted">
            فقط {fa(CONSOLE_MEMBER_HISTORY_SHOWN)} کار آخر خوانده شده است.
          </p>
        )}
      </Card>
      {deleted && (
        <p className="text-sm text-muted">
          این حساب حذف شده است: نام، ایمیل، ورودها، دنبال‌شده‌ها و دوستی‌هایش پاک شده‌اند. آنچه
          مانده برای درست ماندن نتیجه‌ها و کارنامه‌هاست.
        </p>
      )}
    </>
  );
}

function Back() {
  return (
    <Link href="/members" className={`${LINK} self-start`}>
      همه‌ی کاربران
    </Link>
  );
}

/** What a person has to answer, said before anything else. */
function Waiting({ member }: { member: ConsoleMemberResponse['member'] }) {
  if (member.open_reports + member.open_appeals === 0) return null;
  const waits = [
    member.open_reports > 0 ? `${fa(member.open_reports)} گزارش` : null,
    member.open_appeals > 0 ? `${fa(member.open_appeals)} اعتراض` : null,
  ].filter((words) => words !== null);
  return (
    <section
      aria-label="منتظر پاسخ"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card border border-danger bg-surface p-4"
    >
      <p className="text-sm font-bold text-fg">{waits.join(' و ')} بی‌پاسخ مانده است.</p>
      <a
        href={`${siteUrl()}/fa/admin/moderation`}
        target="_blank"
        rel="noreferrer"
        className={LINK}
      >
        رسیدگی در بخش ناظران سایت
      </a>
    </section>
  );
}

function Account({ data }: { data: ConsoleMemberResponse }) {
  const { member } = data;
  const now = new Date(data.generated_at);
  const mail = data.verification_mail;
  return (
    <Card title="حساب">
      <dl className="flex flex-col text-sm">
        <Line name="ایمیل">
          {data.email_masked === null ? (
            'پاک شده است'
          ) : (
            <>
              <bdi dir="ltr" className="break-all">
                {data.email_masked}
              </bdi>
              <span className="block text-xs text-muted">
                {data.email_verified_at === null
                  ? 'تأیید نشده'
                  : `تأییدشده در ${when(data.email_verified_at, false)}`}
              </span>
            </>
          )}
        </Line>
        {data.email_verified_at === null && data.email_masked !== null && (
          <Line name="ایمیل تأیید">
            {mail === null
              ? 'سابقه‌ای نیست؛ سابقه‌ی فرستادن حدود یک هفته نگه داشته می‌شود'
              : `${MAIL_WORDS[mail.outcome]}، ${when(mail.at)}`}
          </Line>
        )}
        <Line name="عضو از">{joinedWords(member.created_at)}</Line>
        {member.status !== 'deleted' && (
          <>
            <Line name="آخرین بازدید">
              {member.last_seen_at === null ? (
                'بازدیدی نگه داشته نشده است'
              ) : (
                <>
                  {sinceWords(member.last_seen_at, now)}
                  <span className="block text-xs text-muted">{when(member.last_seen_at)}</span>
                </>
              )}
            </Line>
            <Line name="ورودهای باز">
              {data.sessions === 0 ? 'ندارد' : `${fa(data.sessions)} دستگاه یا مرورگر`}
            </Line>
            <Line name="اعلان">
              {data.push_devices === 0
                ? 'روشن نکرده است'
                : `روی ${fa(data.push_devices)} دستگاه روشن`}
            </Line>
            <Line name="زبان">
              {data.language === null ? 'پاک شده است' : languageWords(data.language)}
            </Line>
            <Line name="نقش در سایت">
              {data.role_grants.length === 0 ? (
                'ندارد'
              ) : (
                <ul className="flex flex-col gap-1">
                  {data.role_grants.map((grant) => (
                    <li key={grant.role}>
                      {roleWords(grant.role)}
                      <span className="block text-xs text-muted">
                        از {when(grant.granted_at, false)}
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
  return (
    <li className="flex flex-col gap-0.5 border-t border-default py-2.5 text-sm first:border-t-0 first:pt-0 last:pb-0">
      <p className="font-bold text-fg">{children}</p>
      {text !== undefined && text !== '' && (
        <p className="break-words whitespace-pre-line text-muted" dir="auto">
          {text}
        </p>
      )}
      {answer !== undefined && (
        <p className="break-words whitespace-pre-line text-muted">
          پاسخ: <bdi>{answer}</bdi>
        </p>
      )}
      <time dateTime={at} className="text-xs text-caption">
        {when(at, !dayOnly)}
      </time>
    </li>
  );
}

function Moderation({ moderation }: { moderation: ConsoleMemberModeration }) {
  const { reports, decisions, sanctions, appeals } = moderation;
  if (reports.length + decisions.length + sanctions.length + appeals.length === 0)
    return <p className="text-sm text-muted">گزارش، محدودیت یا تصمیمی درباره‌ی این عضو نیست.</p>;
  return (
    <div className="flex flex-col gap-5">
      {appeals.length > 0 && (
        <Part title="اعتراض‌های او" count={appeals.length}>
          {appeals.map((appeal) => (
            <Entry
              key={appeal.id}
              at={appeal.created_at}
              text={appeal.body ?? undefined}
              answer={appeal.answer?.reason}
            >
              {appeal.answer !== null ? (
                ANSWER_WORDS[appeal.answer.outcome]
              ) : (
                <span className="text-danger">
                  {appeal.overdue ? 'بی‌پاسخ؛ از مهلت قول‌داده‌شده گذشته' : 'بی‌پاسخ'}
                </span>
              )}
            </Entry>
          ))}
        </Part>
      )}
      {reports.length > 0 && (
        <Part title="گزارش‌ها درباره‌ی او" count={reports.length}>
          {reports.map((report, i) => (
            <Entry key={`${report.day}-${i}`} at={report.day} dayOnly>
              {REASON_WORDS[report.reason]}{' '}
              {report.answered ? (
                <span className="font-normal text-muted">(رسیدگی شده)</span>
              ) : (
                <span className="text-danger">(بی‌پاسخ)</span>
              )}
            </Entry>
          ))}
        </Part>
      )}
      {sanctions.length > 0 && (
        <Part title="محدودیت‌ها" count={sanctions.length}>
          {sanctions.map((sanction) => (
            <Entry
              key={sanction.id}
              at={sanction.starts_at}
              text={sanction.lift_reason ?? undefined}
            >
              {SCOPE_WORDS[sanction.scope]}{' '}
              <span className={`font-normal ${sanction.active ? 'text-warning' : 'text-muted'}`}>
                {sanction.lifted_at !== null
                  ? `(برداشته شد، ${when(sanction.lifted_at, false)})`
                  : sanction.ends_at === null
                    ? '(بی‌پایان)'
                    : sanction.active
                      ? `(تا ${when(sanction.ends_at)})`
                      : '(تمام شده)'}
              </span>
            </Entry>
          ))}
        </Part>
      )}
      {decisions.length > 0 && (
        <Part title="تصمیم‌ها" count={decisions.length}>
          {decisions.map((decision) => (
            <Entry key={decision.id} at={decision.created_at} text={decision.reason}>
              {OUTCOME_WORDS[decision.outcome]}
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
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-sm font-bold text-muted">
        {title} ({fa(count)})
      </h3>
      <ul className="flex flex-col">{children}</ul>
    </section>
  );
}
