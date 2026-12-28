import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleHeartbeat, consoleMe, consoleSnapshot } from '@/lib/console-api';
import { DeskMoveButton, DeskMoves } from '../../../desk-move';
import { MovedLine } from '../../../desk-parts';
import { DESK_TITLE, deskHref, findingDesk, findingTopic, moveToSay } from '../../../desks';
import { FindingTriage, TriageBar } from '../../../finding-triage';
import { FindingMeta, findingHref, triageView } from '../../../findings';
import {
  GROUP_WORDS,
  findingParts,
  isSecurityFinding,
  similarFindings,
  titleWithheld,
} from '../../../triage';
import { Badge, Card, PageTitle, FindingTitle, STATUS_WORDS, SeverityBadge } from '../../../ui';
import { useT } from '#console-t';
import { consoleT } from '@/lib/console-t-server';
import { Own } from '../../../own';
import { written } from '../../../markdown';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('یافته', 'Finding') };
}

/** One part of the finding as the agent wrote it (English or Persian, its own direction), or that it was not supplied. */
function Part({ title, text }: { title: string; text: string }) {
  const t = useT();
  return (
    <section>
      <h2 className="text-sm font-bold text-fg">{title}</h2>
      {text === '' ? (
        <p className="mt-1 text-sm text-caption">
          {t('در این هم‌گام‌سازی نیامده است.', 'Did not come in this sync.')}
        </p>
      ) : (
        <p {...written(text)} className="mt-1 whitespace-pre-wrap break-words text-sm text-muted">
          {text}
        </p>
      )}
    </section>
  );
}

const Step = ({ children }: { children: ReactNode }) => (
  <li className="border-s-2 border-default ps-3 text-sm text-muted">{children}</li>
);

/**
 * A finding's own page (T-1908, D-456): what the agent saw, the likely cause
 * and the proposal, what is known of its history, its triage (a bar fixed to
 * the bottom of a phone's window while there is something to decide or to
 * wait for) and the findings on the same subject. All of it is the last
 * snapshot's; the page says where the snapshot carries less than the
 * computer holds.
 */
