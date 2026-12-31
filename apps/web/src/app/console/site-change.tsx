'use client';

import { useRouter } from 'next/navigation';
import {
  type ReactNode,
  createContext,
  useActionState,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  CONSOLE_SITE_NOTE_MAX,
  CONSOLE_SITE_NOTE_MIN,
  CONSOLE_SITE_QUERY_MAX,
  CONSOLE_SITE_REASON_MAX,
  CONSOLE_SITE_REASON_MIN,
} from '@fmip/contracts/console';
import { changeSite, findForSite } from '@/lib/console-site-actions';
import { DANGER, FIELD, PRIMARY, SECONDARY } from './form-styles';
import type { SiteChangeState, SiteFound, SiteOffer } from './site-offers';
import { FEATURE_HOURS, REASON_HINT, featureHoursFor } from './site-words';
import { PASSWORD_WORDS } from './password-words';
import { Badge } from './ui';
import { Own } from './own';
import { useT } from '#console-t';
import { type Words, plural } from '@/lib/console-lang';
import { useWordedNow } from './lang-context';

/**
 * Changing a setting on the console's page «مدیریت سایت» (T-2306, D-590). A
 * change opens under its own row with what will happen, asks why, and is sent
 * by a second button: two taps and a reason, on a phone too.
 *
 * One form is open on the page at a time. What was done, and that something
 * changed meanwhile, is said at the head of the part it belongs to, because the
 * row itself may be gone; any other refusal is said in the form, which keeps
 * what was typed. Focus follows: to the reason when a form opens, back to its
 * button when it is closed by hand, and to what was said once it is sent.
 */

const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };

/** Not «بستن» alone: beside sign-ups that would read as closing them, and nothing would have been. */
const CLOSE_FORM: Words = { fa: 'بستن فرم', en: 'Close this form' };

interface Forms {
  state: SiteChangeState;
  run: (form: FormData) => void;
  busy: boolean;
  open: string | null;
  setOpen: (key: string | null) => void;
}
const FormsContext = createContext<Forms | null>(null);

/** For a form of a page's own, sent and answered with the rest of the page's. */
export function useForms(): Forms {
  const forms = useContext(FormsContext);
  if (forms === null) throw new Error('A change of the site is offered inside SiteForms.');
  return forms;
}

/** `send` is the page's own server action; the settings page's when it names none. */
export function SiteForms({
  send = changeSite,
  children,
}: {
  send?: (before: SiteChangeState, form: FormData) => Promise<SiteChangeState>;
  children: ReactNode;
}) {
  const [state, run, busy] = useActionState(send, NOTHING);
  // A form stays open under a refusal; any other answer closes it.
  const [choice, setChoice] = useState<{ under: SiteChangeState; open: string | null }>({
    under: state,
    open: null,
  });
  const kept = choice.under === state || (state.error !== null && !state.conflict);
  return (
    <FormsContext
      value={{
        state,
        run,
        busy,
        open: kept ? choice.open : null,
        setOpen: (open) => setChoice({ under: state, open }),
      }}
    >
      {children}
    </FormsContext>
  );
}

/** What became of the last change of this part of the page. */
export function SiteSaid({ section }: { section: SiteOffer['section'] }) {
  const { state } = useForms();
  const said = useRef<HTMLDivElement>(null);
  const worded = useWordedNow(state);
  const words =
    state.section !== section || !worded ? null : state.conflict ? state.error : state.done;
  useEffect(() => {
    if (words !== null) said.current?.focus();
  }, [state, words]);
  return (
    <div
      ref={said}
      tabIndex={-1}
      role="status"
      aria-live="polite"
      className="text-sm outline-none [&:not(:empty)]:mb-3"
    >
      {words !== null && (
        <p
          className={`rounded-tile border p-3 text-fg ${state.conflict ? 'border-warning' : 'border-success'}`}
        >
          {words}
        </p>
      )}
    </div>
  );
}

