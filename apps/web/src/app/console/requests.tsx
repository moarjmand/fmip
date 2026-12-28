import {
  type ConsoleDecisionChoice,
  type ConsoleRequestDetail,
  type ConsoleRequestEvent,
  type ConsoleRequestStatus,
} from '@fmip/contracts';
import {
  CONSOLE_DECISION_TEXT_MAX,
  CONSOLE_REQUEST_BODY_MAX,
  CONSOLE_REQUEST_TITLE_MAX,
} from '@fmip/contracts/console';
import { decideRequest, editRequest, requestAction } from '@/lib/console-actions';
import { ConsoleForm } from './console-form';
import { CardImages } from './request-images';
import { Markdown, written } from './markdown';
import { Badge, inputClass } from './ui';
import { useT } from '#console-t';
import type { ConsoleT, Words } from '@/lib/console-lang';

/**
 * Teammate requests (T-1728, D-354), drawn on the server: each request as a
 * card, the request at the start and Claude's result box at the end (stacked
 * on a phone), the question for the teammate with its three answers while it
 * is open, the actions, and the history. Nothing here runs a request:
 * Claude acts on one only on the maintainer's word in his own chat.
 */

export const REQUEST_STATUS_WORDS: Record<ConsoleRequestStatus, Words> = {
  new: { fa: 'تازه', en: 'New' },
  in_progress: { fa: 'در حال انجام', en: 'In progress' },
  waiting_decision: { fa: 'منتظر تصمیم', en: 'Waiting for a decision' },
  decided: { fa: 'تصمیم گرفته شد', en: 'Decided' },
  done: { fa: 'انجام‌شده', en: 'Done' },
  cancelled: { fa: 'لغوشده', en: 'Cancelled' },
};

const STATUS_TONE: Record<ConsoleRequestStatus, string> = {
  new: 'border-accent text-accent',
  in_progress: 'border-accent text-fg',
  waiting_decision: 'border-warning text-warning',
  decided: 'border-brand text-fg',
  done: 'border-success text-success',
  cancelled: 'border-default text-caption',
};

/** The buttons' words, as a console user says them. */
export const CHOICE_WORDS: Record<ConsoleDecisionChoice, Words> = {
  approve: { fa: 'موافقم', en: 'Agree' },
  reject: { fa: 'مخالفم', en: 'Disagree' },
  other: { fa: 'نظر دیگر', en: 'Other view' },
};

/** A recorded decision, as the card says it. */
const DECIDED_WORDS: Record<ConsoleDecisionChoice, Words> = {
  approve: { fa: 'موافق', en: 'Agreed' },
  reject: { fa: 'مخالف', en: 'Disagreed' },
  other: { fa: 'نظر دیگر', en: 'Other view' },
};

const OPEN: readonly ConsoleRequestStatus[] = ['new', 'in_progress', 'waiting_decision', 'decided'];

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const SECONDARY = `min-h-touch rounded-control border border-strong bg-surface px-3 text-sm text-fg hover:bg-surface-raised disabled:opacity-60 ${FOCUS}`;
const QUIET = `min-h-touch rounded-control px-3 text-sm text-muted hover:text-danger disabled:opacity-60 ${FOCUS}`;
const PRIMARY = `min-h-touch rounded-control bg-brand px-4 text-sm font-bold text-on-brand disabled:opacity-60 ${FOCUS}`;

/** Who did a history line: the console user's name, or Claude. */
const actorOf = (event: ConsoleRequestEvent) =>
  event.actor_kind === 'agent' ? 'Claude' : event.actor;

/** A decision's history note is `choice` or `choice: text` (the store writes it so). */
export function decisionNote(
  note: string | null,
): { choice: ConsoleDecisionChoice; text: string | null } | null {
  const match = /^(approve|reject|other)(?:: ([\s\S]*))?$/.exec(note ?? '');
  if (match === null) return null;
  return { choice: match[1] as ConsoleDecisionChoice, text: match[2] ?? null };
}

