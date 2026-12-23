import type {
  ConsoleCommand,
  ConsoleDecision,
  ConsoleDecisionEntity,
  ConsoleDecisionEntityKind,
  ConsoleDecisionEvidence,
} from '@fmip/contracts';
import Link from '@/components/ui/link';
import { DataDecisionForm } from './data-decision-form';
import { Badge, Card, STATUS_WORDS, agentTitle, fa, when } from './ui';
import { deciderWords } from './words';

/**
 * «تصمیم‌های داده» (T-2137): the desk's questions on the site's football
 * data and content -- a team, a player, a match, a competition -- apart from
 * the product decisions. Each open one is a card with its context, the
 * entities it names (linked to their pages on the site), its sources, and
 * its options as radio cards; the answer goes through the console's one
 * answer path (`decision.answer`, audited, applied at the next sync), so the
 * engineering session reads it as before. Decided ones fold into a history.
 *
 * Everything here is drawn on the server from the snapshot and the queue;
 * the form alone is a client part (`data-decision-form.tsx`).
 */

/** Whether a decision belongs on this page rather than on «تصمیم‌ها». */
export const isDataDecision = (decision: ConsoleDecision): boolean => decision.category === 'data';

export type DataSubject = ConsoleDecisionEntityKind | 'other';
export const DATA_SUBJECTS: readonly DataSubject[] = [
  'match',
  'player',
  'team',
  'competition',
  'other',
];

