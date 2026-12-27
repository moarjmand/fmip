import type { Metadata } from 'next';
import type {
  ConsoleChecklistItem,
  ConsoleChecklistList,
  ConsoleChecklistStatus,
} from '@fmip/contracts';
import { CONSOLE_CHECKLIST_LISTS, CONSOLE_CHECKLIST_STATUSES } from '@fmip/contracts/console';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { consoleChecklist } from '@/lib/console-api';
import { ProgressBar, ProgressWords, SectionCard } from '../../checklist';
import {
  AGENTS_WORDS,
  LIST_WORDS,
  NOBODY_WORDS,
  STATUS_TONE,
  STATUS_WORDS,
  progressOf,
  whoKey,
} from '../../checklist-words';
import { Card } from '../../ui';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await consoleT();
  return { title: t('فهرست راه‌اندازی', 'Launch checklist') };
}

type Param = string | string[] | undefined;
type Props = { searchParams: Promise<{ tab?: Param; who?: Param; status?: Param }> };

const one = (value: Param): string | undefined => (Array.isArray(value) ? value[0] : value);

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const CHIP = `inline-flex min-h-touch items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-sm ${FOCUS}`;
const CHIP_ON = 'border-accent bg-surface-raised font-bold text-fg';
const CHIP_OFF = 'border-default bg-surface text-muted hover:text-fg';

/**
 * The pre-launch checklist (T-1840, D-428): three tabs, the family-and-friends
 * launch, the public launch and (T-1994, D-475) the agents' team's own
 * pre-launch review, which the agents write from the server's command line
 * and whose changes show the team as their author; each in its sections; in front of every
 * item its status, who must do it, and its notes and history behind a
 * toggle. Progress per tab and per section; filters by who (`?who=`: a
 * username, `agents`, `none`) and by status (`?status=`), kept in the
 * address with the tab (`?tab=`). Server-rendered; the item's controls are
 * the one client part (`checklist-item.tsx`).
 */
