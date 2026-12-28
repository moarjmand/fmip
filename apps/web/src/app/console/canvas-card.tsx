'use client';

import {
  type KeyboardEvent,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from 'react';
import type {
  ConsoleCanvasBlock,
  ConsoleCanvasCard,
  ConsoleCanvasKey,
  ConsoleCanvasTag,
} from '@fmip/contracts';
import {
  CONSOLE_CANVAS_BLOCKS,
  CONSOLE_CANVAS_NOTE_MAX,
  CONSOLE_CANVAS_SOURCE_MAX,
  CONSOLE_CANVAS_TAGS,
  CONSOLE_CANVAS_TEXT_MAX,
} from '@fmip/contracts/console';
import {
  type CanvasCardFields,
  type CanvasResult,
  createCanvasCard,
  moveCanvasCard,
  removeCanvasCard,
  restoreCanvasCard,
  updateCanvasCard,
} from '@/lib/console-actions';
import {
  type CanvasLang,
  CANVAS_WORDS,
  TAG_TONE,
  TAG_WORDS,
  at,
  blockName,
  canvasJson,
  cardText,
} from './canvas-words';
import { useWordedNow } from './lang-context';

/**
 * The business model canvas's one client part (T-1856, D-441): a card with
 * its controls (edit in place in both languages with its tag and block, up,
 * down, remove with an undo), the add button of a block, a removed card's
 * restore, the JSON download and the print button, the toast that
 * carries an undo past the card's own removal, and the arrow keys of the two
 * canvases' tabs (T-1872). Every write is a server action naming the
 * page's canvas; the page redraws from the server after it.
 *
 * Compact (T-1872): on a wide screen with only a mouse or trackpad the
 * controls are 28 to 36 px (WCAG 2.2's 24 px minimum target); on a phone, a
 * tablet or any screen with a touch pointer (`any-pointer-coarse`, so a
 * touch laptop with a trackpad too) they stay the 44 px touch target.
 */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
/** Smaller only on a wide screen with a fine pointer; any touch keeps 44 px. */
const COMPACT_ICON =
  'lg:min-h-7 lg:min-w-7 lg:any-pointer-coarse:min-h-touch lg:any-pointer-coarse:min-w-touch';
const COMPACT = 'lg:min-h-9 lg:any-pointer-coarse:min-h-touch';
const ICON = `inline-flex min-h-touch min-w-touch items-center justify-center rounded-control text-muted hover:bg-surface hover:text-fg disabled:opacity-40 ${COMPACT_ICON} ${FOCUS}`;
const SECONDARY = `inline-flex min-h-touch items-center justify-center gap-1.5 whitespace-nowrap rounded-control border border-strong bg-surface px-3 text-sm text-fg hover:bg-surface-raised disabled:opacity-50 ${COMPACT} ${FOCUS}`;
const PRIMARY = `inline-flex min-h-touch items-center justify-center rounded-control bg-brand px-4 text-sm font-bold text-on-brand disabled:opacity-60 ${COMPACT} ${FOCUS}`;
const FIELD =
  'w-full rounded-control border border-strong bg-canvas px-2.5 py-1.5 text-sm leading-6 text-fg focus:outline-2 focus:outline-focus';

// --- The toast ---------------------------------------------------------------

interface Toast {
  words: string;
  action?: { label: string; run: () => void };
}

const ToastContext = createContext<(toast: Toast | null) => void>(() => undefined);
/** The canvas the page shows (T-1872); every control writes to it. */
const CanvasKeyContext = createContext<ConsoleCanvasKey>('claude');

/** The canvas the controls under `CanvasToasts` write to. */
export const useCanvasKey = (): ConsoleCanvasKey => useContext(CanvasKeyContext);

/**
 * The canvas's server actions bound to one canvas (T-1872): every control
 * writes through these, so a write always names the page's canvas.
 */
export function canvasActions(canvas: ConsoleCanvasKey) {
  return {
    create: (fields: CanvasCardFields) => createCanvasCard(canvas, fields),
    update: (id: string, patch: CanvasCardFields) => updateCanvasCard(canvas, id, patch),
    move: (id: string, direction: 'up' | 'down') => moveCanvasCard(canvas, id, direction),
    remove: (id: string) => removeCanvasCard(canvas, id),
    restore: (id: string) => restoreCanvasCard(canvas, id),
  };
}

/**
 * The canvas's toast: one message at a time, with an action (the undo of a
 * removal), gone after eight seconds. It sits above the board so a removed
 * card, which leaves the page, can still be brought back from it. It also
 * hands the page's canvas to every control under it.
 */
export function CanvasToasts({
  children,
  lang,
  canvas = 'claude',
}: {
  children: ReactNode;
  lang: CanvasLang;
  canvas?: ConsoleCanvasKey;
}) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((next: Toast | null) => {
    if (timer.current !== null) clearTimeout(timer.current);
    setToast(next);
    if (next !== null) timer.current = setTimeout(() => setToast(null), 8000);
  }, []);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <CanvasKeyContext.Provider value={canvas}>
      <ToastContext.Provider value={show}>
        {children}
        <div
          role="status"
          aria-live="polite"
          data-print="hide"
          className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4"
        >
          {toast !== null && (
            <div className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-tile bg-fg px-4 py-2.5 text-sm text-canvas shadow-lg">
              <span>{toast.words}</span>
              {toast.action !== undefined && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action?.run();
                    show(null);
                  }}
                  className={`min-h-touch rounded-control bg-brand px-3 font-bold text-on-brand ${FOCUS}`}
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={() => show(null)}
                aria-label={CANVAS_WORDS[lang].close}
                className={`min-h-touch min-w-touch rounded-control ${FOCUS}`}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>
          )}
        </div>
      </ToastContext.Provider>
    </CanvasKeyContext.Provider>
  );
}

