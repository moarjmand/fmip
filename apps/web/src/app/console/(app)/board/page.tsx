import { Fragment } from 'react';
import type { Metadata } from 'next';
import {
  CONSOLE_BOARD_COLUMNS,
  type ConsoleBoardCard,
  type ConsoleBoardColumn,
} from '@fmip/contracts';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { addCard, archiveCard, editCard, moveCard } from '@/lib/console-actions';
import { consoleBoard } from '@/lib/console-api';
import {
  COLUMN_HINTS,
  COLUMN_WORDS,
  NEXT_STEP,
  OPEN_COLUMNS,
  byUrgency,
  isLate,
  labelWords,
  matches,
  priorityOf,
  priorityWords,
  quietDays,
  topicsOf,
} from '../../board-words';
import { ConsoleForm } from '../../console-form';
import { Badge, Card, PageTitle, inputClass } from '../../ui';
import { useT } from '#console-t';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';
import { Own } from '../../own';
import { written } from '../../markdown';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('تابلوی پروژه', 'Project board') };
}

/** The done list shows its newest; `?done=all` shows more, and a search reaches every card. */
const DONE_SHOWN = 10;
const DONE_MOST = 200;
/** Who a card can be with, beside any name the board already carries. */
const PEOPLE = ['مصطفی', 'محمد', 'Claude'];

type Search = { q?: string; label?: string; who?: string; done?: string };

function ColumnSelect({ value, className }: { value: ConsoleBoardColumn; className: string }) {
  const t = useT();
  return (
    <select
      name="column"
      defaultValue={value}
      aria-label={t('ستون', 'Column')}
      className={className}
    >
      {CONSOLE_BOARD_COLUMNS.map((c) => (
        <option key={c} value={c}>
          {t(COLUMN_WORDS[c])}
        </option>
      ))}
    </select>
  );
}

function Fields({ card, people }: { card?: ConsoleBoardCard; people: string[] }) {
  const t = useT();
  const label = 'flex flex-col gap-1 text-xs text-muted';
  return (
    <>
      <label className={label}>
        {t('عنوان', 'Title')}
        <input
          name="title"
          required
          maxLength={200}
          defaultValue={card?.title}
          className={inputClass}
        />
      </label>
      <label className={label}>
        {t('شرح', 'Description')}
        <textarea
          name="body"
          rows={card === undefined ? 3 : 5}
          defaultValue={card?.body}
          className={`${inputClass} py-2`}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t(
            <>
              ستون
              <ColumnSelect value={card?.column ?? 'next'} className={inputClass} />
            </>,
            <>
              Column <ColumnSelect value={card?.column ?? 'next'} className={inputClass} />
            </>,
          )}
        </label>
        <label className={label}>
          {t('با چه کسی', 'Who it is with')}
          <select name="assignee" defaultValue={card?.assignee ?? ''} className={inputClass}>
            <option value="">{t('هیچ‌کس', 'No one')}</option>
            {people.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          {t('سررسید (میلادی)', 'Due date (Gregorian)')}
          <input
            type="date"
            name="due_on"
            defaultValue={card?.due_on ?? ''}
            className={inputClass}
          />
        </label>
        <label className={label}>
          {t('برچسب‌ها، با ویرگول', 'Labels, separated by commas')}
          <input
            name="labels"
            defaultValue={card?.labels.map((label) => labelWords(label, t)).join(t.comma)}
            className={inputClass}
          />
        </label>
      </div>
    </>
  );
}

