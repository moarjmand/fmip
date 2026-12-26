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
import { Badge, Card, fa, inputClass, when } from './ui';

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

const KINDS: { kind: SocialPostKind; words: string; model: boolean }[] = [
  { kind: 'forecast_pre_match', words: 'پیش‌بینی مدل پیش از بازی', model: true },
  { kind: 'model_verdict', words: 'بررسی مدل پس از بازی', model: true },
  { kind: 'result', words: 'نتیجه‌ی بازی', model: false },
];
const NETWORKS: { network: SocialNetwork; words: string }[] = [
  { network: 'x', words: 'X' },
  { network: 'instagram', words: 'Instagram' },
];
const ALL_PAIRS: SocialGenerationPair[] = KINDS.flatMap(({ kind }) =>
  NETWORKS.map(({ network }) => `${kind}:${network}` as const),
);

/** What each combination of the two switches does (the designer's table). */
export const OUTCOMES: { clips: boolean; cards: boolean; words: string }[] = [
  {
    clips: true,
    cards: true,
    words: 'هر بازی کلیپ می‌گیرد؛ اگر کلیپش به‌موقع ساخته نشد، کارت جایگزین می‌شود.',
  },
  { clips: false, cards: true, words: 'همه‌ی بازی‌ها پست کارتی می‌گیرند.' },
  {
    clips: true,
    cards: false,
    words: 'فقط کلیپ ساخته می‌شود؛ بازی‌ای که کلیپش ساخته نشود پستی ندارد.',
  },
  {
    clips: false,
    cards: false,
    words: 'هیچ پیش‌نویس تازه‌ای ساخته نمی‌شود؛ صفی که ساخته شده می‌ماند.',
  },
];

/** The clips as they really run: the page's switch and the server's key both on. */
export const clipsRun = (g: SocialGenerationState): boolean => g.clips_on && g.server_video;

const Ltr = ({ children }: { children: string }) => (
  <bdi dir="ltr" className="font-mono text-xs">
    {children}
  </bdi>
);

function Reason({ label = 'دلیل (لازم)' }: { label?: string }) {
  return (
    <label className="flex flex-1 flex-col gap-1 text-sm">
      <span className="text-muted">{label}</span>
      <input name="reason" required maxLength={500} className={inputClass} />
    </label>
  );
}

function LastChange({ g }: { g: SocialGenerationState }) {
  return (
    <p className="text-xs text-caption">
      آخرین تغییر:{' '}
      {g.changed_at === null ? (
        'هنوز تغییری ثبت نشده است.'
      ) : (
        <>
          <bdi dir="ltr">{g.changed_by ?? '—'}</bdi> · {when(g.changed_at)} · دلیل:{' '}
          {g.reason ?? '—'}
        </>
      )}
    </p>
  );
}

