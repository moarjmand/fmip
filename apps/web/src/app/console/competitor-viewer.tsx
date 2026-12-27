'use client';

import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useRef,
  useState,
  useTransition,
} from 'react';
import type { CompetitorNote, CompetitorNoteKind, CompetitorPicture } from '@fmip/contracts';
import { COMPETITOR_NOTE_KINDS, COMPETITOR_NOTE_MAX } from '@fmip/contracts/console';
import { useT } from '#console-t';
import type { ConsoleFormState } from '@/lib/console-actions';
import { addCompetitorNote, removeCompetitorNote } from '@/lib/console-competitor-actions';
import { ActButton, RequestFromNote, SECOND } from './competitor-forms';
import { DEVICE_WORDS, NOTE_WORDS, pictureSrc } from './competitor-words';

/**
 * One picture, whole (T-2376, T-2378, D-620): it scrolls in its own frame and
 * grows to four times, a phone's picture as wide as a phone and no wider. A
 * remark may point at a part of it: the part is drawn with the pointer, kept
 * as shares of the picture, and shown as a numbered mark that its remark names.
 * The part is never required, so a remark can be written by keyboard alone.
 */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const ZOOMS = [1, 1.5, 2, 3, 4] as const;

type Area = NonNullable<CompetitorNote['area']>;

/** The frame's own direction is left to right, so a share of the width is an inline start. */
const place = (area: Area): CSSProperties => ({
  insetInlineStart: `${area.x * 100}%`,
  insetBlockStart: `${area.y * 100}%`,
  inlineSize: `${area.w * 100}%`,
  blockSize: `${area.h * 100}%`,
});

const share = (value: number): number => Math.min(1, Math.max(0, value));
/** Four decimals: a tenth of a pixel on the largest picture. */
const round = (value: number): number => Math.round(value * 10_000) / 10_000;

/** The part between two points of the picture, or null for a mere tap. */
export function areaBetween(
  from: { x: number; y: number },
  to: { x: number; y: number },
): Area | null {
  const x = round(share(Math.min(from.x, to.x)));
  const y = round(share(Math.min(from.y, to.y)));
  const w = round(Math.min(1 - x, Math.abs(share(to.x) - share(from.x))));
  const h = round(Math.min(1 - y, Math.abs(share(to.y) - share(from.y))));
  return w < 0.01 || h < 0.002 ? null : { x, y, w, h };
}

