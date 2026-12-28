import type { ConsoleDesk, ConsoleDeskMove, ConsoleFinding } from '@fmip/contracts';
import { CONSOLE_DESKS } from '@fmip/contracts/console';
import { ConsoleLink as Link } from './console-link';
import { DeskMoveButton } from './desk-move';
import {
  DESK_PERSON,
  DESK_TITLE,
  TOPIC_WORDS,
  deskHref,
  findingDesk,
  findingTopic,
  moveToSay,
  personWords,
} from './desks';
import { FindingTriage } from './finding-triage';
import { type TriageContext, findingHref, triageView } from './findings';
import { findingParts, isSecurityFinding, titleWithheld } from './triage';
import { direction, inline } from './markdown';
import { Badge, Chevron, FindingTitle, SeverityBadge, agentTitle } from './ui';
import { useT } from '#console-t';

/**
 * The decision desks' server pieces (T-2230, D-542): the switch between the
 * two, a finding as a line that opens to its proposal and its triage, and
 * who sent an item over.
 */

/** Said when the sent answers were not read: what is answered may still be listed as waiting (rule 3). */
export function AnswersUnread() {
  const t = useT();
  return (
    <p role="status" className="rounded-card border border-warning p-3 text-sm text-fg">
      {t(
        'پاسخ‌هایی که ثبت شده‌اند اکنون خوانده نشدند. شاید موردی که پاسخ گرفته هنوز اینجا «منتظر» دیده شود. کمی بعد صفحه را دوباره باز کنید.',
        'Recorded answers could not be read right now. An item that has been answered may still show here as waiting. Open the page again shortly.',
      )}
    </p>
  );
}

