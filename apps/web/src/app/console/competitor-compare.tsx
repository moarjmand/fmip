'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { CompetitorPictureOf } from '@fmip/contracts';
import { COMPETITOR_COMPARE_MAX, COMPETITOR_COMPARE_MIN } from '@fmip/contracts/console';
import Link from '@/components/ui/link';
import { useT } from '#console-t';
import { Coverage } from './competitor-coverage';
import { setPicks } from './competitor-picks';
import {
  type CompareLook,
  DEVICE_WORDS,
  FOCUS,
  NOTE_WORDS,
  LINK,
  compareHref,
  competitorsHref,
  dayWithYear,
  nameOf,
  pageHref,
  pageName,
  pictureSrc,
  pictureWords,
} from './competitor-words';

/**
 * Two to four pictures side by side (T-2377, D-620). Every pane scrolls by
 * itself, or all together: two days of one page keep the same distance from
 * the top, since the page is the same; two different sites keep the same
 * share of their length, since one may be three times as long. Two pictures
 * of one width can also lie one over the other, with a line to draw across.
 * Which pictures, in what order and how they are looked at is all in the address.
 */

const TOGGLE = `inline-flex min-h-touch items-center rounded-control border px-3 text-sm ${FOCUS}`;
const PRESSED = 'border-fg bg-fg text-canvas';
const PLAIN = 'border-strong bg-surface text-fg hover:bg-surface-raised';
/** A pressed button says so with a mark, not by its colour alone. */
const Pressed = () => (
  <span aria-hidden="true" className="me-1.5">
    ✓
  </span>
);

/** Where a pane goes when another one is scrolled. */
export function followed(
  leader: { top: number; height: number; view: number },
  other: { height: number; view: number },
  samePage: boolean,
): number {
  const room = Math.max(0, other.height - other.view);
  if (samePage) return Math.min(room, leader.top);
  const mine = Math.max(0, leader.height - leader.view);
  return mine === 0 ? 0 : Math.round((leader.top / mine) * room);
}

/** The order with one picture moved a place, or without it. */
export const moved = (ids: readonly string[], at: number, by: -1 | 1): string[] => {
  const next = [...ids];
  const [one] = next.splice(at, 1);
  if (one !== undefined) next.splice(at + by, 0, one);
  return next;
};

