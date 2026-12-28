import type {
  SocialConsoleView,
  SocialDailyLimit,
  SocialGenerationMatch,
  SocialGenerationPair,
  SocialGenerationState,
  SocialNetwork,
  SocialPostKind,
} from '@fmip/contracts';
import { SOCIAL_DAILY_LIMIT_CHOICES } from '@fmip/contracts/console';
import {
  chooseSocialMatch,
  setSocialDailyLimits,
  setSocialGeneration,
} from '@/lib/console-actions';
import { ConsoleForm } from './console-form';
import { Badge, Card, inputClass } from './ui';
import { useT } from '#console-t';
import { plural, type Words } from '@/lib/console-lang';
import { Own } from './own';

/**
 * «تولید» (T-2145, D-522, the designer's boards of 2026-12-14): what the
 * social desk makes, apart from the kill switch that stops publishing.
 * "Stop all", the clip and card switches with what each combination does,
 * each content kind on each network, how many posts a day each network takes
 * (T-2276), and yesterday's and today's matches against the shortlist. Every change needs a reason and is audited.
 * Server-rendered forms only; the API holds the rules whatever this page shows.
 */

const DANGER =
  'min-h-touch rounded-control border border-danger px-4 text-sm font-bold text-danger disabled:opacity-60';
const QUIET =
  'min-h-touch rounded-control border border-strong px-4 text-sm text-fg disabled:opacity-60';

const ON = 'border-success text-success';
const OFF = 'border-danger text-danger';

const KINDS: { kind: SocialPostKind; words: Words; model: boolean }[] = [
  {
    kind: 'forecast_pre_match',
    words: { fa: 'پیش‌بینی مدل پیش از بازی', en: 'Pre-match model forecast' },
    model: true,
  },
  {
    kind: 'model_verdict',
    words: { fa: 'بررسی مدل پس از بازی', en: 'Post-match model review' },
    model: true,
  },
  { kind: 'result', words: { fa: 'نتیجه‌ی بازی', en: 'Match result' }, model: false },
];
const NETWORKS: { network: SocialNetwork; words: string }[] = [
  { network: 'x', words: 'X' },
  { network: 'instagram', words: 'Instagram' },
];
const ALL_PAIRS: SocialGenerationPair[] = KINDS.flatMap(({ kind }) =>
  NETWORKS.map(({ network }) => `${kind}:${network}` as const),
);

/** What each combination of the two switches does (the designer's table). */
export const OUTCOMES: { clips: boolean; cards: boolean; words: Words }[] = [
  {
    clips: true,
    cards: true,
    words: {
      fa: 'هر بازی کلیپ می‌گیرد؛ اگر کلیپش به‌موقع ساخته نشد، کارت جایگزین می‌شود.',
      en: 'Every match gets a clip; if its clip is not made in time, a card takes its place.',
    },
  },
  {
    clips: false,
    cards: true,
    words: { fa: 'همه‌ی بازی‌ها پست کارتی می‌گیرند.', en: 'All matches get a card post.' },
  },
  {
    clips: true,
    cards: false,
    words: {
      fa: 'فقط کلیپ ساخته می‌شود؛ بازی‌ای که کلیپش ساخته نشود پستی ندارد.',
      en: 'Only clips are made; a match whose clip is not made has no post.',
    },
  },
  {
    clips: false,
    cards: false,
    words: {
      fa: 'هیچ پیش‌نویس تازه‌ای ساخته نمی‌شود؛ صفی که ساخته شده می‌ماند.',
      en: 'No new draft is made; the queue already built stays.',
    },
  },
];

/** The clips as they really run: the page's switch and the server's key both on. */
export const clipsRun = (g: SocialGenerationState): boolean => g.clips_on && g.server_video;

const Ltr = ({ children }: { children: string }) => (
  <bdi dir="ltr" className="font-mono text-xs">
    {children}
  </bdi>
);