/** What one history line says. */
export function eventWords(event: ConsoleRequestEvent, t: ConsoleT): string {
  const to = event.to_status === null ? '' : t(REQUEST_STATUS_WORDS[event.to_status]);
  switch (event.kind) {
    case 'created':
      return t('درخواست را ثبت کرد', 'filed the request');
    case 'edited':
      return t('درخواست را ویرایش کرد', 'edited the request');
    case 'cancelled':
      return t('درخواست را لغو کرد', 'cancelled the request');
    case 'reopened':
      return t('درخواست را بازگشایی کرد', 'reopened the request');
    case 'execute_requested':
      return t('برای اجرا علامت زد', 'marked it to be run');
    case 'execute_withdrawn':
      return t('علامت اجرا را برداشت', 'removed the run mark');
    case 'asked':
      return t('برای هم‌تیمی پرسش گذاشت', 'put a question to the teammate');
    case 'decided': {
      const decision = decisionNote(event.note);
      return decision === null
        ? t('تصمیم گرفت', 'made a decision')
        : t(
            `تصمیم گرفت: ${t(DECIDED_WORDS[decision.choice])}`,
            `made a decision: ${t(DECIDED_WORDS[decision.choice])}`,
          );
    }
    case 'result':
      return t(`نتیجه نوشت؛ وضعیت: ${to}`, `wrote the result; status: ${to}`);
    case 'image_added':
      return t('تصویر افزود', 'added an image');
    case 'image_removed':
      return t('تصویری را حذف کرد', 'removed an image');
    case 'image_captioned':
      return t('توضیح تصویر را تغییر داد', 'changed an image caption');
  }
}

function ResultBox({ request }: { request: ConsoleRequestDetail }) {
  const t = useT();
  return (
    <section
      aria-label={t('نتیجه‌ی پیگیری', 'Follow-up result')}
      className="flex min-h-full flex-col gap-2 rounded-tile border border-default bg-surface-raised p-3"
      data-testid="result-box"
    >
      <h3 className="text-xs font-bold text-muted">{t('نتیجه‌ی پیگیری', 'Follow-up result')}</h3>
      {request.result === null ? (
        <p className="text-sm text-caption">
          {t('هنوز نتیجه‌ای ثبت نشده', 'No result recorded yet')}
        </p>
      ) : (
        <>
          <Markdown text={request.result} />
          <p className="mt-auto text-xs text-caption">Claude · {t.when(request.result_at)}</p>
        </>
      )}
    </section>
  );
}