// --- The two canvases' tabs ------------------------------------------------------------

/**
 * What a key does on the tab list (T-1872), for the tab at `at` of `count`:
 * a tab to move the focus to (the arrows in the reading direction, wrapping;
 * in Persian the left arrow is the next tab; Home and End), `'open'` (Space
 * or Enter opens the focused tab, a link), or `null` (not the list's key).
 */
export function tabKey(
  key: string,
  at: number,
  count: number,
  rtl: boolean,
): number | 'open' | null {
  if (at < 0 || count === 0) return null;
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const back = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === forward) return (at + 1) % count;
  if (key === back) return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === ' ' || key === 'Spacebar') return 'open';
  return null;
}

/**
 * The tab list (T-1872): the tabs are server-drawn links; the chosen one is
 * in the tab order, the other is reached by the arrows, and Space or Enter
 * opens it (Enter is the link's own).
 */
export function CanvasTabKeys({ label, children }: { label: string; children: ReactNode }) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const at = tabs.findIndex((tab) => tab === globalThis.document.activeElement);
    const rtl = globalThis.getComputedStyle(event.currentTarget).direction === 'rtl';
    const to = tabKey(event.key, at, tabs.length, rtl);
    if (to === null) return;
    event.preventDefault();
    if (to === 'open') tabs[at]?.click();
    else tabs[to]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="flex gap-1.5" onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

// --- Icons -----------------------------------------------------------------------

const PATHS = {
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  remove: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  plus: 'M12 5v14M5 12h14',
} as const;

function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

// --- A card ------------------------------------------------------------------------

/** The other language's text, marked as such (FA or EN), in its own direction. */
function OtherLanguage({ lang, title }: { lang: CanvasLang; title: string }) {
  return (
    <abbr
      lang="en"
      dir="ltr"
      title={title}
      className="ms-1.5 inline-block rounded-control border border-strong px-1 align-middle text-xs font-bold leading-4 text-muted no-underline"
    >
      {lang === 'fa' ? 'EN' : 'FA'}
    </abbr>
  );
}