export default async function ConsoleFindingPage({ params }: { params: Promise<{ id: string }> }) {
  const t = await consoleT();
  const raw = (await params).id;
  let id = raw;
  try {
    id = decodeURIComponent(raw);
  } catch {
    id = raw;
  }
  const [result, heartbeat, me] = await Promise.all([
    consoleSnapshot(),
    consoleHeartbeat(),
    consoleMe(),
  ]);
  const all = result.ok ? (result.data.snapshot?.findings ?? []) : [];
  const finding = all.find((f) => f.id === id);
  const back = (
    <Link
      href="/findings"
      className="inline-flex min-h-9 items-center text-sm font-semibold text-accent underline underline-offset-4"
    >
      {t('بازگشت به یافته‌ها', 'Back to findings')}
    </Link>
  );
  if (finding === undefined)
    return (
      <>
        <PageTitle>{t('این یافته پیدا نشد', 'This finding was not found')}</PageTitle>
        <Card>
          <p className="text-sm text-muted">
            {result.ok
              ? t(
                  'یافته‌ای با این شناسه در آخرین هم‌گام‌سازی نیست؛ شاید شناسه درست نیست یا هنوز از رایانه نرسیده است.',
                  'No finding with this id is in the latest sync; the id may be wrong, or it has not arrived from the computer yet.',
                )
              : t(
                  'یافته‌ها خوانده نشدند؛ کمی بعد دوباره امتحان کنید.',
                  'The findings could not be read; try again shortly.',
                )}
          </p>
          {back}
        </Card>
      </>
    );

  const context = {
    heartbeat: heartbeat.ok ? heartbeat.data : null,
    me: me.ok ? me.data : null,
    now: new Date(),
  };
  const view = triageView(finding, context, t);
  const withheld = titleWithheld(finding);
  const parts = findingParts(finding.detail);
  const similar = similarFindings(finding, all);
  const moved = moveToSay(finding.moved, findingTopic(finding));
  // Something to decide or to wait for: on a phone the triage stays in reach at the bottom.
  const fixed = view.pending !== null || view.group === 'needs' || view.group === 'snoozed';

  return (
    <div className={`flex flex-col gap-5 ${fixed ? 'pb-[var(--triage-bar,18rem)] md:pb-0' : ''}`}>
      <nav aria-label={t('مسیر', 'Path')}>{back}</nav>
      <Card>
        <FindingMeta finding={finding} />
        <h1 className="mt-2 text-lg font-bold text-fg">
          <FindingTitle finding={finding} />
        </h1>
        <p className="mt-1 text-xs text-caption">
          {t(<>گروه: {t(GROUP_WORDS[view.group])}</>, <>Group: {t(GROUP_WORDS[view.group])}</>)}
        </p>
      </Card>

      <div className="grid gap-5 md:grid-cols-3 md:items-start">
        <div className="flex flex-col gap-5 md:col-span-2">
          <Card>
            {finding.detail === null ? (
              <p className="text-sm text-muted">
                {t(
                  'عنوان، شواهد و پیشنهاد این یافته‌ی امنیتی در کنسول نمایش داده نمی‌شود. تصمیم با شناسه‌ی یافته ثبت می‌شود.',
                  'This security finding’s title, evidence and proposal are not shown in the console. The decision is recorded against the finding’s id.',
                )}
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                <Part title={t('شواهد', 'Evidence')} text={parts.evidence} />
                <Part title={t('علت احتمالی', 'Likely cause')} text={parts.cause} />
                <Part title={t('پیشنهاد', 'Proposal')} text={parts.proposal} />
              </div>
            )}
          </Card>

          <Card title={t('تاریخچه', 'History')}>
            <ol className="flex flex-col gap-3">
              <Step>
                {t(
                  <>نخستین بار دیده شد: {t.when(finding.opened_at, false)}</>,
                  <>First seen: {t.when(finding.opened_at, false)}</>,
                )}
              </Step>
              {view.group !== 'needs' && (
                <Step>
                  {t(
                    <>آخرین وضعیت: {t.or(STATUS_WORDS[finding.status], finding.status)}</>,
                    <>Latest status: {t.or(STATUS_WORDS[finding.status], finding.status)}</>,
                  )}
                  {finding.until != null && (
                    <>
                      {' '}
                      {t(
                        <>· تا {t.when(finding.until, false)}</>,
                        <>· until {t.when(finding.until, false)}</>,
                      )}
                    </>
                  )}
                  {view.by !== null && (
                    <>
                      {' '}
                      {t(
                        <>
                          · از{' '}
                          <bdi dir="ltr" className="font-mono">
                            {view.by}
                          </bdi>
                        </>,
                        <>
                          · by{' '}
                          <bdi dir="ltr" className="font-mono">
                            {' '}
                            {view.by}{' '}
                          </bdi>
                        </>,
                      )}
                    </>
                  )}
                  {parts.triage !== '' && (
                    <span
                      dir="ltr"
                      className="mt-1 block break-words text-start text-xs text-caption"
                    >
                      {parts.triage}
                    </span>
                  )}
                </Step>
              )}
              {view.task !== null && (
                <Step>
                  {t(
                    <>
                      ردیف کار:{' '}
                      <bdi dir="ltr" className="font-mono">
                        {view.task}
                      </bdi>
                    </>,
                    <>
                      Task row:{' '}
                      <bdi dir="ltr" className="font-mono">
                        {' '}
                        {view.task}{' '}
                      </bdi>
                    </>,
                  )}
                </Step>
              )}
              {view.pending !== null && (
                <Step>
                  {t(
                    <>
                      دستور در انتظار رایانه: <Own>{view.pending.by}</Own> · {view.pending.at}
                    </>,
                    <>
                      Command waiting for the computer: <Own>{view.pending.by}</Own> ·{' '}
                      {view.pending.at}
                    </>,
                  )}
                </Step>
              )}
            </ol>
            <p className="mt-3 text-xs text-caption">
              {t(
                'هم‌گام‌سازی فقط آخرین وضعیت هر یافته را می‌آورد؛ تاریخچه‌ی خط‌به‌خط آن روی رایانه است.',
                'The sync brings only each finding’s latest status; its line-by-line history is on the computer.',
              )}
            </p>
          </Card>
        </div>

        <div className="flex flex-col gap-5">
          <TriageBar fixed={fixed} labelledBy="triage-title">
            <h2 id="triage-title" className="mb-2 text-base font-bold text-fg">
              {t('تصمیم', 'Decision')}
            </h2>
            {view.group === 'closed' && view.pending === null ? (
              <p className="text-sm text-muted">
                {t(
                  <>
                    این یافته بسته است ({t.or(STATUS_WORDS[finding.status], finding.status)}) و
                    تصمیمی نمی‌خواهد.
                  </>,
                  <>
                    This finding is closed ({t.or(STATUS_WORDS[finding.status], finding.status)})
                    and needs no decision.
                  </>,
                )}
              </p>
            ) : (
              <FindingTriage view={view} labelledBy="triage-title" />
            )}
          </TriageBar>

          {view.group === 'needs' && (
            <Card title={t('صفحه‌ی تصمیم', 'Decision desk')}>
              <DeskMoves floating={false}>
                <div className="flex flex-col gap-3">
                  {moved !== null && <MovedLine moved={moved} />}
                  <Link
                    href={deskHref(findingDesk(finding))}
                    className="inline-flex min-h-9 w-fit items-center text-sm font-semibold text-accent underline underline-offset-4"
                  >
                    {t(DESK_TITLE[findingDesk(finding)])}
                  </Link>
                  {view.pending === null && !isSecurityFinding(finding) && (
                    <DeskMoveButton
                      // The item stays on this page when it moves: a new desk is a new, closed form.
                      key={findingDesk(finding)}
                      item={{ kind: 'finding', id: finding.id, title: finding.title }}
                      desk={findingDesk(finding)}
                    />
                  )}
                </div>
              </DeskMoves>
            </Card>
          )}

          <Card title={t('شبیه‌ها', 'Similar')}>
            {similar.length === 0 ? (
              <p className="text-sm text-muted">
                {withheld
                  ? t(
                      'عنوان این یافته در کنسول نمایش داده نمی‌شود، پس شبیه‌هایش را فقط از روی پیوندها می‌شود گفت؛ پیوندی نیست.',
                      'This finding’s title is not shown in the console, so similar ones can only be told from links; there is no link.',
                    )
                  : t(
                      'یافته‌ی دیگری درباره‌ی همین موضوع در آخرین هم‌گام‌سازی نیست.',
                      'No other finding on the same subject is in the latest sync.',
                    )}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {similar.map((other) => (
                  <li key={other.id} className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={other.severity} />
                      <Badge>{t.or(STATUS_WORDS[other.status], other.status)}</Badge>
                      <span className="text-xs text-caption" dir="ltr">
                        {other.id}
                      </span>
                    </div>
                    <Link
                      href={findingHref(other.id)}
                      className="inline-flex min-h-9 items-center text-sm text-fg hover:underline"
                    >
                      <FindingTitle finding={other} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
