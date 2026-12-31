import type {
  ConsoleCrewActsResponse,
  ConsoleCrewContactsResponse,
  ConsoleCrewMember,
  ConsoleCrewMemberResponse,
  ConsoleCrewPersona,
  ConsoleCrewResponse,
  ConsoleCrewTrouble,
  ConsoleSnapshotResponse,
} from '@fmip/contracts';
import {
  CONSOLE_CREW_ALL,
  CONSOLE_CREW_OUTCOMES,
  CONSOLE_CREW_TROUBLE_DAYS,
  CONSOLE_CREW_TROUBLES,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { changeCrew } from '@/lib/console-crew-actions';
import { type ConsoleT, plural } from '@/lib/console-lang';
import { CrewContactAdd } from './crew-contact-add';
import { Code, CrewJournal, type JournalView, Technical, journalQuery } from './crew-journal';
import {
  CREW_ACTS,
  CREW_CHANGES,
  CREW_CONTACTS_PATH,
  CREW_CONTACTS_TITLE,
  CREW_HABITS,
  CREW_JOURNAL_PATH,
  CREW_LEANS,
  CREW_MISSIONS,
  CREW_OUTCOMES,
  CREW_PATH,
  CREW_STOPPED_WORDS,
  TROUBLE_KINDS,
  contactOffer,
  crewName,
  crewOffer,
  crewSection,
  languageWords,
  troubleWords,
} from './crew-words';
import { RemovalOffered, RemovalUnderWay } from './crew-removal-page';
import { CrewVoice } from './crew-voice';
import { LINK } from './form-styles';
import { Own } from './own';
import { Figure, ReadOnly, SHOWN, STOPPED, WORKS, minutesBetween } from './robots-page';
import { SiteChange, SiteForms, SiteReadAt, SiteSaid, SiteStale } from './site-change';
import { Mark } from './site-mark';
import { Badge, Card, Stat } from './ui';

/**
 * The robot crew on the console (T-2465, D-658): whether all is well, what they
 * did today, what the site refused or broke, what the language model has left,
 * who the twenty are, and whom they may speak with. A part that was not read is
 * said as not known.
 */

const newestOf = (times: readonly (string | null)[]): string | null =>
  times.reduce<string | null>(
    (last, at) => (at !== null && (last === null || at > last) ? at : last),
    null,
  );

export function CrewOverview({
  data,
  snapshot = null,
}: {
  data: ConsoleCrewResponse;
  /** What the agents wrote; null when it could not be read. */
  snapshot?: ConsoleSnapshotResponse['snapshot'];
}) {
  const t = useT();
  const { members, today, made_at: made } = data;
  if (members.length === 0)
    return (
      <Card>
        <p className="font-bold text-fg">
          {t('هنوز ربات گروه ساخته نشده است.', 'No crew robot has been made yet.')}
        </p>
        <p className="mt-1 max-w-measure text-sm text-muted">
          {t(
            'گروه ربات‌ها با یک فرمان روی سرور ساخته می‌شود و در آغاز همه متوقف و از بازدیدکننده‌ها پنهان‌اند. تا آن وقت چیزی برای دیدن یا متوقف کردن نیست.',
            'The crew is made by a command on the server, and all of it begins stopped and hidden from visitors. Until then there is nothing to see here and nothing to stop.',
          )}
        </p>
      </Card>
    );
  const acting = members.filter((one) => one.acting).length;
  const last = newestOf(members.map((one) => one.last_act_at));
  return (
    <SiteForms send={changeCrew}>
      <SiteStale at={data.generated_at} />
      <ReadOnly acting={data.acting} />
      {data.removal?.state === 'running' && <RemovalUnderWay removal={data.removal} />}
      <Verdict data={data} />
      <dl
        className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3"
        aria-label={t('در یک نگاه', 'At a glance')}
      >
        <Figure
          label={t('روشن‌اند', 'On')}
          value={t.n(acting)}
          tone={acting === 0 ? 'text-danger' : undefined}
        >
          {t(`از ${t.n(members.length)} ربات`, `of ${plural(members.length, 'robot')}`)}
          {made !== null &&
            t(`؛ از ${t.when(made, false)} روی سایت`, `; on the site since ${t.when(made, false)}`)}
        </Figure>
        <Figure label={t('کار امروز', 'Done today')} value={t.n(today.done)}>
          {t(`${t.n(today.waiting)} کار در نوبت است`, `${plural(today.waiting, 'act')} waiting`)}
        </Figure>
        <Figure
          label={t('خطای امروز', 'Failed today')}
          value={t.n(today.failed)}
          tone={today.failed > 0 ? 'text-danger' : undefined}
        >
          {t(
            `و ${t.n(today.refused)} بار سایت نپذیرفت`,
            `and the site refused ${t.n(today.refused)}`,
          )}
        </Figure>
        <Figure
          label={t('آخرین کار', 'Last act')}
          value={last === null ? '—' : t.ago(minutesBetween(last, data.generated_at))}
          small
        >
          {last === null ? t('هنوز هیچ کاری', 'None yet') : t.when(last)}
        </Figure>
      </dl>
      {/* What broke today is what this page was opened for: it comes first then. */}
      {today.failed > 0 && data.troubles.length > 0 && <Troubles troubles={data.troubles} />}
      <CrewVoice snapshot={snapshot} />
      <div className="grid gap-3 lg:grid-cols-2">
        <Today today={today} />
        <Model words={data.words} />
      </div>
      {(today.failed === 0 || data.troubles.length === 0) && <Troubles troubles={data.troubles} />}
      <Twenty members={members} />
      <Card title={t(CREW_CONTACTS_TITLE)}>
        <p className="max-w-measure text-sm text-fg">
          {t(
            `${t.n(data.contacts.listed)} عضو در فهرست‌اند، از ${t.n(data.contacts.people)} عضو فعال سایت.`,
            `${plural(data.contacts.listed, 'member')} listed, of ${t.n(data.contacts.people)} active members of the site.`,
          )}
        </p>
        <Link href={CREW_CONTACTS_PATH} className={LINK}>
          {t('دیدن و تغییر فهرست', 'See and change the list')}
        </Link>
      </Card>
      <RemovalOffered />
      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}

/** Said where the API did not answer: not known is not "all is well". */
export function CrewUnread() {
  const t = useT();
  return (
    <Card>
      <p role="alert" className="text-sm text-danger">
        {t(
          'گروه ربات‌ها اکنون خوانده نمی‌شوند؛ کمی بعد صفحه را دوباره باز کنید. کارشان با این خطا عوض نشده است.',
          'The crew cannot be read now; open the page again shortly. This error has not changed what they do.',
        )}
      </p>
    </Card>
  );
}

export function CrewBack() {
  const t = useT();
  return (
    <Link href={CREW_PATH} className={`${LINK} self-start`}>
      {t('بازگشت به گروه ربات‌ها', 'Back to the crew')}
    </Link>
  );
}

/** An act this long past its hour was not begun: a turn comes every ten minutes, and has eight. */
const BEHIND_MINUTES = 60;
/** Longer than their longest night: with nothing done and nothing planned for so long, nothing runs. */
const SILENT_MINUTES = 12 * 60;

/** Whether nothing of theirs is being done, by what is late and what was done last. */
function atStandstill(members: ConsoleCrewMember[], now: string): boolean {
  const acting = members.filter((one) => one.acting);
  const oldest = acting
    // Late counts from when it was switched on: what it left undone while it was stopped is no sign.
    .flatMap(({ next, switched_at: on }) =>
      next === null ? [] : [minutesBetween(next.at, on) > 0 ? on : next.at],
    )
    .reduce<string | null>((first, at) => (first === null || at < first ? at : first), null);
  if (oldest !== null) return minutesBetween(oldest, now) > BEHIND_MINUTES;
  const sign = newestOf(acting.flatMap((one) => [one.last_act_at, one.switched_at]));
  return sign !== null && minutesBetween(sign, now) > SILENT_MINUTES;
}

/** One sentence on how they stand; the first that is true. */
function verdictOf(
  { members, today, words, troubles, generated_at: now }: ConsoleCrewResponse,
  t: ConsoleT,
): { tone: string; title: string; body: string } {
  const acting = members.filter((one) => one.acting).length;
  const unread = members.filter((one) => one.acting && !one.whole).length;
  if (members.every((one) => one.username === null))
    return {
      tone: 'border-default',
      title: t('حساب‌هایشان برداشته شده است', 'Their accounts were removed'),
      body: t(
        'دیگر رباتی از این گروه در سایت نیست. دفتر کارهایشان این‌جا می‌ماند.',
        'None of this crew is on the site any more. Their journal stays here.',
      ),
    };
  if (acting === 0)
    return {
      tone: 'border-warning',
      title: t('همه متوقف‌اند', 'All are stopped'),
      body: t(
        'هیچ‌کدام کار تازه‌ای نمی‌کند. آن‌چه نوشته‌اند روی سایت می‌ماند.',
        'None does anything new. What they wrote stays on the site.',
      ),
    };
  if (atStandstill(members, now))
    return {
      tone: 'border-danger',
      title: t('هیچ کاری انجام نمی‌شود', 'Nothing is being done'),
      body: t(
        'روشن‌اند، ولی کارهایشان از وقت خود گذشته یا مدت‌هاست هیچ کاری نکرده‌اند. زمان‌بند ربات‌ها روی سرور کار نمی‌کند.',
        'They are on, but their acts are past their hour, or nothing was done for a long time. Their schedule on the server is not running.',
      ),
    };
  // An act a restart cut off is counted as failed, and is no fault to look for further down.
  if (today.failed > 0 && troubles.some((one) => one.kind === 'failed'))
    return {
      tone: 'border-danger',
      title: t('چیزی خراب شده است', 'Something is broken'),
      body: t(
        `امروز ${t.n(today.failed)} کار خطا داد. پایین‌تر آمده است که کجا و چند بار.`,
        `${plural(today.failed, 'act')} failed today. Where, and how often, is further down.`,
      ),
    };
  if (unread > 0)
    return {
      tone: 'border-warning',
      title: t('برنامه‌ی بعضی‌ها خوانده نمی‌شود', 'The plan of some cannot be read'),
      body: t(
        `${t.n(unread)} ربات روشن است ولی شخصیتش روی سرور خوانده نمی‌شود، پس کاری برایش چیده نمی‌شود.`,
        `${plural(unread, 'robot')} on, whose persona cannot be read on the server, so nothing is planned.`,
      ),
    };
  if (today.failed > 0)
    return {
      tone: 'border-warning',
      title: t('کاری نیمه‌تمام ماند', 'An act was cut off'),
      body: t(
        `امروز ${t.n(today.failed)} کار با از نو راه افتادن سرور نیمه‌تمام ماند. خطای سایت نبود و بقیه ادامه دارد.`,
        `${plural(today.failed, 'act')} cut off today as the server restarted. It was no fault of the site, and the rest goes on.`,
      ),
    };
  if (words.stopped !== null)
    return {
      tone: 'border-warning',
      title: t('امروز دیگر چیزی نمی‌نویسند', 'Nothing more is written today'),
      body: `${t(CREW_STOPPED_WORDS[words.stopped])} ${t('بقیه‌ی کارها ادامه دارد.', 'Everything else goes on.')}`,
    };
  return {
    tone: 'border-success',
    title: t('روبه‌راه است', 'All is well'),
    body: t(
      `${t.n(acting)} ربات از ${t.n(members.length)} روشن‌اند و امروز خطایی نبود.`,
      `${t.n(acting)} of ${plural(members.length, 'robot')} are on and nothing failed today.`,
    ),
  };
}

function Verdict({ data }: { data: ConsoleCrewResponse }) {
  const t = useT();
  const { members } = data;
  const { tone, title, body } = verdictOf(data, t);
  const about = {
    target: CONSOLE_CREW_ALL,
    name: t('همه‌ی گروه', 'the whole crew'),
    seen: newestOf(members.map((one) => one.switched_at)) ?? '',
  };
  return (
    <section
      aria-labelledby="crew-verdict"
      className={`rounded-card border-2 bg-surface p-4 md:p-5 ${tone}`}
    >
      <SiteSaid section={crewSection(CONSOLE_CREW_ALL)} />
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="crew-verdict" className="text-lg font-bold text-fg">
            {title}
          </h2>
          <p className="mt-1 max-w-measure text-sm text-muted">{body}</p>
        </div>
        {data.acting === 'ready' && (
          <div className="flex flex-wrap gap-2">
            {members.some((one) => one.acting) && (
              <SiteChange offer={crewOffer('crew-stop', about, t)} />
            )}
            {/* Nobody starts while what they did is being taken away. */}
            {data.removal?.state !== 'running' &&
              members.some((one) => !one.acting && one.username !== null) && (
                <SiteChange offer={crewOffer('crew-start', about, t)} />
              )}
          </div>
        )}
      </div>
    </section>
  );
}

function Today({ today }: { today: ConsoleCrewResponse['today'] }) {
  const t = useT();
  return (
    <Card title={t('کارهای امروز', 'Today’s acts')}>
      <ul className="flex flex-col text-sm">
        {CONSOLE_CREW_OUTCOMES.map((outcome) => (
          <li
            key={outcome}
            className="flex items-baseline justify-between gap-4 border-t border-default py-1.5 first:border-t-0"
          >
            <span className="text-fg">{t(CREW_OUTCOMES[outcome])}</span>
            <b className="tabular-nums text-fg">{t.n(today[outcome])}</b>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        {t(
          'روز به وقت جهانی است و ساعت ۳:۳۰ بامداد تهران عوض می‌شود.',
          'The day is UTC, and turns at 3:30 in the morning in Tehran.',
        )}
      </p>
      <Link href={CREW_JOURNAL_PATH} className={LINK}>
        {t('دفتر کارهای همه', 'The journal of them all')}
      </Link>
    </Card>
  );
}

function Model({ words }: { words: ConsoleCrewResponse['words'] }) {
  const t = useT();
  const measures = [
    ['calls', t('درخواست‌ها', 'Calls'), words.calls],
    ['tokens', t('توکن‌ها', 'Tokens'), words.tokens],
  ] as const;
  return (
    <Card title={t('مدل زبانی امروز', 'The language model today')}>
      <dl className="flex flex-col gap-3">
        {measures.map(([key, label, { used, of }]) => (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between gap-4 text-sm">
              <dt className="text-muted">{label}</dt>
              <dd className="font-bold tabular-nums text-fg">
                {t(`${t.n(used)} از ${t.n(of)}`, `${t.n(used)} of ${t.n(of)}`)}
              </dd>
            </div>
            <div aria-hidden className="h-2 overflow-hidden rounded-pill bg-surface-raised">
              <div
                className={`h-full rounded-pill ${used >= of ? 'bg-danger' : 'bg-brand'}`}
                style={{ inlineSize: `${of === 0 ? 0 : Math.min(100, (used / of) * 100)}%` }}
              />
            </div>
          </div>
        ))}
      </dl>
      {words.stopped !== null && (
        <p className="mt-3 text-sm font-bold text-warning">
          {t(CREW_STOPPED_WORDS[words.stopped])}
        </p>
      )}
      <p className="mt-3 text-xs text-muted">
        {t(
          `${t.n(words.written)} متن نوشته شد. سقف‌ها برای همه‌ی ربات‌ها با هم است.`,
          `${plural(words.written, 'text')} written. The ceilings are for all of them together.`,
        )}
      </p>
    </Card>
  );
}

const KIND_TONES: Record<ConsoleCrewTrouble['kind'], string> = {
  failed: STOPPED,
  refused: SHOWN,
  not_seen: SHOWN,
  slow: 'border-strong text-muted',
};
/** Where a trouble's acts stand in the journal. */
const OUTCOME_OF = { failed: 'failed', refused: 'refused', not_seen: 'done', slow: null } as const;

function Troubles({ troubles }: { troubles: readonly ConsoleCrewTrouble[] }) {
  const t = useT();
  return (
    <Card
      title={t(
        `چه چیزی خراب شد (${t.n(CONSOLE_CREW_TROUBLE_DAYS)} روز گذشته)`,
        `What went wrong (last ${CONSOLE_CREW_TROUBLE_DAYS} days)`,
      )}
    >
      {troubles.length === 0 ? (
        <p className="max-w-measure text-sm text-muted">
          {t(
            'هیچ چیز: نه خطایی، نه ردِ پیش‌بینی‌نشده‌ای، نه پاسخ کندی.',
            'Nothing: no fault, no unexpected refusal, no slow answer.',
          )}
        </p>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted">
            {t('پرتکرارترین بالا است.', 'The most frequent is first.')}
            {troubles.length >= CONSOLE_CREW_TROUBLES &&
              t(
                ` فقط ${t.n(CONSOLE_CREW_TROUBLES)} مورد اول این‌جاست.`,
                ` Only the first ${CONSOLE_CREW_TROUBLES} are here.`,
              )}
          </p>
          <ul className="flex flex-col">
            {troubles.map((one) => (
              <li
                key={[one.kind, one.act, one.route, one.http_status, one.why].join(' ')}
                className="flex flex-col gap-1 border-t border-default py-3 first:border-t-0"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Badge tone={KIND_TONES[one.kind]}>{t(TROUBLE_KINDS[one.kind])}</Badge>
                  <p className="min-w-0 flex-1 basis-60 text-sm font-bold break-words text-fg">
                    {troubleWords(one, t.or(CREW_ACTS[one.act], one.act), t)}
                  </p>
                </div>
                {one.why !== null && (
                  <p className="text-sm text-muted">
                    <Code code={one.why} />
                  </p>
                )}
                <p className="text-xs text-muted">
                  {t(
                    `${t.n(one.times)} بار · ${t.n(one.members)} ربات · آخرین: ${t.when(one.last_at)}`,
                    `${plural(one.times, 'time')} · ${plural(one.members, 'robot')} · last: ${t.when(one.last_at)}`,
                  )}
                </p>
                <Technical route={one.route} http_status={one.http_status} took_ms={null} />
                {Object.hasOwn(CREW_ACTS, one.act) && (
                  <Link
                    href={`${CREW_JOURNAL_PATH}?${journalQuery({ act: one.act, outcome: OUTCOME_OF[one.kind] })}`}
                    className={`${LINK} self-start`}
                  >
                    {t('این کار در دفتر', 'This act in the journal')}
                    <span className="sr-only">
                      {' '}
                      {troubleWords(one, t.or(CREW_ACTS[one.act], one.act), t)}
                    </span>
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function State({ one }: { one: ConsoleCrewMember }) {
  const t = useT();
  if (one.username === null) return <Badge>{t('حسابش برداشته شد', 'Account removed')}</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Badge tone={one.acting ? WORKS : STOPPED}>
        {one.acting ? t('روشن', 'On') : t('متوقف', 'Stopped')}
      </Badge>
      {!one.shown && <Badge>{t('پنهان از بازدیدکننده‌ها', 'Hidden from visitors')}</Badge>}
      {!one.whole && <Badge tone={STOPPED}>{t('شخصیتش ناقص است', 'Persona not whole')}</Badge>}
    </span>
  );
}

function Twenty({ members }: { members: readonly ConsoleCrewMember[] }) {
  const t = useT();
  const head = 'px-3 py-2 text-start text-xs font-normal text-caption';
  const cell = 'px-3 py-2 align-middle';
  return (
    <Card title={t('ربات‌های گروه', 'The robots of the crew')}>
      <div className="-mx-4 overflow-x-auto md:mx-0">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('ربات‌های گروه', 'The robots of the crew')}</caption>
          <thead>
            <tr>
              <th scope="col" className={head}>
                {t('ربات', 'Robot')}
              </th>
              <th scope="col" className={`${head} hidden md:table-cell`}>
                {t('زبان', 'Language')}
              </th>
              <th scope="col" className={`${head} hidden sm:table-cell`}>
                {t('مأموریت', 'Mission')}
              </th>
              <th scope="col" className={head}>
                {t('وضعیت', 'State')}
              </th>
              <th scope="col" className={head}>
                {t('امروز', 'Today')}
              </th>
              <th scope="col" className={`${head} hidden lg:table-cell`}>
                {t('کار بعدی', 'Next act')}
              </th>
            </tr>
          </thead>
          <tbody>
            {members.map((one) => (
              <tr key={one.name} className="border-t border-default">
                <th scope="row" className={`${cell} text-start font-normal`}>
                  <Link href={`${CREW_PATH}/${one.name}`} className={`${LINK} font-bold`}>
                    {crewName(one, t)}
                  </Link>
                </th>
                <td className={`${cell} hidden text-muted md:table-cell`}>
                  {languageWords(one.language, t)}
                </td>
                <td className={`${cell} hidden text-muted sm:table-cell`}>
                  {t.or(CREW_MISSIONS[one.mission], one.mission || '—')}
                </td>
                <td className={cell}>
                  <State one={one} />
                </td>
                <td className={`${cell} tabular-nums text-fg`}>
                  {t.n(one.today.done)}
                  {one.today.failed > 0 && (
                    <span className="block text-xs text-danger">
                      {t(`${t.n(one.today.failed)} خطا`, `${t.n(one.today.failed)} failed`)}
                    </span>
                  )}
                </td>
                <td className={`${cell} hidden text-xs text-muted lg:table-cell`}>
                  {one.next === null ? (
                    '—'
                  ) : (
                    <>
                      {t.or(CREW_ACTS[one.next.act], one.next.act)}
                      <span className="block">{t.when(one.next.at)}</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** One of the crew: how it stands, who it is, and what it did. */
export function CrewMemberPage({
  data,
  acts,
  view,
}: {
  data: ConsoleCrewMemberResponse;
  acts: ConsoleCrewActsResponse | null;
  view: JournalView;
}) {
  const t = useT();
  const { member, persona } = data;
  const { last_change: change } = member;
  const about = { target: member.name, name: crewName(member, t), seen: member.switched_at };
  return (
    <SiteForms send={changeCrew}>
      <SiteStale at={data.generated_at} />
      <ReadOnly acting={data.acting} />
      <Card title={t('وضعیت', 'State')}>
        <SiteSaid section={crewSection(member.name)} />
        <div className="flex flex-col gap-3">
          <State one={member} />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={t('کار امروز', 'Done today')} value={t.n(member.today.done)} />
            <Stat
              label={t('خطای امروز', 'Failed today')}
              value={t.n(member.today.failed)}
              tone={member.today.failed > 0 ? 'text-danger' : undefined}
            />
            <Stat label={t('سایت نپذیرفت', 'Refused')} value={t.n(member.today.refused)} />
            <Stat label={t('در نوبت', 'Waiting')} value={t.n(member.today.waiting)} />
          </div>
          <p className="text-xs text-muted">
            {member.last_act_at === null
              ? t('هنوز کاری نکرده است.', 'It has done nothing yet.')
              : t(
                  `آخرین کار: ${t.ago(minutesBetween(member.last_act_at, data.generated_at))}`,
                  `Last act: ${t.ago(minutesBetween(member.last_act_at, data.generated_at))}`,
                )}
            {member.next !== null && (
              <>
                {t('؛ بعدی: ', '; next: ')}
                {t.or(CREW_ACTS[member.next.act], member.next.act)}
                {t.comma}
                {t.when(member.next.at)}
              </>
            )}
          </p>
          {!member.acting && member.today.waiting > 0 && (
            <p className="text-xs text-muted">
              {t(
                'متوقف است: آن‌چه در نوبت است تا روشن نشود انجام نمی‌شود.',
                'It is stopped: what is waiting is not done until it is started.',
              )}
            </p>
          )}
          {change !== null && (
            <p className="text-xs text-muted">
              <Mark mark={change} lead={t(CREW_CHANGES[change.change])} />
            </p>
          )}
          {data.acting === 'ready' && member.username !== null && (
            <div className="flex flex-wrap gap-2">
              <SiteChange offer={crewOffer(member.acting ? 'crew-stop' : 'crew-start', about, t)} />
            </div>
          )}
        </div>
      </Card>
      <Persona member={member} persona={persona} />
      <CrewJournal data={acts} view={view} path={`${CREW_PATH}/${member.name}`} />
      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}

function Persona({
  member,
  persona,
}: {
  member: ConsoleCrewMember;
  persona: ConsoleCrewPersona | null;
}) {
  const t = useT();
  if (persona === null)
    return (
      <Card title={t('شخصیتش', 'Who it is')}>
        <p className="max-w-measure text-sm text-fg">
          {t(
            'شخصیت ذخیره‌شده‌اش کامل نیست، پس برنامه‌ای برای روزش چیده نمی‌شود. باید با فرمان روی سرور درست شود.',
            'What is stored of its persona is not whole, so no day is planned for it. It has to be put right by the command on the server.',
          )}
        </p>
      </Card>
    );
  const facts = [
    [t('مأموریت', 'Mission'), t.or(CREW_MISSIONS[member.mission], member.mission)],
    [t('زبان', 'Language'), languageWords(member.language, t)],
    [t('گرایش', 'Leans to'), t.or(CREW_LEANS[persona.lean], persona.lean)],
  ] as const;
  const named = [
    [t('تیم‌ها', 'Teams'), persona.teams],
    [t('رقابت‌ها', 'Competitions'), persona.competitions],
  ] as const;
  return (
    <Card title={t('شخصیتش', 'Who it is')}>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-fg">{value}</dd>
          </div>
        ))}
        {named.map(([label, list]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-fg">
              {list.length === 0
                ? '—'
                : list.map((one, at) => (
                    <span key={one.id}>
                      {at > 0 && t.comma}
                      <Own>{one.name}</Own>
                    </span>
                  ))}
            </dd>
          </div>
        ))}
        <div className="sm:col-span-3">
          <dt className="text-xs text-muted">
            {t('لحن، همان‌طور که به مدل زبانی گفته می‌شود', 'Voice, as the model is told it')}
          </dt>
          <dd className="max-w-measure text-fg">
            <Own>{persona.voice}</Own>
          </dd>
        </div>
        <div className="sm:col-span-3">
          <dt className="text-xs text-muted">{t('عادت‌ها (۱ تا ۵)', 'Habits (1 to 5)')}</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1 text-fg">
            {Object.entries(persona.habits).map(([habit, level]) => (
              <span key={habit}>
                {t.or(CREW_HABITS[habit], habit)} <b className="tabular-nums">{t.n(level)}</b>
              </span>
            ))}
          </dd>
        </div>
      </dl>
      <p className="mt-3 text-xs text-muted">
        {t(
          `نسخه‌ی ${t.n(persona.version)} شخصیت، از ${t.when(persona.since, false)}.`,
          `Version ${t.n(persona.version)} of the persona, since ${t.when(persona.since, false)}.`,
        )}
      </p>
    </Card>
  );
}

/** Those the crew may speak with: the list, adding to it and taking off it. */
export function CrewContacts({ data }: { data: ConsoleCrewContactsResponse }) {
  const t = useT();
  const may = data.acting === 'ready';
  return (
    <SiteForms send={changeCrew}>
      <SiteStale at={data.generated_at} />
      <ReadOnly acting={data.acting} />
      <Card title={t(`${t.n(data.contacts.length)} عضو`, plural(data.contacts.length, 'member'))}>
        <SiteSaid section={crewSection('contacts')} />
        {data.choices !== null && <CrewContactAdd choices={data.choices} />}
        {data.contacts.length === 0 ? (
          <p className="mt-3 max-w-measure text-sm text-muted">
            {t(
              'فهرست خالی است؛ ربات‌ها فقط با هم حرف می‌زنند.',
              'The list is empty; the robots speak only among themselves.',
            )}
          </p>
        ) : (
          <ul className="mt-3 flex flex-col">
            {data.contacts.map((one) => (
              <li
                key={one.username}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-default py-3"
              >
                <div className="min-w-0 flex-1 basis-60">
                  <p className="text-sm font-bold break-words text-fg">
                    <bdi>{one.display_name}</bdi>{' '}
                    <bdi dir="ltr" className="font-normal text-muted">
                      @{one.username}
                    </bdi>
                  </p>
                  <p className="text-xs text-muted">
                    <Mark mark={one.added} />
                  </p>
                  {!one.active && (
                    <p className="text-xs font-bold text-warning">
                      {t(
                        'دیگر عضو فعال نیست؛ با او حرف نمی‌زنند.',
                        'No longer an active member; nobody speaks with them.',
                      )}
                    </p>
                  )}
                </div>
                {may && <SiteChange offer={contactOffer(one.username, t)} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}
