import type { ReactNode } from 'react';
import { useT } from '#console-t';
import { type CompetitorView, FOCUS, VIEW_WORDS, competitorsHref } from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { TabStrip } from './tab-strip';

/** The rows of choices above a view of the page of competitors (T-2376). */
export const chip = (on: boolean): string =>
  `inline-flex min-h-9 items-center gap-1.5 rounded-pill border px-3 text-sm whitespace-nowrap ${FOCUS} ${
    on ? 'border-fg bg-fg text-canvas' : 'border-default text-muted hover:border-strong'
  }`;

/** A row of choices that scrolls sideways on a phone and wraps on a wide page. */
export function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label}>
      <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
        {children}
      </ul>
    </nav>
  );
}

export function ViewTabs({
  view,
  counts,
}: {
  view: CompetitorView;
  counts: Partial<Record<CompetitorView, number>>;
}) {
  const t = useT();
  return (
    <nav aria-label={t('بخش‌های این صفحه', 'Parts of this page')}>
      <TabStrip className="-mx-4 flex gap-5 overflow-x-auto border-b border-default px-4 md:mx-0 md:px-0">
        {(Object.keys(VIEW_WORDS) as CompetitorView[]).map((one) => {
          const count = counts[one];
          return (
            <li key={one} className="flex-none">
              <Link
                href={competitorsHref({ view: one })}
                aria-current={view === one ? 'page' : undefined}
                className={`inline-flex min-h-touch items-center gap-1.5 border-b-2 text-sm ${FOCUS} ${
                  view === one
                    ? 'border-brand font-bold text-fg'
                    : 'border-transparent text-muted hover:text-fg'
                }`}
              >
                {t(VIEW_WORDS[one])}
                {count !== undefined && count > 0 && (
                  <span className="text-xs font-normal text-muted tabular-nums">{t.n(count)}</span>
                )}
              </Link>
            </li>
          );
        })}
      </TabStrip>
    </nav>
  );
}
