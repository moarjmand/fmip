'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { ApiError, CompetitorDevice, CompetitorMade } from '@fmip/contracts';
import {
  COMPETITOR_DEVICES,
  COMPETITOR_PICTURE_MAX_BYTES,
  COMPETITOR_PICTURE_NOTE_MAX,
  COMPETITOR_PICTURE_NOTE_MIN,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { DEVICE_WORDS, FOCUS, likelyDevice, pageHref, refusalWords } from './competitor-words';
import { fileProblem, sniffKind } from './request-images';
import { UPLOAD_HEADER } from './request-images/picture-route';
import { apiErrorWords } from './words';

/**
 * Adding a picture of a competitor's page (T-2376, D-620): a person takes it
 * in their own browser and brings it here by pasting (Ctrl+V anywhere on the
 * page), by dropping it, or from its file; on a phone, from its gallery. The
 * width is guessed from the picture's shape and the day is today; what is
 * compared is the person's to say. Nothing here opens the competitor's site
 * but the plain link beside it.
 */

const FIELD =
  'min-h-touch w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg focus:outline-2 focus:outline-focus';
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';

interface Chosen {
  file: File;
  preview: string;
  size: { width: number; height: number } | null;
}

/** A picture's own size, read by the browser; null when it cannot draw it. */
const sizeOf = (url: string): Promise<{ width: number; height: number } | null> =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(null);
    image.src = url;
  });

const firstPicture = (data: DataTransfer | null): File | null =>
  Array.from(data?.files ?? []).find((file) => file.type.startsWith('image/')) ?? null;

/** Text pasted into a field stays text: a spreadsheet puts a picture of it beside it. */
const isText = (event: ClipboardEvent): boolean =>
  (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) &&
  (event.clipboardData?.getData('text/plain') ?? '') !== '';

/** Whether a remark on the picture above is half written: opening another picture would lose it. */
const remarkBegun = (): boolean =>
  Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea[data-remark]')).some(
    (field) => field.value.trim() !== '',
  );

