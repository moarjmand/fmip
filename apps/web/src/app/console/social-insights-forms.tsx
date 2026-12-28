import type {
  SocialExperiment,
  SocialInsightPost,
  SocialInsightsView,
  SocialMark,
  SocialNetwork,
} from '@fmip/contracts';
import {
  SOCIAL_BASELINE_DAYS,
  SOCIAL_EXPERIMENT_AHEAD_DAYS,
  SOCIAL_EXPERIMENT_DAYS,
  SOCIAL_EXPERIMENT_TEXT_MAX,
  SOCIAL_EXPERIMENT_TITLE_MAX,
  SOCIAL_FOLLOWERS_BACK_DAYS,
  SOCIAL_MARK_ABOUT,
  SOCIAL_MARK_VERDICTS,
  SOCIAL_NOTE_MAX,
  SOCIAL_READING_REASON_MAX,
} from '@fmip/contracts/console';
import type { ReactNode } from 'react';
import { useT } from '#console-t';
import {
  countSocialFollowers,
  deleteSocialReadings,
  endSocialExperiment,
  markSocialPost,
  setSocialReading,
  startSocialExperiment,
  unmarkSocialPost,
} from '@/lib/social-insights-actions';
import { ConsoleForm } from './console-form';
import { Own } from './own';
import {
  ABOUT_WORDS,
  RESULT_NAME,
  VERDICT_WORDS,
  londonDay,
  ranUntil,
  resultWords,
} from './social-insights-forms-words';
import { LastingForm, SaidHere } from './social-insights-said';
import { NETWORK_NAME, NETWORK_ORDER, NUMBERS } from './social-insights-words';
import { DANGER_BUTTON, Ltr, QUIET_BUTTON } from './social-parts';
import { Badge, Card, inputClass } from './ui';

/**
 * What a person writes down about the social posts (T-2335, D-602): a mark on
 * a post, an experiment and its end, a network's followers, and whether the
 * counts are read. Each form says what it does and what it does not; none
 * changes what is posted. The API judges what is typed, and the browser's own
 * limits only save a round trip.
 */

const DAY_MS = 86_400_000;
const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** A label over its control, with a line of help under it. */
function Labelled({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="font-semibold">{label}</span>
      {children}
      {help !== undefined && <span className="text-xs text-muted">{help}</span>}
    </label>
  );
}
const SUMMARY =
  'flex min-h-touch w-fit cursor-pointer items-center text-sm text-accent underline underline-offset-4';
const AREA = `${inputClass} py-2`;

// --- The switch and the deletion ---------------------------------------------

