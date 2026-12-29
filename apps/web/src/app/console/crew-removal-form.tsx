'use client';

import { startTransition, useActionState, useEffect, useId, useRef, useState } from 'react';
import type { ConsoleCrewRemovalPreview, ConsoleCrewRemovalScope } from '@fmip/contracts';
import {
  CONSOLE_CREW_REMOVAL_SCOPES,
  CONSOLE_SITE_REASON_MAX,
  CONSOLE_SITE_REASON_MIN,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { type ConsoleT, plural } from '@/lib/console-lang';
import { type CrewPreviewState, previewCrewRemoval } from '@/lib/console-crew-removal-actions';
import {
  CREW_REMOVAL_TITLE,
  GROUP_GOES,
  REMOVAL_SCOPES,
  REMOVAL_SECTION,
  REMOVED_WORDS,
  removedOf,
  typedNumber,
} from './crew-removal-words';
import { DANGER, FIELD, SECONDARY } from './form-styles';
import { useWordedNow } from './lang-context';
import { Own } from './own';
import { useForms } from './site-change';
import type { CrewRemovalAct } from './site-offers';
import { REASON_HINT } from './site-words';
import { Card } from './ui';

const NONE: CrewPreviewState = { error: null, asked: null, preview: null };
const START: CrewRemovalAct = 'crew-removal-start';
const CHOICE = 'flex items-start gap-3 rounded-tile border border-default p-3 text-sm';
const TICK = 'mt-0.5 size-5 shrink-0 accent-brand';

/**
 * Taking away what the crew did (T-2466): what goes, the preview, and the
 * number typed back. A preview is of one choice at one moment, so it is gone
 * once the choice changes, and after an answer that says the numbers did.
 */
export function CrewRemovalForm({
  robots,
}: {
  robots: readonly { name: string; label: string }[];
}) {
  const t = useT();
  const { state, busy } = useForms();
  const [made, preview, making] = useActionState(previewCrewRemoval, NONE);
  const [scope, setScope] = useState<ConsoleCrewRemovalScope>('activity');
  const [who, setWho] = useState<'all' | 'some'>('all');
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [seen, setSeen] = useState({ made, state, gone: false });
  if (seen.made !== made) setSeen({ made, state, gone: false });
  else if (seen.state !== state)
    setSeen({ made, state, gone: seen.gone || state.error === null || state.conflict });
  const worded = useWordedNow(made);
  const drop = () => setSeen({ made, state, gone: true });
  // Sent by hand and not as the form's action: React puts a form back to its
  // first choices after an action, and the page would then show another choice
  // than the one it holds.
  const count = () => {
    const form = new FormData();
    form.set('scope', scope);
    form.set('who', who);
    if (who === 'some') for (const name of picked) form.append('name', name);
    startTransition(() => preview(form));
  };
  const said = useId();
  const error = seen.gone || making || !worded ? null : made.error;
  const why = useRef<HTMLDivElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  // The button that was pressed is shut while it counts, or is gone: the keyboard
  // is brought to the answer, and after a cancel back to where the next one starts.
  useEffect(() => {
    if (error !== null) why.current?.focus();
  }, [error, made]);
  const cancel = () => {
    drop();
    again.current?.focus();
  };
  const nobody = who === 'some' && picked.length === 0;
  return (
    <>
      <Card title={t('۱. چه چیزی برود', '1. What goes')}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            count();
          }}
          className="flex flex-col gap-4"
        >
          <fieldset className="grid gap-2 sm:grid-cols-2" disabled={busy || making}>
            <legend className="sr-only">{t('چه چیزی برود', 'What goes')}</legend>
            {CONSOLE_CREW_REMOVAL_SCOPES.map((one) => (
              <label key={one} className={CHOICE}>
                <input
                  type="radio"
                  name="scope"
                  value={one}
                  checked={scope === one}
                  onChange={() => {
                    setScope(one);
                    drop();
                  }}
                  className={TICK}
                />
                <span>
                  <b className="block text-fg">{t(REMOVAL_SCOPES[one].name)}</b>
                  <span className="text-muted">{t(REMOVAL_SCOPES[one].what)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-2" disabled={busy || making}>
            <legend className="mb-2 text-sm font-bold text-fg">
              {t('مال کدام ربات‌ها', 'Whose')}
            </legend>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-fg">
              {(['all', 'some'] as const).map((one) => (
                <label key={one} className="inline-flex min-h-touch items-center gap-2">
                  <input
                    type="radio"
                    name="who"
                    value={one}
                    checked={who === one}
                    onChange={() => {
                      setWho(one);
                      drop();
                    }}
                    className="size-5 accent-brand"
                  />
                  {one === 'all'
                    ? t(`همه‌ی ${t.n(robots.length)} ربات`, `All ${plural(robots.length, 'robot')}`)
                    : t('چند ربات', 'Some of them')}
                </label>
              ))}
            </div>
            {who === 'some' && (
              <div className="grid grid-cols-2 gap-x-4 text-sm text-fg sm:grid-cols-3 lg:grid-cols-4">
                {robots.map((one) => (
                  <label key={one.name} className="inline-flex min-h-touch items-center gap-2">
                    <input
                      type="checkbox"
                      name="name"
                      value={one.name}
                      checked={picked.includes(one.name)}
                      onChange={(event) => {
                        setPicked(
                          event.target.checked
                            ? [...picked, one.name]
                            : picked.filter((name) => name !== one.name),
                        );
                        drop();
                      }}
                      className="size-5 shrink-0 accent-brand"
                    />
                    <Own>{one.label}</Own>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <div role="alert" id={said} ref={why} tabIndex={-1} className="outline-none">
            {error !== null && (
              <p className="rounded-tile border border-danger p-3 text-sm text-danger">{error}</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              ref={again}
              type="submit"
              disabled={busy || making || nobody}
              aria-describedby={said}
              className={SECONDARY}
            >
              {making ? t('در حال شمردن…', 'Counting…') : t('ساختن پیش‌نمایش', 'Make the preview')}
            </button>
            <p className="text-xs text-muted">
              {nobody
                ? t('دست‌کم یک ربات را انتخاب کنید.', 'Choose one robot at least.')
                : t('پیش‌نمایش چیزی را پاک نمی‌کند.', 'The preview removes nothing.')}
            </p>
          </div>
        </form>
      </Card>
      {made.preview !== null && made.asked !== null && !seen.gone && !making && (
        <Preview asked={made.asked} preview={made.preview} cancel={cancel} />
      )}
    </>
  );
}

function Preview({
  asked,
  preview,
  cancel,
}: {
  asked: NonNullable<CrewPreviewState['asked']>;
  preview: ConsoleCrewRemovalPreview;
  cancel: () => void;
}) {
  const t = useT();
  const head = useRef<HTMLDivElement>(null);
  useEffect(() => head.current?.focus(), [preview]);
  const { gone, total, groups } = preview;
  const people = peoplesShare(preview, t);
  const waits = waitWords(preview, t);
  return (
    <>
      <div ref={head} tabIndex={-1} className="outline-none">
        <Card title={t('۲. پیش‌نمایش', '2. Preview')}>
          {total === 0 ? (
            <p className="text-sm text-muted">
              {t(
                'چیزی برای برچیدن نیست: این ربات‌ها هنوز کاری نکرده‌اند.',
                'There is nothing to remove: these robots have done nothing yet.',
              )}
            </p>
          ) : (
            <dl className="flex flex-col text-sm">
              {removedOf(gone).map(([key, count]) => (
                <div
                  key={key}
                  className="flex items-baseline justify-between gap-4 border-t border-default py-1.5 first:border-t-0"
                >
                  <dt className="text-fg">{t.or(REMOVED_WORDS[key], key)}</dt>
                  <dd className="tabular-nums text-fg">{t.n(count)}</dd>
                </div>
              ))}
              <div className="flex items-baseline justify-between gap-4 border-t-2 border-strong py-2 text-base font-bold text-fg">
                <dt>{t('جمع', 'Total')}</dt>
                <dd className="tabular-nums">{t.n(total)}</dd>
              </div>
            </dl>
          )}
          {people !== null && (
            <div className="mt-3 rounded-tile border border-warning p-3 text-sm text-fg">
              <b className="block">
                {t('آن‌چه آدم‌ها داده‌اند هم می‌رود', 'What people gave goes too')}
              </b>
              {people}
            </div>
          )}
          {groups.length > 0 && (
            <div className="mt-4 text-sm">
              <h3 className="font-bold text-fg">
                {t('گروه‌هایی که ساخته‌اند', 'The groups they made')}
              </h3>
              <p className="text-muted">
                {t(
                  'به حساب همین لحظه؛ اگر تا آغازِ برچیدن کسی عضو شود یا برود، سرنوشت گروه هم با آن عوض می‌شود.',
                  'As of this moment: if somebody joins or leaves before the removal begins, what becomes of the group changes with it.',
                )}
              </p>
              <ul className="flex flex-col">
                {groups.map((group) => (
                  <li key={group.id} className="border-t border-default py-1.5 first:border-t-0">
                    <Own>{group.name}</Own>
                    {': '}
                    <span className="text-muted">
                      {t(GROUP_GOES[group.goes])}
                      {group.to !== null && (
                        <>
                          {t.comma}
                          <bdi dir="ltr">@{group.to}</bdi>
                        </>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {waits !== null && (
            <p className="mt-3 max-w-measure text-sm font-bold text-warning">{waits}</p>
          )}
        </Card>
      </div>
      {total > 0 && <Confirm asked={asked} total={total} cancel={cancel} />}
    </>
  );
}

function Confirm({
  asked,
  total,
  cancel,
}: {
  asked: NonNullable<CrewPreviewState['asked']>;
  total: number;
  cancel: () => void;
}) {
  const t = useT();
  const { state, run, busy } = useForms();
  // Held here: React empties a form after its action, and a refused one keeps what was typed.
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const hint = useId();
  const said = useId();
  const [before] = useState(state);
  const worded = useWordedNow(state);
  const refused = state === before || !worded ? null : state.error;
  const why = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refused !== null) why.current?.focus();
  }, [refused, state]);
  const ready =
    typedNumber(typed) === total && reason.trim().length >= CONSOLE_SITE_REASON_MIN && !busy;
  return (
    <Card title={t('۳. تأیید', '3. Confirm')}>
      <form
        action={run}
        aria-label={t(CREW_REMOVAL_TITLE)}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          if (!ready) event.preventDefault();
        }}
      >
        <input type="hidden" name="do" value={START} />
        <input type="hidden" name="section" value={REMOVAL_SECTION} />
        <input type="hidden" name="scope" value={asked.scope} />
        <input type="hidden" name="who" value={asked.names === null ? 'all' : 'some'} />
        {asked.names?.map((name) => (
          <input key={name} type="hidden" name="name" value={name} />
        ))}
        <label className="flex flex-col gap-1 md:max-w-xs">
          <span className="text-sm font-bold text-fg">
            {t('برای تأیید عدد جمع را بنویسید', 'To confirm, type the total')}
          </span>
          <input
            name="total"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            required
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            maxLength={20}
            aria-describedby={hint}
            className={`${FIELD} min-h-touch tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-bold text-fg">{t('دلیل', 'Reason')}</span>
          <span className="text-xs text-muted">{t(REASON_HINT)}</span>
          <textarea
            name="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
            minLength={CONSOLE_SITE_REASON_MIN}
            maxLength={CONSOLE_SITE_REASON_MAX}
            rows={2}
            dir="auto"
            className={`${FIELD} py-2`}
          />
        </label>
        <div role="alert" id={said} ref={why} tabIndex={-1} className="outline-none">
          {refused !== null && (
            <p className="rounded-tile border border-danger p-3 text-sm text-danger">{refused}</p>
          )}
        </div>
        <p id={hint} className="text-xs text-muted">
          {t(
            'ربات‌های انتخاب‌شده همان لحظه متوقف می‌شوند. دکمه وقتی باز می‌شود که عدد درست و دلیل نوشته شده باشد.',
            'The robots chosen are stopped at that moment. The button opens once the number is right and a reason is written.',
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={!ready} aria-describedby={hint} className={DANGER}>
            {busy ? t('در حال ثبت…', 'Recording…') : t('برچیدن، بدون برگشت', 'Remove, for good')}
          </button>
          <button type="button" disabled={busy} onClick={cancel} className={SECONDARY}>
            {t('انصراف', 'Cancel')}
          </button>
        </div>
      </form>
    </Card>
  );
}

/** What members gave to the robots' things, which goes with them; null when they gave nothing. */
function peoplesShare({ people }: ConsoleCrewRemovalPreview, t: ConsoleT): string | null {
  const { reactions, votes, followers } = people;
  const parts = [
    ...(reactions > 0 ? [t(`${t.n(reactions)} واکنش`, plural(reactions, 'reaction'))] : []),
    ...(votes > 0 ? [t(`${t.n(votes)} رأی`, plural(votes, 'vote'))] : []),
    ...(followers > 0
      ? [t(`${t.n(followers)} دنبال کردنِ ربات‌ها`, `${plural(followers, 'follow')} of the robots`)]
      : []),
  ];
  return parts.length === 0
    ? null
    : t(`از عضوها: ${parts.join('، ')}.`, `From members: ${parts.join(', ')}.`);
}

/** What waits until a report is decided, and that the total does not hold all of it then. */
function waitWords({ scope, waits }: ConsoleCrewRemovalPreview, t: ConsoleT): string | null {
  const { groups, accounts } = waits;
  const about = [
    ...(groups > 0 ? [t(`${t.n(groups)} گروه`, plural(groups, 'group'))] : []),
    ...(accounts > 0 ? [t(`${t.n(accounts)} حساب`, plural(accounts, 'account'))] : []),
  ].join(t(' و ', ' and '));
  if (about === '') return null;
  const waiting = t(
    `درباره‌ی ${about} گزارش باز هست: باقی برچیده می‌شود و این‌ها پس از تصمیم گزارش.`,
    `There is an open report on ${about}: the rest goes, and these after it is decided.`,
  );
  return groups > 0
    ? `${waiting} ${
        scope === 'accounts'
          ? t(
              'این گروه‌ها و حساب‌ها در جمع بالا نیستند و پس از آن خودشان می‌روند.',
              'Those groups and the accounts are not in the total above, and go by themselves after that.',
            )
          : t(
              'این گروه‌ها در جمع بالا نیستند و پس از آن خودشان می‌روند.',
              'Those groups are not in the total above, and go by themselves after that.',
            )
      }`
    : waiting;
}