function BoardCard({
  card,
  people,
  now,
  today,
}: {
  card: ConsoleBoardCard;
  people: string[];
  now: number;
  today: string;
}) {
  const t = useT();
  const late = isLate(card, today);
  const quiet = quietDays(card, now);
  const priority = priorityOf(card.labels);
  const step = card.column === 'done' ? null : NEXT_STEP[card.column];
  return (
    <li
      className={`rounded-tile border bg-surface p-3 ${late ? 'border-danger' : 'border-default'}`}
    >
      <p className="text-sm font-bold text-fg" {...written(card.title)}>
        {card.title}
      </p>
      {card.body !== '' && (
        <p className="mt-1 line-clamp-2 text-xs text-muted" {...written(card.body)}>
          {card.body}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {priority === 'high' && (
          <Badge tone="border-accent text-accent">{priorityWords(priority, t)}</Badge>
        )}
        {topicsOf(card.labels).map((label) => (
          <Badge key={label}>
            <Own>{labelWords(label, t)}</Own>
          </Badge>
        ))}
        {card.assignee !== null && (
          <Badge tone="border-strong text-fg">
            <Own>{card.assignee}</Own>
          </Badge>
        )}
      </div>
      {(card.due_on !== null || quiet !== null) && (
        <p className={`mt-2 text-xs ${late ? 'text-danger' : 'text-muted'}`}>
          {card.due_on !== null &&
            `${late ? t('از سررسید گذشته', 'Overdue') : t('سررسید', 'Due')}: ${t.when(card.due_on, false)}`}
          {card.due_on !== null && quiet !== null && ' · '}
          {quiet !== null && t(`${t.n(quiet)} روز بی‌تغییر`, `${plural(quiet, 'day')} unchanged`)}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-start gap-2">
        {step !== null && (
          <form action={moveCard}>
            <input type="hidden" name="id" value={card.id} />
            <input type="hidden" name="column" value={step.column} />
            <button
              type="submit"
              aria-label={`${t(step.words)}: ${card.title}`}
              className="min-h-9 rounded-control border border-strong px-3 text-xs text-fg"
            >
              {t(step.words)}
            </button>
          </form>
        )}
        <details className="min-w-0 flex-1 open:basis-full">
          <summary className="flex min-h-9 w-fit cursor-pointer items-center rounded-control px-2 text-xs text-muted">
            {t('باز کردن و ویرایش', 'Open and edit')}
          </summary>
          <div className="mt-2 flex flex-col gap-3 border-t border-default pt-3">
            <ConsoleForm action={editCard} submit={t('ذخیره', 'Save')}>
              <input type="hidden" name="id" value={card.id} />
              {/* Drawn afresh for each version of the card, so what is sent is what was read. */}
              <Fragment key={card.updated_at}>
                <input type="hidden" name="updated_at" value={card.updated_at} />
                <Fields card={card} people={people} />
              </Fragment>
            </ConsoleForm>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-caption">
              <span>
                {card.updated_by !== null && (
                  <>
                    <span dir="ltr">{card.updated_by}</span> ·{' '}
                  </>
                )}
                {t.when(card.updated_at)}
              </span>
              <form action={archiveCard}>
                <input type="hidden" name="id" value={card.id} />
                <button type="submit" className="min-h-9 rounded-control px-2 text-danger">
                  {t('بایگانی', 'Archive')}
                </button>
              </form>
            </div>
          </div>
        </details>
      </div>
    </li>
  );
}

/**
 * The project board (T-1698, T-1700, D-340; its shape, T-2277): what is in
 * hand first, four open columns that fit the screen, and what is done as a
 * list below them. A card says when it is late and when nobody has touched
 * it for a month, so an old line is seen before it misleads.
 */
export default async function ConsoleBoardPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const t = await consoleT();
  const [result, asked] = await Promise.all([consoleBoard(), searchParams]);
  if (!result.ok) {
    return (
      <>
        <PageTitle>{t('تابلوی پروژه', 'Project board')}</PageTitle>
        <Card title={t('تابلو خوانده نشد', 'The board could not be read')}>
          <p className="text-sm text-muted">
            {t(
              'سرویس سایت پاسخ نداد. کمی بعد دوباره باز کنید.',
              'The site service did not answer. Open it again shortly.',
            )}
          </p>
        </Card>
      </>
    );
  }
  const all = result.data.cards;
  const now = new Date().getTime();
  // The day in Tehran, the console's clock (`when`).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now);
  const filter = {
    q: (asked.q ?? '').trim().slice(0, 100),
    label: asked.label ?? '',
    who: asked.who ?? '',
  };
  const filtered = filter.q !== '' || filter.label !== '' || filter.who !== '';
  const cards = all.filter((card) => matches(card, filter, t));
  const open = all.filter((card) => card.column !== 'done');
  const names = new Set(all.flatMap((card) => (card.assignee === null ? [] : [card.assignee])));
  const people = [...new Set([...PEOPLE, ...names])];
  const labels = [...new Set(open.flatMap((card) => card.labels))].sort((x, y) =>
    labelWords(x, t).localeCompare(labelWords(y, t), t.lang),
  );
  const done = cards
    .filter((card) => card.column === 'done')
    .sort((x, y) => y.updated_at.localeCompare(x.updated_at));
  const doneShown = done.slice(0, asked.done === 'all' ? DONE_MOST : DONE_SHOWN);
  const late = open.filter((card) => isLate(card, today)).length;
  const quiet = open.filter((card) => quietDays(card, now) !== null).length;

  return (
    <>
      <PageTitle
        note={[
          t(`${t.n(open.length)} کار باز`, `${plural(open.length, 'open task')}`),
          late > 0
            ? t(`${t.n(late)} کار از سررسید گذشته`, `${plural(late, 'overdue task')}`)
            : null,
          quiet > 0
            ? t(
                `${t.n(quiet)} کار بیش از یک ماه بی‌تغییر`,
                `${plural(quiet, 'task')} unchanged for over a month`,
              )
            : null,
          t(
            `${t.n(all.length - open.length)} کار انجام‌شده`,
            `${plural(all.length - open.length, 'done task')}`,
          ),
        ]
          .filter((part) => part !== null)
          .join(' · ')}
      >
        {t('تابلوی پروژه', 'Project board')}
      </PageTitle>

      <form
        role="search"
        className="grid grid-cols-2 gap-2 md:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
      >
        <input
          type="search"
          name="q"
          defaultValue={filter.q}
          aria-label={t('جست‌وجو در کارت‌ها', 'Search cards')}
          placeholder={t('جست‌وجو در کارت‌ها', 'Search cards')}
          className={`${inputClass} max-md:col-span-2`}
        />
        <select
          name="label"
          defaultValue={filter.label}
          aria-label={t('برچسب', 'Label')}
          className={inputClass}
        >
          <option value="">{t('همه‌ی برچسب‌ها', 'All labels')}</option>
          {labels.map((label) => (
            <option key={label} value={label} dir={t.own(labelWords(label, t))}>
              {labelWords(label, t)}
            </option>
          ))}
        </select>
        <select
          name="who"
          defaultValue={filter.who}
          aria-label={t('با چه کسی', 'Who it is with')}
          className={inputClass}
        >
          <option value="">{t('با هر کسی', 'Anyone')}</option>
          {people.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="min-h-touch rounded-control border border-strong px-4 text-sm text-fg max-md:col-span-2"
        >
          {t('نشان بده', 'Show')}
        </button>
      </form>
      {filtered && (
        <p className="text-sm text-muted">
          {cards.length === 0
            ? t('هیچ کارتی با این جست‌وجو پیدا نشد.', 'No card matches this search.')
            : t(
                `${t.n(cards.length)} کارت پیدا شد.`,
                `${plural(cards.length, 'card')} found.`,
              )}{' '}
          <Link href="/board" className="text-accent underline underline-offset-4">
            {t('نمایش همه', 'Show all')}
          </Link>
        </p>
      )}

      <details className="rounded-card border border-default bg-surface px-4">
        <summary className="flex min-h-touch cursor-pointer items-center text-sm font-bold text-accent">
          {t('افزودن کارت', 'Add card')}
        </summary>
        <div className="max-w-measure pb-4">
          <ConsoleForm action={addCard} submit={t('اضافه کن', 'Add')}>
            <Fields people={people} />
          </ConsoleForm>
        </div>
      </details>

      <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="board">
        {OPEN_COLUMNS.map((column) => {
          const mine = cards.filter((card) => card.column === column).sort(byUrgency(today));
          if (filtered && mine.length === 0) return null;
          return (
            <section
              key={column}
              aria-labelledby={`column-${column}`}
              className="min-w-0 rounded-card bg-surface-raised p-3"
            >
              <h2 id={`column-${column}`} className="text-sm font-bold text-fg">
                {t(COLUMN_WORDS[column])} <span className="text-caption">({t.n(mine.length)})</span>
              </h2>
              {mine.length === 0 ? (
                <p className="mt-2 text-xs text-muted">{t(COLUMN_HINTS[column])}</p>
              ) : (
                <ul className="mt-2 flex flex-col gap-2">
                  {mine.map((card) => (
                    <BoardCard key={card.id} card={card} people={people} now={now} today={today} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      {done.length > 0 && (
        <Card title={`${t(COLUMN_WORDS.done)} (${t.n(done.length)})`}>
          <ul className="grid gap-2 md:grid-cols-2">
            {doneShown.map((card) => (
              <BoardCard key={card.id} card={card} people={people} now={now} today={today} />
            ))}
          </ul>
          {done.length > doneShown.length && asked.done !== 'all' && (
            <Link
              href={`/board?${new URLSearchParams({
                ...Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== '')),
                done: 'all',
              }).toString()}`}
              className="mt-3 inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4"
            >
              {done.length > DONE_MOST
                ? t(
                    `${t.n(DONE_MOST)} کارت تازه‌تر را نشان بده`,
                    `Show the ${t.n(DONE_MOST)} most recent cards`,
                  )
                : t(
                    `همه‌ی ${t.n(done.length)} کارت را نشان بده`,
                    `Show all ${plural(done.length, 'card')}`,
                  )}
            </Link>
          )}
        </Card>
      )}
    </>
  );
}