export function ReadingControl({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const { reading } = view;
  return (
    <section
      id="reading"
      aria-label={t('خواندن آمار', 'Reading of counts')}
      className="scroll-mt-4"
    >
      <Card title={t('خواندن آمار', 'Reading of counts')}>
        <SaidHere className="flex flex-col gap-1 text-sm">
          {reading.changed_at !== null && (
            <p className="text-xs text-muted">
              {reading.on ? t('روشن شده در', 'Turned on') : t('خاموش شده در', 'Turned off')}{' '}
              {t.when(reading.changed_at)}
              {reading.changed_by !== null && (
                <>
                  {' '}
                  {t('به دست', 'by')} <Own>{reading.changed_by}</Own>
                </>
              )}
              {reading.reason !== null && reading.reason !== '' && (
                <>
                  {' · '}
                  <Own>{reading.reason}</Own>
                </>
              )}
            </p>
          )}
          <details open={!reading.on}>
            <summary className={SUMMARY}>
              {reading.on
                ? t('خاموش کردن خواندن آمار', 'Turn the reading of counts off')
                : t('روشن کردن خواندن آمار', 'Turn the reading of counts on')}
            </summary>
            <div className="flex max-w-measure flex-col gap-3 pb-2">
              <p className="text-muted">
                {reading.on
                  ? t(
                      'با خاموش کردن، سرور دیگر چیزی از Buffer نمی‌پرسد. آنچه تا امروز خوانده شده می‌ماند و انتشار پست‌ها تغییری نمی‌کند.',
                      'Once off, the server asks Buffer nothing more. What was read so far stays, and publishing does not change.',
                    )
                  : t(
                      'سرور روزی یکی‌دو بار آمار پست‌های خودمان را با همان کلید انتشار از Buffer می‌پرسد: فقط جمع‌ها، بی هیچ نامی. این عددها فقط در کنسول دیده می‌شوند و انتشار پست‌ها تغییری نمی‌کند.',
                      'Once or twice a day the server asks Buffer for the counts of our own posts, with the key that publishes them: totals only, no names. They are shown on the console alone, and publishing does not change.',
                    )}
              </p>
              <LastingForm
                // The reason of turning it on is not the reason of turning it off.
                key={String(reading.on)}
                action={setSocialReading}
                submit={
                  reading.on
                    ? t('خواندن را خاموش کن', 'Turn reading off')
                    : t('خواندن را روشن کن', 'Turn reading on')
                }
                submitClassName={reading.on ? DANGER_BUTTON : undefined}
              >
                <input type="hidden" name="on" value={reading.on ? 'false' : 'true'} />
                <Labelled
                  label={t('دلیل', 'Reason')}
                  help={t('در سابقه‌ی کنسول می‌ماند.', 'It is kept in the console’s log.')}
                >
                  <input
                    name="reason"
                    required
                    minLength={3}
                    maxLength={SOCIAL_READING_REASON_MAX}
                    className={inputClass}
                  />
                </Labelled>
              </LastingForm>
            </div>
          </details>
          {reading.newest_as_of !== null && (
            <details>
              <summary className={SUMMARY}>
                {t('پاک کردن همه‌ی آمارهای خوانده‌شده', 'Delete every count that was read')}
              </summary>
              <div className="flex max-w-measure flex-col gap-3 pb-2">
                <p className="text-danger">
                  {t(
                    'همه‌ی آمارهایی که از Buffer خوانده شده پاک می‌شود و خواندن آمار خاموش می‌شود. آمار پاک‌شده را نمی‌شود برگرداند. نتیجه‌ی آزمایش‌ها هم از دست می‌رود. نظرها، آزمایش‌ها و دنبال‌کننده‌ها می‌مانند، با هر عددی که در متنشان نوشته باشید. نسخه‌های پشتیبان تا ۹۰ روز یک کپی از آمار دارند.',
                    'Every count read from Buffer is deleted and reading is turned off. Deleted counts cannot be brought back. The experiments lose their results. Marks, experiments and followers stay, with any count typed in their text. The backups keep a copy of the counts for up to 90 days.',
                  )}
                </p>
                <LastingForm
                  action={deleteSocialReadings}
                  submit={t('همه را پاک کن', 'Delete them all')}
                  submitClassName={DANGER_BUTTON}
                >
                  <Labelled label={t('دلیل', 'Reason')}>
                    <input
                      name="reason"
                      required
                      minLength={3}
                      maxLength={SOCIAL_READING_REASON_MAX}
                      className={inputClass}
                    />
                  </Labelled>
                  <label className="flex min-h-touch items-center gap-2">
                    <input type="checkbox" name="sure" value="yes" required className="size-5" />
                    {t(
                      'می‌دانم که آمار پاک‌شده برنمی‌گردد.',
                      'I know the counts cannot be brought back.',
                    )}
                  </label>
                </LastingForm>
              </div>
            </details>
          )}
        </SaidHere>
      </Card>
    </section>
  );
}

// --- A person's mark on a post -------------------------------------------------

/** Up for good, down for weak: never by its colour alone. */
function VerdictSign({ verdict }: { verdict: SocialMark['verdict'] }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 10"
      className={`size-3 shrink-0 ${verdict === 'good' ? 'text-success' : 'rotate-180 text-danger'}`}
    >
      <path d="M6 0 12 10H0Z" fill="currentColor" />
    </svg>
  );
}

export function MarkChip({ mark }: { mark: SocialMark }) {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 text-xs">
      <VerdictSign verdict={mark.verdict} />
      {t(VERDICT_WORDS[mark.verdict])}
    </span>
  );
}

