'use client';

import { useActionState, useEffect, useId, useRef, useState } from 'react';
import type { ConsoleSiteCompetition, ConsoleSiteOrderResponse } from '@fmip/contracts';
import { CONSOLE_SITE_REASON_MAX, CONSOLE_SITE_REASON_MIN } from '@fmip/contracts/console';
import { saveSiteOrder } from '@/lib/console-site-actions';
import { FIELD, PRIMARY, SECONDARY } from './form-styles';
import type { SiteChangeState } from './site-offers';
import { type OrderMove, orderMoves, placedAt, plainName, sameOrder } from './site-order-moves';
import { ORDER_CHANGED, REASON_HINT, orderReaders } from './site-words';
import { Badge, Card } from './ui';
import { Own } from './own';
import { useT } from '#console-t';
import { type ConsoleT, type Words, plural } from '@/lib/console-lang';
import { useWordedNow } from './lang-context';

/**
 * The competitions' order (T-2307, D-590): up, down and "to place…", all by
 * button, nothing dragged. What is moved is a draft that readers do not see
 * until it is reviewed, given a reason and saved whole. When the order was
 * changed by somebody else meanwhile, the draft is kept and its moves are
 * counted again from the new one.
 */

const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };
const LEAVE: Words = {
  fa: 'جابه‌جایی‌های ذخیره‌نشده دور ریخته شود؟',
  en: 'Throw away the moves that are not saved?',
};
const INTERNATIONAL: Words = { fa: 'بین‌المللی', en: 'International' };
const ICON =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-control border border-strong bg-canvas text-fg aria-disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