export function StopAllCard({ g }: { g: SocialGenerationState }) {
  const stopped = !g.clips_on && !g.cards_on;
  return (
    <section
      aria-labelledby="gen-all"
      className={`rounded-card bg-surface p-4 md:p-5 ${stopped ? 'border-2 border-danger' : 'border border-default'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="gen-all" className="text-base font-bold">
            {stopped ? 'همه‌ی تولید متوقف است' : 'توقف همه‌ی تولید'}
          </h2>
          <p className="mt-1 max-w-measure text-sm text-muted">
            کلیپ و کارت هر دو متوقف می‌شوند و پیش‌نویس تازه‌ای ساخته نمی‌شود. صف ساخته‌شده می‌ماند و
            تأیید و ارسالش به این کلید بستگی ندارد؛ توقف ارسال کلید جدای بالای صفحه است.
          </p>
        </div>
        <Badge tone={stopped ? OFF : ON}>{stopped ? 'تولید متوقف' : 'تولید روشن'}</Badge>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-bold">
          {stopped ? 'از سرگیری همه‌ی تولید…' : 'توقف همه‌ی تولید…'}
        </summary>
        <ConsoleForm
          action={setSocialGeneration}
          submit={stopped ? 'از سرگیری' : 'توقف'}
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
  const clips = target === 'clips';
  const on = clips ? g.clips_on : g.cards_on;
  const serverOff = clips && !g.server_video;
  const title = clips ? 'ساخت کلیپ ویدیویی' : 'ساخت تصویر (کارت)';
  const id = `gen-${target}`;
  return (
    <section aria-labelledby={id} className="rounded-card border border-default bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-base font-bold">
          {title}
        </h3>
        <Badge tone={serverOff || !on ? OFF : ON}>
          {serverOff ? 'خاموش روی سرور' : on ? 'روشن' : 'خاموش'}
        </Badge>
      </div>
      <p className="mt-2 text-sm">
        {clips
          ? 'اگر خاموش شود، بازی‌ها به‌جای کلیپ پست کارتی می‌گیرند و کلیپ تازه‌ای ساخته نمی‌شود.'
          : 'اگر خاموش شود، فقط کلیپ ساخته می‌شود و بازی‌ای که کلیپش ساخته نشود پستی نمی‌گیرد.'}
      </p>
      {clips && (
        <p className={`mt-1 text-xs ${serverOff ? 'text-danger' : 'text-muted'}`}>
          کلید سرور <Ltr>SOCIAL_VIDEO</Ltr>:{' '}
          {serverOff ? 'خاموش است؛ از این صفحه روشن نمی‌شود و باید روی سرور عوض شود.' : 'روشن است.'}
        </p>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-bold">
          {on ? 'خاموش کردن با دلیل…' : 'روشن کردن با دلیل…'}
        </summary>
        <ConsoleForm
          action={setSocialGeneration}
          submit={on ? `خاموش کردن ${clips ? 'ساخت کلیپ' : 'ساخت کارت'}` : 'روشن کردن'}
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
  const on = g.llm_captions;
  const absent = !g.language_model;
  return (
    <section
      aria-labelledby="gen-llm"
      className="rounded-card border border-default bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="gen-llm" className="text-base font-bold">
          نوشتن متن کلیپ با مدل زبانی
        </h3>
        <Badge tone={absent || !on ? OFF : ON}>
          {absent ? 'مدل زبانی روی سرور نیست' : on ? 'روشن' : 'خاموش'}
        </Badge>
      </div>
      <p className="mt-2 text-sm">
        اگر روشن باشد، متن هر کلیپ تازه را مدل زبانی بازنویسی می‌کند. کد هر سطری را که عدد، نام تیم،
        مسابقه، نام مدل یا پیوند دارد عیناً نگه می‌دارد و هر متنی را که پیش‌بینی دیگری، شرط یا موضوع
        حساس داشته باشد رد می‌کند؛ با هر خطا متن ثابت قالب به کار می‌رود. پست این کلیپ‌ها هرگز
        خودکار منتشر نمی‌شود و توکن‌هایش در «مصرف منابع» شمرده می‌شود.
      </p>
      {!absent && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm font-bold">
            {on ? 'خاموش کردن با دلیل…' : 'روشن کردن با دلیل…'}
          </summary>
          <ConsoleForm
            action={setSocialGeneration}
            submit={on ? 'خاموش کردن' : 'روشن کردن'}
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
  const clips = clipsRun(g);
  const words = (on: boolean) => (on ? 'روشن' : 'خاموش');
  return (
    <section aria-labelledby="gen-outcomes" className="rounded-card border border-default p-4">
      <h3 id="gen-outcomes" className="text-base font-bold">
        ترکیب کلیدها چه می‌کند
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
                  کلیپ {words(o.clips)} · کارت {words(o.cards)}
                </span>
                {current && <Badge tone={ON}>حالت فعلی</Badge>}
              </div>
              <p className="mt-1">{o.words}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function KindsForm({ g }: { g: SocialGenerationState }) {
  return (
    <Card title="چه چیزی ساخته شود">
      <p className="text-sm text-muted">
        هر نوع پست را برای هر شبکه جدا روشن یا خاموش کنید. خاموش‌کردن، پیش‌نویس‌های ساخته‌شده را پاک
        نمی‌کند. کلیپ پیش‌بازی همراه «پیش‌بینی مدل پیش از بازی» و کلید ساخت کلیپ است.
      </p>
      <ConsoleForm
        action={setSocialGeneration}
        submit="ذخیره‌ی تغییرها"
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
                {words}
                {model && <Badge tone="border-model text-model">مدل آماری</Badge>}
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
          {['ویدیوی نتیجه', 'ویدیوی بررسی هفتگی'].map((w) => (
            <li
              key={w}
              className="flex flex-wrap items-center justify-between gap-2 rounded-tile border border-dashed border-default p-3 text-sm text-muted"
            >
              {w}
              <Badge>هنوز ساخته نشده</Badge>
            </li>
          ))}
        </ul>
        <Reason label="دلیل تغییر (لازم)" />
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
            {when(m.kick_off)} · <bdi dir="ltr">{m.competition}</bdi>
          </p>
        </div>
        <span className="flex flex-wrap gap-1">
          {m.choice?.value === 'add' && <Badge tone={ON}>افزوده‌ی دستی</Badge>}
          {m.choice?.value === 'skip' && <Badge tone={OFF}>حذف‌شده‌ی دستی</Badge>}
          {m.choice === null && m.shortlisted && <Badge>فهرست خودکار</Badge>}
        </span>
      </div>
      {m.choice !== null && (
        <p className="text-xs text-caption">
          <bdi dir="ltr">{m.choice.by}</bdi> · {when(m.choice.at)} · دلیل: {m.choice.reason}
        </p>
      )}
      {m.choice !== null ? (
        <ChoiceForm m={m} choice="none" submit="برگرداندن به فهرست خودکار" />
      ) : m.shortlisted ? (
        <ChoiceForm m={m} choice="skip" submit="حذف از تولید" danger />
      ) : (
        <ChoiceForm m={m} choice="add" submit="افزودن به تولید" />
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
  const listed = matches.filter(drafted);
  const others = matches.filter((m) => !drafted(m));
  return (
    <section className="mt-4 flex flex-col gap-2" aria-label={title}>
      <h3 className="text-sm font-bold">
        {title} · برای {fa(listed.length)} بازی ساخته می‌شود
      </h3>
      {listed.length === 0 ? (
        <p className="text-sm text-muted">هیچ بازی‌ای انتخاب نشده است.</p>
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
            {fa(others.length)} بازی دیگر این روز (برای افزودن)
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
  return (
    <section
      aria-labelledby="daily-limit"
      className="flex flex-col gap-3 rounded-tile border border-default p-3 md:p-4"
    >
      <div>
        <h3 id="daily-limit" className="text-sm font-bold">
          تعداد پست در روز
        </h3>
        <p className="mt-1 max-w-measure text-sm text-muted">
          این عدد سقف است، نه هدف؛ روزی که پست مناسب کم باشد، کمتر منتشر می‌شود. کم کردنش پیش‌نویسی
          را پاک نمی‌کند و پست منتشرشده را برنمی‌گرداند.
        </p>
      </div>
      <ConsoleForm
        action={setSocialDailyLimits}
        submit="ذخیره‌ی تعداد"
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
                    {fa(n)}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <Reason label="دلیل تغییر (لازم)" />
      </ConsoleForm>
      <p className="text-sm" data-testid="posts-today">
        امروز:{' '}
        {today.networks.map((n, i) => (
          <span key={n.network}>
            {i > 0 && ' · '}
            <bdi dir="ltr">{networkWords(n.network)}</bdi> {fa(n.used)} از {fa(n.cap)}
          </span>
        ))}
      </p>
      <p className="max-w-measure text-xs text-muted">
        اولویت: اول بررسی پیش‌بینی‌ای که خودمان منتشر کرده‌ایم (حتی بالاتر از سقف، تا پنج پست)، بعد
        مسابقه‌ی مهم‌تر، بازی حذفی، تیم‌هایی که در خبرهای انگلیسی دو هفته‌ی گذشته بیشتر نامشان آمده
        و در آخر بازی‌ای که زودتر شروع می‌شود.
      </p>
      {limits
        .filter((l) => l.changed_at !== null)
        .map((l) => (
          <p key={l.network} className="text-xs text-caption">
            آخرین تغییر <bdi dir="ltr">{networkWords(l.network)}</bdi>:{' '}
            <bdi dir="ltr">{l.changed_by ?? '—'}</bdi> · {when(l.changed_at)} · دلیل:{' '}
            {l.reason ?? '—'}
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
  const days = [...new Set(matches.map((m) => londonDayOf(m.kick_off)))].sort().reverse();
  return (
    <Card title="بازی‌ها">
      <DailyLimits limits={limits} today={today} />
      <p className="mt-4 text-sm text-muted">
        پیش‌نویس فقط برای بازی‌های انتخاب‌شده‌ی زیر ساخته می‌شود. می‌توانید بازی‌ای را حذف یا هر
        تعداد بازی دیگر را اضافه کنید؛ سقف هر روز همچنان برقرار است. روزها به وقت لندن‌اند.
      </p>
      {days.length === 0 ? (
        <p className="mt-3 text-sm text-muted">امروز و دیروز بازی‌ای برای انتخاب نیست.</p>
      ) : (
        days.map((day) => (
          <DayMatches
            key={day}
            title={day === today.day ? 'امروز' : `${when(day, false)}`}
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
