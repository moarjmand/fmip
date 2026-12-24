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
import { Badge, Chevron, FindingTitle, SeverityBadge, agentTitle, fa, when } from './ui';

/**
 * The decision desks' server pieces (T-2230, D-542): the switch between the
 * two, a finding as a line that opens to its proposal and its triage, and
 * who sent an item over.
 */

/** Said when the sent answers were not read: what is answered may still be listed as waiting (rule 3). */
export function AnswersUnread() {
  return (
    <p role="status" className="rounded-card border border-warning p-3 text-sm text-fg">
      پاسخ‌هایی که ثبت شده‌اند اکنون خوانده نشدند. شاید موردی که پاسخ گرفته هنوز اینجا «منتظر» دیده
      شود. کمی بعد صفحه را دوباره باز کنید.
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
  return (
    <nav aria-label="دو صفحه‌ی تصمیم">
      <ul className="grid grid-cols-2 gap-1 rounded-card border border-default bg-surface p-1">
        {CONSOLE_DESKS.map((desk) => (
          <li key={desk}>
            <Link
              href={deskHref(desk)}
              aria-current={desk === current ? 'page' : undefined}
              data-desk={desk}
              className={`flex min-h-touch items-center justify-center gap-2 rounded-control px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${desk === current ? 'bg-fg font-bold text-canvas' : 'text-muted hover:bg-surface-raised'}`}
            >
              <span className="sr-only">{DESK_TITLE[desk]}: </span>
              {DESK_PERSON[desk]}
              <span className="text-xs">{fa(counts[desk])}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Who sent an item from which desk, when, and what they wrote. */
export function MovedLine({ moved }: { moved: ConsoleDeskMove }) {
  return (
    <div data-moved="true" className="rounded-tile border-s-2 border-brand bg-surface-raised p-3">
      <p className="text-xs text-muted">
        {personWords(moved.by)} این را از صفحه‌ی{' '}
        {personWords(moved.by) === DESK_PERSON[moved.from] ? 'خودش' : DESK_PERSON[moved.from]}{' '}
        فرستاد · {when(moved.at)}
      </p>
      {moved.note !== null && (
        <p dir="auto" className="mt-1 text-sm leading-6 text-fg">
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
              <Badge tone="border-accent text-accent">{TOPIC_WORDS[findingTopic(finding)]}</Badge>
              {waits && (
                <Badge tone="border-success text-success">تصمیم ثبت شد · منتظر رایانه</Badge>
              )}
              <span>
                {agentTitle(finding.agent)} · {when(finding.opened_at, false)}
              </span>
              {/* Every withheld title is the same phrase: the id is what tells them apart. */}
              {withheld && <span dir="ltr">{finding.id}</span>}
              {moved !== null && (
                <span className="text-fg">· فرستاده‌ی {personWords(moved.by)}</span>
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
              عنوان و جزئیات این یافته‌ی امنیتی در کنسول نمایش داده نمی‌شود؛ تصمیم با شناسه ثبت
              می‌شود.
            </p>
          ) : (
            <>
              <Part title="پیشنهاد" text={parts.proposal} />
              <Part title="علت احتمالی" text={parts.cause} />
              <Part title="شواهد" text={parts.evidence} clamp />
            </>
          )}
          <Link
            href={findingHref(finding.id)}
            className="inline-flex min-h-9 w-fit items-center text-sm font-semibold text-accent underline underline-offset-4"
          >
            {withheld ? 'صفحه‌ی این یافته' : 'همه‌ی شواهد و یافته‌های شبیه'}
          </Link>
          <section className="border-t border-default pt-4">
            <FindingTriage view={triageView(finding, context)} labelledBy={titleId} />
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