/** One card: tag, text, note, source, who changed it last, and its controls. */
export function CanvasCard({
  card,
  lang,
  first,
  last,
}: {
  card: ConsoleCanvasCard;
  lang: CanvasLang;
  first: boolean;
  last: boolean;
}) {
  const w = CANVAS_WORDS[lang];
  const toast = useContext(ToastContext);
  const act = canvasActions(useCanvasKey());
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const worded = useWordedNow(error);
  const [pending, start] = useTransition();
  const shown = cardText(card, lang);
  const run = (work: () => Promise<CanvasResult>, after?: () => void) => {
    setError(null);
    start(async () => {
      const result = await work();
      if (!result.ok) setError(result.error);
      else after?.();
    });
  };

  if (editing)
    return (
      <li className="canvas-card" data-testid="canvas-card-editor">
        <CardEditor
          lang={lang}
          initial={card}
          onCancel={() => setEditing(false)}
          onSave={(patch) => act.update(card.id, patch)}
          onSaved={() => setEditing(false)}
        />
      </li>
    );

  return (
    <li
      className={`canvas-card flex flex-col gap-0.5 rounded-tile border px-2 py-1.5 ${TAG_TONE[card.tag].card}`}
      data-testid="canvas-card"
      data-tag={card.tag}
    >
      {/* The tag and the controls share the card's first line. */}
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <p className="flex items-center gap-1.5 text-xs font-bold text-muted">
          <span
            aria-hidden="true"
            className={`size-2.5 shrink-0 rounded-pill ${TAG_TONE[card.tag].dot}`}
          />
          {TAG_WORDS[card.tag][lang]}
        </p>
        <div
          className="-me-1.5 -my-0.5 flex"
          role="group"
          aria-label={w.cardActions}
          data-print="hide"
        >
          <button
            type="button"
            className={ICON}
            aria-label={w.edit}
            title={w.edit}
            disabled={pending}
            onClick={() => setEditing(true)}
          >
            <Icon name="edit" />
          </button>
          <button
            type="button"
            className={ICON}
            aria-label={w.up}
            title={w.up}
            disabled={pending || first}
            onClick={() => run(() => act.move(card.id, 'up'))}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            className={ICON}
            aria-label={w.down}
            title={w.down}
            disabled={pending || last}
            onClick={() => run(() => act.move(card.id, 'down'))}
          >
            <Icon name="down" />
          </button>
          <button
            type="button"
            className={`${ICON} hover:text-danger`}
            aria-label={w.remove}
            title={w.remove}
            disabled={pending}
            onClick={() =>
              run(
                () => act.remove(card.id),
                () =>
                  toast({
                    words: w.removed,
                    action: {
                      label: w.undo,
                      // The undo says how it went: a refused restore leaves the card in the bin.
                      run: () =>
                        void act.restore(card.id).then(
                          (result) =>
                            toast({
                              words: result.ok ? w.restored : (result.error ?? w.restoreFailed),
                            }),
                          () => toast({ words: w.restoreFailed }),
                        ),
                    },
                  }),
              )
            }
          >
            <Icon name="remove" />
          </button>
        </div>
      </div>
      <p className="whitespace-pre-line break-words text-[0.8125rem] font-semibold leading-5 text-fg">
        <span lang={shown.textLang} dir={shown.textLang === 'fa' ? 'rtl' : 'ltr'}>
          {shown.text}
        </span>
        {shown.textLang !== lang && <OtherLanguage lang={lang} title={w.onlyOther} />}
      </p>
      {shown.note !== '' && (
        <p
          className="whitespace-pre-line break-words text-xs leading-[1.125rem] text-muted"
          lang={shown.noteLang}
          dir={shown.noteLang === 'fa' ? 'rtl' : 'ltr'}
        >
          {shown.note}
        </p>
      )}
      {card.source !== '' && (
        <p
          className="canvas-card-source break-words font-mono text-xs leading-4 text-caption [unicode-bidi:plaintext]"
          dir="ltr"
        >
          {card.source}
        </p>
      )}
      <p
        className="canvas-card-foot min-w-0 truncate text-xs leading-4 text-caption"
        data-testid="canvas-card-who"
      >
        {card.last_change === null ? (
          w.firstFill
        ) : (
          <>
            <span dir="auto">{card.last_change.actor}</span> · {at(card.last_change.at, lang)}
          </>
        )}
      </p>
      <p role="status" aria-live="polite" className="text-xs text-danger empty:hidden">
        {worded && error}
      </p>
    </li>
  );
}

// --- The editor --------------------------------------------------------------------

type Draft = Required<Omit<CanvasCardFields, 'block' | 'tag'>> & {
  block: ConsoleCanvasBlock;
  tag: ConsoleCanvasTag;
};

const FIELDS = ['text_fa', 'text_en', 'note_fa', 'note_en', 'source'] as const;

/**
 * The editor in place: both languages' text and note, the source, the tag
 * and the block. A save sends only what changed; Ctrl+Enter saves and Esc
 * cancels.
 */