/** The two desks side by side: which is shown, and how much waits on each. */
export function DeskSwitch({
  current,
  counts,
}: {
  current: ConsoleDesk;
  counts: Record<ConsoleDesk, number>;
}) {
  const t = useT();
  return (
    <nav aria-label={t('دو صفحه‌ی تصمیم', 'The two decision desks')}>
      <ul className="grid grid-cols-2 gap-1 rounded-card border border-default bg-surface p-1">
        {CONSOLE_DESKS.map((desk) => (
          <li key={desk}>
            <Link
              href={deskHref(desk)}
              aria-current={desk === current ? 'page' : undefined}
              data-desk={desk}
              className={`flex min-h-touch items-center justify-center gap-2 rounded-control px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${desk === current ? 'bg-fg font-bold text-canvas' : 'text-muted hover:bg-surface-raised'}`}
            >
              <span className="sr-only">{t(DESK_TITLE[desk])}: </span>
              {t(DESK_PERSON[desk])}
              <span className="text-xs">{t.n(counts[desk])}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Who sent an item from which desk, when, and what they wrote. */
export function MovedLine({ moved }: { moved: ConsoleDeskMove }) {
  const t = useT();
  return (
    <div data-moved="true" className="rounded-tile border-s-2 border-brand bg-surface-raised p-3">
      <p className="text-xs text-muted">
        {t(
          <>
            {personWords(moved.by, t)} این را از صفحه‌ی{' '}
            {personWords(moved.by, t) === t(DESK_PERSON[moved.from])
              ? 'خودش'
              : t(DESK_PERSON[moved.from])}{' '}
            فرستاد · {t.when(moved.at)}
          </>,
          <>
            {personWords(moved.by, t)} sent this from the page waiting for{' '}
            {personWords(moved.by, t) === t(DESK_PERSON[moved.from])
              ? 'them'
              : t(DESK_PERSON[moved.from])}{' '}
            · {t.when(moved.at)}
          </>,
        )}
      </p>
      {moved.note !== null && (
        <p dir={direction(moved.note)} className="mt-1 text-start text-sm leading-6 text-fg">
          {moved.note}
        </p>
      )}
    </div>
  );
}

const Part = ({ title, text, clamp }: { title: string; text: string; clamp?: boolean }) =>
  text === '' ? null : (
    <section className="flex flex-col gap-1">
      <h4 className="text-xs font-bold text-caption">{title}</h4>
      <p
        dir={direction(text)}
        className={`max-w-measure whitespace-pre-wrap break-words text-sm leading-7 text-fg ${clamp ? 'line-clamp-6' : ''}`}
      >
        {inline(text)}
      </p>
    </section>
  );

/**
 * A finding on a desk: one line that opens to what is proposed, the first
 * lines of the evidence, its triage, and the way to the other desk. The
 * whole of it is on its own page.
 */
export function DeskFinding({
  finding,
  context,
}: {
  finding: ConsoleFinding;
  context: TriageContext;
}) {
  const t = useT();
  const titleId = `df-${finding.id.replace(/[^A-Za-z0-9-]/g, '')}`;
  const withheld = titleWithheld(finding);
  const parts = findingParts(finding.detail);
  const moved = moveToSay(finding.moved, findingTopic(finding));
  const waits = finding.pending != null;
  return (
    <li>
      <details
        data-finding={finding.id}
        className={`group rounded-card border bg-surface ${waits ? 'border-dashed border-strong' : 'border-default'}`}
      >
        <summary className="flex min-h-touch cursor-pointer list-none items-center gap-3 rounded-card p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h3 id={titleId} className="text-sm leading-relaxed font-bold text-fg">
              <FindingTitle finding={finding} />
            </h3>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              <SeverityBadge severity={finding.severity} />
              <Badge tone="border-accent text-accent">
                {t(TOPIC_WORDS[findingTopic(finding)])}
              </Badge>
              {waits && (
                <Badge tone="border-success text-success">
                  {t('تصمیم ثبت شد · منتظر رایانه', 'Decision recorded · waiting for the computer')}
                </Badge>
              )}
              <span>
                {agentTitle(finding.agent, t)} · {t.when(finding.opened_at, false)}
              </span>
              {/* Every withheld title is the same phrase: the id is what tells them apart. */}
              {withheld && <span dir="ltr">{finding.id}</span>}
              {moved !== null && (
                <span className="text-fg">
                  {t(
                    <>· فرستاده‌ی {personWords(moved.by, t)}</>,
                    <>· sent over by {personWords(moved.by, t)}</>,
                  )}
                </span>
              )}
            </span>
          </span>
          <Chevron className="group-open:rotate-180" />
        </summary>
        <div
          id={finding.id}
          className="flex scroll-mt-44 flex-col gap-4 border-t border-default p-4 md:p-5"
        >
          {moved !== null && <MovedLine moved={moved} />}
          {withheld ? (
            <p className="text-sm text-muted">
              {t(
                'عنوان و جزئیات این یافته‌ی امنیتی در کنسول نمایش داده نمی‌شود؛ تصمیم با شناسه ثبت می‌شود.',
                'This security finding’s title and details are not shown in the console; the decision is recorded against its id.',
              )}
            </p>
          ) : (
            <>
              <Part title={t('پیشنهاد', 'Proposal')} text={parts.proposal} />
              <Part title={t('علت احتمالی', 'Likely cause')} text={parts.cause} />
              <Part title={t('شواهد', 'Evidence')} text={parts.evidence} clamp />
            </>
          )}
          <Link
            href={findingHref(finding.id)}
            className="inline-flex min-h-9 w-fit items-center text-sm font-semibold text-accent underline underline-offset-4"
          >
            {withheld
              ? t('صفحه‌ی این یافته', 'This finding’s page')
              : t('همه‌ی شواهد و یافته‌های شبیه', 'All evidence and similar findings')}
          </Link>
          <section className="border-t border-default pt-4">
            <FindingTriage view={triageView(finding, context, t)} labelledBy={titleId} />
          </section>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-default pt-2">
            {!waits && !isSecurityFinding(finding) && (
              <DeskMoveButton
                item={{ kind: 'finding', id: finding.id, title: finding.title }}
                desk={findingDesk(finding)}
              />
            )}
            <span className="ms-auto text-xs text-caption" dir="ltr">
              {finding.id}
            </span>
          </div>
        </div>
      </details>
    </li>
  );
}