export function PostMarks({ post }: { post: SocialInsightPost }) {
  const t = useT();
  const mine = post.marks.find((m) => m.mine);
  return (
    <section
      aria-label={t('نظر ما', 'What we think of it')}
      className="border-t border-default pt-3 text-sm"
    >
      <SaidHere className="flex flex-col gap-3">
        <h3 className="text-sm font-bold">{t('نظر ما', 'What we think of it')}</h3>
        {post.marks.length > 0 && (
          <ul className="flex flex-col gap-2">
            {post.marks.map((mark) => (
              <li key={mark.by} className="flex flex-col">
                <span className="flex flex-wrap items-center gap-x-2">
                  <Own>{mark.by}</Own>
                  <MarkChip mark={mark} />
                  <span className="text-muted">{t(ABOUT_WORDS[mark.about])}</span>
                  <span className="text-xs text-caption">{t.when(mark.marked_at, false)}</span>
                </span>
                {mark.note !== null && (
                  <p className="max-w-measure whitespace-pre-line text-muted">
                    <Own>{mark.note}</Own>
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        <LastingForm
          // A new form for each saved mark: one taken back leaves no verdict standing in it.
          key={mine?.marked_at ?? 'none'}
          action={markSocialPost}
          submit={
            mine === undefined ? t('ثبت نظر', 'Save my mark') : t('تغییر نظر', 'Change my mark')
          }
          className="flex max-w-measure flex-col gap-3"
        >
          <input type="hidden" name="post" value={post.id} />
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-semibold">
              {t('این پست چطور بود؟', 'How was this post?')}
            </legend>
            <div className="flex gap-2">
              {SOCIAL_MARK_VERDICTS.map((verdict) => (
                <label
                  key={verdict}
                  className="flex min-h-touch flex-1 cursor-pointer items-center justify-center gap-2 rounded-control border border-strong px-3 has-checked:border-fg has-checked:bg-canvas has-checked:font-bold has-focus-visible:outline-2 has-focus-visible:outline-focus"
                >
                  <input
                    type="radio"
                    name="verdict"
                    value={verdict}
                    required
                    defaultChecked={mine?.verdict === verdict}
                    className="size-4"
                  />
                  <VerdictSign verdict={verdict} />
                  {t(VERDICT_WORDS[verdict])}
                </label>
              ))}
            </div>
          </fieldset>
          <Labelled label={t('بیشتر به خاطر', 'Mostly because of')}>
            <select name="about" required defaultValue={mine?.about ?? ''} className={inputClass}>
              <option value="" disabled>
                {t('انتخاب کنید', 'Choose')}
              </option>
              {SOCIAL_MARK_ABOUT.map((about) => (
                <option key={about} value={about}>
                  {t(ABOUT_WORDS[about])}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled
            label={t('یادداشت (اختیاری)', 'Note (optional)')}
            help={t(
              'نظر شما برای یادگیری است و هیچ پستی را عوض نمی‌کند. عددهای آمار را اینجا ننویسید: با پاک کردن آمار، یادداشت می‌ماند.',
              'Your mark is for learning; it changes no post. Write no counts here: when the counts are deleted, the note stays.',
            )}
          >
            <textarea
              name="note"
              rows={2}
              maxLength={SOCIAL_NOTE_MAX}
              defaultValue={mine?.note ?? ''}
              dir="auto"
              className={AREA}
            />
          </Labelled>
        </LastingForm>
        {mine !== undefined && (
          <LastingForm
            action={unmarkSocialPost}
            submit={t('برداشتن نظر من', 'Take my mark back')}
            submitClassName={QUIET_BUTTON}
          >
            <input type="hidden" name="post" value={post.id} />
          </LastingForm>
        )}
      </SaidHere>
    </section>
  );
}

// --- Experiments -----------------------------------------------------------------

const RESULT_TONE: Partial<Record<SocialExperiment['result']['state'], string>> = {
  up: 'border-success text-success',
  down: 'border-danger text-danger',
};

function ExperimentRow({ experiment }: { experiment: SocialExperiment }) {
  const t = useT();
  const { result } = experiment;
  const open = experiment.ended_at === null;
  const last = ranUntil(experiment);
  // Its days are over and its posts can be read: only the conclusion is missing.
  const due = open && !['planned', 'running', 'counting', 'not_run'].includes(result.state);
  const said: [string, string][] = [
    [t('تغییر', 'The change'), experiment.change],
    [t('انتظار', 'What was expected'), experiment.expected],
    ...(experiment.conclusion === null
      ? []
      : [[t('نتیجه‌گیری', 'Conclusion'), experiment.conclusion] as [string, string]]),
  ];
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <SaidHere className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold">
            <Own>{experiment.title}</Own>
          </h3>
          <Badge tone={RESULT_TONE[result.state] ?? 'border-default text-muted'}>
            {t(RESULT_NAME[result.state])}
          </Badge>
        </div>
        <p className="text-xs text-muted">
          <Ltr>{NETWORK_NAME[experiment.network]}</Ltr> · {t.when(experiment.from, false)}{' '}
          {t('تا', 'to')} {t.when(last, false)}
          {last !== experiment.until &&
            t(
              ` (زودتر پایان یافت؛ برنامه تا ${t.when(experiment.until, false)} بود)`,
              ` (ended early; planned to ${t.when(experiment.until, false)})`,
            )}{' '}
          · <Own>{experiment.by}</Own>
        </p>
        <dl className="flex max-w-measure flex-col gap-1 text-sm">
          {said.map(([name, words]) => (
            <div key={name}>
              <dt className="text-xs text-muted">{name}</dt>
              <dd className="whitespace-pre-line">
                <Own>{words}</Own>
              </dd>
            </div>
          ))}
        </dl>
        <p className="max-w-measure text-sm">{resultWords(experiment, t)}</p>
        {open && (
          <details open={due}>
            <summary className={SUMMARY}>
              {due
                ? t('نوشتن نتیجه و پایان', 'Write the conclusion and end it')
                : t('پایان دادن زودتر از موعد', 'End it before its time')}
            </summary>
            <LastingForm
              action={endSocialExperiment}
              submit={t('پایان آزمایش', 'End the experiment')}
              className="flex max-w-measure flex-col gap-3"
            >
              <input type="hidden" name="experiment" value={experiment.id} />
              <Labelled
                label={t('چه نتیجه‌ای گرفتیم؟', 'What did we conclude?')}
                help={t(
                  'با جمله بنویسید، بی عدد و بی نام: این متن می‌ماند، حتی اگر آمارها پاک شوند، و دیگر عوض نمی‌شود.',
                  'Write it in words, without counts or names: it stays even when the counts are deleted, and cannot be changed.',
                )}
              >
                <textarea
                  name="conclusion"
                  rows={3}
                  required
                  minLength={3}
                  maxLength={SOCIAL_EXPERIMENT_TEXT_MAX}
                  dir="auto"
                  className={AREA}
                />
              </Labelled>
            </LastingForm>
          </details>
        )}
      </SaidHere>
    </li>
  );
}

export function Experiments({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const today = londonDay(view.checked_at);
  const busy = (network: SocialNetwork) =>
    view.experiments.some((e) => e.network === network && e.ended_at === null);
  const free = NETWORK_ORDER.filter((network) => !busy(network));
  return (
    <section id="experiments" aria-label={t('آزمایش‌ها', 'Experiments')} className="scroll-mt-4">
      <Card title={t('آزمایش‌ها', 'Experiments')}>
        <SaidHere>
          <p className="mb-3 max-w-measure text-sm text-muted">
            {t(
              `یک تغییر، در یک شبکه، برای چند هفته: پیش از شروع بنویسید چه را عوض می‌کنید و چه انتظاری دارید. بعد، پست‌های آن روزها با همان تعداد روز پیش از آن (حداکثر ${t.n(SOCIAL_BASELINE_DAYS)} روز) سنجیده می‌شوند. نوشتن آزمایش هیچ پستی را عوض نمی‌کند؛ خود تغییر با شماست.`,
              `One change, on one network, for a few weeks: write what you change and what you expect before it starts. Later its posts are read against those of as many days before, ${t.n(SOCIAL_BASELINE_DAYS)} at most. Writing it down changes no post; making the change is up to you.`,
            )}
          </p>
          {view.experiments.length === 0 ? (
            <p className="rounded-tile border border-dashed border-default p-4 text-sm text-muted">
              {t('هنوز آزمایشی نوشته نشده است.', 'No experiment is written down yet.')}
            </p>
          ) : (
            <ul className="divide-y divide-default">
              {view.experiments.map((experiment) => (
                <ExperimentRow key={experiment.id} experiment={experiment} />
              ))}
            </ul>
          )}
          {free.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              {t(
                'هر شبکه یک آزمایش باز دارد؛ آزمایش بعدی پس از نوشتن نتیجه‌ی آن شروع می‌شود.',
                'Each network has an open experiment; the next one starts once its conclusion is written.',
              )}
            </p>
          ) : (
            <details className="mt-3">
              <summary className={SUMMARY}>
                {t('نوشتن آزمایش تازه', 'Write down a new experiment')}
              </summary>
              <LastingForm
                action={startSocialExperiment}
                submit={t('ثبت آزمایش', 'Save the experiment')}
                className="flex max-w-measure flex-col gap-3 pt-2"
              >
                <Labelled
                  label={t('شبکه', 'Network')}
                  help={t(
                    'در هر شبکه یک آزمایش در هر زمان.',
                    'One experiment at a time on a network.',
                  )}
                >
                  <select
                    name="network"
                    required
                    defaultValue={free[0]}
                    dir="ltr"
                    className={inputClass}
                  >
                    {free.map((network) => (
                      <option key={network} value={network}>
                        {NETWORK_NAME[network]}
                      </option>
                    ))}
                  </select>
                </Labelled>
                <Labelled label={t('نام کوتاه', 'Short name')}>
                  <input
                    name="title"
                    required
                    minLength={3}
                    maxLength={SOCIAL_EXPERIMENT_TITLE_MAX}
                    dir="auto"
                    className={inputClass}
                  />
                </Labelled>
                <Labelled
                  label={t('چه چیزی را عوض می‌کنیم؟', 'What do we change?')}
                  help={t('فقط یک چیز.', 'One thing only.')}
                >
                  <textarea
                    name="change"
                    rows={2}
                    required
                    minLength={3}
                    maxLength={SOCIAL_EXPERIMENT_TEXT_MAX}
                    dir="auto"
                    className={AREA}
                  />
                </Labelled>
                <Labelled
                  label={t('چه انتظاری داریم؟', 'What do we expect?')}
                  help={t('پس از ثبت عوض نمی‌شود.', 'It cannot be changed once saved.')}
                >
                  <textarea
                    name="expected"
                    rows={2}
                    required
                    minLength={3}
                    maxLength={SOCIAL_EXPERIMENT_TEXT_MAX}
                    dir="auto"
                    className={AREA}
                  />
                </Labelled>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Labelled label={t('روز شروع (میلادی)', 'First day')}>
                    <input
                      type="date"
                      name="from"
                      required
                      dir="ltr"
                      min={addDays(today, 1)}
                      max={addDays(today, SOCIAL_EXPERIMENT_AHEAD_DAYS)}
                      defaultValue={addDays(today, 1)}
                      className={inputClass}
                    />
                  </Labelled>
                  <Labelled label={t('روز پایان (میلادی)', 'Last day')}>
                    <input
                      type="date"
                      name="until"
                      required
                      dir="ltr"
                      min={addDays(today, SOCIAL_EXPERIMENT_DAYS.least)}
                      max={addDays(
                        today,
                        SOCIAL_EXPERIMENT_AHEAD_DAYS + SOCIAL_EXPERIMENT_DAYS.most - 1,
                      )}
                      defaultValue={addDays(today, 21)}
                      className={inputClass}
                    />
                  </Labelled>
                </div>
                <p className="text-xs text-muted">
                  {t(
                    `روزها میلادی و به وقت لندن‌اند؛ ${t.n(SOCIAL_EXPERIMENT_DAYS.least)} تا ${t.n(SOCIAL_EXPERIMENT_DAYS.most)} روز.`,
                    `London days, ${t.n(SOCIAL_EXPERIMENT_DAYS.least)} to ${t.n(SOCIAL_EXPERIMENT_DAYS.most)} of them.`,
                  )}
                </p>
              </LastingForm>
            </details>
          )}
        </SaidHere>
      </Card>
    </section>
  );
}

// --- Followers ---------------------------------------------------------------------

/** The rows of a network shown, newest first. */
const FOLLOWER_ROWS = 8;

export function Followers({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const today = londonDay(view.checked_at);
  return (
    <section id="followers" aria-label={t('دنبال‌کننده‌ها', 'Followers')} className="scroll-mt-4">
      <Card title={t('دنبال‌کننده‌ها', 'Followers')}>
        <p className="mb-3 max-w-measure text-sm text-muted">
          {t(
            'Buffer این عدد را نمی‌دهد، پس هفته‌ای یک بار از صفحه‌ی خودمان در شبکه خوانده و اینجا نوشته می‌شود.',
            'Buffer does not give this number, so once a week it is read off our own page on the network and written here.',
          )}
        </p>
        <div className="grid grid-cols-1 gap-x-10 gap-y-4 sm:grid-cols-2">
          {NETWORK_ORDER.map((network) => {
            const counts = view.followers.filter((f) => f.network === network);
            const rows = counts
              .map((count, i) => ({
                ...count,
                change: i === 0 ? null : count.followers - counts[i - 1]!.followers,
              }))
              .reverse()
              .slice(0, FOLLOWER_ROWS);
            return (
              <div key={network} className="flex min-w-0 flex-col gap-1">
                <h3 className="text-sm font-semibold">
                  <Ltr>{NETWORK_NAME[network]}</Ltr>
                </h3>
                {rows.length === 0 ? (
                  <p className="rounded-tile border border-dashed border-default p-3 text-sm text-muted">
                    {t('هنوز نوشته نشده', 'Not written down yet')}
                  </p>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-default text-xs text-muted">
                        <th scope="col" className="py-1 text-start font-normal">
                          {t('روز', 'Day')}
                        </th>
                        <th scope="col" className="py-1 text-end font-normal">
                          {t('تعداد', 'Number')}
                        </th>
                        <th scope="col" className="py-1 text-end font-normal">
                          {t('از بار پیش', 'Since last')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-default">
                      {rows.map((row) => (
                        <tr key={row.day}>
                          <th scope="row" className="py-1.5 text-start font-normal">
                            {t.when(row.day, false)}
                          </th>
                          <td className={`py-1.5 text-end font-bold ${NUMBERS}`}>
                            {t.n(row.followers)}
                          </td>
                          <td className={`py-1.5 text-end text-muted ${NUMBERS}`}>
                            {row.change === null ? (
                              '—'
                            ) : (
                              <bdi dir="ltr">{t.n(row.change, { signDisplay: 'exceptZero' })}</bdi>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
        <details className="mt-3">
          <summary className={SUMMARY}>{t('نوشتن عدد تازه', 'Write down a new number')}</summary>
          <ConsoleForm
            action={countSocialFollowers}
            submit={t('ثبت', 'Save')}
            className="flex max-w-measure flex-col gap-3 pt-2"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Labelled label={t('شبکه', 'Network')}>
                <select
                  name="network"
                  required
                  defaultValue={NETWORK_ORDER[0]}
                  dir="ltr"
                  className={inputClass}
                >
                  {NETWORK_ORDER.map((network) => (
                    <option key={network} value={network}>
                      {NETWORK_NAME[network]}
                    </option>
                  ))}
                </select>
              </Labelled>
              <Labelled label={t('روز (میلادی)', 'Day')}>
                <input
                  type="date"
                  name="day"
                  required
                  dir="ltr"
                  min={addDays(today, -SOCIAL_FOLLOWERS_BACK_DAYS)}
                  max={today}
                  defaultValue={today}
                  className={inputClass}
                />
              </Labelled>
              <Labelled label={t('تعداد', 'Number')}>
                <input
                  name="followers"
                  required
                  inputMode="numeric"
                  autoComplete="off"
                  dir="ltr"
                  className={inputClass}
                />
              </Labelled>
            </div>
            <p className="text-xs text-muted">
              {t(
                'اگر برای همان روز دوباره بنویسید، عدد قبلی اصلاح می‌شود. فقط تعداد؛ نام هیچ‌کس اینجا نوشته نمی‌شود.',
                'Written again for the same day, it corrects the number. The number only; nobody’s name goes here.',
              )}
            </p>
          </ConsoleForm>
        </details>
      </Card>
    </section>
  );
}