export function CardEditor({
  lang,
  initial,
  onCancel,
  onSave,
  onSaved,
}: {
  lang: CanvasLang;
  initial: Draft;
  onCancel: () => void;
  onSave: (fields: CanvasCardFields) => Promise<CanvasResult>;
  onSaved: () => void;
}) {
  const w = CANVAS_WORDS[lang];
  const id = useId();
  const [draft, setDraft] = useState<Draft>({
    block: initial.block,
    tag: initial.tag,
    text_fa: initial.text_fa,
    text_en: initial.text_en,
    note_fa: initial.note_fa,
    note_en: initial.note_en,
    source: initial.source,
  });
  const [error, setError] = useState<string | null>(null);
  const worded = useWordedNow(error);
  const [pending, start] = useTransition();
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => first.current?.focus(), []);

  const set = (key: keyof Draft) => (value: string) =>
    setDraft((d) => ({ ...d, [key]: value }) as Draft);
  const save = () => {
    if (draft.text_fa.trim() === '' && draft.text_en.trim() === '') {
      setError(w.needText);
      return;
    }
    const changed: CanvasCardFields = {};
    if (draft.block !== initial.block) changed.block = draft.block;
    if (draft.tag !== initial.tag) changed.tag = draft.tag;
    for (const key of FIELDS) if (draft[key] !== initial[key]) changed[key] = draft[key];
    if (Object.keys(changed).length === 0) return onCancel();
    setError(null);
    start(async () => {
      const result = await onSave(changed);
      if (result.ok) onSaved();
      else setError(result.error);
    });
  };

  const area = (
    key: (typeof FIELDS)[number],
    label: string,
    dir: 'rtl' | 'ltr',
    max: number,
    rows: number,
  ) => (
    <label className="flex flex-col gap-1 text-xs font-bold text-muted" htmlFor={`${id}-${key}`}>
      {label}
      <textarea
        id={`${id}-${key}`}
        ref={key === (lang === 'fa' ? 'text_fa' : 'text_en') ? first : undefined}
        value={draft[key]}
        onChange={(e) => set(key)(e.target.value)}
        maxLength={max}
        rows={rows}
        dir={dir}
        lang={dir === 'rtl' ? 'fa' : 'en'}
        className={`${FIELD} font-normal ${key.startsWith('text') ? 'font-semibold' : ''}`}
      />
    </label>
  );

  return (
    <form
      className="flex flex-col gap-2.5 rounded-tile border-2 border-focus bg-surface p-3"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          save();
        }
      }}
      data-testid="canvas-editor"
    >
      {lang === 'fa' ? (
        <>
          {area('text_fa', w.fTextFa, 'rtl', CONSOLE_CANVAS_TEXT_MAX, 2)}
          {area('text_en', w.fTextEn, 'ltr', CONSOLE_CANVAS_TEXT_MAX, 2)}
          {area('note_fa', w.fNoteFa, 'rtl', CONSOLE_CANVAS_NOTE_MAX, 2)}
          {area('note_en', w.fNoteEn, 'ltr', CONSOLE_CANVAS_NOTE_MAX, 2)}
        </>
      ) : (
        <>
          {area('text_en', w.fTextEn, 'ltr', CONSOLE_CANVAS_TEXT_MAX, 2)}
          {area('text_fa', w.fTextFa, 'rtl', CONSOLE_CANVAS_TEXT_MAX, 2)}
          {area('note_en', w.fNoteEn, 'ltr', CONSOLE_CANVAS_NOTE_MAX, 2)}
          {area('note_fa', w.fNoteFa, 'rtl', CONSOLE_CANVAS_NOTE_MAX, 2)}
        </>
      )}
      <label className="flex flex-col gap-1 text-xs font-bold text-muted" htmlFor={`${id}-source`}>
        {w.fSource}
        <input
          id={`${id}-source`}
          value={draft.source}
          onChange={(e) => set('source')(e.target.value)}
          maxLength={CONSOLE_CANVAS_SOURCE_MAX}
          dir="ltr"
          className={`${FIELD} font-mono text-xs`}
        />
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-xs font-bold text-muted">{w.fTag}</legend>
        <div className="flex flex-wrap gap-1.5">
          {CONSOLE_CANVAS_TAGS.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-pressed={draft.tag === tag}
              onClick={() => set('tag')(tag)}
              className={`inline-flex min-h-touch items-center gap-1.5 rounded-pill border px-3 text-xs font-bold ${FOCUS} ${
                draft.tag === tag
                  ? 'border-fg bg-surface-raised text-fg'
                  : 'border-default text-muted'
              }`}
            >
              <span aria-hidden="true" className={`size-2.5 rounded-pill ${TAG_TONE[tag].dot}`} />
              {TAG_WORDS[tag][lang]}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-xs font-bold text-muted" htmlFor={`${id}-block`}>
        {w.fBlock}
        <select
          id={`${id}-block`}
          value={draft.block}
          onChange={(e) => set('block')(e.target.value)}
          className={`${FIELD} min-h-touch`}
        >
          {CONSOLE_CANVAS_BLOCKS.map((block) => (
            <option key={block} value={block}>
              {blockName(block, lang)}
            </option>
          ))}
        </select>
      </label>
      <p role="status" aria-live="polite" className="text-xs text-danger empty:hidden">
        {worded && error}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <button type="submit" className={PRIMARY} disabled={pending}>
            {w.save}
          </button>
          <button type="button" className={SECONDARY} onClick={onCancel} disabled={pending}>
            {w.cancel}
          </button>
        </div>
        <span className="text-xs text-caption">{w.keys}</span>
      </div>
    </form>
  );
}

