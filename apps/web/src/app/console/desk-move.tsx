'use client';

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from 'react';
import type { ConsoleDesk, ConsoleDeskItemKind } from '@fmip/contracts';
import { CONSOLE_DESK_NOTE_MAX } from '@fmip/contracts/console';
import { moveDeskItem } from '@/lib/console-actions';
import { DESK_PERSON, otherDesk } from './desks';
import { inputClass } from './ui';
import { useT } from '#console-t';
import { useWordedNow } from './lang-context';
import { written } from './markdown';

/**
 * Handing an item to the other desk (T-2230, D-542). A moved item leaves the
 * list it was in, so what happened is not said on its row but by the
 * provider around the lists: which item went where, with «برگرداندن» beside
 * it, until it is closed or the next move. The provider also makes the call,
 * so an answer that arrives after the row is gone is still heard.
 */

export interface DeskItem {
  kind: ConsoleDeskItemKind;
  id: string;
  /** What the outcome line calls it: its title, or a withheld finding's id. */
  title: string;
}

interface Outcome {
  item: DeskItem;
  /** The desk it went to; null when the move was refused. */
  to: ConsoleDesk | null;
  error: string | null;
  /** Whether it was «برگرداندن» that brought it here. */
  undone: boolean;
}

interface Moves {
  busy: boolean;
  /** The refusal of this item's last move, for its own form. */
  errorOf: (id: string) => string | null;
  move: (item: DeskItem, to: ConsoleDesk, note: string) => void;
}

const MovesContext = createContext<Moves | null>(null);

const BUTTON =
  'inline-flex min-h-touch items-center justify-center rounded-control px-4 text-sm font-bold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const PRIMARY = `${BUTTON} bg-brand text-on-brand`;
const SECONDARY = `${BUTTON} border border-strong bg-canvas text-fg`;

export function DeskMoves({ floating, children }: { floating: boolean; children: ReactNode }) {
  const t = useT();
  const [busy, start] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const worded = useWordedNow(outcome);
  const line = useRef<HTMLDivElement>(null);

  const run = (item: DeskItem, to: ConsoleDesk, note: string, undone: boolean) =>
    start(async () => {
      let error: string | null;
      try {
        error = (await moveDeskItem({ kind: item.kind, target: item.id, to, note })).error;
      } catch {
        error = t(
          'انتقال ثبت نشد؛ اتصال را بررسی کنید و دوباره امتحان کنید.',
          'The move was not saved; check the connection and try again.',
        );
      }
      setOutcome({ item, to: error === null ? to : null, error, undone });
    });

  // The row that was pressed may be gone: focus rests on what is said of it.
  const said = outcome !== null && outcome.to !== null ? outcome : null;
  useEffect(() => {
    if (said !== null) line.current?.focus();
  }, [said]);

  const moves: Moves = {
    busy,
    errorOf: (id) => (worded && outcome?.item.id === id ? outcome.error : null),
    move: (item, to, note) => run(item, to, note, false),
  };
  const undoFailed = worded && outcome !== null && outcome.undone && outcome.error !== null;
  return (
    <MovesContext value={moves}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className={
          floating && (said !== null || undoFailed)
            ? // Past the menu's column (w-64) from the width that has one.
              'fixed start-4 end-4 bottom-4 z-20 md:end-auto md:max-w-lg lg:start-72'
            : ''
        }
      >
        {undoFailed && (
          <p className="rounded-card border border-danger bg-surface p-3 text-sm text-danger shadow-lg">
            {outcome.error}
          </p>
        )}
        {said !== null && (
          <div
            ref={line}
            tabIndex={-1}
            data-testid="desk-moved"
            className="flex flex-wrap items-center gap-3 rounded-card border border-success bg-surface p-3 text-sm text-fg shadow-lg focus-visible:outline-2 focus-visible:outline-focus"
          >
            <p className="min-w-0 flex-1 basis-56">
              <span className="font-bold text-success">
                {t(
                  <>
                    {said.undone ? 'برگشت به' : 'رفت به'} صفحه‌ی {t(DESK_PERSON[said.to!])}
                  </>,
                  <>
                    {said.undone ? 'Moved back to' : 'Moved to'} the page waiting for{' '}
                    {t(DESK_PERSON[said.to!])}
                  </>,
                )}
              </span>
              <bdi {...written(said.item.title)} className="line-clamp-2 text-muted">
                {said.item.title}
              </bdi>
            </p>
            <span className="flex gap-2">
              {!said.undone && (
                <button
                  type="button"
                  disabled={busy}
                  className={SECONDARY}
                  onClick={() => run(said.item, otherDesk(said.to!), '', true)}
                >
                  {t('برگرداندن', 'Undo')}
                </button>
              )}
              <button type="button" className={SECONDARY} onClick={() => setOutcome(null)}>
                {t('بستن', 'Close')}
              </button>
            </span>
          </div>
        )}
      </div>
    </MovesContext>
  );
}

/** «انتقال به محمد…»: opens an optional note for the other person, then moves. */
export function DeskMoveButton({ item, desk }: { item: DeskItem; desk: ConsoleDesk }) {
  const t = useT();
  const moves = useContext(MovesContext);
  const [open, setOpen] = useState(false);
  const note = useRef<HTMLTextAreaElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const noteId = useId();
  const to = otherDesk(desk);
  const person = t(DESK_PERSON[to]);
  useEffect(() => {
    if (open) note.current?.focus();
    else if (wasOpen.current) button.current?.focus();
    wasOpen.current = open;
  }, [open]);
  if (moves === null) return null;
  const error = moves.errorOf(item.id);

  if (!open)
    return (
      <button
        ref={button}
        type="button"
        data-move={item.id}
        className="inline-flex min-h-touch w-fit items-center gap-2 rounded-control px-3 text-sm font-semibold text-accent hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        onClick={() => setOpen(true)}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 20 20"
          className="size-4 flex-none"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 7h13l-3-3M17 13H4l3 3" />
        </svg>
        {t(<>انتقال به {person}</>, <>Move to {person}</>)}
      </button>
    );
  return (
    <form
      className="flex w-full flex-col gap-3 rounded-tile border border-default p-3"
      onSubmit={(event) => {
        event.preventDefault();
        moves.move(item, to, note.current?.value ?? '');
      }}
    >
      <label htmlFor={noteId} className="flex flex-col gap-1 text-sm">
        <span className="font-bold text-fg">
          {t(
            <>
              یادداشت برای {person} <span className="font-normal text-caption">(اختیاری)</span>
            </>,
            <>
              Note for {person} <span className="font-normal text-caption">(optional)</span>
            </>,
          )}
        </span>
        <textarea
          id={noteId}
          ref={note}
          rows={2}
          maxLength={CONSOLE_DESK_NOTE_MAX}
          dir="auto"
          disabled={moves.busy}
          className={`${inputClass} py-2 leading-6`}
        />
      </label>
      {error !== null && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <span className="flex flex-wrap gap-2">
        <button type="submit" disabled={moves.busy} className={PRIMARY}>
          {moves.busy
            ? t('در حال انتقال…', 'Moving…')
            : t(`انتقال به ${person}`, `Move to ${person}`)}
        </button>
        <button
          type="button"
          disabled={moves.busy}
          className={SECONDARY}
          onClick={() => setOpen(false)}
        >
          {t('بستن', 'Close')}
        </button>
      </span>
    </form>
  );
}