function DecisionPanel({ request }: { request: ConsoleRequestDetail }) {
  const t = useT();
  const question = request.decision_question;
  if (question === null) return null;
  const open = request.status === 'waiting_decision';
  const decided = request.decision_choice !== null;
  const tone = open
    ? 'border-warning bg-canvas'
    : decided
      ? 'border-success bg-canvas'
      : 'border-default bg-canvas';
  return (
    <section
      aria-label={t('تصمیم هم‌تیمی', 'Teammate’s decision')}
      className={`flex flex-col gap-3 rounded-tile border-2 p-3 ${tone}`}
      data-testid="decision-panel"
      data-state={open ? 'open' : decided ? 'decided' : 'unanswered'}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-fg">
          {open
            ? t('منتظر تصمیم هم‌تیمی', 'Waiting for the teammate’s decision')
            : decided
              ? t('تصمیم هم‌تیمی', 'Teammate’s decision')
              : t('پرسش بی‌پاسخ ماند', 'The question was left unanswered')}
        </h3>
        {request.decision_asked_at !== null && (
          <span className="text-xs text-caption">
            {t(
              <>پرسیده شد {t.when(request.decision_asked_at)}</>,
              <>Asked {t.when(request.decision_asked_at)}</>,
            )}
          </span>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm text-fg" {...written(question)}>
        {question}
      </p>
      {open && (
        <ConsoleForm
          action={decideRequest}
          submit={t('ثبت تصمیم', 'Record decision')}
          className="flex flex-col gap-2"
          buttons={[
            {
              name: 'choice',
              value: 'approve',
              label: t(CHOICE_WORDS.approve),
              className: `min-h-touch rounded-control border border-success bg-surface px-4 text-sm font-bold text-success hover:bg-surface-raised disabled:opacity-60 ${FOCUS}`,
            },
            {
              name: 'choice',
              value: 'reject',
              label: t(CHOICE_WORDS.reject),
              className: `min-h-touch rounded-control border border-danger bg-surface px-4 text-sm font-bold text-danger hover:bg-surface-raised disabled:opacity-60 ${FOCUS}`,
            },
            { name: 'choice', value: 'other', label: t(CHOICE_WORDS.other), className: SECONDARY },
          ]}
        >
          <input type="hidden" name="id" value={request.id} />
          <label className="flex flex-col gap-1 text-xs text-muted">
            {t(
              'توضیح شما (برای «نظر دیگر» لازم است)',
              'Your explanation (required for “Other view”)',
            )}
            <textarea
              name="text"
              rows={3}
              maxLength={CONSOLE_DECISION_TEXT_MAX}
              dir="auto"
              className={`${inputClass} py-2`}
            />
          </label>
        </ConsoleForm>
      )}
      {decided && (
        <div className="flex flex-col gap-1 border-t border-default pt-2">
          <p className="text-sm">
            <Badge tone="border-success text-success">
              {t(DECIDED_WORDS[request.decision_choice!])}
            </Badge>{' '}
            <span className="text-xs text-caption">
              <span dir="auto">{request.decision_by ?? ''}</span> · {t.when(request.decided_at)}
            </span>
          </p>
          {request.decision_text !== null && (
            <p
              className="whitespace-pre-wrap break-words text-sm text-fg"
              {...written(request.decision_text)}
            >
              {request.decision_text}
            </p>
          )}
          {request.status === 'decided' && (
            <p className="text-xs text-caption">
              {t(
                'Claude پس از گفتهٔ نگهدارنده در گفتگو آن را اجرا می‌کند.',
                'Claude carries it out once the maintainer says so in chat.',
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function ActionButton({
  id,
  action,
  label,
  className,
}: {
  id: string;
  action: string;
  label: string;
  className: string;
}) {
  return (
    <ConsoleForm
      action={requestAction}
      submit={label}
      submitClassName={className}
      className="contents"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
    </ConsoleForm>
  );
}

function Actions({ request }: { request: ConsoleRequestDetail }) {
  const t = useT();
  const open = OPEN.includes(request.status);
  const marked = request.execute_requested_at !== null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {open && !marked && request.status !== 'waiting_decision' && (
        <ActionButton
          id={request.id}
          action="execute"
          label={t('اجرا شود', 'Run it')}
          className={PRIMARY}
        />
      )}
      {marked && (
        <ActionButton
          id={request.id}
          action="withdraw"
          label={t('برداشتن از صف اجرا', 'Remove from the run queue')}
          className={SECONDARY}
        />
      )}
      {open ? (
        <ActionButton
          id={request.id}
          action="cancel"
          label={t('لغو', 'Cancel')}
          className={QUIET}
        />
      ) : (
        <ActionButton
          id={request.id}
          action="reopen"
          label={t('بازگشایی', 'Reopen')}
          className={SECONDARY}
        />
      )}
    </div>
  );
}

function EditForm({ request }: { request: ConsoleRequestDetail }) {
  const t = useT();
  return (
    <details className="group">
      <summary
        className={`inline-flex min-h-touch cursor-pointer items-center rounded-control px-2 text-sm text-accent ${FOCUS}`}
      >
        {t('ویرایش', 'Edit')}
      </summary>
      <ConsoleForm
        action={editRequest}
        submit={t('ذخیره', 'Save')}
        className="mt-2 flex flex-col gap-2"
      >
        <input type="hidden" name="id" value={request.id} />
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t('عنوان', 'Title')}
          <input
            name="title"
            required
            maxLength={CONSOLE_REQUEST_TITLE_MAX}
            defaultValue={request.title}
            dir="auto"
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {t('جزئیات', 'Details')}
          <textarea
            name="body"
            rows={4}
            maxLength={CONSOLE_REQUEST_BODY_MAX}
            defaultValue={request.body}
            dir="auto"
            className={`${inputClass} py-2`}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-fg">
          <input
            type="checkbox"
            name="priority"
            value="high"
            defaultChecked={request.priority === 'high'}
          />
          {t('فوری', 'Urgent')}
        </label>
      </ConsoleForm>
    </details>
  );
}

function History({ events }: { events: ConsoleRequestEvent[] }) {
  const t = useT();
  return (
    <details className="group">
      <summary
        className={`inline-flex min-h-touch cursor-pointer items-center rounded-control px-2 text-sm text-muted hover:text-fg ${FOCUS}`}
      >
        {t(<>تاریخچه ({t.n(events.length)})</>, <>History ({t.n(events.length)})</>)}
      </summary>
      <ol
        className="mt-2 flex flex-col gap-3 border-s-2 border-default ps-4"
        aria-label={t('تاریخچه', 'History')}
      >
        {events.map((event) => {
          const decision = event.kind === 'decided' ? decisionNote(event.note) : null;
          const note =
            event.kind === 'decided'
              ? (decision?.text ?? null)
              : event.kind === 'asked'
                ? event.note
                : null;
          return (
            <li key={event.id} className="relative flex flex-col gap-0.5 text-sm">
              <span
                aria-hidden="true"
                className={`absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full ${
                  event.actor_kind === 'agent' ? 'bg-brand' : 'bg-caption'
                }`}
              />
              <span className="text-fg">
                <span className="font-bold" dir="auto">
                  {actorOf(event)}
                </span>{' '}
                {eventWords(event, t)}
              </span>
              <span className="text-xs text-caption">{t.when(event.at)}</span>
              {note !== null && (
                <span
                  className="line-clamp-3 whitespace-pre-wrap text-xs text-muted"
                  {...written(note)}
                >
                  {note}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/** Said when a request carries no filer's name (T-1831, D-424). */
export const UNKNOWN_FILER = { fa: 'ثبت‌کننده نامشخص', en: 'Filer unknown' };

/** Who filed the request: the console account signed in when it was added (T-1831, D-424). */
export function FilerBadge({ request }: { request: Pick<ConsoleRequestDetail, 'created_by'> }) {
  const t = useT();
  const name = (request.created_by ?? '').trim();
  return name === '' ? (
    <Badge tone="border-default text-caption">{t(UNKNOWN_FILER)}</Badge>
  ) : (
    <Badge tone="border-strong text-fg">
      <span className="me-1 text-muted">{t('ثبت‌کننده:', 'Filed by:')}</span>
      <span className="font-bold" dir="auto" data-testid="filer">
        {name}
      </span>
    </Badge>
  );
}

/**
 * One request: on a wide screen the request at the start and the result at
 * the end; its pictures under the details (T-1731). `base` is the console's
 * base path, for the pictures' addresses.
 */
export function RequestCard({
  request,
  base = '',
}: {
  request: ConsoleRequestDetail;
  base?: string;
}) {
  const t = useT();
  const open = OPEN.includes(request.status);
  return (
    <article
      id={`r-${request.id}`}
      className={`flex scroll-mt-20 flex-col gap-4 rounded-card border bg-surface p-4 md:p-5 ${
        request.status === 'waiting_decision' ? 'border-warning' : 'border-default'
      }`}
      aria-labelledby={`request-${request.id}`}
      data-status={request.status}
    >
      <div className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={STATUS_TONE[request.status]}>
              {t(REQUEST_STATUS_WORDS[request.status])}
            </Badge>
            {request.priority === 'high' && (
              <Badge tone="border-danger text-danger">{t('فوری', 'Urgent')}</Badge>
            )}
            {request.execute_requested_at !== null && (
              <Badge tone="border-brand bg-brand text-on-brand">
                {t('در صف اجرا', 'In the run queue')}
              </Badge>
            )}
            <FilerBadge request={request} />
          </div>
          <h2
            id={`request-${request.id}`}
            className="break-words text-base font-bold text-fg"
            {...written(request.title)}
          >
            {request.title}
          </h2>
          {request.body !== '' && (
            <p
              className="whitespace-pre-wrap break-words text-sm text-muted"
              {...written(request.body)}
            >
              {request.body}
            </p>
          )}
          <CardImages
            base={base}
            requestId={request.id}
            images={request.images ?? []}
            open={open}
          />
          <p className="text-xs text-caption">
            {t(<>ثبت: {t.when(request.created_at)}</>, <>Filed: {t.when(request.created_at)}</>)}
          </p>
        </div>
        <ResultBox request={request} />
      </div>
      <DecisionPanel request={request} />
      <div className="flex flex-wrap items-start justify-between gap-2 border-t border-default pt-3">
        <Actions request={request} />
        <div className="flex flex-wrap items-start gap-1">
          {open && <EditForm request={request} />}
          <History events={request.events} />
        </div>
      </div>
    </article>
  );
}