export default async function ConsoleChecklistPage({ searchParams }: Props) {
  const t = await consoleT();
  const params = await searchParams;
  const rawTab = one(params.tab);
  const tab: ConsoleChecklistList = (CONSOLE_CHECKLIST_LISTS as readonly unknown[]).includes(rawTab)
    ? (rawTab as ConsoleChecklistList)
    : 'friends';
  const rawStatus = one(params.status);
  const status = (CONSOLE_CHECKLIST_STATUSES as readonly unknown[]).includes(rawStatus)
    ? (rawStatus as ConsoleChecklistStatus)
    : undefined;
  const rawWho = one(params.who);

  const result = await consoleChecklist();
  if (!result.ok) {
    return (
      <>
        <h1 className="text-xl font-bold">
          {t('فهرست بررسی پیش از راه‌اندازی', 'Pre-launch checklist')}
        </h1>
        <p className="text-sm text-danger" role="alert">
          {t(
            'فهرست خوانده نشد. کمی بعد دوباره امتحان کنید.',
            'The list could not be read. Try again shortly.',
          )}
        </p>
      </>
    );
  }
  const { sections, people } = result.data;
  const whoOptions = [
    ...people.map((p) => ({ key: p.username, label: p.display_name })),
    { key: 'agents', label: t(AGENTS_WORDS) },
    { key: 'none', label: t(NOBODY_WORDS) },
  ];
  const who = whoOptions.some((o) => o.key === rawWho) ? rawWho : undefined;

  const href = (next: { tab?: ConsoleChecklistList; who?: string; status?: string }) => {
    const query = new URLSearchParams();
    const t = next.tab ?? tab;
    if (t !== 'friends') query.set('tab', t);
    if (next.who !== undefined) query.set('who', next.who);
    if (next.status !== undefined) query.set('status', next.status);
    const q = query.toString();
    return `/checklist${q === '' ? '' : `?${q}`}`;
  };

  const listSections = sections.filter((s) => s.list === tab);
  const listItems = listSections.flatMap((s) => s.items);
  const matches = (item: ConsoleChecklistItem) =>
    (status === undefined || item.status === status) &&
    (who === undefined || whoKey(item.assignee, people) === who);
  const filtered = status !== undefined || who !== undefined;
  const shownCount = listItems.filter(matches).length;
  const progress = progressOf(listItems);
  const countOf = (key: string) =>
    listItems.filter((i) => whoKey(i.assignee, people) === key).length;

  const sectionTitle = Object.fromEntries(
    sections.map((s) => [s.id, `${t(LIST_WORDS[s.list].short)} — ${s.title}`]),
  );
  const sectionChoices = sections.map((s) => ({ id: s.id, label: sectionTitle[s.id]! }));

  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-bold">
          {t('فهرست بررسی پیش از راه‌اندازی', 'Pre-launch checklist')}
        </h1>
        <p className="max-w-measure text-sm text-muted">
          {t(
            'هر مورد را با وضعیت و مسئولش در همان ردیف تغییر دهید؛ یادداشت‌ها، تاریخچه‌ی تغییرها و مدیریت مورد (ویرایش متن، انتقال، ترتیب، حذف با دلیل) با دکمه‌ی «یادداشت» باز می‌شود. هر تغییر با نام و زمان در تاریخچه‌ی مورد و کارنامه‌ی کنسول می‌ماند.',
            'Change each item’s status and assignee in its row; notes, change history and item management (edit text, move, reorder, delete with a reason) open with the “Notes” button. Every change stays, with name and time, in the item’s history and the Console log.',
          )}
        </p>
      </div>

      <nav aria-label={t('فهرست‌ها', 'Lists')}>
        <ul className="grid gap-2 md:grid-cols-3">
          {CONSOLE_CHECKLIST_LISTS.map((list) => {
            const p = progressOf(sections.filter((s) => s.list === list).flatMap((s) => s.items));
            const active = list === tab;
            return (
              <li key={list}>
                <Link
                  href={href({ tab: list, who, status })}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-touch flex-col gap-2 rounded-card border p-3 ${FOCUS} ${
                    active
                      ? 'border-brand bg-surface shadow-sm'
                      : 'border-default bg-canvas hover:border-strong'
                  }`}
                  data-testid="checklist-tab"
                >
                  <span
                    className={`text-sm leading-6 ${active ? 'font-bold text-fg' : 'text-muted'}`}
                  >
                    {t(LIST_WORDS[list].title)}
                  </span>
                  <ProgressBar progress={p} size="sm" />
                  <ProgressWords progress={p} />
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {tab === 'readiness' && (
        <p className="max-w-measure text-sm text-muted" data-testid="readiness-intro">
          {t(
            <>
              این فهرست بازبینی خودِ {t(AGENTS_WORDS)} پیش از راه‌اندازی است: بخش‌ها و موردهایش را
              تیم عامل‌ها از خط فرمان سرور می‌نویسد و هر تغییرش با همین نام در تاریخچه‌ی مورد و
              کارنامه‌ی کنسول می‌ماند. وضعیت، مسئول و یادداشت را شما هم مثل دو فهرست دیگر همین‌جا
              تغییر می‌دهید.
            </>,
            <>
              This is the own pre-launch review list of the {t(AGENTS_WORDS)}: the agent team writes
              its sections and items from the server’s command line, and every change to it stays
              under that name in the item’s history and the Console log. You change status, assignee
              and notes here too, as on the other two lists.
            </>,
          )}
        </p>
      )}

      <Card
        title={t(
          `پیشرفت و فیلترها — ${t(LIST_WORDS[tab].short)}`,
          `Progress and filters — ${t(LIST_WORDS[tab].short)}`,
        )}
      >
        <div className="flex flex-col gap-3">
          <ProgressBar progress={progress} />
          <ProgressWords progress={progress} />
          <nav
            aria-label={t('وضعیت', 'Status')}
            className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]"
          >
            <ul className="flex gap-1.5">
              <li>
                <Link
                  href={href({ who })}
                  aria-current={status === undefined ? 'page' : undefined}
                  className={`${CHIP} ${status === undefined ? CHIP_ON : CHIP_OFF}`}
                >
                  {t(
                    <>
                      همه‌ی وضعیت‌ها
                      <span className="text-xs">{t.n(listItems.length)}</span>
                    </>,
                    <>
                      All statuses <span className="text-xs">{t.n(listItems.length)}</span>
                    </>,
                  )}
                </Link>
              </li>
              {CONSOLE_CHECKLIST_STATUSES.map((s) => (
                <li key={s}>
                  <Link
                    href={href({ who, status: s })}
                    aria-current={status === s ? 'page' : undefined}
                    className={`${CHIP} ${status === s ? CHIP_ON : CHIP_OFF}`}
                    data-testid="status-filter"
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2.5 rounded-pill ${STATUS_TONE[s].dot}`}
                    />
                    {t(STATUS_WORDS[s])}
                    <span className="text-xs">{t.n(progress.by[s])}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <nav
            aria-label={t('مسئول', 'Assignee')}
            className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]"
          >
            <ul className="flex items-center gap-1.5">
              <li className="whitespace-nowrap text-xs text-muted">{t('مسئول:', 'Assignee:')}</li>
              <li>
                <Link
                  href={href({ status })}
                  aria-current={who === undefined ? 'page' : undefined}
                  className={`${CHIP} ${who === undefined ? CHIP_ON : CHIP_OFF}`}
                >
                  {t('همه', 'All')}
                </Link>
              </li>
              {whoOptions.map((o) => (
                <li key={o.key}>
                  <Link
                    href={href({ who: o.key, status })}
                    aria-current={who === o.key ? 'page' : undefined}
                    className={`${CHIP} ${who === o.key ? CHIP_ON : CHIP_OFF}`}
                    data-testid="who-filter"
                  >
                    <span dir="auto">{o.label}</span>
                    <span className="text-xs">{t.n(countOf(o.key))}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {filtered && (
            <p className="text-sm text-muted" role="status">
              {t(
                <>
                  {t.n(shownCount)} مورد از {t.n(listItems.length)} با این فیلتر.{' '}
                  <Link href={href({})} className={`font-bold text-accent underline ${FOCUS}`}>
                    برداشتن فیلترها
                  </Link>
                </>,
                <>
                  Showing {t.n(shownCount)} of {plural(listItems.length, 'item')} with this filter.{' '}
                  <Link href={href({})} className={`font-bold text-accent underline ${FOCUS}`}>
                    {' '}
                    Clear filters{' '}
                  </Link>
                </>,
              )}
            </p>
          )}
        </div>
      </Card>

      {listSections.length === 0 ? (
        <Card>
          <p className="text-sm text-muted" role="status">
            {tab === 'readiness'
              ? t(
                  'هنوز بخشی در این فهرست نیست؛ تیم عامل‌ها بخش‌ها و موردهای بازبینی را از خط فرمان سرور اضافه می‌کند.',
                  'This list has no section yet; the agent team adds review sections and items from the server’s command line.',
                )
              : t('هنوز بخشی در این فهرست نیست.', 'This list has no section yet.')}
          </p>
        </Card>
      ) : filtered && shownCount === 0 ? (
        <Card>
          <p className="text-sm text-muted">
            {t(
              'موردی با این فیلتر در این فهرست نیست.',
              'No item in this list matches this filter.',
            )}
          </p>
        </Card>
      ) : (
        listSections.map((section) => {
          const shown = section.items.filter(matches);
          if (filtered && shown.length === 0) return null;
          return (
            <SectionCard
              key={section.id}
              section={section}
              shown={shown}
              people={people}
              sections={sectionChoices}
              sectionTitle={sectionTitle}
              filtered={filtered}
            />
          );
        })
      )}
    </>
  );
}
