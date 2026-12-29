import type { ConsoleCrewAct, ConsoleCrewActsResponse, ConsoleCrewOutcome } from '@fmip/contracts';
import {
  CONSOLE_CREW_ACTS_PAGE,
  CONSOLE_CREW_OUTCOMES,
  CONSOLE_CREW_PAGES,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { CREW_ACTS, CREW_OUTCOMES, CREW_PATH, CREW_REASONS } from './crew-words';
import { LINK } from './form-styles';
import { Own } from './own';
import { Pager } from './pager';
import { FOCUS, SHOWN, STOPPED, WORKS } from './robots-page';
import { Badge, Card } from './ui';

/**
 * The crew's journal on the console (T-2465, D-658): what each act was about,
 * what came of it, and the robot's own words. No line holds a member's words:
 * the journal keeps none.
 */

/** Which acts are shown: how they ended, or only those with words of its own. */
export interface JournalView {
  outcome: ConsoleCrewOutcome | null;
  said: boolean;
  act: string | null;
  page: number;
}

/** The view an address asks for; what it does not know is the whole journal, or its first page. */
export function journalView(asked: Record<string, string | string[] | undefined>): JournalView {
  const page = typeof asked.page === 'string' && /^[1-9]\d{0,2}$/.test(asked.page);
  return {
    outcome: CONSOLE_CREW_OUTCOMES.find((one) => one === asked.outcome) ?? null,
    said: asked.said === 'true',
    act: typeof asked.act === 'string' && Object.hasOwn(CREW_ACTS, asked.act) ? asked.act : null,
    page: page ? Math.min(Number(asked.page), CONSOLE_CREW_PAGES) : 1,
  };
}

/** The same view as an address and as the API's question; the first page is not named. */
export function journalQuery(view: Partial<JournalView>, name?: string): string {
  return new URLSearchParams({
    ...(name === undefined ? {} : { name }),
    ...(view.act == null ? {} : { act: view.act }),
    ...(view.outcome == null ? {} : { outcome: view.outcome }),
    ...(view.said === true ? { said: 'true' } : {}),
    ...(view.page === undefined || view.page === 1 ? {} : { page: String(view.page) }),
  }).toString();
}
const addressOf = (path: string, view: Partial<JournalView>): string => {
  const query = journalQuery(view);
  return query === '' ? path : `${path}?${query}`;
};

export function CrewJournal({
  data,
  view,
  path,
  names,
}: {
  /** Null when it could not be read: said, and never shown as an empty journal. */
  data: ConsoleCrewActsResponse | null;
  view: JournalView;
  path: string;
  /** Whose act each one is, by name on the list, which stands for one not in it; left out on one's own page. */
  names?: ReadonlyMap<string, string>;
}) {
  const t = useT();
  const { act } = view;
  const views = [
    { words: t('همه', 'All'), outcome: null, said: false },
    ...CONSOLE_CREW_OUTCOMES.filter((one) => one !== 'waiting').map((outcome) => ({
      words: t(CREW_OUTCOMES[outcome]),
      outcome,
      said: false,
    })),
    { words: t('نوشته‌ها', 'What was written'), outcome: null, said: true },
    { words: t(CREW_OUTCOMES.waiting), outcome: 'waiting' as const, said: false },
  ];
  return (
    <section aria-labelledby="crew-journal" className="flex flex-col gap-3">
      {/* The journal's own page is named so already. */}
      <h2
        id="crew-journal"
        className={names === undefined ? 'text-base font-bold text-fg' : 'sr-only'}
      >
        {t('دفتر کارها', 'Journal')}
      </h2>
      <nav aria-label={t('کدام کارها', 'Which acts')}>
        <ul className="flex flex-wrap gap-2">
          {views.map((one) => {
            const current = one.outcome === view.outcome && one.said === view.said;
            return (
              <li key={`${one.outcome ?? 'all'}-${String(one.said)}`}>
                <Link
                  href={addressOf(path, { act, outcome: one.outcome, said: one.said })}
                  aria-current={current ? 'true' : undefined}
                  className={`inline-flex min-h-9 items-center rounded-pill border px-3 text-sm ${FOCUS} ${current ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'}`}
                >
                  {one.words}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {act !== null && (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
          {t(`فقط «${t(CREW_ACTS[act]!)}»`, `Only “${t(CREW_ACTS[act]!)}”`)}
          <Link href={addressOf(path, { ...view, act: null, page: 1 })} className={LINK}>
            {t('همه‌ی کارها', 'Every act')}
          </Link>
        </p>
      )}
      {data === null ? (
        <Card>
          <p role="alert" className="text-sm text-danger">
            {t(
              'دفتر کارها اکنون خوانده نمی‌شود؛ یعنی نمی‌دانیم، نه این‌که خالی است.',
              'The journal cannot be read now; that means we do not know, not that it is empty.',
            )}
          </p>
        </Card>
      ) : data.acts.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">
            {data.total > 0
              ? t(
                  'این صفحه خالی است؛ کارها در صفحه‌های پیش از این‌اند.',
                  'This page is empty; the acts are on the pages before it.',
                )
              : t('در این دسته هنوز چیزی نیست.', 'There is nothing in this group yet.')}
          </p>
        </Card>
      ) : (
        <ul className="flex flex-col rounded-card border border-default bg-surface px-4">
          {data.acts.map((one) => (
            <Act
              key={one.id}
              act={one}
              who={names === undefined ? null : (names.get(one.name) ?? one.name)}
            />
          ))}
        </ul>
      )}
      {data !== null && (
        <Pager
          page={data.page}
          pages={Math.min(
            CONSOLE_CREW_PAGES,
            Math.max(1, Math.ceil(data.total / CONSOLE_CREW_ACTS_PAGE)),
          )}
          hrefOf={(page) => addressOf(path, { ...view, page })}
          label={t('صفحه‌های دفتر کارها', 'Journal pages')}
        />
      )}
    </section>
  );
}

const TONES: Record<ConsoleCrewOutcome, string | undefined> = {
  done: WORKS,
  failed: STOPPED,
  refused: SHOWN,
  skipped: undefined,
  waiting: undefined,
};

/** A code with no words here is shown as it is, set apart. */
export function Code({ code }: { code: string }) {
  const t = useT();
  const words = CREW_REASONS[code];
  return words === undefined ? (
    <bdi dir="ltr" className="font-mono text-xs">
      {code}
    </bdi>
  ) : (
    t(words)
  );
}

function Act({ act, who }: { act: ConsoleCrewAct; who: string | null }) {
  const t = useT();
  const at = act.finished_at ?? act.planned_for;
  return (
    <li className="flex flex-col gap-1.5 border-t border-default py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 flex-1 basis-60 text-sm font-bold break-words text-fg">
          {who !== null && (
            <>
              <Link href={`${CREW_PATH}/${act.name}`} className="underline underline-offset-4">
                {who}
              </Link>
              {': '}
            </>
          )}
          {t.or(CREW_ACTS[act.act], act.act)}
        </p>
        <Badge tone={TONES[act.outcome]}>{t(CREW_OUTCOMES[act.outcome])}</Badge>
      </div>
      <p className="text-xs text-muted">
        {act.outcome === 'waiting' && t('برای ', 'Planned for ')}
        <time dateTime={at}>{t.when(at)}</time>
        {act.match !== null && (
          <>
            {t.comma}
            <bdi>{act.match.home}</bdi> – <bdi>{act.match.away}</bdi>
          </>
        )}
        {act.about !== null && (
          <>
            {t.comma}
            <Own>{act.about}</Own>
          </>
        )}
        {act.group !== null && (
          <>
            {t.comma}
            {t('گروه ', 'group ')}
            <Own>{act.group}</Own>
          </>
        )}
        {act.member !== null && (
          <>
            {t.comma}
            <bdi dir="ltr">@{act.member}</bdi>
          </>
        )}
      </p>
      {act.withheld && (
        <p className="text-xs text-muted">
          {t(
            'میان این ربات و یک عضو، یا در گروهی خصوصی بود: متن و نام‌ها را فقط حسابی می‌بیند که به مدیر سایت وصل است.',
            'It was between this robot and one member, or in a private group: only an account linked to a site administrator sees the words and names.',
          )}
        </p>
      )}
      {act.said !== null && (
        <blockquote
          dir="auto"
          className="max-w-measure border-s-2 border-strong ps-3 text-sm break-words whitespace-pre-line text-fg"
        >
          {act.said}
        </blockquote>
      )}
      {act.said_gone_at !== null && (
        <p className="text-xs text-muted">
          {t(
            'آن‌چه نوشت و درباره‌ی چه بود، پس از یک برچیدن پاک شده است.',
            'What it wrote and was about went some time after a removal.',
          )}
        </p>
      )}
      {act.why !== null && (
        <p className="text-sm text-muted">
          <Code code={act.why} />
          {act.expected === false && t('؛ انتظارش را نداشت', '; it did not expect that')}
        </p>
      )}
      {act.seen !== null && (
        <p className={`text-xs ${act.seen ? 'text-muted' : 'font-bold text-warning'}`}>
          {act.seen
            ? t('در نگاه دوم سر جایش بود', 'There on a second look')
            : t('در نگاه دوم آن‌جا نبود', 'Not there on a second look')}
        </p>
      )}
      <Technical {...act} />
    </li>
  );
}

/** The route's template, the status and the time, as one small line. */
export function Technical({
  route,
  http_status: status,
  took_ms: took,
}: Pick<ConsoleCrewAct, 'route' | 'http_status' | 'took_ms'>) {
  if (route === null) return null;
  return (
    <p dir="ltr" className="self-start font-mono text-xs break-all text-caption">
      {route}
      {status !== null && ` · ${status}`}
      {took !== null && ` · ${took} ms`}
    </p>
  );
}