/** One change of one setting: its button and, once it is pressed, its form on a line of its own. */
export function SiteChange({ offer }: { offer: SiteOffer }) {
  const t = useT();
  const { busy, open, setOpen } = useForms();
  const button = useRef<HTMLButtonElement>(null);
  const mine = open === offer.key;
  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={busy}
        aria-expanded={mine}
        className={offer.danger === true ? DANGER : SECONDARY}
        onClick={() => setOpen(mine ? null : offer.key)}
      >
        {mine ? t(CLOSE_FORM) : offer.button}
        <span className="sr-only">
          {' '}
          <Own>{offer.about}</Own>
        </span>
      </button>
      {mine && (
        <div className="basis-full">
          <SiteChangeForm
            key={offer.key}
            offer={offer}
            close={() => {
              setOpen(null);
              button.current?.focus();
            }}
          />
        </div>
      )}
    </>
  );
}

export function SiteChangeForm({ offer: offered, close }: { offer: SiteOffer; close: () => void }) {
  const t = useT();
  // The change it was opened for. The page may be read again under an open form,
  // and its row then offers the opposite one: a pause must not become a resume
  // under the reason written for the pause.
  const [offer] = useState(offered);
  const changed = offered.act !== offer.act || offered.seen !== offer.seen;
  const { state, run, busy } = useForms();
  // Held here and not left to the browser: React empties a form after its
  // action, and a refused one must keep what was typed.
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [hours, setHours] = useState(String(featureHoursFor(offer.covers ?? 0)));
  const lasts = useRef<HTMLSelectElement>(null);
  // A list goes back to its first choice there, whatever its value is held at.
  useLayoutEffect(() => {
    if (lasts.current !== null) lasts.current.value = hours;
  }, [state, hours]);
  const first = useRef<HTMLInputElement>(null);
  const why = useRef<HTMLTextAreaElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const said = useId();
  const short = useId();
  useEffect(() => (first.current ?? why.current)?.focus(), []);
  // An answer from before this form opened was given to another.
  const [before] = useState(state);
  const worded = useWordedNow(state);
  const refused = state === before || !worded ? null : state.error;
  useEffect(() => {
    if (refused === null) return;
    const again = state.password === true ? password.current : null;
    (again ?? first.current ?? why.current)?.focus();
  }, [state, refused]);
  const described = refused === null ? undefined : said;
  return (
    <form
      action={changed ? close : run}
      aria-label={`${offer.submit}: ${offer.about}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) close();
      }}
      className="flex flex-col gap-3 rounded-tile border border-default bg-surface-raised p-3"
    >
      <input type="hidden" name="do" value={offer.act} />
      <input type="hidden" name="target" value={offer.target} />
      <input type="hidden" name="section" value={offer.section} />
      {offer.seen !== undefined && <input type="hidden" name="seen" value={offer.seen} />}
      <p className="max-w-measure text-sm text-fg">{offer.confirm}</p>
      {offer.act === 'feature' && (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-bold text-fg">
              {t('یادداشت برای خواننده‌ها', 'Note for readers')}
            </span>
            <span className="text-xs text-muted">
              {t(
                `یک خط، تا ${t.n(CONSOLE_SITE_NOTE_MAX)} نویسه، بی پیوند و نشانی. همین نوشته در همه‌ی زبان‌های سایت دیده می‌شود.`,
                `One line, up to ${t.n(CONSOLE_SITE_NOTE_MAX)} characters, with no link or address. The same words are shown in every language of the site.`,
              )}
            </span>
            <input
              ref={first}
              name="note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              required
              minLength={CONSOLE_SITE_NOTE_MIN}
              maxLength={CONSOLE_SITE_NOTE_MAX}
              dir="auto"
              autoComplete="off"
              aria-describedby={described}
              className={`${FIELD} min-h-touch`}
            />
          </label>
          <input type="hidden" name="hours" value={hours} />
          <label className="flex flex-col gap-1 md:max-w-xs">
            <span className="text-sm font-bold text-fg">{t('تا چه مدت', 'For how long')}</span>
            <select
              ref={lasts}
              value={hours}
              onChange={(event) => setHours(event.target.value)}
              aria-describedby={short}
              className={`${FIELD} min-h-touch`}
            >
              {FEATURE_HOURS.map(([count, words]) => (
                <option key={count} value={count}>
                  {t(words)}
                </option>
              ))}
            </select>
          </label>
          <p id={short} role="status" className="text-sm font-bold text-warning empty:hidden">
            {Number(hours) < (offer.covers ?? 0) &&
              t(
                'این مدت پیش از پایان بازی تمام می‌شود و بازی زودتر از بالای صفحه‌ی اول برداشته می‌شود.',
                'This time is over before the match is, and the match leaves the top of the home page early.',
              )}
          </p>
        </>
      )}
      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-bold text-fg">{t('دلیل', 'Reason')}</span>
          <span className="text-xs text-muted">{t(REASON_HINT)}</span>
          <textarea
            ref={why}
            name="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
            minLength={CONSOLE_SITE_REASON_MIN}
            maxLength={CONSOLE_SITE_REASON_MAX}
            rows={2}
            dir="auto"
            aria-describedby={described}
            className={`${FIELD} py-2`}
          />
        </label>
        {offer.reasons !== undefined && (
          <div
            role="group"
            aria-label={t('دلیل‌های آماده', 'Ready reasons')}
            className="flex flex-wrap gap-2"
          >
            {offer.reasons.map((words) => (
              <button
                key={words}
                type="button"
                aria-pressed={reason === words}
                onClick={() => setReason(words)}
                className="inline-flex min-h-touch items-center rounded-pill border border-strong bg-canvas px-3 text-sm text-fg aria-pressed:border-brand aria-pressed:font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {words}
              </button>
            ))}
          </div>
        )}
      </div>
      {offer.password === true && (
        <label className="flex flex-col gap-1 md:max-w-sm">
          <span className="text-sm font-bold text-fg">{t(PASSWORD_WORDS.label)}</span>
          <span className="text-xs text-muted">{t(PASSWORD_WORDS.why)}</span>
          <input
            ref={password}
            type="password"
            name="password"
            required
            autoComplete="current-password"
            dir="ltr"
            aria-describedby={described}
            className={`${FIELD} min-h-touch`}
          />
        </label>
      )}
      <div role="alert" id={said}>
        {changed ? (
          <p className="rounded-tile border border-warning p-3 text-sm text-fg">
            {t(
              'این تنظیم در این فاصله عوض شده است و این فرم دیگر فرستاده نمی‌شود. فرم را ببندید و وضع تازه را ببینید.',
              'This setting changed in the meantime, and this form is no longer sent. Close it and see how it stands now.',
            )}
          </p>
        ) : (
          refused !== null && (
            <p className="rounded-tile border border-danger p-3 text-sm text-danger">{refused}</p>
          )
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {!changed && (
          <button
            type="submit"
            disabled={busy}
            className={offer.danger === true ? DANGER : PRIMARY}
          >
            {busy ? t('در حال ثبت…', 'Recording…') : offer.submit}
          </button>
        )}
        <button type="button" disabled={busy} onClick={close} className={SECONDARY}>
          {changed ? t(CLOSE_FORM) : t('انصراف', 'Cancel')}
        </button>
      </div>
    </form>
  );
}

/**
 * Finding what a change is about: a story by the link of its page or its
 * words, a match by a team. What was found is offered with its change, and is
 * gone once a change is made, since it says how things stood before it.
 */
export function SitePick({
  kind,
  label,
  hint,
}: {
  kind: 'story' | 'match';
  label: string;
  hint: string;
}) {
  const t = useT();
  const { state } = useForms();
  const [found, search, searching] = useActionState<SiteFound, FormData>(findForSite, {
    typed: '',
    error: null,
    found: null,
  });
  const [seen, setSeen] = useState({ found, state, gone: false });
  if (seen.found !== found) setSeen({ found, state, gone: false });
  else if (seen.state !== state)
    setSeen({ found, state, gone: seen.gone || state.error === null || state.conflict });
  const current = !seen.gone;
  const worded = useWordedNow(found);
  const said = useId();
  const [typed, setTyped] = useState('');
  return (
    <div className="flex basis-full flex-col gap-2">
      <form action={search} role="search" className="flex flex-col gap-1.5">
        <input type="hidden" name="kind" value={kind} />
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1 md:max-w-lg">
            <span className="mb-1 block text-xs text-muted">{label}</span>
            <input
              type="search"
              name="q"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              maxLength={CONSOLE_SITE_QUERY_MAX}
              dir="auto"
              placeholder={hint}
              autoComplete="off"
              spellCheck={false}
              aria-describedby={said}
              className={`${FIELD} min-h-touch`}
            />
          </label>
          <button type="submit" disabled={searching} className={SECONDARY}>
            {searching ? t('در حال گشتن…', 'Searching…') : t('پیدا کن', 'Find')}
          </button>
        </div>
        <p id={said} role="status" className="text-sm text-muted empty:hidden">
          {!current
            ? null
            : ((worded ? found.error : null) ??
              (found.found === null
                ? null
                : found.found.length === 0
                  ? t('چیزی پیدا نشد.', 'Nothing was found.')
                  : t(
                      `${t.n(found.found.length)} مورد پیدا شد.`,
                      `${plural(found.found.length, 'result')} found.`,
                    )))}
        </p>
      </form>
      {current && found.found !== null && found.found.length > 0 && (
        <ul className="flex flex-col rounded-tile border border-default px-3">
          {found.found.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-default py-3 first:border-t-0"
            >
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-sm font-bold break-words text-fg">
                  <bdi>{row.title}</bdi>
                </p>
                <p className="text-xs text-muted">
                  <Own>{row.detail}</Own>
                </p>
              </div>
              {row.mark !== null && <Badge>{row.mark}</Badge>}
              {row.offer !== null && <SiteChange offer={row.offer} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const STALE_MINUTES = 5;

/**
 * That the page is old, once it is, above everything it says: it does not renew
 * itself. One sentence that does not count on, so it is read out once.
 */
export function SiteStale({ at }: { at: string }) {
  const t = useT();
  const [old, setOld] = useState(false);
  // Its button goes once the page is read again, so the keyboard is given to
  // the line that says so. `asked` is the reading it was pressed under.
  const [asked, setAsked] = useState<string | null>(null);
  const renewed = asked !== null && asked !== at;
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (renewed) line.current?.focus();
  }, [renewed]);
  useEffect(() => {
    const read = () => setOld(Date.now() - Date.parse(at) >= STALE_MINUTES * 60_000);
    read();
    const timer = setInterval(read, 30_000);
    return () => clearInterval(timer);
  }, [at]);
  return (
    <div
      ref={line}
      tabIndex={-1}
      className={
        old
          ? 'flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning bg-surface p-3 outline-none'
          : 'sr-only'
      }
    >
      <p role="status" className="text-sm font-bold text-fg">
        {old
          ? t(
              `این صفحه بیش از ${t.n(STALE_MINUTES)} دقیقه پیش خوانده شده و شاید دیگر درست نباشد.`,
              `This page was read more than ${t.n(STALE_MINUTES)} minutes ago and may no longer be right.`,
            )
          : renewed && t('صفحه دوباره خوانده شد.', 'The page was read again.')}
      </p>
      {old && <ReadAgain pressed={() => setAsked(at)} />}
    </div>
  );
}

/** When the page was read, and reading it again. */
export function SiteReadAt({ words }: { words: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">
      <p>{words}</p>
      <ReadAgain />
    </div>
  );
}

function ReadAgain({ pressed }: { pressed?: () => void }) {
  const t = useT();
  const router = useRouter();
  return (
    <button
      type="button"
      className={SECONDARY}
      onClick={() => {
        pressed?.();
        router.refresh();
      }}
    >
      {t('دوباره بخوان', 'Read again')}
    </button>
  );
}
