import type {
  ConsoleCommand,
  ConsoleDecision,
  ConsoleDecisionEntity,
  ConsoleDecisionEntityKind,
  ConsoleDecisionEvidence,
} from '@fmip/contracts';
import { DecisionForm } from './decision-form';
import { DeskMoveButton } from './desk-move';
import { TOPIC_WORDS, decisionDesk, decisionTopic, moveToSay, personWords } from './desks';
import { MovedLine } from './desk-parts';
import { direction, inline } from './markdown';
import { Badge, Chevron, STATUS_WORDS, agentTitle, when } from './ui';
import { deciderWords } from './words';

/**
 * A decision desk's question (T-2137, T-2210, T-2230): each open one is one
 * line that opens to its context, the entities it names (linked to their
 * pages on the site), its sources, its options as radio cards and the way to
 * the other desk; the answer goes through the console's one answer path
 * (`decision.answer`, audited, applied at the next sync), so the engineering
 * session reads it as before. A decided one is a line of the history.
 *
 * Everything here is drawn on the server from the snapshot and the queue;
 * the forms alone are client parts (`decision-form.tsx`, `desk-move.tsx`).
 */

type Subject = ConsoleDecisionEntityKind | 'other';
export const SUBJECT_WORDS: Record<Subject, string> = {
  match: 'بازی',
  player: 'بازیکن',
  team: 'تیم',
  competition: 'رقابت',
  other: 'سایر',
};

const ENTITY_WORDS: Record<ConsoleDecisionEntityKind, string> = {
  match: 'بازی',
  player: 'بازیکن',
  team: 'تیم',
  competition: 'رقابت',
};

export const subjectOf = (decision: ConsoleDecision): Subject => decision.subject ?? 'other';

/** The page of an entity on the public site, in Persian, by its canonical id (rule 1). */
export const entityHref = (site: string, entity: ConsoleDecisionEntity): string =>
  `${site}/fa/${entity.kind}/${encodeURIComponent(entity.id)}`;

/**
 * A long context as paragraphs: its own line breaks first, then a long block
 * cut after a sentence so no paragraph runs past about 320 characters.
 */
export function paragraphs(text: string, limit = 320): string[] {
  const out: string[] = [];
  for (const block of text.split(/\n\s*\n|\r?\n/)) {
    const trimmed = block.trim();
    if (trimmed === '') continue;
    if (trimmed.length <= limit) {
      out.push(trimmed);
      continue;
    }
    let current = '';
    for (const sentence of trimmed.split(/(?<=[.!?؟])\s+/)) {
      if (current !== '' && current.length + sentence.length + 1 > limit) {
        out.push(current);
        current = sentence;
      } else {
        current = current === '' ? sentence : `${current} ${sentence}`;
      }
    }
    if (current !== '') out.push(current);
  }
  return out;
}

/** Who raised a question, in Persian: the engineering session, an agent's title, or as written. */
export function raiserWords(from: string | null | undefined): string {
  if (from === null || from === undefined || from === '') return 'نامشخص';
  if (from === 'engineering-session') return 'جلسه‌ی مهندسی';
  if (from === 'maintainer') return 'مصطفی';
  if (from === 'teammate') return 'محمد';
  return agentTitle(from);
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
};

function ExternalMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3 shrink-0" fill="none">
      <path
        d="M9 3h4v4M13 3L7 9M11 9.5V13H3V5h3.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const NEW_TAB = <span className="sr-only"> (در زبانه‌ی تازه باز می‌شود)</span>;