// --- The block's add, the bin's restore, the download and print -------------------

const EMPTY = { text_fa: '', text_en: '', note_fa: '', note_en: '', source: '' };

/** A block's «افزودن کارت»: the editor, empty, with the block chosen; a new card is an assumption. */
export function NewCard({ block, lang }: { block: ConsoleCanvasBlock; lang: CanvasLang }) {
  const [open, setOpen] = useState(false);
  const act = canvasActions(useCanvasKey());
  const w = CANVAS_WORDS[lang];
  if (open)
    return (
      <CardEditor
        lang={lang}
        initial={{ ...EMPTY, block, tag: 'assumption' }}
        onCancel={() => setOpen(false)}
        onSave={(fields) => act.create({ block, tag: 'assumption', ...fields })}
        onSaved={() => setOpen(false)}
      />
    );
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      data-print="hide"
      className={`inline-flex min-h-touch items-center gap-1.5 self-start rounded-control border border-dashed border-strong px-2.5 text-xs font-bold text-muted hover:text-fg lg:min-h-8 lg:any-pointer-coarse:min-h-touch ${FOCUS}`}
    >
      <Icon name="plus" />
      {w.add}
    </button>
  );
}

/** Brings a removed card back to its place. */
export function RestoreButton({ id, lang }: { id: string; lang: CanvasLang }) {
  const w = CANVAS_WORDS[lang];
  const toast = useContext(ToastContext);
  const act = canvasActions(useCanvasKey());
  const [error, setError] = useState<string | null>(null);
  const worded = useWordedNow(error);
  const [pending, start] = useTransition();
  return (
    <span className="flex flex-col items-start gap-1">
      <button
        type="button"
        className={SECONDARY}
        disabled={pending}
        onClick={() => {
          setError(null);
          start(async () => {
            const result = await act.restore(id);
            if (result.ok) toast({ words: w.restored });
            else setError(result.error);
          });
        }}
      >
        {w.restore}
      </button>
      <span role="status" aria-live="polite" className="text-xs text-danger empty:hidden">
        {worded && error}
      </span>
    </span>
  );
}

/** The canvas's live cards as a JSON file, made in the browser from what the page already has. */
export function JsonDownload({ cards, lang }: { cards: ConsoleCanvasCard[]; lang: CanvasLang }) {
  const w = CANVAS_WORDS[lang];
  const canvas = useCanvasKey();
  return (
    <button
      type="button"
      className={SECONDARY}
      title={w.jsonTitle}
      onClick={() => {
        const now = new Date();
        const blob = new Blob([canvasJson(cards, now.toISOString(), canvas)], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        const link = Object.assign(globalThis.document.createElement('a'), {
          href: url,
          // Claude's keeps the name it always had; the teammate's says whose.
          download: `stadiomind-canvas-${canvas === 'claude' ? '' : `${canvas}-`}${now.toISOString().slice(0, 10)}.json`,
        });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      {w.json}
    </button>
  );
}

/** The browser's own print, or save as PDF; `canvas.css` lays the sheet on one A3 page. */
export function PrintButton({ lang }: { lang: CanvasLang }) {
  return (
    <button type="button" className={SECONDARY} onClick={() => globalThis.print()}>
      {CANVAS_WORDS[lang].print}
    </button>
  );
}