export function PictureViewer({
  base,
  picture,
  words,
  seen,
  tools,
}: {
  base: string;
  picture: CompetitorPicture;
  /** What it shows, for one who cannot see it. */
  words: string;
  /** Whose page, which and when: what a request made of a remark says. */
  seen: string;
  /** The page's own buttons beside the zoom. */
  tools?: ReactNode;
}) {
  const t = useT();
  const [zoom, setZoom] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [area, setArea] = useState<Area | null>(null);
  const [kind, setKind] = useState<CompetitorNoteKind>('strength');
  const [body, setBody] = useState('');
  const [state, setState] = useState<ConsoleFormState>({ error: null, done: null });
  const [pending, start] = useTransition();
  const from = useRef<{ x: number; y: number } | null>(null);
  const factor = ZOOMS[zoom] ?? 1;

  const at = (event: ReactPointerEvent<HTMLDivElement>): { x: number; y: number } => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  };
  const save = (): void =>
    start(async () => {
      const answer = await addCompetitorNote(picture.id, { kind, body: body.trim(), area });
      setState(answer);
      if (answer.error !== null) return;
      setBody('');
      setArea(null);
      setMarking(false);
    });

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center" role="group" aria-label={t('بزرگ‌نمایی', 'Zoom')}>
            <button
              type="button"
              disabled={zoom === 0}
              onClick={() => setZoom(zoom - 1)}
              aria-label={t('کوچک‌تر', 'Smaller')}
              className={`${SECOND} w-11 rounded-e-none px-0`}
            >
              −
            </button>
            <output className="grid h-11 w-16 place-items-center border-y border-strong bg-surface text-sm text-fg tabular-nums">
              {t.percent(factor * 100)}
            </output>
            <button
              type="button"
              disabled={zoom === ZOOMS.length - 1}
              onClick={() => setZoom(zoom + 1)}
              aria-label={t('بزرگ‌تر', 'Larger')}
              className={`${SECOND} w-11 rounded-s-none px-0`}
            >
              ＋
            </button>
          </div>
          {tools}
        </div>
        <div
          dir="ltr"
          role="region"
          tabIndex={0}
          aria-label={t(
            'عکس صفحه؛ برای دیدن همه بالا و پایین کنید',
            'The picture; scroll to see all of it',
          )}
          data-testid="picture-frame"
          className={`max-h-[80dvh] overflow-auto overscroll-contain rounded-tile border border-default bg-surface-raised ${FOCUS}`}
        >
          <div
            className="relative mx-auto"
            style={{
              inlineSize:
                picture.device === 'phone'
                  ? `calc(min(24rem, 100%) * ${factor})`
                  : `${factor * 100}%`,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a private console picture */}
            <img
              src={pictureSrc(base, picture.id)}
              width={picture.width}
              height={picture.height}
              alt={words}
              draggable={false}
              className="block h-auto w-full max-w-none"
            />
            {picture.notes.map(
              (note, index) =>
                note.area !== null && (
                  <button
                    key={note.id}
                    type="button"
                    aria-pressed={picked === note.id}
                    aria-label={t(
                      `یادداشت ${t.n(index + 1)}: ${note.body}`,
                      `Remark ${index + 1}: ${note.body}`,
                    )}
                    onClick={() => setPicked(picked === note.id ? null : note.id)}
                    style={place(note.area)}
                    className={`absolute rounded-sm border-2 ${FOCUS} ${
                      picked === note.id ? 'border-brand bg-brand/20' : 'border-fg/60'
                    }`}
                  >
                    <span className="absolute start-0 top-0 grid size-6 place-items-center rounded-ee-sm bg-fg text-xs font-bold text-canvas tabular-nums">
                      {t.n(index + 1)}
                    </span>
                  </button>
                ),
            )}
            {area !== null && (
              <span
                aria-hidden="true"
                style={place(area)}
                className="absolute rounded-sm border-2 border-dashed border-brand bg-brand/20"
              />
            )}
            {marking && (
              <div
                data-testid="mark-layer"
                className="absolute inset-0 cursor-crosshair touch-none"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  from.current = at(event);
                  setArea(null);
                }}
                onPointerMove={(event) => {
                  if (from.current !== null) setArea(areaBetween(from.current, at(event)));
                }}
                onPointerUp={() => {
                  from.current = null;
                }}
              />
            )}
          </div>
        </div>
        <p className="text-sm break-words text-fg" data-testid="picture-caption">
          <span className="text-muted">
            {t.when(picture.seen_on, false)}
            {t.comma}
            {t(DEVICE_WORDS[picture.device])}
            {t.comma}
          </span>
          <bdi>{picture.note}</bdi>
        </p>
      </div>

      <section aria-labelledby="remarks" className="flex min-w-0 flex-col gap-4">
        <h2 id="remarks" className="text-base font-bold text-fg">
          {t('یادداشت‌ها', 'Remarks')}
        </h2>
        {picture.notes.length === 0 ? (
          <p className="text-sm text-muted">
            {t(
              'هنوز چیزی درباره‌ی این عکس نوشته نشده. چه چیزی خوب است؟ چه چیزی به کار ما می‌آید؟',
              'Nothing is written about this picture yet. What works? What could we use?',
            )}
          </p>
        ) : (
          <ol className="flex flex-col gap-3">
            {picture.notes.map((note, index) => (
              <li
                key={note.id}
                className={`flex flex-col gap-2 rounded-control border p-3 ${
                  picked === note.id ? 'border-brand' : 'border-default'
                }`}
              >
                <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                  <span className="grid size-5 place-items-center rounded-full bg-fg text-canvas tabular-nums">
                    {t.n(index + 1)}
                  </span>
                  <span className="font-bold text-fg">
                    <span aria-hidden="true">{NOTE_WORDS[note.kind].mark}</span>{' '}
                    {t(NOTE_WORDS[note.kind])}
                  </span>
                  <bdi>{note.written_by}</bdi>
                  <span>{t.when(note.written_at, false)}</span>
                </p>
                <p className="text-sm break-words text-fg" dir="auto">
                  {note.body}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {note.area !== null && (
                    <button
                      type="button"
                      aria-pressed={picked === note.id}
                      onClick={() => setPicked(picked === note.id ? null : note.id)}
                      className={`min-h-8 text-sm text-accent underline underline-offset-4 ${FOCUS}`}
                    >
                      {t('جایش روی عکس', 'Its place on the picture')}
                    </button>
                  )}
                  {note.request_id !== null ? (
                    <a
                      href={`${base}/requests`}
                      className={`text-sm text-accent underline underline-offset-4 ${FOCUS}`}
                    >
                      {t('درخواست شده است', 'It is a request')}
                    </a>
                  ) : (
                    note.kind === 'idea' && (
                      <RequestFromNote noteId={note.id} body={note.body} seen={seen} />
                    )
                  )}
                  <ActButton
                    act={() => removeCompetitorNote(note.id)}
                    sure={t('پاک شود؟', 'Delete it?')}
                    className={`min-h-8 text-sm text-muted underline underline-offset-4 ${FOCUS}`}
                  >
                    {t('پاک کردن', 'Delete')}
                  </ActButton>
                </div>
              </li>
            ))}
          </ol>
        )}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          className="flex flex-col gap-3 border-t border-default pt-4"
        >
          <fieldset>
            <legend className="mb-1 text-xs text-muted">{t('یادداشت تازه', 'A new remark')}</legend>
            <div className="flex flex-wrap gap-x-4">
              {COMPETITOR_NOTE_KINDS.map((one) => (
                <label
                  key={one}
                  className="inline-flex min-h-9 items-center gap-1.5 text-sm text-fg"
                >
                  <input
                    type="radio"
                    name="note-kind"
                    checked={kind === one}
                    onChange={() => setKind(one)}
                  />
                  {t(NOTE_WORDS[one])}
                </label>
              ))}
            </div>
          </fieldset>
          <textarea
            value={body}
            onChange={(event) => setBody(event.currentTarget.value)}
            maxLength={COMPETITOR_NOTE_MAX}
            rows={3}
            dir="auto"
            aria-label={t('متن یادداشت', 'The remark')}
            className="w-full rounded-control border border-strong bg-canvas px-3 py-2 text-sm text-fg focus:outline-2 focus:outline-focus"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={marking}
              onClick={() => {
                setMarking(!marking);
                if (marking) setArea(null);
              }}
              className={`${SECOND} ${marking ? 'border-fg font-bold' : ''}`}
            >
              {marking
                ? area === null
                  ? t('روی عکس بکشید…', 'Draw on the picture…')
                  : t('بدون جا روی عکس', 'Without a place')
                : t('نشان دادن روی عکس', 'Show it on the picture')}
            </button>
            <button
              type="submit"
              disabled={pending || body.trim() === ''}
              className={`min-h-touch rounded-control bg-brand px-4 text-sm font-bold text-on-brand disabled:opacity-60 ${FOCUS}`}
            >
              {pending ? '…' : t('ثبت یادداشت', 'Record it')}
            </button>
          </div>
          <p role="status" className="text-sm">
            {state.error !== null && <span className="text-danger">{state.error}</span>}
            {state.done !== null && <span className="text-success">{state.done}</span>}
          </p>
        </form>
      </section>
    </div>
  );
}
