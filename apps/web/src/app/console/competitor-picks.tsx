'use client';

import { useSyncExternalStore } from 'react';
import { COMPETITOR_COMPARE_MAX, COMPETITOR_COMPARE_MIN } from '@fmip/contracts/console';
import Link from '@/components/ui/link';
import { useT } from '#console-t';
import { compareHref, comparedIds, pictureSrc } from './competitor-words';

/**
 * The pictures chosen to stand side by side (T-2377, D-620): a mark on every
 * picture, and a tray at the foot of the window that names them, lets each be
 * taken out and opens the comparison. The choice lives in this tab, so it
 * outlives a walk from page to page; the comparison itself is all in its
 * address, to be sent or kept.
 */

interface Pick {
  id: string;
  /** What it shows, for the tray's own words. */
  words: string;
}
interface Picks {
  list: readonly Pick[];
  /** The last press was refused: four are chosen already. */
  full: boolean;
}

const KEY = 'fmip-competitor-picks';
const NONE: Picks = { list: [], full: false };
let state: Picks | null = null;
const watchers = new Set<() => void>();

function read(): Picks {
  if (state !== null) return state;
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as unknown;
    const list = Array.isArray(kept)
      ? kept.filter(
          (one): one is Pick =>
            typeof one === 'object' &&
            one !== null &&
            typeof (one as Pick).words === 'string' &&
            comparedIds((one as Pick).id).length === 1,
        )
      : [];
    state = { list: list.slice(0, COMPETITOR_COMPARE_MAX), full: false };
  } catch {
    state = NONE;
  }
  return state;
}

function write(next: Picks): void {
  state = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next.list));
  } catch {
    // A tab that keeps nothing still has its choice until it is closed.
  }
  for (const watcher of watchers) watcher();
}

const watch = (watcher: () => void): (() => void) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};
const usePicks = (): Picks => useSyncExternalStore(watch, read, () => NONE);

export function togglePick(pick: Pick): void {
  const { list } = read();
  if (list.some((one) => one.id === pick.id))
    write({ list: list.filter((one) => one.id !== pick.id), full: false });
  else if (list.length >= COMPETITOR_COMPARE_MAX) write({ list, full: true });
  else write({ list: [...list, pick], full: false });
}
export const setPicks = (list: readonly Pick[]): void =>
  write({ list: list.slice(0, COMPETITOR_COMPARE_MAX), full: false });

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/** The mark on a picture: pressed, it is in the tray. */
export function PickButton({ id, words, className = '' }: Pick & { className?: string }) {
  const t = useT();
  const { list } = usePicks();
  const at = list.findIndex((one) => one.id === id);
  const chosen = at >= 0;
  return (
    <button
      type="button"
      aria-pressed={chosen}
      aria-label={t(`برای مقایسه: ${words}`, `Compare: ${words}`)}
      onClick={() => togglePick({ id, words })}
      className={`inline-flex min-h-8 items-center gap-1.5 rounded-control border px-2 text-xs font-bold ${FOCUS} ${
        chosen
          ? 'border-fg bg-fg text-canvas'
          : 'border-strong bg-surface text-fg hover:bg-surface-raised'
      } ${className}`}
    >
      <span aria-hidden="true">{chosen ? '✓' : '＋'}</span>
      {chosen ? t(`مقایسه (${t.n(at + 1)})`, `Compare (${t.n(at + 1)})`) : t('مقایسه', 'Compare')}
    </button>
  );
}

/** Puts these pictures in the tray at once, in this order. */
export function PickThese({ picks, children }: { picks: readonly Pick[]; children: string }) {
  if (picks.length < COMPETITOR_COMPARE_MIN) return null;
  return (
    <button
      type="button"
      onClick={() => setPicks(picks)}
      className={`min-h-touch self-start rounded-control border border-strong bg-surface px-3 text-sm font-bold text-fg hover:bg-surface-raised ${FOCUS}`}
    >
      {children}
    </button>
  );
}

/**
 * What is chosen, at the foot of the window. It says what is still missing
 * (one more) and, at the limit, why the last press did nothing.
 */
export function PickTray({ base }: { base: string }) {
  const t = useT();
  const { list, full } = usePicks();
  const ready = list.length >= COMPETITOR_COMPARE_MIN;
  const said = full
    ? t(
        `هر مقایسه حداکثر ${t.n(COMPETITOR_COMPARE_MAX)} عکس دارد؛ یکی را بردارید.`,
        `A comparison holds ${COMPETITOR_COMPARE_MAX} pictures at most; take one out.`,
      )
    : list.length === 0
      ? ''
      : ready
        ? t(`${t.n(list.length)} عکس برای مقایسه`, `${list.length} pictures to compare`)
        : t('یک عکس دیگر هم انتخاب کنید.', 'Choose one more picture.');
  return (
    <>
      <p role="status" className="sr-only">
        {said}
      </p>
      {list.length > 0 && (
        <>
          {/* The page's own end stays above the tray. */}
          <div aria-hidden="true" className="h-28" />
          <section
            aria-label={t('عکس‌های انتخاب‌شده برای مقایسه', 'Pictures chosen to compare')}
            data-testid="pick-tray"
            className="fixed inset-x-0 bottom-0 z-40 border-t border-strong bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg lg:ms-64"
          >
            <div className="flex flex-wrap items-center gap-3">
              <ul className="flex gap-2">
                {list.map((one) => (
                  <li key={one.id} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a private console picture, sized already */}
                    <img
                      src={pictureSrc(base, one.id, true)}
                      alt={one.words}
                      title={one.words}
                      className="h-14 w-11 rounded-control border border-default bg-canvas object-cover object-top"
                    />
                    <button
                      type="button"
                      onClick={() => togglePick(one)}
                      aria-label={t(`برداشتن: ${one.words}`, `Take out: ${one.words}`)}
                      className={`absolute -end-2 -top-2 grid size-6 place-items-center rounded-full bg-fg text-xs leading-none text-canvas ${FOCUS}`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              <p
                className={`min-w-0 flex-1 basis-40 text-sm ${full ? 'font-bold text-danger' : 'text-muted'}`}
              >
                {said}
              </p>
              <div className="ms-auto flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPicks([])}
                  className={`min-h-touch rounded-control px-3 text-sm text-muted underline underline-offset-4 ${FOCUS}`}
                >
                  {t('پاک کردن', 'Clear')}
                </button>
                {ready && (
                  <Link
                    href={`${base}${compareHref(list.map((one) => one.id))}`}
                    className={`inline-flex min-h-touch items-center rounded-control bg-brand px-4 text-sm font-bold text-on-brand ${FOCUS}`}
                  >
                    {t('کنار هم ببین', 'See side by side')}
                  </Link>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </>
  );
}