export function AddPicture({
  base,
  pageId,
  url,
  today,
  keepDays,
  account,
  showing,
  onBusy,
}: {
  base: string;
  pageId: string;
  url: string;
  /** Tehran's day, from the server. */
  today: string;
  keepDays: number;
  /** A page of posts, not of a site: what one compares there is another thing. */
  account: boolean;
  /** The picture open above the form, if any. */
  showing: string | null;
  /**
   * Given where the form stands on a list and not on the page itself: told
   * while a picture is on its way, and the page opens as one that was gone to.
   */
  onBusy?: (busy: boolean) => void;
}) {
  const t = useT();
  // Ready sentences for what is compared.
  const suggestions = account
    ? [t('فرم پست‌ها', 'The shape of the posts')]
    : [
        t('چیدمان بالای صفحه', 'The top of the page'),
        t('نمایش نتیجه‌ها', 'How results are shown'),
        t('منو و راه‌ها', 'The menu and the ways in'),
      ];
  const router = useRouter();
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [device, setDevice] = useState<CompetitorDevice>('phone');
  const [seenOn, setSeenOn] = useState(today);
  const [note, setNote] = useState('');
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [said, setSaid] = useState<{ bad: boolean; words: string } | null>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const busy = progress !== null;
  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  const forget = (): void =>
    setChosen((old) => {
      if (old !== null) URL.revokeObjectURL(old.preview);
      return null;
    });

  // The page may be left while a picture is on its way: the picture is still
  // stored, and its end moves nobody and says nothing.
  const here = useRef(true);
  const preview = useRef<string | null>(null);
  useEffect(() => {
    preview.current = chosen?.preview ?? null;
  }, [chosen]);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      if (preview.current !== null) URL.revokeObjectURL(preview.current);
    };
  }, []);

  async function take(file: File): Promise<void> {
    if (progress !== null) {
      setSaid({
        bad: true,
        words: t(
          'عکس قبلی هنوز بارگذاری می‌شود؛ بعد از آن، این یکی را انتخاب کنید.',
          'The last picture is still going up; choose this one after it.',
        ),
      });
      return;
    }
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const name = file.name === '' ? t('تصویر', 'Picture') : file.name;
    const problem = fileProblem(name, file.size, sniffKind(head), t);
    if (problem !== null || file.size > COMPETITOR_PICTURE_MAX_BYTES) {
      setSaid({ bad: true, words: problem ?? '' });
      return;
    }
    const url = URL.createObjectURL(file);
    const size = await sizeOf(url);
    setChosen((old) => {
      if (old !== null) URL.revokeObjectURL(old.preview);
      return { file, preview: url, size };
    });
    if (size !== null) setDevice(likelyDevice(size.width, size.height));
    setSaid(null);
    noteField.current?.focus();
  }

  // The newest `take`, so the window's own listener is added once.
  const latest = useRef(take);
  useEffect(() => {
    latest.current = take;
  });
  useEffect(() => {
    const paste = (event: ClipboardEvent): void => {
      const file = firstPicture(event.clipboardData);
      if (file === null || isText(event)) return;
      event.preventDefault();
      void latest.current(file);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, []);

  function send(event: FormEvent): void {
    event.preventDefault();
    if (chosen === null || progress !== null) return;
    const failed = t('عکس بارگذاری نشد.', 'The picture was not uploaded.');
    const query = new URLSearchParams({ device, seen_on: seenOn, note: note.trim() });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/competitor-pages/${pageId}/pictures?${query.toString()}`);
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.setRequestHeader(UPLOAD_HEADER, '1');
    xhr.upload.onprogress = (sent) => {
      if (sent.lengthComputable) setProgress(sent.loaded / sent.total);
    };
    xhr.onload = () => {
      if (!here.current) return;
      setProgress(null);
      let answer: (Partial<ApiError> & Partial<CompetitorMade>) | null = null;
      try {
        answer = JSON.parse(xhr.responseText) as Partial<ApiError> & Partial<CompetitorMade>;
      } catch {
        answer = null;
      }
      if (xhr.status !== 201) {
        const message = Object.values(answer?.fields ?? {})[0] ?? answer?.message;
        setSaid({ bad: true, words: refusalWords(message, apiErrorWords(message, failed, t), t) });
        return;
      }
      forget();
      setNote('');
      setSaid({ bad: false, words: t('عکس اضافه شد.', 'Picture added.') });
      // The new picture opens, unless a remark on the one that is open is being written.
      const next = showing !== null && remarkBegun() ? showing : answer?.id;
      const href = `${base}${pageHref(pageId, next)}`;
      if (onBusy === undefined) router.replace(href, { scroll: false });
      else router.push(href);
      router.refresh();
    };
    xhr.onerror = () => {
      setProgress(null);
      setSaid({
        bad: true,
        words: t(
          'اتصال قطع شد؛ عکس بارگذاری نشد.',
          'The connection dropped; the picture was not uploaded.',
        ),
      });
    };
    setProgress(0);
    setSaid(null);
    xhr.send(chosen.file);
  }

  const ready = chosen !== null && note.trim().length >= COMPETITOR_PICTURE_NOTE_MIN;
  return (
    <form
      onSubmit={send}
      data-testid="add-picture"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const file = firstPicture(event.dataTransfer);
        if (file !== null) void take(file);
      }}
      className="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-start"
    >
      <p className="max-w-measure text-sm text-muted md:basis-full">
        {t(
          'عکس را خودتان از صفحه‌ی عمومی بگیرید و پیش از افزودن، نام، چهره یا پیام کاربران را از آن ببرید.',
          'Take it yourself from a public page, and before you add it cut out members’ names, faces or messages.',
        )}
      </p>
      <div
        className={`flex shrink-0 flex-col items-center justify-center gap-3 rounded-tile border-2 border-dashed p-4 text-center md:w-72 ${
          dragging ? 'border-brand bg-surface-raised' : 'border-default bg-canvas'
        }`}
      >
        {chosen === null ? (
          <p className="text-sm text-fg max-md:hidden">
            {t(
              <>
                عکس صفحه را بچسبانید (
                <kbd dir="ltr" className="rounded-sm border border-default px-1 text-xs">
                  Ctrl+V
                </kbd>
                )، اینجا رها کنید، یا انتخاب کنید.
              </>,
              <>
                Paste the picture (
                <kbd className="rounded-sm border border-default px-1 text-xs">Ctrl+V</kbd>
                ), drop it here, or choose it.
              </>,
            )}
          </p>
        ) : (
          <>
            {/* A page's picture can be ten screens long: it is read at its width, by scrolling. */}
            <div
              role="region"
              tabIndex={0}
              aria-label={t('پیش‌نمایش عکس', 'The picture, before it is added')}
              className={`max-h-72 w-full overflow-y-auto overscroll-contain rounded-control border border-default ${FOCUS}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview (blob:), not a page image */}
              <img
                src={chosen.preview}
                alt={t('عکسی که انتخاب کردید', 'The picture you chose')}
                className="mx-auto block h-auto max-w-full"
              />
            </div>
            {chosen.size !== null && (
              <p dir="ltr" className="text-xs text-caption tabular-nums">
                {chosen.size.width} × {chosen.size.height}
              </p>
            )}
          </>
        )}
        <label
          className={`inline-flex min-h-touch cursor-pointer items-center rounded-control border border-strong bg-surface px-3 text-sm text-fg hover:bg-surface-raised has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus`}
        >
          {chosen === null ? t('انتخاب عکس', 'Choose a picture') : t('عکس دیگر', 'Another one')}
          <input
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file !== undefined) void take(file);
            }}
          />
        </label>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <fieldset>
            <legend className="mb-1 text-xs text-muted">{t('روی چه دستگاهی', 'Seen on')}</legend>
            <div className="flex gap-4">
              {COMPETITOR_DEVICES.map((one) => (
                <label
                  key={one}
                  className="inline-flex min-h-touch items-center gap-2 text-sm text-fg"
                >
                  <input
                    type="radio"
                    name="device"
                    value={one}
                    checked={device === one}
                    onChange={() => setDevice(one)}
                  />
                  {t(DEVICE_WORDS[one])}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-muted">
              {t('روزی که دیدید', 'The day you saw it')}
            </span>
            <span className="flex items-center gap-2">
              <input
                type="date"
                value={seenOn}
                max={today}
                required
                dir="ltr"
                onChange={(event) => setSeenOn(event.currentTarget.value)}
                className={`${FIELD} w-auto`}
              />
              <span className="text-xs whitespace-nowrap text-muted">
                {seenOn === today && `${t('امروز', 'Today')}${t.comma}`}
                {seenOn !== '' && t.when(seenOn, false)}
              </span>
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs text-muted" htmlFor="picture-note">
            {t('چه چیزی را مقایسه می‌کنید؟', 'What are you comparing?')}
          </label>
          <textarea
            id="picture-note"
            ref={noteField}
            value={note}
            onChange={(event) => setNote(event.currentTarget.value)}
            maxLength={COMPETITOR_PICTURE_NOTE_MAX}
            rows={2}
            dir="auto"
            className={`${FIELD} py-2`}
          />
          <div className="flex flex-wrap gap-2">
            {suggestions.map((words) => (
              <button
                key={words}
                type="button"
                onClick={() => setNote(words)}
                className={`min-h-8 rounded-pill border border-default px-3 text-xs text-muted hover:border-strong ${FOCUS}`}
              >
                {words}
              </button>
            ))}
          </div>
        </div>

        {progress !== null && (
          <div
            role="progressbar"
            aria-label={t('بارگذاری', 'Uploading')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            className="h-1.5 overflow-hidden rounded-pill bg-surface-raised"
          >
            <div
              className="h-full bg-brand"
              style={{ inlineSize: `${Math.round(progress * 100)}%` }}
            />
          </div>
        )}
        {progress !== null && (
          <p className="text-xs text-muted">
            {t('بارگذاری', 'Uploading')} {t.percent(Math.round(progress * 100))}.{' '}
            {t(
              'تا پایان بارگذاری همین‌جا بمانید: اگر بروید و بارگذاری نشود، خبری نمی‌گیرید.',
              'Stay until it is up: if you leave and it fails, nothing tells you.',
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={!ready || progress !== null}
            className={`min-h-touch rounded-control bg-brand px-4 text-sm font-bold text-on-brand disabled:opacity-60 ${FOCUS}`}
          >
            {t('افزودن عکس', 'Add the picture')}
          </button>
          <a
            href={url}
            target="_blank"
            rel="noreferrer noopener"
            className={`inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4 ${FOCUS}`}
          >
            {t('باز کردن صفحه', 'Open the page')} <span aria-hidden="true">↗</span>
          </a>
          <p
            role="status"
            className={`text-sm ${said === null ? 'text-muted' : said.bad ? 'text-danger' : 'text-success'}`}
          >
            {said !== null
              ? said.words
              : progress !== null
                ? null
                : chosen === null
                  ? t('اول عکس را انتخاب کنید.', 'Choose the picture first.')
                  : !ready &&
                    t('بنویسید چه چیزی را مقایسه می‌کنید.', 'Write what you are comparing.')}
          </p>
        </div>
        <p className="text-xs text-caption">
          {t(
            `عکس فقط در کنسول دیده می‌شود و پس از ${t.n(keepDays)} روز پاک می‌شود؛ یادداشت و لینک می‌ماند.`,
            `It is seen on the console only and deleted after ${keepDays} days; the note and the link stay.`,
          )}
        </p>
      </div>
    </form>
  );
}