export const SUBJECT_WORDS: Record<DataSubject, string> = {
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

export const subjectOf = (decision: ConsoleDecision): DataSubject => decision.subject ?? 'other';

export type DataShow = 'open' | 'decided' | 'all';
export interface DataFilter {
  show: DataShow;
  subject: DataSubject | 'all';
}

/** The page's filter from its query: open by default, every subject by default. */
export function dataFilterOf(query: { show?: string; kind?: string }): DataFilter {
  const show: DataShow = query.show === 'decided' || query.show === 'all' ? query.show : 'open';
  const subject = DATA_SUBJECTS.find((s) => s === query.kind) ?? 'all';
  return { show, subject };
}

/** The console path of a filter: `/data-decisions` with only what differs from the default. */
export function dataFilterHref(filter: DataFilter): string {
  const params = new URLSearchParams();
  if (filter.show !== 'open') params.set('show', filter.show);
  if (filter.subject !== 'all') params.set('kind', filter.subject);
  const query = params.toString();
  return query === '' ? '/data-decisions' : `/data-decisions?${query}`;
}

/** The answer a person gave that the computer has not applied yet (queued or taken), if any. */
export function pendingAnswer(
  decision: ConsoleDecision,
  commands: readonly ConsoleCommand[],
): ConsoleCommand | null {
  return (
    commands.find(
      (c) =>
        c.kind === 'decision.answer' &&
        c.target === decision.id &&
        (c.status === 'queued' || c.status === 'taken'),
    ) ?? null
  );
}

const DAY_MS = 86_400_000;

/** The header's counts: open (without an answer waiting), answered and waiting, decided this week, decided in all. */
export function dataCounts(
  decisions: readonly ConsoleDecision[],
  commands: readonly ConsoleCommand[],
  now: Date,
): { open: number; waiting: number; week: number; decided: number } {
  const open = decisions.filter((d) => d.status === 'open');
  const waiting = open.filter((d) => pendingAnswer(d, commands) !== null).length;
  const decided = decisions.filter((d) => d.status === 'decided');
  const week = decided.filter((d) => {
    const at = d.decided_at === null ? Number.NaN : Date.parse(d.decided_at);
    return !Number.isNaN(at) && now.getTime() - at <= 7 * DAY_MS;
  }).length;
  return { open: open.length - waiting, waiting, week, decided: decided.length };
}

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
  if (from === 'maintainer') return 'نگهدارنده';
  if (from === 'teammate') return 'هم‌تیمی';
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

/**
 * One open question of either desk: its title on one line, and behind it its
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
              {decision.title}
            </h3>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              {isDataDecision(decision) && (
                <Badge tone="border-accent text-accent">{SUBJECT_WORDS[subject]}</Badge>
              )}
              {pending !== null && (
                <Badge tone="border-success text-success">پاسخ ثبت شد · منتظر رایانه</Badge>
              )}
              <span>
                مطرح‌شده {decision.raised ? when(decision.raised, false) : 'در تاریخ نامشخص'} · از{' '}
                {raiserWords(decision.from)}
              </span>
            </span>
          </span>
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            className="size-5 flex-none text-muted group-open:rotate-180"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 8l5 5 5-5" />
          </svg>
        </summary>
        <div
          id={decision.id}
          className="flex scroll-mt-44 flex-col gap-4 border-t border-default p-4 md:p-5"
        >
          {decision.summary !== '' && (
            <section aria-label="زمینه" className="flex flex-col gap-2">
              <h3 className={sectionLabel}>زمینه</h3>
              <div className="flex max-w-measure flex-col gap-2 text-sm leading-7 text-fg">
                {paragraphs(decision.summary).map((paragraph, i) => (
                  <p key={i} dir="auto">
                    {paragraph}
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
                  <span dir="auto">{pending.requested_by}</span> · {when(pending.requested_at)} ·{' '}
                  {STATUS_WORDS[pending.status] ?? pending.status}. در هم‌گام‌سازی بعدی رایانه اعمال
                  می‌شود.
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
              <DataDecisionForm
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
          <p className="text-xs text-caption" dir="ltr">
            {decision.id}
          </p>
        </div>
      </details>
    </li>
  );
}

/** A decided data question in the history: who chose what, when, with which note. */
export function DecidedDataDecision({
  decision,
  site,
}: {
  decision: ConsoleDecision;
  site: string;
}) {
  const entities = decision.entities ?? [];
  return (
    <li className="border-b border-default py-3 last:border-b-0" data-decided={decision.id}>
      <details className="group">
        <summary className="flex min-h-touch cursor-pointer list-none flex-col gap-1 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
          <span className="flex flex-wrap items-center gap-2">
            <Badge>{SUBJECT_WORDS[subjectOf(decision)]}</Badge>
            <span className="text-sm font-bold text-fg" dir="auto">
              {decision.title}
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
            <p key={i} dir="auto" className="max-w-measure leading-7">
              {paragraph}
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

/** The whole tab, from the snapshot's data questions, the queue, the filter and the clock. */
export function DataDecisionsTab({
  decisions,
  commands,
  filter,
  site,
  now,
  base = '',
}: {
  decisions: readonly ConsoleDecision[];
  commands: readonly ConsoleCommand[];
  filter: DataFilter;
  /** The public site's origin, for the entity links. */
  site: string;
  now: Date;
  /** The console's base path for the filter links (D-341). */
  base?: string;
}) {
  const data = decisions.filter(isDataDecision);
  const counts = dataCounts(data, commands, now);
  const bySubject = (list: readonly ConsoleDecision[]) =>
    filter.subject === 'all' ? list : list.filter((d) => subjectOf(d) === filter.subject);
  const inShow = data.filter((d) => filter.show === 'all' || d.status === filter.show);
  const open = bySubject(data.filter((d) => d.status === 'open'));
  const decided = bySubject(data.filter((d) => d.status === 'decided'));
  const href = (change: Partial<DataFilter>) =>
    `${base}${dataFilterHref({ ...filter, ...change })}`;
  const chip = (
    label: string,
    count: number | null,
    change: Partial<DataFilter>,
    active: boolean,
  ) => (
    <li key={label}>
      <Link
        href={href(change)}
        aria-current={active ? 'true' : undefined}
        className={`inline-flex min-h-touch items-center gap-1.5 rounded-pill border px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${active ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
      >
        {label}
        {count !== null && <span className="text-xs">{fa(count)}</span>}
      </Link>
    </li>
  );
  const showOpen = filter.show !== 'decided';
  const showDecided = filter.show !== 'open';

  return (
    <>
      <section
        aria-labelledby="data-decisions-title"
        className="flex flex-col gap-4 rounded-card border border-default bg-surface p-4 md:p-5"
      >
        <div className="flex flex-col gap-1">
          <h1 id="data-decisions-title" className="text-xl font-bold text-fg">
            تصمیم‌های داده
          </h1>
          <p className="max-w-measure text-sm leading-7 text-muted">
            پرسش‌هایی درباره‌ی داده و محتوای سایت: تیم‌ها، بازیکنان، بازی‌ها و رقابت‌ها. هر گزینه
            می‌گوید با انتخابش چه می‌شود؛ پاسخ با دلیلش در کارنامه‌ی کنسول ثبت و در هم‌گام‌سازی بعدی
            رایانه به جلسه‌ی مهندسی سپرده می‌شود.
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm" data-testid="data-counts">
          {(
            [
              ['منتظر تصمیم', counts.open, counts.open > 0 ? 'text-warning' : 'text-fg'],
              ['پاسخ‌داده، منتظر رایانه', counts.waiting, 'text-fg'],
              ['تصمیم این هفته', counts.week, 'text-fg'],
              ['همه‌ی تصمیم‌ها', counts.decided, 'text-fg'],
            ] as const
          ).map(([label, value, tone]) => (
            <div key={label} className="flex items-baseline gap-1.5">
              <dt className="text-muted">{label}</dt>
              <dd className={`font-bold ${tone}`}>{fa(value)}</dd>
            </div>
          ))}
        </dl>
        <nav aria-label="پالایش پرسش‌ها" className="flex flex-col gap-2">
          <ul className="flex flex-wrap gap-2" aria-label="وضعیت">
            {chip(
              'باز',
              data.filter((d) => d.status === 'open').length,
              { show: 'open' },
              filter.show === 'open',
            )}
            {chip('تصمیم‌گرفته', counts.decided, { show: 'decided' }, filter.show === 'decided')}
            {chip('همه', data.length, { show: 'all' }, filter.show === 'all')}
          </ul>
          <ul className="flex flex-wrap gap-2" aria-label="موضوع">
            {chip('همه‌ی موضوع‌ها', null, { subject: 'all' }, filter.subject === 'all')}
            {DATA_SUBJECTS.map((subject) =>
              chip(
                SUBJECT_WORDS[subject],
                inShow.filter((d) => subjectOf(d) === subject).length,
                { subject },
                filter.subject === subject,
              ),
            )}
          </ul>
        </nav>
      </section>

      {showOpen && (
        <section aria-labelledby="data-open-title" className="flex flex-col gap-3">
          <h2 id="data-open-title" className="text-base font-bold text-fg">
            {/* A count in parentheses: a middle dot beside Persian digits reads as «۰». */}
            پرسش‌های باز ({fa(open.length)})
          </h2>
          {open.length === 0 ? (
            <p className="rounded-card border border-default bg-surface p-4 text-sm text-muted">
              {filter.subject === 'all'
                ? 'پرسش بازی درباره‌ی داده نمانده.'
                : `پرسش بازی با موضوع «${SUBJECT_WORDS[filter.subject]}» نمانده.`}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {open.map((decision) => (
                <OpenDecision
                  key={decision.id}
                  decision={decision}
                  pending={pendingAnswer(decision, commands)}
                  site={site}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {showDecided && (
        <Card title={`تاریخچه‌ی تصمیم‌ها (${fa(decided.length)})`}>
          {decided.length === 0 ? (
            <p className="text-sm text-muted">هنوز تصمیمی درباره‌ی داده ثبت نشده.</p>
          ) : (
            <ul className="flex flex-col">
              {decided.map((decision) => (
                <DecidedDataDecision key={decision.id} decision={decision} site={site} />
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