export function OrderEditor({ data, may }: { data: ConsoleSiteOrderResponse; may: boolean }) {
  const t = useT();
  const [state, run, busy] = useActionState(saveSiteOrder, NOTHING);
  const all = [...data.placed, ...data.unplaced];
  const byId = new Map(all.map((one) => [one.id, one]));
  const saved = data.placed.map((one) => one.id);

  // The draft goes once it is saved; a refusal, a conflict too, leaves it as it was.
  // `from` is the list it was made from and the one that is sent as seen: the
  // page may be read again under a draft, and somebody else's order must not
  // pass for the one this person saw.
  const [work, setWork] = useState<{
    under: SiteChangeState;
    draft: string[] | null;
    review: boolean;
    from?: string[];
    /** Those the person moved, for the review to name them and not a neighbour. */
    touched?: string[];
  }>({ under: state, draft: null, review: false });
  const over = work.under !== state && state.done !== null;
  const draft = (over ? null : work.draft)?.filter((id) => byId.has(id)) ?? saved;
  const touched = (over ? null : work.touched) ?? [];
  const dirty = !sameOrder(draft, saved);
  const changed =
    dirty &&
    !over &&
    ((state.conflict && work.under !== state) || !sameOrder(work.from ?? saved, saved));
  // Somebody else, or an answer that never came, already made it the draft.
  const met = !over && work.draft !== null && !dirty;
  const review = dirty && !over && !changed && work.review;
  const { moved, shifted } = orderMoves(saved, draft, touched);

  const [said, setSaid] = useState('');
  const [reason, setReason] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  // A row that moves loses the keyboard; it is given back to the same control.
  useEffect(() => {
    if (focus.current === null) return;
    list.current?.querySelector<HTMLElement>(`[data-control="${focus.current}"]`)?.focus();
    focus.current = null;
  });
  const answer = useRef<HTMLDivElement>(null);
  const worded = useWordedNow(state);
  useEffect(() => {
    if (state.done !== null) answer.current?.focus();
  }, [state]);
  useEffect(() => {
    if (changed || met) answer.current?.focus();
  }, [changed, met]);
  useLeaveWarning(dirty && !busy, t(LEAVE));

  const set = (next: string[] | null, reviewing = false, by = touched) => {
    if (over || next === null) setReason('');
    // Moved up and down again is no draft: a later order of somebody else's must stand.
    const kept = next !== null && !sameOrder(next, saved) ? next : null;
    const mine = kept === null ? [] : by;
    setWork({ under: state, draft: kept, review: reviewing, from: saved, touched: mine });
  };
  const move = (one: ConsoleSiteCompetition, place: number | null, control: string) => {
    const next = placedAt(draft, one.id, place);
    const at = next.indexOf(one.id);
    focus.current = at === -1 ? `add-${one.id}` : `${control}-${one.id}`;
    setSaid(
      at === -1
        ? t(`${one.name} دیگر جای مشخصی ندارد.`, `${one.name} has no place of its own any more.`)
        : t(`${one.name} به جای ${t.n(at + 1)} رفت.`, `${one.name} moved to place ${t.n(at + 1)}.`),
    );
    set(next, false, [...touched, one.id]);
  };

  const before = data.last?.before ?? null;
  const mayRestore =
    before !== null && !sameOrder(before, saved) && (data.locale !== null || before.length > 0);
  const unplaced = all.filter((one) => !draft.includes(one.id));
  return (
    <div ref={list} className="flex flex-col gap-4">
      <div
        ref={answer}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className="text-sm outline-none empty:hidden"
      >
        {((worded && state.done !== null) || changed || met) && (
          <p
            className={`rounded-tile border p-3 text-fg ${changed ? 'border-warning' : 'border-success'}`}
          >
            {changed
              ? t(ORDER_CHANGED)
              : met
                ? t(
                    'ترتیب همین حالا همان است که چیده بودید و چیزی برای ذخیره نمانده است.',
                    'The order is already the one you arranged, and nothing is left to save.',
                  )
                : state.done}
          </p>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {said}
      </p>

      {review ? (
        <Review
          data={data}
          draft={draft}
          saved={saved}
          moved={moved}
          shifted={shifted}
          name={(id) => byId.get(id)?.name ?? ''}
          state={state}
          run={run}
          busy={busy}
          reason={reason}
          setReason={setReason}
          back={() => {
            focus.current = 'review';
            set(draft);
          }}
        />
      ) : (
        <>
          {data.last !== null && may && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-measure text-sm text-muted">
                {before === null
                  ? t(
                      'ترتیبِ پیش از آخرین تغییر ثبت نشده است و نمی‌شود برش گرداند.',
                      'The order before the last change was not recorded and cannot be brought back.',
                    )
                  : t(
                      'ترتیبِ پیش از آخرین تغییر ثبت شده است.',
                      'The order before the last change is recorded.',
                    )}
              </p>
              {mayRestore && (
                <button
                  type="button"
                  disabled={busy}
                  className={SECONDARY}
                  onClick={() => {
                    if (!dirty || window.confirm(t(LEAVE))) set(before, true, []);
                  }}
                >
                  {t('ترتیب قبلی را بیاور…', 'Bring back the earlier order…')}
                </button>
              )}
            </div>
          )}
          <div
            role="group"
            aria-label={t('رقابت‌های جای‌دار', 'Competitions with a place')}
            data-control="placed"
            tabIndex={-1}
            className="outline-none"
          >
            <Card
              title={t(`جای‌دار (${t.n(draft.length)})`, `With a place (${t.n(draft.length)})`)}
            >
              {draft.length === 0 ? (
                <p className="text-sm text-muted">
                  {data.locale === null
                    ? t('هیچ رقابتی جای مشخص ندارد.', 'No competition has a place of its own.')
                    : t(
                        'هیچ رقابتی اینجا جای خودش را ندارد؛ این زبان پیرو ترتیب پیش‌فرض است.',
                        'No competition has a place of its own here; this language follows the default order.',
                      )}
                </p>
              ) : (
                <ol className="flex flex-col">
                  {draft.map((id, index) => (
                    <PlacedRow
                      key={id}
                      one={byId.get(id)!}
                      place={index + 1}
                      count={draft.length}
                      was={saved.indexOf(id) + 1}
                      move={may ? move : null}
                    />
                  ))}
                </ol>
              )}
            </Card>
          </div>
          <Unplaced
            list={unplaced}
            follows={data.locale !== null && draft.length === 0}
            add={may ? (one) => move(one, draft.length + 1, 'place') : null}
          />
          {dirty && may && (
            <div
              data-draft-bar=""
              className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-card border border-strong bg-surface p-3"
            >
              <p className="me-auto text-sm font-bold text-fg">
                {t(
                  `${t.n(moved.length)} جابه‌جایی ذخیره‌نشده`,
                  `${plural(moved.length, 'move')} not saved`,
                )}
              </p>
              <button
                type="button"
                className={SECONDARY}
                onClick={() => {
                  setSaid(t('جابه‌جایی‌ها دور ریخته شد.', 'The moves were thrown away.'));
                  focus.current = 'placed';
                  set(null, false, []);
                }}
              >
                {t('دور ریختن', 'Throw away')}
              </button>
              <button
                type="button"
                data-control="review"
                className={PRIMARY}
                onClick={() => set(draft, true)}
              >
                {t('مرور و ذخیره', 'Review and save')}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function PlacedRow({
  one,
  place,
  count,
  was,
  move,
}: {
  one: ConsoleSiteCompetition;
  place: number;
  count: number;
  /** Its saved place; 0 when it had none. */
  was: number;
  move: ((one: ConsoleSiteCompetition, place: number | null, control: string) => void) | null;
}) {
  const t = useT();
  const step = (to: number, control: string) => {
    if (to >= 1 && to <= count) move?.(one, to, control);
  };
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-default py-2 first:border-t-0 first:pt-0 last:pb-0">
      <span
        aria-hidden="true"
        className="w-7 shrink-0 text-center text-base font-bold tabular-nums text-fg"
      >
        {t.n(place)}
      </span>
      <Named
        one={one}
        note={
          was === place
            ? null
            : was === 0
              ? t('تازه', 'new')
              : t(`جای ذخیره‌شده: ${t.n(was)}`, `saved place: ${t.n(was)}`)
        }
      />
      {move !== null && (
        <span className="ms-auto flex items-center gap-2">
          <button
            type="button"
            data-control={`up-${one.id}`}
            aria-disabled={place === 1}
            aria-label={t(`${one.name} یکی بالاتر`, `${one.name}, one up`)}
            className={ICON}
            onClick={() => step(place - 1, 'up')}
          >
            <Arrow up />
          </button>
          <button
            type="button"
            data-control={`down-${one.id}`}
            aria-disabled={place === count}
            aria-label={t(`${one.name} یکی پایین‌تر`, `${one.name}, one down`)}
            className={ICON}
            onClick={() => step(place + 1, 'down')}
          >
            <Arrow />
          </button>
          <select
            data-control={`place-${one.id}`}
            aria-label={t(`جای ${one.name}`, `Place of ${one.name}`)}
            value={place}
            onChange={(event) =>
              move(one, event.target.value === '' ? null : Number(event.target.value), 'place')
            }
            className="min-h-touch rounded-control border border-strong bg-canvas px-2 text-sm text-fg focus:outline-2 focus:outline-focus"
          >
            {Array.from({ length: count }, (_, index) => (
              <option key={index} value={index + 1}>
                {t(`جای ${t.n(index + 1)}`, `Place ${t.n(index + 1)}`)}
              </option>
            ))}
            <option value="">{t('بی‌جا', 'No place')}</option>
          </select>
        </span>
      )}
    </li>
  );
}

function Named({ one, note }: { one: ConsoleSiteCompetition; note?: string | null }) {
  const t = useT();
  return (
    <span className="flex min-w-0 flex-1 basis-40 flex-col">
      <span className="flex flex-wrap items-center gap-2 text-sm font-bold break-words text-fg">
        <Own>{one.name}</Own>
        {one.inactive && <Badge>{t('اکنون بازی ندارد', 'No matches now')}</Badge>}
      </span>
      <span className="text-xs text-muted">
        <Own>{one.country?.name ?? t(INTERNATIONAL)}</Own>
        {note !== undefined && note !== null && ` · ${note}`}
      </span>
    </span>
  );
}

/** The rest, found by a name or a country: they are many, and in no order of ours. */
function Unplaced({
  list,
  follows,
  add,
}: {
  list: ConsoleSiteCompetition[];
  /** The language has no order of its own, so these come in the default one. */
  follows: boolean;
  add: ((one: ConsoleSiteCompetition) => void) | null;
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const words = plainName(typed);
  const shown = list.filter((one) =>
    plainName(`${one.name} ${one.country?.name ?? t(INTERNATIONAL)}`).includes(words),
  );
  return (
    <Card title={t(`بدون جا (${t.n(list.length)})`, `Without a place (${t.n(list.length)})`)}>
      <p className="mb-3 max-w-measure text-sm text-muted">
        {follows
          ? t(
              'تا وقتی این زبان ترتیب خودش را ندارد، همه به ترتیب پیش‌فرض می‌آیند.',
              'While this language has no order of its own, all of them come in the default order.',
            )
          : t(
              'بعد از جای‌دارها، به ترتیب کشور و نام می‌آیند.',
              'They come after the ones with a place, by country and name.',
            )}
      </p>
      {list.length > 8 && (
        <label className="mb-3 block md:max-w-md">
          <span className="mb-1 block text-xs text-muted">
            {t('نام رقابت یا کشور', 'Name of a competition or a country')}
          </span>
          <input
            type="search"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="off"
            className={`${FIELD} min-h-touch`}
          />
        </label>
      )}
      {shown.length === 0 ? (
        <p className="text-sm text-muted">
          {list.length === 0
            ? t('همه‌ی رقابت‌ها جا دارند.', 'Every competition has a place.')
            : t('رقابتی با این نام اینجا نیست.', 'No competition of that name is here.')}
        </p>
      ) : (
        <ul className="flex flex-col">
          {shown.map((one) => (
            <li
              key={one.id}
              className="flex items-center gap-3 border-t border-default py-2 first:border-t-0 first:pt-0 last:pb-0"
            >
              <Named one={one} />
              {add !== null && (
                <button
                  type="button"
                  data-control={`add-${one.id}`}
                  className={SECONDARY}
                  onClick={() => add(one)}
                >
                  {t('جا بده', 'Give a place')}
                  <span className="sr-only">
                    {' '}
                    {t('به', 'to')} <Own>{one.name}</Own>
                  </span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Review({
  data,
  draft,
  saved,
  moved,
  shifted,
  name,
  state,
  run,
  busy,
  reason,
  setReason,
  back,
}: {
  data: ConsoleSiteOrderResponse;
  draft: string[];
  saved: string[];
  moved: OrderMove[];
  shifted: OrderMove[];
  name: (id: string) => string;
  state: SiteChangeState;
  run: (form: FormData) => void;
  busy: boolean;
  reason: string;
  setReason: (words: string) => void;
  back: () => void;
}) {
  const t = useT();
  const heading = useRef<HTMLHeadingElement>(null);
  const why = useRef<HTMLTextAreaElement>(null);
  const said = useId();
  useEffect(() => heading.current?.focus(), []);
  const [before] = useState(state);
  const worded = useWordedNow(state);
  const refused = state === before || !worded ? null : state.error;
  useEffect(() => {
    if (refused !== null) why.current?.focus();
  }, [state, refused]);
  return (
    <section
      aria-labelledby="order-review"
      className="flex flex-col gap-3 rounded-card border border-strong bg-surface p-4 md:p-5"
    >
      <h2
        ref={heading}
        id="order-review"
        tabIndex={-1}
        className="text-base font-bold text-fg outline-none"
      >
        {t('مرور پیش از ذخیره', 'Review before saving')}
      </h2>
      <p className="max-w-measure text-sm text-fg">{orderReaders(data, draft.length, t)}</p>
      <ul className="flex flex-col gap-1">
        {moved.map((move) => (
          <li key={move.id} className="text-sm text-fg">
            <strong>
              <Own>{name(move.id)}</Own>
            </strong>
            : {moveWords(move, t)}
          </li>
        ))}
      </ul>
      {shifted.length > 0 && (
        <details className="text-sm text-muted">
          <summary className="flex min-h-touch cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-focus">
            {t(
              `${t.n(shifted.length)} رقابت دیگر فقط برای باز شدن جا بالا یا پایین می‌روند`,
              `${plural(shifted.length, 'other competition')} only move up or down to make room`,
            )}
          </summary>
          <ul className="flex flex-col gap-1 pt-1">
            {shifted.map((move) => (
              <li key={move.id}>
                <Own>{name(move.id)}</Own>: {moveWords(move, t)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <form action={run} className="flex flex-col gap-3">
        <input type="hidden" name="for" value={data.locale ?? ''} />
        <input type="hidden" name="order" value={JSON.stringify(draft)} />
        <input type="hidden" name="seen" value={JSON.stringify(saved)} />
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
            aria-describedby={refused === null ? undefined : said}
            className={`${FIELD} py-2`}
          />
        </label>
        <div role="alert" id={said}>
          {refused !== null && (
            <p className="rounded-tile border border-danger p-3 text-sm text-danger">{refused}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={PRIMARY}>
            {busy ? t('در حال ثبت…', 'Recording…') : t('ترتیب را ذخیره کن', 'Save the order')}
          </button>
          <button type="button" disabled={busy} onClick={back} className={SECONDARY}>
            {t('برگشت به چیدن', 'Back to arranging')}
          </button>
        </div>
      </form>
    </section>
  );
}

const moveWords = ({ from, to }: OrderMove, t: ConsoleT): string =>
  from === null
    ? t(`جای ${t.n(to!)} را می‌گیرد`, `takes place ${t.n(to!)}`)
    : to === null
      ? t(`از جای ${t.n(from)} برداشته می‌شود`, `leaves place ${t.n(from)}`)
      : t(`از ${t.n(from)} به ${t.n(to)}`, `from ${t.n(from)} to ${t.n(to)}`);

const Arrow = ({ up = false }: { up?: boolean }) => (
  <svg
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="size-5"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={up ? 'M12 19V5m-6 6 6-6 6 6' : 'M12 5v14m6-6-6 6-6-6'} />
  </svg>
);

/** Asks before a draft is lost: on a reload, and on a link of the page itself. */
function useLeaveWarning(on: boolean, words: string) {
  useEffect(() => {
    if (!on) return;
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (link === null || link.getAttribute('href')!.startsWith('#')) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey || link.getAttribute('target')) return;
      if (window.confirm(words)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('beforeunload', unload);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', unload);
      document.removeEventListener('click', click, true);
    };
  }, [on, words]);
}
