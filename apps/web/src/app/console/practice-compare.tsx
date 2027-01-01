import type { PracticeRun } from '@fmip/contracts';
import { useT } from '#console-t';
import {
  ANSWER_WORDS,
  barWords,
  chanceOf,
  familyName,
  inOrder,
  matchesWords,
  periodWords,
  pointsOf,
} from './practice-words';
import { Card } from './ui';

/**
 * Two to four runs of the same table and matches, a column each (T-2505,
 * D-662): the word each was given, what it gained, and then only the dials
 * that differ, since the rest say nothing of why they part.
 */
export function PracticeCompare({ runs }: { runs: PracticeRun[] }) {
  const t = useT();
  const keys = inOrder(Object.keys(runs[0]!.dials));
  const differ = keys.filter((key) => runs.some((run) => run.dials[key] !== runs[0]!.dials[key]));
  const cell = 'px-2 py-2 text-end tabular-nums sm:px-3';
  const name =
    'sticky start-0 w-28 min-w-28 bg-surface py-2 pe-2 text-start font-normal text-fg sm:w-auto';
  const head = (words: string) => (
    <tr className="border-t border-strong">
      <th
        colSpan={runs.length + 1}
        scope="rowgroup"
        className="pt-4 pb-1 text-start text-xs font-bold text-muted"
      >
        {words}
      </th>
    </tr>
  );
  return (
    <Card>
      <p className="mb-3 max-w-measure text-sm text-muted">
        {t(
          `هر ${t.n(runs.length)} اجرا روی همان ${matchesWords(runs[0]!.matches, t)} است. هر کدام کلمه‌ای را دارد که در شماره‌ی خودش گرفته؛ بالاترین عدد اینجا لزوماً بهترین نیست.`,
          `These ${t.n(runs.length)} are over the same ${matchesWords(runs[0]!.matches, t)}. Each has the word it was given at its own number; the highest figure here is not the best for that alone.`,
        )}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full max-w-3xl text-sm">
          <thead>
            <tr>
              <th className={name}>
                <span className="sr-only">{t('چه', 'What')}</span>
              </th>
              {runs.map((run) => (
                <th
                  key={run.id}
                  scope="col"
                  className="min-w-16 px-2 py-2 text-end font-bold text-fg sm:px-3"
                >
                  {t(`اجرای ${t.n(run.number)}`, `Run ${t.n(run.number)}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs[0]!.comparisons.map(({ against }, i) => (
              <tr key={against} className="border-t border-default">
                <th scope="row" className={name}>
                  {against === 'strength'
                    ? t('در برابر «فقط قدرت تیم»', 'Against strength alone')
                    : t('در برابر تنظیم ماشین', 'Against the machine’s setting')}
                </th>
                {runs.map((run) => {
                  const one = run.comparisons[i]!;
                  return (
                    <td key={run.id} className={cell}>
                      <b>{pointsOf(one.gain, t)}</b>
                      <span className={`block text-xs ${ANSWER_WORDS[one.answer].tone}`}>
                        {t(ANSWER_WORDS[one.answer].words)}
                      </span>
                      <span className="block text-xs text-muted">
                        {t(
                          `${pointsOf(one.low, t)} تا ${pointsOf(one.high, t)}`,
                          `${pointsOf(one.low, t)} to ${pointsOf(one.high, t)}`,
                        )}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="border-t border-default">
              <th scope="row" className={name}>
                {t('شرط «بهتر»، چند برابر خطا', 'For “better”, times the error')}
              </th>
              {runs.map((run) => (
                <td key={run.id} className={cell}>
                  {barWords(run.bar, t)}
                </td>
              ))}
            </tr>
            <tr className="border-t border-default">
              <th scope="row" className={name}>
                {t('احتمالی که به نتیجه‌ی واقعی داد', 'The chance given to what happened')}
              </th>
              {runs.map((run) => {
                const own = run.lines.find((line) => line.line === 'strength')?.own_loss ?? null;
                return (
                  <td key={run.id} className={cell}>
                    {own === null ? '—' : chanceOf(own, t)}
                  </td>
                );
              })}
            </tr>
            {head(t('درجه‌هایی که فرق دارند', 'The dials that differ'))}
            {differ.map((key) => (
              <tr key={key} className="border-t border-default">
                <th scope="row" className={name}>
                  {familyName(key, t)}
                </th>
                {runs.map((run) => (
                  <td key={run.id} className={cell}>
                    {t.n(run.dials[key] ?? 0)}
                  </td>
                ))}
              </tr>
            ))}
            {head(t('بهتری در هر نیمه‌سال', 'The gain in each half-year'))}
            {runs[0]!.by_period.map(({ period }, i) => (
              <tr key={period} className="border-t border-default">
                <th scope="row" className={name}>
                  {periodWords(period, t)}
                </th>
                {runs.map((run) => (
                  <td key={run.id} className={cell}>
                    {pointsOf(run.by_period[i]!.gain, t)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {differ.length < keys.length && (
        <p className="mt-3 text-xs text-muted">
          {t(
            `${t.n(keys.length - differ.length)} درجه‌ی دیگر در همه‌ی این اجراها یکی است.`,
            `The other ${t.n(keys.length - differ.length)} dials are the same in all of these.`,
          )}
        </p>
      )}
    </Card>
  );
}
