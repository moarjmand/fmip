'use client';

import type { PracticeVerdict } from '@fmip/contracts';
import { PRACTICE_GAIN_MIN } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { AnswerWords, Comparisons, LineRows } from './practice-result';
import { matchesWords } from './practice-words';

/**
 * The one judgement of a frozen setting (T-2510, D-662): the word first, then
 * what it is from, and what it does not say. A «better» makes a candidate of a
 * setting and nothing more, so there is no button here.
 */

/** Measured on windows of past matches with the gain taken out: a level of 1% is crossed 2.6% of the time. */
const BY_CHANCE = {
  fa: 'شانس خالی هم هرکدام از این دو جواب را تا حدود ۳ بار از هر ۱۰۰ بار «بهتر» یا «بدتر» می‌کند.',
  en: 'Chance alone makes each of these two answers a better or a worse up to about 3 times in 100.',
} as const;

/** Better than strength alone, where the machine's setting was better still. */
const BEHIND_MACHINE = {
  fa: 'از «فقط قدرت تیم» بهتر بود، ولی تنظیم ماشین روی همین بازی‌ها از آن هم بهتر بود. پس اگر از اینجا نامزدی بیرون بیاید، تنظیم ماشین است، نه این. پیش‌بینی‌های سایت با این داوری عوض نمی‌شود.',
  en: 'It was better than strength alone, and on the same matches the machine’s setting was better still. So if anything here is a candidate it is the machine’s setting, not this one. Nothing of the site’s forecasts changes by it.',
} as const;

/** More than this part of its matches missed, and the reader is told beside the word. */
const MISSED_MOST = 0.1;

const SAYS = {
  better: {
    fa: 'یعنی این تنظیم یک نامزد است، نه بیشتر: پیش‌بینی‌های سایت با این داوری عوض نمی‌شود. قدم بعد آزمون خود مدل سایت است، و بعد تأیید شما.',
    en: 'It makes this setting a candidate, and no more: nothing of the site’s forecasts changes by it. Next comes the site model’s own test, and then your yes.',
  },
  worse: {
    fa: 'یعنی روی بازی‌هایی که هیچ‌کس نتیجه‌شان را نمی‌دانست، این درجه‌ها از «فقط قدرت تیم» ضعیف‌تر بودند.',
    en: 'On matches whose results nobody knew, these dials did worse than strength alone.',
  },
  no_difference: {
    fa: 'یعنی فرقش با «فقط قدرت تیم» آن‌قدر بزرگ نبود که این تعداد بازی نشانش بدهد؛ نه این‌که فرقی نیست. برای یک تنظیم خوب هم محتمل‌ترین جواب همین بود.',
    en: 'Its difference from strength alone was not large enough for this many matches to show, which is not that there is none. It was the likeliest answer for a good setting too.',
  },
} as const;

export function PracticeVerdictBlock({ verdict }: { verdict: PracticeVerdict }) {
  const t = useT();
  const { comparisons, lines, matches, days, missed, left_out } = verdict;
  const { answer, gain } = comparisons.find((one) => one.against === 'strength')!;
  const machine = comparisons.find((one) => one.against === 'machine')!.answer;
  const published = lines.find((line) => line.line === 'published');
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-xs text-muted">
          {t(`داوری در ${t.when(verdict.made_at)}`, `Judged on ${t.when(verdict.made_at)}`)}
        </p>
        <AnswerWords of={comparisons} />
        {answer !== 'too_few' && (
          <p className="mt-1 max-w-measure text-sm text-fg">
            {t(answer === 'better' && machine === 'worse' ? BEHIND_MACHINE : SAYS[answer])}
            {(answer !== 'no_difference' || machine !== 'no_difference') && ` ${t(BY_CHANCE)}`}
            {/* Two settings that are nearly one differ by little and steadily: seen, and worth nothing. */}
            {answer === 'better' &&
              gain < PRACTICE_GAIN_MIN &&
              ` ${t(
                'بهتری‌اش از یک امتیاز کمتر است: دیده می‌شود، ولی ناچیز است.',
                'Its gain is under one point: it is seen, and too small to matter.',
              )}`}
          </p>
        )}
      </div>
      <Comparisons of={comparisons} />
      <p className="text-sm text-muted">
        {t(
          `روی ${matchesWords(matches, t)} در ${t.n(days)} روز، تا ${t.when(verdict.through_day, false)}.`,
          `Over ${matchesWords(matches, t)} on ${t.n(days)} days, up to ${t.when(verdict.through_day, false)}.`,
        )}
        {left_out > 0 &&
          ` ${t(
            `${matchesWords(left_out, t)} عقب افتاد، نیمه‌کاره ماند، نتیجه‌اش بدون بازی اعلام شد یا به‌موقع نرسید، و کنار رفت.`,
            `${matchesWords(left_out, t)} put off, broken off, awarded or without a result in time, and left out.`,
          )}`}
      </p>
      {missed > 0 && (
        <p
          className={`text-sm ${missed > MISSED_MOST * (matches + missed) ? 'text-warning' : 'text-muted'}`}
        >
          {t(
            `${matchesWords(missed, t)} پیش‌بینی به‌موقع نداشت و در این داوری نیست.`,
            `${matchesWords(missed, t)} had no forecast in time and ${missed === 1 ? 'is' : 'are'} not in it.`,
          )}
          {missed > MISSED_MOST * (matches + missed) &&
            ` ${t(
              'این سهم زیاد است: جواب را با احتیاط بخوانید.',
              'That is a large part: read the answer with care.',
            )}`}
        </p>
      )}
      <details>
        <summary className="list-item min-h-touch cursor-pointer py-3 text-sm text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          {t('کنار روش‌های دیگر', 'Beside the other ways')}
        </summary>
        <p className="mb-2 max-w-measure text-sm text-muted">
          {t(
            'هر روش به نتیجه‌ای که واقعاً رخ داد معمولاً چند درصد احتمال داده بود؛ بیشتر بهتر است. فقط عددهای یک سطر را با هم مقایسه کنید.',
            'The chance each way typically gave to the result that happened; more is better. Compare only the figures of one row.',
          )}
        </p>
        <LineRows
          lines={lines.filter((line) => line.loss !== null)}
          own={t('این تنظیم', 'This setting')}
        />
        {published?.loss === null && (
          <p className="mt-2 text-xs text-muted">
            {t(
              'سایت برای هیچ‌کدام از این بازی‌ها آن وقت پیش‌بینی منتشرشده نداشت.',
              'The site had no published forecast of any of these matches at that time.',
            )}
          </p>
        )}
      </details>
    </div>
  );
}
