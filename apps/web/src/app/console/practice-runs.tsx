'use client';

import Link from '@/components/ui/link';
import { useState } from 'react';
import type { PracticeEdition, PracticeRunRow } from '@fmip/contracts';
import { useT } from '#console-t';
import { LINK, SECONDARY } from './form-styles';
import { Own } from './own';
import {
  ANSWER_WORDS,
  PRACTICE_COMPARE_MAX,
  PRACTICE_PATH,
  comparable,
  dialsWords,
  matchesWords,
  partWords,
  pointsOf,
} from './practice-words';
import { Badge } from './ui';

/**
 * Every run, the poor ones too, newest first (T-2505, D-662). The word beside
 * each is the one it was given at its own number, and stays. Two to four of
 * them are set side by side when they are of the same table and matches.
 */
export function PracticeRuns({
  base,
  runs,
  edition,
  older,
  newest = null,
}: {
  /** The console's own base, since its pages are mapped under it. */
  base: string;
  runs: PracticeRunRow[];
  edition: PracticeEdition | null;
  /** The next page's address, or null at the first run. */
  older: string | null;
  /** The way back from an older page. */
  newest?: string | null;
}) {
  const t = useT();
  const [picked, setPicked] = useState<string[]>([]);
  const back = newest !== null && (
    <Link href={`${base}${newest}`} className={LINK}>
      {t('تازه‌ترین اجراها', 'Newest runs')}
    </Link>
  );
  if (runs.length === 0)
    return back ? (
      <div>
        <p className="text-sm text-muted">
          {t('قدیمی‌تر از این اجرایی نیست.', 'There is no older run than that.')}
        </p>
        {back}
      </div>
    ) : (
      <p className="text-sm text-muted">
        {t(
          'هنوز هیچ اجرایی نیست. هر اجرا اینجا می‌ماند، چه خوب باشد چه بد.',
          'No run yet. Each one is kept here, good or poor.',
        )}
      </p>
    );
  // Only what is ticked on the page one sees: a box out of sight takes no place.
  const chosen = picked.flatMap((id) => runs.find((run) => run.id === id) ?? []);
  const why = comparable(chosen, t);
  return (
    <div className="flex flex-col gap-3">
      <ul>
        {runs.map((run) => {
          const word = ANSWER_WORDS[run.answer];
          const on = picked.includes(run.id);
          return (
            <li
              key={run.id}
              className="flex items-start gap-3 border-t border-default py-2 first:border-t-0"
            >
              <label className="flex min-h-touch min-w-touch shrink-0 items-center justify-center">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={!on && chosen.length >= PRACTICE_COMPARE_MAX}
                  aria-label={t(
                    `اجرای ${t.n(run.number)} را برای مقایسه انتخاب کن`,
                    `Choose run ${t.n(run.number)} to compare`,
                  )}
                  onChange={() =>
                    setPicked((now) => (on ? now.filter((id) => id !== run.id) : [...now, run.id]))
                  }
                  className="size-5 accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                />
              </label>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <Link
                    href={`${base}${PRACTICE_PATH}/runs/${run.id}`}
                    className="inline-flex min-h-touch items-center text-sm font-bold text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    {t(`اجرای ${t.n(run.number)}`, `Run ${t.n(run.number)}`)}
                  </Link>
                  {run.frozen && <Badge>{t('قفل‌شده', 'Frozen')}</Badge>}
                  <span className={`text-sm font-bold ${word.tone}`}>
                    <span aria-hidden="true">{word.sign} </span>
                    {t(word.words)}
                    <span className="ms-2 tabular-nums">{pointsOf(run.gain, t)}</span>
                  </span>
                </div>
                <p className="text-sm text-fg">{dialsWords(run.dials, t)}</p>
                <p className="text-xs text-muted">
                  {[
                    partWords(run, edition, t),
                    matchesWords(run.matches, t),
                    t.when(run.run_at),
                  ].join(t(' · ', ' · '))}
                  {' · '}
                  <bdi dir="ltr">{run.run_by}</bdi>
                </p>
                {run.note !== null && (
                  <p className="text-sm text-muted">
                    <Own>{run.note}</Own>
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        {chosen.length >= 2 && why === null ? (
          <Link
            href={`${base}${PRACTICE_PATH}/compare?r=${chosen.map((run) => run.id).join(',')}`}
            className={SECONDARY}
          >
            {t(`${t.n(chosen.length)} اجرا کنار هم`, `Set ${t.n(chosen.length)} runs side by side`)}
          </Link>
        ) : (
          <p role="status" className="text-xs text-muted">
            {chosen.length < 2
              ? t(
                  `برای دیدن کنار هم، دو تا ${t.n(PRACTICE_COMPARE_MAX)} اجرا را علامت بزنید.`,
                  `Tick two to ${t.n(PRACTICE_COMPARE_MAX)} runs to see them side by side.`,
                )
              : why}
          </p>
        )}
        <div className="ms-auto flex flex-wrap gap-x-4">
          {back}
          {older !== null && (
            <Link href={`${base}${older}`} className={LINK}>
              {t('اجراهای قدیمی‌تر', 'Older runs')}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
