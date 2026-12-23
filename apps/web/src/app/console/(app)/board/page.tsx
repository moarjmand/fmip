import type { Metadata } from 'next';
import { CONSOLE_BOARD_COLUMNS, type ConsoleBoardColumn } from '@fmip/contracts';
import { addCard, archiveCard, moveCard } from '@/lib/console-actions';
import { consoleBoard } from '@/lib/console-api';
import { ConsoleForm } from '../../console-form';
import { Badge, Card, PageTitle, fa, inputClass, when } from '../../ui';

export const metadata: Metadata = { title: 'تابلوی پروژه' };

const COLUMN_WORDS: Record<ConsoleBoardColumn, string> = {
  backlog: 'ایده‌ها',
  next: 'برای انجام',
  doing: 'در دست انجام',
  review: 'منتظر',
  done: 'انجام شد',
};

/** The done column shows its newest cards only; the rest stay in the table. */
const DONE_SHOWN = 30;

/** The project board, moved here from its claude.ai page (T-1698, T-1700, D-340). */
export default async function ConsoleBoardPage() {
  const result = await consoleBoard();
  const cards = result.ok ? result.data.cards : [];

  return (
    <>
      <PageTitle>تابلوی پروژه</PageTitle>
      <div
        className="flex flex-col gap-3 focus-visible:outline-2 focus-visible:outline-focus lg:flex-row lg:overflow-x-auto lg:pb-2"
        data-testid="board"
        role="group"
        aria-label="ستون‌های تابلو؛ برای دیدن همه به پهلو بلغزانید"
        tabIndex={0}
      >
        {CONSOLE_BOARD_COLUMNS.map((column) => {
          const all = cards.filter((card) => card.column === column);
          const mine =
            column === 'done'
              ? [...all]
                  .sort((x, y) => y.updated_at.localeCompare(x.updated_at))
                  .slice(0, DONE_SHOWN)
              : all;
          return (
            // On a phone a column folds under its name and only what is in hand is
            // open (T-2213); from 1024px the five stand side by side, all open.
            <details
              key={column}
              open={column === 'doing' || column === 'review'}
              className="board-column rounded-card bg-surface-raised p-3 lg:w-72 lg:shrink-0"
            >
              <summary className="flex min-h-touch cursor-pointer items-center text-sm font-bold lg:min-h-9">
                <h2>
                  {COLUMN_WORDS[column]} <span className="text-caption">({fa(all.length)})</span>
                </h2>
              </summary>
              <ul className="mt-2 flex flex-col gap-2">
                {mine.map((card) => (
                  <li key={card.id} className="rounded-tile border border-default bg-surface p-3">
                    <p className="text-sm font-bold text-fg" dir="auto">
                      {card.title}
                    </p>
                    {card.body !== '' && (
                      <details>
                        <summary className="inline-flex min-h-6 cursor-pointer items-center text-xs text-muted">
                          شرح
                        </summary>
                        <p className="mt-1 whitespace-pre-wrap text-xs text-muted" dir="auto">
                          {card.body}
                        </p>
                      </details>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1">
                      {card.labels.map((label) => (
                        <Badge key={label}>{label}</Badge>
                      ))}
                      {card.assignee !== null && (
                        <Badge tone="border-accent text-fg">{card.assignee}</Badge>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-caption">
                      <span dir="ltr">{card.updated_by ?? ''}</span> · {when(card.updated_at)}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      <form action={moveCard} className="flex flex-1 gap-1">
                        <input type="hidden" name="id" value={card.id} />
                        <select
                          name="column"
                          defaultValue={card.column}
                          aria-label="ستون"
                          className="min-h-9 flex-1 rounded-control border border-strong bg-canvas px-2 text-xs"
                        >
                          {CONSOLE_BOARD_COLUMNS.map((c) => (
                            <option key={c} value={c}>
                              {COLUMN_WORDS[c]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="submit"
                          className="min-h-9 rounded-control border border-strong px-2 text-xs"
                        >
                          ببر
                        </button>
                      </form>
                      <form action={archiveCard}>
                        <input type="hidden" name="id" value={card.id} />
                        <button
                          type="submit"
                          className="min-h-9 rounded-control px-2 text-xs text-muted hover:text-danger"
                        >
                          بایگانی
                        </button>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
              {all.length > mine.length && (
                <p className="text-xs text-caption">
                  و {fa(all.length - mine.length)} کارت قدیمی‌تر
                </p>
              )}
            </details>
          );
        })}
      </div>

      <Card title="کارت تازه">
        <ConsoleForm action={addCard} submit="اضافه کن" className="grid gap-3 md:grid-cols-2">
          <input
            name="title"
            required
            maxLength={200}
            aria-label="عنوان"
            placeholder="عنوان"
            className={inputClass}
          />
          <select name="column" defaultValue="backlog" aria-label="ستون" className={inputClass}>
            {CONSOLE_BOARD_COLUMNS.map((c) => (
              <option key={c} value={c}>
                {COLUMN_WORDS[c]}
              </option>
            ))}
          </select>
          <textarea
            name="body"
            rows={3}
            aria-label="شرح (اختیاری)"
            placeholder="شرح (اختیاری)"
            className={`${inputClass} py-2 md:col-span-2`}
          />
          <input
            name="labels"
            aria-label="برچسب‌ها، با ویرگول"
            placeholder="برچسب‌ها، با ویرگول"
            className={inputClass}
          />
        </ConsoleForm>
      </Card>
    </>
  );
}