function Entities({
  entities,
  site,
}: {
  entities: readonly ConsoleDecisionEntity[];
  site: string;
}) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="تیم‌ها، بازیکنان و بازی‌های این پرسش">
      {entities.map((entity) => (
        <li key={`${entity.kind}-${entity.id}`}>
          <a
            href={entityHref(site, entity)}
            target="_blank"
            rel="noopener noreferrer"
            data-entity={entity.kind}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-strong bg-canvas px-3 text-xs text-fg hover:border-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <span className="text-caption">{ENTITY_WORDS[entity.kind]}</span>
            <span className="font-semibold" dir="ltr">
              {entity.name}
            </span>
            <ExternalMark />
            {NEW_TAB}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Evidence({ evidence }: { evidence: readonly ConsoleDecisionEvidence[] }) {
  return (
    <ul className="flex flex-col gap-2">
      {evidence.map((item) => (
        <li key={`${item.label}-${item.url ?? item.path}`} className="text-sm">
          {item.url !== undefined ? (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-9 flex-wrap items-center gap-x-2 gap-y-0.5 text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <span>{item.label}</span>
              <span className="text-xs text-caption no-underline" dir="ltr">
                {hostOf(item.url)}
              </span>
              <ExternalMark />
              {NEW_TAB}
            </a>
          ) : (
            <div className="flex flex-col gap-1">
              <span className="text-fg">
                {item.label}
                <span className="ms-2 text-xs text-caption">· فایل روی رایانه‌ی نگهدارنده</span>
              </span>
              <code
                dir="ltr"
                className="block overflow-x-auto rounded-control bg-canvas px-2 py-1 text-start text-xs text-muted"
              >
                {item.path}
              </code>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

const sectionLabel = 'text-xs font-bold text-caption';

/** A title as text: an agent writes `code` in backticks, which a heading would print. */
const plainTitle = (title: string): string => title.replaceAll('`', '');

/**
 * One open question: its title on one line, and behind it its
 * context, what it names, its sources and its answer (T-2210). An address
 * with its id opens it, since the browser reveals what a fragment points at.
 */
export function OpenDecision({
  decision,
  pending,
  site,
}: {
  decision: ConsoleDecision;
  pending: ConsoleCommand | null;
  site: string;
}) {
  const titleId = `dd-${decision.id.replace(/[^A-Za-z0-9-]/g, '')}`;
  const subject = subjectOf(decision);
  const moved = moveToSay(decision.moved, decisionTopic(decision));
  const entities = decision.entities ?? [];
  const evidence = decision.evidence ?? [];
  const chosen =
    pending === null
      ? null
      : (decision.options.find((o) => o.key === pending.payload.answer)?.label ??
        pending.payload.answer ??
        '');
  return (
    <li>
      <details
        data-decision={decision.id}
        className={`group rounded-card border bg-surface ${pending === null ? 'border-default' : 'border-dashed border-strong'}`}
      >
        <summary className="flex min-h-touch cursor-pointer list-none items-center gap-3 rounded-card p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <h3 id={titleId} className="text-sm leading-relaxed font-bold text-fg md:text-base">
              {plainTitle(decision.title)}
            </h3>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              <Badge tone="border-accent text-accent">{TOPIC_WORDS[decisionTopic(decision)]}</Badge>
              {subject !== 'other' && <Badge>{SUBJECT_WORDS[subject]}</Badge>}
              {pending !== null && (
                <Badge tone="border-success text-success">پاسخ ثبت شد · منتظر رایانه</Badge>
              )}
              <span>
                مطرح‌شده {decision.raised ? when(decision.raised, false) : 'در تاریخ نامشخص'} · از{' '}
                {raiserWords(decision.from)}
              </span>
              {moved !== null && (
                <span className="text-fg">· فرستاده‌ی {personWords(moved.by)}</span>
              )}
            </span>
          </span>
          <Chevron className="group-open:rotate-180" />
        </summary>
        <div
          id={decision.id}
          className="flex scroll-mt-44 flex-col gap-4 border-t border-default p-4 md:p-5"
        >
          {moved !== null && <MovedLine moved={moved} />}
          {decision.summary !== '' && (
            <section aria-label="زمینه" className="flex flex-col gap-2">
              <h3 className={sectionLabel}>زمینه</h3>
              <div className="flex max-w-measure flex-col gap-2 text-sm leading-7 text-fg">
                {paragraphs(decision.summary).map((paragraph, i) => (
                  <p key={i} dir={direction(paragraph)}>
                    {inline(paragraph)}
                  </p>
                ))}
              </div>
            </section>
          )}

          {entities.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className={sectionLabel}>در سایت</h3>
              <Entities entities={entities} site={site} />
            </section>
          )}

          {evidence.length > 0 && (
            <section className="flex flex-col gap-2">
              <h3 className={sectionLabel}>منابع و شواهد</h3>
              <Evidence evidence={evidence} />
            </section>
          )}

          <section className="flex flex-col gap-2 border-t border-default pt-4">
            <h3 className={sectionLabel}>تصمیم</h3>
            {pending !== null ? (
              <div role="status" className="rounded-tile bg-surface-raised p-3 text-sm text-fg">
                <p>
                  <span className="font-bold text-success">پاسخ ثبت شد: </span>
                  <span dir="auto">{chosen}</span>
                </p>
                <p className="mt-1 text-xs text-muted">
                  <span dir="auto">
                    {personWords(pending.requested_by_username ?? pending.requested_by)}
                  </span>{' '}
                  · {when(pending.requested_at)} · {STATUS_WORDS[pending.status] ?? pending.status}.
                  در هم‌گام‌سازی بعدی رایانه اعمال می‌شود.
                </p>
                {pending.payload.note ? (
                  <p className="mt-1 text-xs text-muted" dir="auto">
                    یادداشت: {pending.payload.note}
                  </p>
                ) : null}
              </div>
            ) : decision.options.length === 0 ? (
              <p className="text-sm text-muted">
                این پرسش گزینه‌ای ندارد؛ پاسخ را در گفت‌وگو با جلسه‌ی مهندسی بدهید.
              </p>
            ) : (
              <DecisionForm
                id={decision.id}
                labelledBy={titleId}
                options={decision.options.map((o) => ({
                  key: o.key,
                  label: o.label,
                  detail: o.detail ?? null,
                  recommended: o.key === decision.recommended,
                }))}
              />
            )}
          </section>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-default pt-2">
            {pending === null && (
              <DeskMoveButton
                item={{ kind: 'decision', id: decision.id, title: decision.title }}
                desk={decisionDesk(decision)}
              />
            )}
            <span className="ms-auto text-xs text-caption" dir="ltr">
              {decision.id}
            </span>
          </div>
        </div>
      </details>
    </li>
  );
}

/** A decided question in the history: who chose what, when, with which note. */
export function DecidedDecision({ decision, site }: { decision: ConsoleDecision; site: string }) {
  const entities = decision.entities ?? [];
  return (
    <li className="border-b border-default py-3 last:border-b-0" data-decided={decision.id}>
      <details className="group">
        <summary className="flex min-h-touch cursor-pointer list-none flex-col gap-1 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <span className="flex flex-wrap items-center gap-2">
            <Badge>
              {/^D-\d+$/.test(decision.id) ? decision.id : TOPIC_WORDS[decisionTopic(decision)]}
            </Badge>
            <span className="text-sm font-bold text-fg" dir={direction(decision.title)}>
              {plainTitle(decision.title)}
            </span>
          </span>
          <span className="text-xs text-muted">
            <span className="text-fg">انتخاب: </span>
            <span dir="auto">{decision.answer ?? '—'}</span>
            {' · '}
            {deciderWords(decision.decided_by) || 'نامشخص'}
            {decision.decided_at !== null ? ` · ${when(decision.decided_at, false)}` : ''}
          </span>
          {decision.note ? (
            <span className="text-xs text-muted" dir="auto">
              یادداشت: {decision.note}
            </span>
          ) : null}
          <span className="text-xs text-accent group-open:hidden">زمینه و گزینه‌ها</span>
        </summary>
        <div className="mt-3 flex flex-col gap-3 text-sm text-muted">
          {paragraphs(decision.summary).map((paragraph, i) => (
            <p key={i} dir={direction(paragraph)} className="max-w-measure leading-7">
              {inline(paragraph)}
            </p>
          ))}
          {decision.options.length > 0 && (
            <ul className="flex flex-col gap-1">
              {decision.options.map((option) => (
                <li key={option.key} dir="auto">
                  {option.label === decision.answer ? '● ' : '○ '}
                  {option.label}
                </li>
              ))}
            </ul>
          )}
          {entities.length > 0 && <Entities entities={entities} site={site} />}
        </div>
      </details>
    </li>
  );
}