export function CompareBoard({
  base,
  pictures,
  saved = null,
  look: opened,
}: {
  base: string;
  pictures: readonly CompetitorPictureOf[];
  /** The kept comparison this is, so that a moved picture does not lose its title. */
  saved?: string | null;
  look: CompareLook;
}) {
  const t = useT();
  // The address says how they are looked at, so a walk away and back finds it as it was left.
  const address: URLSearchParams | null = useSearchParams();
  const look: CompareLook =
    address === null
      ? opened
      : { apart: address.get('apart') === '1', over: address.get('over') === '1' };
  const panes = useRef(new Map<string, HTMLDivElement>());
  /** The pane under the hand: only its scroll moves the others, so none answers back. */
  const leader = useRef<string | null>(null);
  const ids = pictures.map((one) => one.id);
  const kept = pictures.filter((one) => one.state === 'kept');
  const together = !look.apart;
  const samePage = new Set(pictures.map((one) => one.page_id)).size === 1;
  const stackable =
    kept.length === 2 && pictures.length === 2 && kept[0]!.device === kept[1]!.device;
  const over = look.over && stackable;

  // The tray holds what can be seen on this page, so a walk back to the gallery goes on from here.
  const key = ids.join(',');
  useEffect(() => {
    setPicks(
      kept.map((one) => ({
        id: one.id,
        words: pictureWords(one.competitor, one.page, one, t),
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the pictures are new objects on every render; their ids say when they change
  }, [key]);

  const follow = (id: string): void => {
    if (!together || leader.current !== id) return;
    const lead = panes.current.get(id);
    if (lead === undefined) return;
    for (const [other, pane] of panes.current) {
      if (other === id) continue;
      pane.scrollTop = followed(
        { top: lead.scrollTop, height: lead.scrollHeight, view: lead.clientHeight },
        { height: pane.scrollHeight, view: pane.clientHeight },
        samePage,
      );
    }
  };

  const href = (next: readonly string[], as = look): string =>
    `${base}${compareHref(next, saved, as)}`;
  const show = (next: CompareLook): void => {
    window.history.replaceState(null, '', href(ids, next));
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {!over && (
          <button
            type="button"
            aria-pressed={together}
            onClick={() => show({ ...look, apart: together })}
            className={`${TOGGLE} ${together ? PRESSED : PLAIN}`}
          >
            {together && <Pressed />}
            {t('با هم بالا و پایین شوند', 'Scroll together')}
          </button>
        )}
        {stackable && (
          <button
            type="button"
            aria-pressed={over}
            onClick={() => show({ ...look, over: !over })}
            className={`${TOGGLE} ${over ? PRESSED : PLAIN}`}
          >
            {over && <Pressed />}
            {t('روی هم', 'One over the other')}
          </button>
        )}
        {pictures.length < COMPETITOR_COMPARE_MAX && (
          <Link
            href={`${base}${competitorsHref()}`}
            className={`inline-flex min-h-touch items-center px-1 ${LINK} text-sm`}
          >
            {t('افزودن عکس دیگر به مقایسه', 'Add another picture to compare')}
          </Link>
        )}
      </div>
      {over ? (
        <Overlaid base={base} under={kept[0]!} above={kept[1]!} />
      ) : (
        <ul
          className="-mx-4 grid snap-x scroll-px-4 auto-cols-[minmax(9.75rem,1fr)] grid-flow-col gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0 lg:gap-4"
          data-testid="compare-panes"
        >
          {pictures.map((one, at) => {
            const words = pictureWords(one.competitor, one.page, one, t);
            const name = `${nameOf(one.competitor, t)}${t.comma}${pageName(one.page, t)}`;
            return (
              <li key={one.id} className="flex min-w-0 snap-start flex-col gap-2">
                <div className="flex min-h-16 flex-col">
                  <h2 className="text-sm font-bold text-fg">
                    <Link
                      href={`${base}${pageHref(one.page.id, one.id)}`}
                      className={`inline-flex min-h-8 items-center underline-offset-4 hover:underline ${FOCUS}`}
                    >
                      <bdi>{nameOf(one.competitor, t)}</bdi>
                    </Link>
                  </h2>
                  <p className="text-xs text-muted">
                    <bdi>{pageName(one.page, t)}</bdi>
                    {one.state !== 'kept' &&
                      ` · ${t(DEVICE_WORDS[one.device])} · ${dayWithYear(one.seen_on, t)}`}
                  </p>
                  {one.state === 'kept' && <Coverage page={null} picture={one} />}
                </div>
                {one.state === 'kept' ? (
                  <div
                    ref={(pane) => {
                      if (pane === null) panes.current.delete(one.id);
                      else panes.current.set(one.id, pane);
                    }}
                    role="region"
                    tabIndex={0}
                    aria-label={name}
                    onPointerEnter={() => (leader.current = one.id)}
                    onPointerDown={() => (leader.current = one.id)}
                    onWheel={() => (leader.current = one.id)}
                    onFocus={() => (leader.current = one.id)}
                    onScroll={() => follow(one.id)}
                    className={`h-[70dvh] overflow-x-hidden overflow-y-auto overscroll-contain rounded-tile border border-default bg-surface-raised ${FOCUS}`}
                  >
                    {/* On a phone a pane is too narrow to read: a tap opens the picture by itself. */}
                    <Link
                      href={`${base}${pageHref(one.page.id, one.id)}`}
                      className={`block cursor-zoom-in ${FOCUS}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- a private console picture */}
                      <img
                        src={pictureSrc(base, one.id)}
                        width={one.width}
                        height={one.height}
                        alt={words}
                        className={`mx-auto block h-auto w-full ${one.device === 'phone' ? 'max-w-96' : ''}`}
                      />
                    </Link>
                  </div>
                ) : (
                  <div className="grid h-[70dvh] content-center gap-2 rounded-tile border border-dashed border-default p-4 text-center text-sm text-muted">
                    <p>
                      {one.state === 'expired'
                        ? t(
                            'مدت نگهداری این عکس تمام شده و فایلش پاک شده است.',
                            'This picture was kept as long as it may be, and its file is deleted.',
                          )
                        : t('این عکس برداشته شده است.', 'This picture was taken away.')}
                    </p>
                  </div>
                )}
                <p className="text-sm break-words text-fg" dir="auto">
                  {one.note}
                </p>
                {one.notes.length > 0 && (
                  <details>
                    <summary
                      className={`flex min-h-8 cursor-pointer items-center text-sm text-muted underline underline-offset-4 marker:content-none ${FOCUS}`}
                    >
                      {t(
                        `${t.n(one.notes.length)} یادداشت`,
                        `${one.notes.length} ${one.notes.length === 1 ? 'remark' : 'remarks'}`,
                      )}
                    </summary>
                    <ul className="flex flex-col gap-2 pt-1">
                      {one.notes.map((note) => (
                        <li key={note.id} className="text-sm break-words text-fg">
                          <b className="text-xs">
                            <span aria-hidden="true">{NOTE_WORDS[note.kind].mark}</span>{' '}
                            {t(NOTE_WORDS[note.kind])}
                          </b>{' '}
                          <bdi>{note.body}</bdi>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <div className="mt-auto flex flex-wrap items-center gap-1">
                  {at > 0 && (
                    <Link
                      href={href(moved(ids, at, -1))}
                      replace
                      scroll={false}
                      aria-label={t(`یک جا جلوتر: ${name}`, `One place earlier: ${name}`)}
                      className={`${TOGGLE} ${PLAIN}`}
                    >
                      <span aria-hidden="true">{t.dir === 'rtl' ? '→' : '←'}</span>
                    </Link>
                  )}
                  {at < pictures.length - 1 && (
                    <Link
                      href={href(moved(ids, at, 1))}
                      replace
                      scroll={false}
                      aria-label={t(`یک جا عقب‌تر: ${name}`, `One place later: ${name}`)}
                      className={`${TOGGLE} ${PLAIN}`}
                    >
                      <span aria-hidden="true">{t.dir === 'rtl' ? '←' : '→'}</span>
                    </Link>
                  )}
                  {pictures.length > COMPETITOR_COMPARE_MIN && (
                    <Link
                      href={href(ids.filter((id) => id !== one.id))}
                      replace
                      scroll={false}
                      aria-label={t(`برداشتن: ${name}`, `Take out: ${name}`)}
                      className={`${TOGGLE} ${PLAIN}`}
                    >
                      <span aria-hidden="true">×</span>
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Two pictures of one width in one frame; the line between them is a slider. */
function Overlaid({
  base,
  under,
  above,
}: {
  base: string;
  under: CompetitorPictureOf;
  above: CompetitorPictureOf;
}) {
  const t = useT();
  const [line, setLine] = useState(50);
  return (
    <div className="flex flex-col gap-3" data-testid="overlaid">
      <label className="flex flex-col gap-1 text-sm text-fg" dir="ltr">
        <span className="flex justify-between gap-4 text-xs text-muted">
          {[under, above].map((one) => (
            <bdi key={one.id} className="flex flex-col gap-0.5">
              <span className="font-bold text-fg">{nameOf(one.competitor, t)}</span>
              <Coverage page={null} picture={one} />
            </bdi>
          ))}
        </span>
        <span className="sr-only">
          {t('خط میان دو عکس را جابه‌جا کنید', 'Move the line between the two pictures')}
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={line}
          onChange={(event) => setLine(Number(event.currentTarget.value))}
          className={`h-11 w-full accent-brand ${FOCUS}`}
        />
      </label>
      <div
        dir="ltr"
        role="region"
        tabIndex={0}
        aria-label={t('دو عکس روی هم', 'The two pictures, one over the other')}
        className={`h-[75dvh] overflow-x-hidden overflow-y-auto overscroll-contain rounded-tile border border-default bg-surface-raised ${FOCUS}`}
      >
        <div className={`relative mx-auto ${under.device === 'phone' ? 'max-w-96' : ''}`}>
          {[under, above].map((one, at) => (
            // eslint-disable-next-line @next/next/no-img-element -- a private console picture
            <img
              key={one.id}
              src={pictureSrc(base, one.id)}
              width={one.width}
              height={one.height}
              alt={pictureWords(one.competitor, one.page, one, t)}
              className={`h-auto w-full ${at === 0 ? 'block' : 'absolute inset-x-0 top-0 bg-surface-raised'}`}
              style={at === 0 ? undefined : { clipPath: `inset(0 0 0 ${line}%)` }}
            />
          ))}
          <span
            aria-hidden="true"
            className="absolute inset-y-0 w-0.5 bg-brand"
            style={{ insetInlineStart: `${line}%` }}
          />
        </div>
      </div>
    </div>
  );
}