function Reason({ label }: { label?: string }) {
  const t = useT();
  return (
    <label className="flex flex-1 flex-col gap-1 text-sm">
      <span className="text-muted">{label ?? t('دلیل (لازم)', 'Reason (required)')}</span>
      <input name="reason" required maxLength={500} className={inputClass} />
    </label>
  );
}

function LastChange({ g }: { g: SocialGenerationState }) {
  const t = useT();
  return (
    <p className="text-xs text-caption">
      {t(<>آخرین تغییر: </>, <>Last change: </>)}
      {g.changed_at === null ? (
        t('هنوز تغییری ثبت نشده است.', 'No change recorded yet.')
      ) : (
        <>
          {t(
            <>
              <bdi dir="ltr">{g.changed_by ?? '—'}</bdi> · {t.when(g.changed_at)} · دلیل:{' '}
              <Own>{g.reason ?? '—'}</Own>
            </>,
            <>
              <bdi dir="ltr">{g.changed_by ?? '—'}</bdi> · {t.when(g.changed_at)} · reason:{' '}
              <Own>{g.reason ?? '—'}</Own>
            </>,
          )}
        </>
      )}
    </p>
  );
}

export function StopAllCard({ g }: { g: SocialGenerationState }) {
  const t = useT();
  const stopped = !g.clips_on && !g.cards_on;
  return (
    <section
      aria-labelledby="gen-all"
      className={`rounded-card bg-surface p-4 md:p-5 ${stopped ? 'border-2 border-danger' : 'border border-default'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="gen-all" className="text-base font-bold">
            {stopped
              ? t('همه‌ی تولید متوقف است', 'All generation is stopped')
              : t('توقف همه‌ی تولید', 'Stop all generation')}
          </h2>
          <p className="mt-1 max-w-measure text-sm text-muted">
            {t(
              'کلیپ و کارت هر دو متوقف می‌شوند و پیش‌نویس تازه‌ای ساخته نمی‌شود. صف ساخته‌شده می‌ماند و تأیید و ارسالش به این کلید بستگی ندارد؛ توقف ارسال کلید جدای بالای صفحه است.',
              'Both clips and cards stop, and no new draft is made. The queue already built stays, and approving and sending it do not depend on this switch; stopping sending is a separate switch at the top of the page.',
            )}
          </p>
        </div>
        <Badge tone={stopped ? OFF : ON}>
          {stopped ? t('تولید متوقف', 'Generation stopped') : t('تولید روشن', 'Generation on')}
        </Badge>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-bold">
          {stopped
            ? t('از سرگیری همه‌ی تولید…', 'Resume all generation…')
            : t('توقف همه‌ی تولید…', 'Stop all generation…')}
        </summary>
        <ConsoleForm
          action={setSocialGeneration}
          submit={stopped ? t('از سرگیری', 'Resume') : t('توقف', 'Stop')}
          submitClassName={stopped ? undefined : DANGER}
          className="mt-2 flex flex-col gap-2 md:flex-row md:items-end"
        >
          <input type="hidden" name="target" value="all" />
          <input type="hidden" name="on" value={stopped ? 'true' : 'false'} />
          <Reason />
        </ConsoleForm>
      </details>
    </section>
  );
}

function MediaSwitch({ g, target }: { g: SocialGenerationState; target: 'clips' | 'cards' }) {
  const t = useT();
  const clips = target === 'clips';
  const on = clips ? g.clips_on : g.cards_on;
  const serverOff = clips && !g.server_video;
  const title = clips
    ? t('ساخت کلیپ ویدیویی', 'Video clips')
    : t('ساخت تصویر (کارت)', 'Image cards');
  const id = `gen-${target}`;
  return (
    <section aria-labelledby={id} className="rounded-card border border-default bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-base font-bold">
          {title}
        </h3>
        <Badge tone={serverOff || !on ? OFF : ON}>
          {serverOff
            ? t('خاموش روی سرور', 'Off on the server')
            : on
              ? t('روشن', 'On')
              : t('خاموش', 'Off')}
        </Badge>
      </div>
      <p className="mt-2 text-sm">
        {clips
          ? t(
              'اگر خاموش شود، بازی‌ها به‌جای کلیپ پست کارتی می‌گیرند و کلیپ تازه‌ای ساخته نمی‌شود.',
              'If turned off, matches get a card post instead of a clip, and no new clip is made.',
            )
          : t(
              'اگر خاموش شود، فقط کلیپ ساخته می‌شود و بازی‌ای که کلیپش ساخته نشود پستی نمی‌گیرد.',
              'If turned off, only clips are made, and a match whose clip is not made gets no post.',
            )}
      </p>
      {clips && (
        <p className={`mt-1 text-xs ${serverOff ? 'text-danger' : 'text-muted'}`}>
          {t('کلید سرور', 'Server key')} <Ltr>SOCIAL_VIDEO</Ltr>
          {t(':', '')}{' '}
          {serverOff
            ? t(
                'خاموش است؛ از این صفحه روشن نمی‌شود و باید روی سرور عوض شود.',
                'is off; it cannot be turned on from this page and has to be changed on the server.',
              )
            : t('روشن است.', 'is on.')}
        </p>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-bold">
          {on
            ? t('خاموش کردن با دلیل…', 'Turn off with a reason…')
            : t('روشن کردن با دلیل…', 'Turn on with a reason…')}
        </summary>
        <ConsoleForm
          action={setSocialGeneration}
          submit={
            on
              ? t(
                  `خاموش کردن ${clips ? 'ساخت کلیپ' : 'ساخت کارت'}`,
                  `Turn off ${clips ? 'clip making' : 'card making'}`,
                )
              : t('روشن کردن', 'Turn on')
          }
          submitClassName={on ? DANGER : undefined}
          className="mt-2 flex flex-col gap-2"
        >
          <input type="hidden" name="target" value={target} />
          <input type="hidden" name="on" value={on ? 'false' : 'true'} />
          <Reason />
        </ConsoleForm>
      </details>
    </section>
  );
}

/**
 * The clips' director (T-1939): the language model rewrites a new clip's
 * caption, the code holding every figure, team, model and link as the
 * template wrote them; off until a console person turns it on.
 */
export function DirectorSwitch({ g }: { g: SocialGenerationState }) {
  const t = useT();
  const on = g.llm_captions;
  const absent = !g.language_model;
  return (
    <section
      aria-labelledby="gen-llm"
      className="rounded-card border border-default bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="gen-llm" className="text-base font-bold">
          {t('نوشتن متن کلیپ با مدل زبانی', 'Clip text written by a language model')}
        </h3>
        <Badge tone={absent || !on ? OFF : ON}>
          {absent
            ? t('مدل زبانی روی سرور نیست', 'No language model on the server')
            : on
              ? t('روشن', 'On')
              : t('خاموش', 'Off')}
        </Badge>
      </div>
      <p className="mt-2 text-sm">
        {t(
          'اگر روشن باشد، متن هر کلیپ تازه را مدل زبانی بازنویسی می‌کند. کد هر سطری را که عدد، نام تیم، مسابقه، نام مدل یا پیوند دارد عیناً نگه می‌دارد و هر متنی را که پیش‌بینی دیگری، شرط یا موضوع حساس داشته باشد رد می‌کند؛ با هر خطا متن ثابت قالب به کار می‌رود. پست این کلیپ‌ها هرگز خودکار منتشر نمی‌شود و توکن‌هایش در «مصرف منابع» شمرده می‌شود.',
          'When on, a language model rewrites the text of each new clip. The code keeps every line with a number, team name, competition, model name or link exactly as it is, and rejects any text that has another forecast, a condition or a sensitive topic; on any error the fixed template text is used. Posts of these clips are never published automatically, and their tokens are counted under “Resource use”.',
        )}
      </p>
      {!absent && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-bold">
            {on
              ? t('خاموش کردن با دلیل…', 'Turn off with a reason…')
              : t('روشن کردن با دلیل…', 'Turn on with a reason…')}
          </summary>
          <ConsoleForm
            action={setSocialGeneration}
            submit={on ? t('خاموش کردن', 'Turn off') : t('روشن کردن', 'Turn on')}
            submitClassName={on ? DANGER : undefined}
            className="mt-2 flex flex-col gap-2"
          >
            <input type="hidden" name="target" value="llm" />
            <input type="hidden" name="on" value={on ? 'false' : 'true'} />
            <Reason />
          </ConsoleForm>
        </details>
      )}
    </section>
  );
}

export function OutcomeTable({ g }: { g: SocialGenerationState }) {
  const t = useT();
  const clips = clipsRun(g);
  const words = (on: boolean) => (on ? t('روشن', 'On') : t('خاموش', 'Off'));
  return (
    <section aria-labelledby="gen-outcomes" className="rounded-card border border-default p-4">
      <h3 id="gen-outcomes" className="text-base font-bold">
        {t('ترکیب کلیدها چه می‌کند', 'What the switch combinations do')}
      </h3>
      <ul className="mt-2 flex flex-col gap-2">
        {OUTCOMES.map((o) => {
          const current = o.clips === clips && o.cards === g.cards_on;
          return (
            <li
              key={`${o.clips}-${o.cards}`}
              aria-current={current ? 'true' : undefined}
              className={`rounded-tile p-3 text-sm ${current ? 'border-2 border-strong bg-surface-raised' : 'border border-default'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted">
                  {t(
                    <>
                      کلیپ {words(o.clips)} · کارت {words(o.cards)}
                    </>,
                    <>
                      Clips: {words(o.clips)} · Cards: {words(o.cards)}
                    </>,
                  )}
                </span>
                {current && <Badge tone={ON}>{t('حالت فعلی', 'Current state')}</Badge>}
              </div>
              <p className="mt-1">{t(o.words)}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function KindsForm({ g }: { g: SocialGenerationState }) {
  const t = useT();
  return (
    <Card title={t('چه چیزی ساخته شود', 'What to make')}>
      <p className="text-sm text-muted">
        {t(
          'هر نوع پست را برای هر شبکه جدا روشن یا خاموش کنید. خاموش‌کردن، پیش‌نویس‌های ساخته‌شده را پاک نمی‌کند. کلیپ پیش‌بازی همراه «پیش‌بینی مدل پیش از بازی» و کلید ساخت کلیپ است.',
          'Turn each type of post on or off for each network separately. Turning one off does not delete drafts already made. The pre-match clip goes with “Pre-match model forecast” and the clip making switch.',
        )}
      </p>
      <ConsoleForm
        action={setSocialGeneration}
        submit={t('ذخیره‌ی تغییرها', 'Save changes')}
        className="mt-3 flex flex-col gap-3"
      >
        <input type="hidden" name="target" value="pairs" />
        <input type="hidden" name="pairs" value={ALL_PAIRS.join(',')} />
        <ul className="flex flex-col gap-2">
          {KINDS.map(({ kind, words, model }) => (
            <li
              key={kind}
              className="flex flex-col gap-2 rounded-tile border border-default p-3 md:flex-row md:items-center md:justify-between"
            >
              <span className="flex flex-wrap items-center gap-2 text-sm font-bold">
                {t(words)}
                {model && (
                  <Badge tone="border-model text-model">
                    {t('مدل آماری', 'Statistical model')}
                  </Badge>
                )}
              </span>
              <span className="flex flex-wrap gap-4">
                {NETWORKS.map(({ network, words: net }) => {
                  const pair = `${kind}:${network}` as const;
                  return (
                    <label key={pair} className="flex min-h-touch items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        role="switch"
                        name="pair"
                        value={pair}
                        defaultChecked={!g.pairs_off.includes(pair)}
                      />
                      <bdi dir="ltr">{net}</bdi>
                    </label>
                  );
                })}
              </span>
            </li>
          ))}
          {[t('ویدیوی نتیجه', 'Result video'), t('ویدیوی بررسی هفتگی', 'Weekly review video')].map(
            (w) => (
              <li
                key={w}
                className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-dashed border-default p-3 text-sm text-muted"
              >
                {w}
                <Badge>{t('هنوز ساخته نشده', 'Not built yet')}</Badge>
              </li>
            ),
          )}
        </ul>
        <Reason label={t('دلیل تغییر (لازم)', 'Reason for the change (required)')} />
      </ConsoleForm>
    </Card>
  );
}

function ChoiceForm({
  m,
  choice,
  submit,
  danger,
}: {
  m: SocialGenerationMatch;
  choice: 'skip' | 'add' | 'none';
  submit: string;
  danger?: boolean;
}) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-bold">{submit}…</summary>
      <ConsoleForm
        action={chooseSocialMatch}
        submit={submit}
        submitClassName={danger ? DANGER : QUIET}
        className="mt-2 flex flex-col gap-2 md:flex-row md:items-end"
      >
        <input type="hidden" name="fixture" value={m.fixture_id} />
        <input type="hidden" name="choice" value={choice} />
        <Reason />
      </ConsoleForm>
    </details>
  );
}

/** Drafted when shortlisted and not skipped, or added by a person (the API's own rule). */
export const drafted = (m: SocialGenerationMatch): boolean =>
  m.choice?.value === 'add' || (m.shortlisted && m.choice?.value !== 'skip');

function MatchRow({ m }: { m: SocialGenerationMatch }) {
  const t = useT();
  const on = drafted(m);
  return (
    <li
      className={`flex flex-col gap-2 rounded-tile p-3 ${on ? 'border border-default' : 'border border-dashed border-default'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold">
            <bdi dir="ltr">
              {m.home} v {m.away}
            </bdi>
          </p>
          <p className="text-xs text-muted">
            {t.when(m.kick_off)} · <bdi dir="ltr">{m.competition}</bdi>
          </p>
        </div>
        <span className="flex flex-wrap gap-1">
          {m.choice?.value === 'add' && (
            <Badge tone={ON}>{t('افزوده‌ی دستی', 'Added by hand')}</Badge>
          )}
          {m.choice?.value === 'skip' && (
            <Badge tone={OFF}>{t('حذف‌شده‌ی دستی', 'Removed by hand')}</Badge>
          )}
          {m.choice === null && m.shortlisted && (
            <Badge>{t('فهرست خودکار', 'Automatic list')}</Badge>
          )}
        </span>
      </div>
      {m.choice !== null && (
        <p className="text-xs text-caption">
          {t(
            <>
              <bdi dir="ltr">{m.choice.by}</bdi> · {t.when(m.choice.at)} · دلیل:{' '}
              <Own>{m.choice.reason}</Own>
            </>,
            <>
              <bdi dir="ltr">{m.choice.by}</bdi> · {t.when(m.choice.at)} · reason:{' '}
              <Own>{m.choice.reason}</Own>
            </>,
          )}
        </p>
      )}
      {m.choice !== null ? (
        <ChoiceForm
          m={m}
          choice="none"
          submit={t('برگرداندن به فهرست خودکار', 'Return to the automatic list')}
        />
      ) : m.shortlisted ? (
        <ChoiceForm
          m={m}
          choice="skip"
          submit={t('حذف از تولید', 'Remove from generation')}
          danger
        />
      ) : (
        <ChoiceForm m={m} choice="add" submit={t('افزودن به تولید', 'Add to generation')} />
      )}
    </li>
  );
}

const LONDON_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
/** A kick-off's London day, `YYYY-MM-DD`: the day the shortlist counts it in. */
export const londonDayOf = (iso: string): string => LONDON_DAY.format(new Date(iso));

function DayMatches({ title, matches }: { title: string; matches: SocialGenerationMatch[] }) {
  const t = useT();
  const listed = matches.filter(drafted);
  const others = matches.filter((m) => !drafted(m));
  return (
    <section className="mt-4 flex flex-col gap-2" aria-label={title}>
      <h3 className="text-sm font-bold">
        {t(
          <>
            {title} · برای {t.n(listed.length)} بازی ساخته می‌شود
          </>,
          <>
            {title} · made for {plural(listed.length, 'match', 'matches')}
          </>,
        )}
      </h3>
      {listed.length === 0 ? (
        <p className="text-sm text-muted">
          {t('هیچ بازی‌ای انتخاب نشده است.', 'No match is selected.')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {listed.map((m) => (
            <MatchRow key={m.fixture_id} m={m} />
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm text-muted">
            {t(
              <>{t.n(others.length)} بازی دیگر این روز (برای افزودن)</>,
              <>{plural(others.length, 'other match', 'other matches')} on this day (to add)</>,
            )}
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {others.map((m) => (
              <MatchRow key={m.fixture_id} m={m} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const networkWords = (network: SocialNetwork): string =>
  NETWORKS.find((n) => n.network === network)!.words;

/** «تعداد پست در روز» (T-2276, D-567): the ceiling of each network's London day, and today against it. */
export function DailyLimits({
  limits,
  today,
}: {
  limits: SocialDailyLimit[];
  today: SocialConsoleView['today'];
}) {
  const t = useT();
  return (
    <section
      aria-labelledby="daily-limit"
      className="flex flex-col gap-3 rounded-tile border border-default p-3 md:p-4"
    >
      <div>
        <h3 id="daily-limit" className="text-sm font-bold">
          {t('تعداد پست در روز', 'Posts per day')}
        </h3>
        <p className="mt-1 max-w-measure text-sm text-muted">
          {t(
            'این عدد سقف است، نه هدف؛ روزی که پست مناسب کم باشد، کمتر منتشر می‌شود. کم کردنش پیش‌نویسی را پاک نمی‌کند و پست منتشرشده را برنمی‌گرداند.',
            'This number is a cap, not a target; on a day with few suitable posts, fewer are published. Lowering it does not delete any draft or take back a published post.',
          )}
        </p>
      </div>
      <ConsoleForm
        action={setSocialDailyLimits}
        submit={t('ذخیره‌ی تعداد', 'Save numbers')}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          {limits.map(({ network, limit }) => (
            // Keyed by the stored number: when the other person changes it, the choice
            // drawn here starts again from theirs, so saving never puts the old one back.
            <fieldset key={`${network}-${limit}`} className="min-w-0">
              <legend className="text-sm font-bold">
                <bdi dir="ltr">{networkWords(network)}</bdi>
              </legend>
              <input type="hidden" name={`was-${network}`} value={limit} />
              <div className="flex flex-wrap gap-2">
                {SOCIAL_DAILY_LIMIT_CHOICES.map((n) => (
                  <label
                    key={n}
                    className="inline-flex min-h-touch items-center gap-1.5 rounded-pill border border-default px-3 text-sm"
                  >
                    <input
                      type="radio"
                      name={`limit-${network}`}
                      value={n}
                      defaultChecked={n === limit}
                    />{' '}
                    {t.n(n)}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <Reason label={t('دلیل تغییر (لازم)', 'Reason for the change (required)')} />
      </ConsoleForm>
      <p className="text-sm" data-testid="posts-today">
        {t(<>امروز: </>, <>Today: </>)}
        {today.networks.map((n, i) => (
          <span key={n.network}>
            {t(
              <>
                {i > 0 && ' · '}
                <bdi dir="ltr">{networkWords(n.network)}</bdi> {t.n(n.used)} از {t.n(n.cap)}
              </>,
              <>
                {i > 0 && ' · '} <bdi dir="ltr">{networkWords(n.network)}</bdi> {t.n(n.used)} of{' '}
                {t.n(n.cap)}
              </>,
            )}
          </span>
        ))}
      </p>
      <p className="max-w-measure text-xs text-muted">
        {t(
          'اولویت: اول بررسی پیش‌بینی‌ای که خودمان منتشر کرده‌ایم (حتی بالاتر از سقف، تا پنج پست)، بعد مسابقه‌ی مهم‌تر، بازی حذفی، تیم‌هایی که در خبرهای انگلیسی دو هفته‌ی گذشته بیشتر نامشان آمده و بازی‌ای که زودتر شروع می‌شود. بازی‌ای که در میانه‌ی روز به فهرست برسد، پشت سر بقیه می‌رود. از پست‌های یک مسابقه، اول پیش‌بینی می‌رود، بعد بررسی مدل و در آخر نتیجه.',
          'Priority: first the review of a forecast we published ourselves (even above the cap, up to five posts), then the more important competition, a knockout match, the teams named more often in the last two weeks’ English news, and the match that starts earlier. A match that joins the list during the day goes behind the others. Of one match’s posts the forecast goes first, then the model review, and last the result.',
        )}
      </p>
      {limits
        .filter((l) => l.changed_at !== null)
        .map((l) => (
          <p key={l.network} className="text-xs text-caption">
            {t(
              <>
                آخرین تغییر <bdi dir="ltr">{networkWords(l.network)}</bdi>:{' '}
                <bdi dir="ltr">{l.changed_by ?? '—'}</bdi> · {t.when(l.changed_at)} · دلیل:{' '}
                <Own>{l.reason ?? '—'}</Own>
              </>,
              <>
                Last change for <bdi dir="ltr">{networkWords(l.network)}</bdi>:{' '}
                <bdi dir="ltr">{l.changed_by ?? '—'}</bdi> · {t.when(l.changed_at)} · reason:{' '}
                <Own>{l.reason ?? '—'}</Own>
              </>,
            )}
          </p>
        ))}
    </section>
  );
}

export function MatchesCard({
  matches,
  limits,
  today,
}: {
  matches: SocialGenerationMatch[];
  limits: SocialDailyLimit[];
  /** Today's London day, `YYYY-MM-DD`, as the API counts it, and what went out in it. */
  today: SocialConsoleView['today'];
}) {
  const t = useT();
  const days = [...new Set(matches.map((m) => londonDayOf(m.kick_off)))].sort().reverse();
  return (
    <Card title={t('بازی‌ها', 'Matches')}>
      <DailyLimits limits={limits} today={today} />
      <p className="mt-4 text-sm text-muted">
        {t(
          'پیش‌نویس فقط برای بازی‌های انتخاب‌شده‌ی زیر ساخته می‌شود. می‌توانید بازی‌ای را حذف یا هر تعداد بازی دیگر را اضافه کنید؛ سقف هر روز همچنان برقرار است. روزها به وقت لندن‌اند.',
          'Drafts are made only for the matches selected below. You can remove a match or add any number of others; each day’s cap still applies. Days are in London time.',
        )}
      </p>
      {days.length === 0 ? (
        <p className="mt-3 text-sm text-muted">
          {t(
            'امروز و دیروز بازی‌ای برای انتخاب نیست.',
            'There are no matches to choose from today or yesterday.',
          )}
        </p>
      ) : (
        days.map((day) => (
          <DayMatches
            key={day}
            title={day === today.day ? t('امروز', 'Today') : `${t.when(day, false)}`}
            matches={matches.filter((m) => londonDayOf(m.kick_off) === day)}
          />
        ))
      )}
    </Card>
  );
}

/** The whole «تولید» part, in the designer's order. */
export function GenerationPanel({ view }: { view: SocialConsoleView }) {
  const g = view.generation;
  return (
    <div className="flex flex-col gap-4">
      <StopAllCard g={g} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <MediaSwitch g={g} target="clips" />
        <MediaSwitch g={g} target="cards" />
      </div>
      <LastChange g={g} />
      <DirectorSwitch g={g} />
      <OutcomeTable g={g} />
      <KindsForm g={g} />
      <MatchesCard matches={view.matches} limits={view.daily_limits} today={view.today} />
    </div>
  );
}
