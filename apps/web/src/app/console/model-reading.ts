import type {
  ConsoleLabJudgement,
  ConsoleModelDrift,
  ConsoleModelLab,
  ConsoleModelMissingReason,
  ConsoleModelReport,
} from '@fmip/contracts';
import { CONSOLE_MODEL_DRIFT_MINIMUM, CONSOLE_MODEL_PAIRED_MINIMUM } from '@fmip/contracts/console';
import {
  FATE_WORDS,
  MODEL_VERSIONS,
  type VersionNumber,
  versionId,
  versionNumber,
} from './model-notes';
import { CONSOLE_T, plural, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * What the model page says about the answer, in words (T-2275): the plain
 * summary at its top, what each version is now and how it was judged, and
 * why a match has no forecast. Every live number is the API's or the
 * ledger's, so a sentence cannot go stale; a closed verdict comes from the
 * ledger, else from `model-notes.ts` with its date. Nothing here judges.
 */

// --- A version's recorded verdict ---------------------------------------------------

export interface VersionVerdict {
  result: 'passed' | 'refused';
  /** The day of the look, `YYYY-MM-DD`. */
  on: string;
  /** The matches it was taken on; null where the ledger does not say. */
  matches: number | null;
}

/** How many conditions a rule judges: D-336 has two, each with its own look. */
const CONDITIONS: Record<string, number> = { 'D-336': 2 };

/**
 * The verdict on a version's promotion conditions, once it is taken: refused
 * by one unmet condition, passed when all are met, null while any is still to
 * be judged. A verdict stands (D-336's amendment, D-450); nothing here looks
 * again. Without the ledger, the notes' closed verdict of a day before `asOf`.
 */
export function versionVerdict(
  lab: ConsoleModelLab | null,
  modelVersion: string,
  asOf: string,
): VersionVerdict | null {
  const latest = new Map<string, ConsoleLabJudgement>();
  for (const j of lab?.judgements ?? []) {
    if (j.model_version !== modelVersion) continue;
    const held = latest.get(j.condition);
    if (held === undefined || held.judged_on < j.judged_on) latest.set(j.condition, j);
  }
  const own = [...latest.values()].sort((a, b) => b.judged_on.localeCompare(a.judged_on));
  const failed = own.find((j) => j.result === 'not_met');
  if (failed !== undefined)
    return { result: 'refused', on: failed.judged_on, matches: failed.matches };
  const first = own[0];
  if (first !== undefined) {
    return own.length >= (CONDITIONS[first.rule] ?? 1)
      ? { result: 'passed', on: first.judged_on, matches: first.matches }
      : null;
  }
  const note = MODEL_VERSIONS[versionNumber(modelVersion) as VersionNumber];
  if (note?.rule === undefined || note.verdict.on === null || note.verdict.on > asOf.slice(0, 10))
    return null;
  return note.verdict.result === 'passed' || note.verdict.result === 'refused'
    ? { result: note.verdict.result, on: note.verdict.on, matches: note.verdict.matches }
    : null;
}

export const VERDICT_BADGE: Record<VersionVerdict['result'], Words> = {
  refused: { fa: 'داوری شد: رد شد', en: 'Judged: rejected' },
  passed: { fa: 'داوری شد: گذشت', en: 'Judged: passed' },
};

/** «۲۱ دسامبر ۲۰۲۶ روی ۱٬۰۲۷ مسابقه داوری شد: رد شد.» */
export const verdictSentence = (v: VersionVerdict, t: ConsoleT = CONSOLE_T.fa): string =>
  t(
    `${t.when(v.on, false)}${v.matches === null ? '' : ` روی ${t.n(v.matches)} مسابقه`} ${VERDICT_BADGE[v.result].fa}.`,
    `Judged on ${t.when(v.on, false)}${v.matches === null ? '' : ` over ${plural(v.matches, 'match', 'matches')}`}: ${v.result === 'refused' ? 'rejected' : 'passed'}.`,
  );

/** How many paired matches a version's one look needs: its decision's own count, else D-139's 300. */
export const lookNeeds = (modelVersion: string): number =>
  MODEL_VERSIONS[versionNumber(modelVersion) as VersionNumber]?.needed ??
  CONSOLE_MODEL_PAIRED_MINIMUM;

// --- Where a version is now ---------------------------------------------------------

/**
 * Whether the model service runs a version in shadow now. The API goes on
 * calling a version `shadow_now` after it is stopped, since what it stored is
 * still being judged (D-371); only the candidate says it was stopped. Null when
 * the service did not answer.
 */
export const shadowRuns = (report: ConsoleModelReport, modelVersion: string): boolean | null => {
  const candidate = report.candidates.find((c) => c.model_version === modelVersion);
  if (candidate !== undefined) return candidate.in_service;
  return report.service === 'answered' ? false : null;
};

/** The words for where a version in shadow stands: it runs, it was stopped, or nobody knows. */
export const shadowWords = (
  report: ConsoleModelReport,
  modelVersion: string,
  t: ConsoleT = CONSOLE_T.fa,
): string => {
  const runs = shadowRuns(report, modelVersion);
  return runs === null
    ? t('در shadow (سرویس مدل پاسخ نداد)', 'In shadow (the model service did not answer)')
    : runs
      ? t('در shadow الان', 'In shadow now')
      : t('دیگر در shadow اجرا نمی‌شود', 'No longer runs in shadow');
};

/**
 * Where a version is now, from the versions the API lists: on the site,
 * in shadow (and judged, if it was), or retired. What stored nothing is said
 * by what became of it.
 */
export function placeWords(
  number: VersionNumber,
  report: ConsoleModelReport,
  verdict: VersionVerdict | null,
  t: ConsoleT = CONSOLE_T.fa,
): string {
  const own = report.versions.filter((v) => v.model_version === versionId(number));
  if (own.some((v) => v.state === 'published_now')) return t('الان روی سایت', 'On the site now');
  if (own.some((v) => v.state === 'shadow_now')) {
    const place = shadowWords(report, versionId(number), t);
    return verdict === null
      ? place
      : t(
          `${place}؛ ${verdict.result === 'refused' ? 'رد شد' : 'معیار را گذراند'}`,
          `${place}; ${verdict.result === 'refused' ? 'rejected' : 'met the bar'}`,
        );
  }
  if (own.some((v) => v.role === 'published'))
    return t('روی سایت بود؛ بازنشسته', 'Was on the site; retired');
  if (own.length > 0) return t('فقط در shadow بود؛ بازنشسته', 'Was only in shadow; retired');
  return t(FATE_WORDS[MODEL_VERSIONS[number].fate]);
}

// --- Words for a number ---------------------------------------------------------------

/** A lead time in the unit it is read in. */
export const leadWords = (hours: number, t: ConsoleT = CONSOLE_T.fa): string =>
  hours >= 48
    ? t(`${t.n(Math.round(hours / 24))} روز`, `${plural(Math.round(hours / 24), 'day')}`)
    : hours >= 2
      ? t(`${t.n(Math.round(hours))} ساعت`, `${plural(Math.round(hours), 'hour')}`)
      : t(`${t.n(Math.round(hours * 60))} دقیقه`, `${plural(Math.round(hours * 60), 'minute')}`);

export const MISSING_WORDS: Record<ConsoleModelMissingReason, Words> = {
  no_history: {
    fa: 'مدل از یکی از دو تیم سابقه‌ای ندارد',
    en: 'The model has no history for one of the two teams',
  },
  team_not_mapped: {
    fa: 'یکی از دو تیم در انبار آموزش شناخته نشد',
    en: 'One of the two teams was not recognised in the training store',
  },
  division_not_loaded: {
    fa: 'نتیجه‌های این رقابت بار نشده بود',
    en: 'This competition’s results had not been loaded',
  },
  competition_not_mapped: {
    fa: 'این رقابت در مدل نیست',
    en: 'This competition is not in the model',
  },
  cross_competition: {
    fa: 'دو تیم از دو لیگ جدا هستند',
    en: 'The two teams are from two different leagues',
  },
  model_unreachable: { fa: 'سرویس مدل پاسخ نداد', en: 'The model service did not answer' },
  contract_violation: {
    fa: 'پاسخ سرویس مدل پذیرفتنی نبود',
    en: 'The model service’s answer was not acceptable',
  },
  not_scored: {
    fa: 'پیش‌بینی به‌موقع بود، ولی سنجیده نشد',
    en: 'The forecast was in time, but was not scored',
  },
  after_kickoff: { fa: 'فقط پس از شروع پیش‌بینی شد', en: 'Forecast only after kick-off' },
  no_forecast: { fa: 'هیچ پیش‌بینی‌ای ذخیره نشد', en: 'No forecast was stored' },
};

/** Whether a difference's interval includes zero; null when it has none. */
export const spansZero = (e: { low: number | null; high: number | null }): boolean | null =>
  e.low === null || e.high === null ? null : e.low <= 0 && e.high >= 0;

/** The 28-day rule's outcome in one sentence, with what its interval does and does not show. */
export function driftSentence(drift: ConsoleModelDrift, t: ConsoleT = CONSOLE_T.fa): string {
  if (drift.state === 'not_judgeable') {
    return t(
      `چهار هفته‌ی اخیر را هنوز نمی‌شود با چهار هفته‌ی پیش از آن سنجید: هر دو باید دست‌کم ${t.n(CONSOLE_MODEL_DRIFT_MINIMUM)} مسابقه داشته باشند (الان ${t.n(drift.last.matches)} و ${t.n(drift.previous.matches)}).`,
      `The last four weeks cannot be measured against the four weeks before yet: both must have at least ${plural(CONSOLE_MODEL_DRIFT_MINIMUM, 'match', 'matches')} (now ${t.n(drift.last.matches)} and ${t.n(drift.previous.matches)}).`,
    );
  }
  const zero = drift.difference === null ? null : spansZero(drift.difference);
  if (drift.state === 'raised') {
    return t(
      `چهار هفته‌ی اخیر ضعیف‌تر از چهار هفته‌ی پیش از آن بوده و زنگ هشدار روشن است${
        zero === true
          ? '، ولی بازه‌ی اختلاف صفر را هم در بر می‌گیرد: بدتر شدن مدل ثابت نشده است.'
          : zero === false
            ? '؛ بازه‌ی اختلاف هم صفر را در بر نمی‌گیرد، پس بعید است فقط شانس باشد.'
            : '.'
      }`,
      `The last four weeks were weaker than the four weeks before and the alarm is on${zero === true ? ', but the interval of the difference includes zero too: it is not proven that the model has got worse.' : zero === false ? '; the interval of the difference does not include zero either, so it is unlikely to be only chance.' : '.'}`,
    );
  }
  return t(
    'چهار هفته‌ی اخیر در برابر چهار هفته‌ی پیش از آن زنگ هشداری ندارد.',
    'The last four weeks raise no alarm against the four weeks before.',
  );
}

// --- The summary ------------------------------------------------------------------------

/** Whether anything is up for promotion now, in one sentence. */
export function candidateSentence(
  report: ConsoleModelReport,
  lab: ConsoleModelLab | null,
  t: ConsoleT = CONSOLE_T.fa,
): string {
  if (report.candidates.length === 0)
    return report.service === 'answered'
      ? t(
          'الان هیچ نسخه‌ای نامزد ارتقا نیست و چیزی در shadow اجرا نمی‌شود.',
          'No version is a candidate for promotion now, and nothing runs in shadow.',
        )
      : t(
          'سرویس مدل پاسخ نداد؛ معلوم نیست الان نسخه‌ای در shadow اجرا می‌شود یا نه.',
          'The model service did not answer; it is not known whether a version is running in shadow now.',
        );
  const said = report.candidates.map((c) => {
    const number = versionNumber(c.model_version);
    const verdict = versionVerdict(lab, c.model_version, report.generated_at);
    return {
      open: verdict?.result !== 'refused',
      words:
        verdict === null
          ? t(
              `نسخه‌ی ${number} ${
                c.in_service === null
                  ? 'در shadow بود، ولی سرویس مدل پاسخ نداد،'
                  : c.in_service
                    ? 'در shadow آزموده می‌شود'
                    : 'دیگر در shadow اجرا نمی‌شود'
              } و هنوز حکمی ندارد (${t.n(c.paired.matches)} مسابقه‌ی مشترک از ${t.n(lookNeeds(c.model_version))} مسابقه‌ی لازم)`,
              `Version ${number} ${c.in_service === null ? 'was in shadow, but the model service did not answer,' : c.in_service ? 'is being tested in shadow' : 'no longer runs in shadow'} and has no verdict yet (${t.n(c.paired.matches)} of the ${plural(lookNeeds(c.model_version), 'shared match', 'shared matches')} needed)`,
            )
          : verdict.result === 'refused'
            ? t(
                `نسخه‌ی ${number} در ${t.when(verdict.on, false)} داوری و رد شد`,
                `Version ${number} was judged and rejected on ${t.when(verdict.on, false)}`,
              )
            : t(
                `نسخه‌ی ${number} در ${t.when(verdict.on, false)} معیار را گذراند و ارتقایش با نگهدارنده است`,
                `Version ${number} met the bar on ${t.when(verdict.on, false)} and its promotion is up to the maintainer`,
              ),
    };
  });
  const words = said.map((s) => s.words).join(t('؛ ', '; '));
  return said.some((s) => s.open)
    ? `${words}.`
    : t(
        `الان هیچ نسخه‌ای نامزد ارتقا نیست: ${words}.`,
        `No version is a candidate for promotion now: ${words}.`,
      );
}

/** The page's first lines for a reader who knows none of its words: three to five sentences. */
export function summarySentences(
  report: ConsoleModelReport,
  lab: ConsoleModelLab | null,
  t: ConsoleT = CONSOLE_T.fa,
): string[] {
  const published = report.published;
  if (published === null)
    return [
      t(
        'الان هیچ نسخه‌ای از مدل روی سایت پیش‌بینی نمی‌کند.',
        'No version of the model is forecasting on the site now.',
      ),
      candidateSentence(report, lab, t),
    ];
  const number = versionNumber(published.model_version);
  const { record } = published;
  const since =
    published.since === null
      ? ''
      : t(`، از ${t.when(published.since, false)}`, `, since ${t.when(published.since, false)}`);
  const out: string[] = [];
  if (record.matches === 0 || record.accuracy === null) {
    out.push(
      t(
        `مدلی که الان روی سایت پیش‌بینی می‌کند نسخه‌ی ${number} است${since}؛ هنوز هیچ مسابقه‌ای از آن سنجیده نشده.`,
        `The model forecasting on the site now is version ${number}${since}; none of its matches has been scored yet.`,
      ),
    );
  } else {
    out.push(
      t(
        `مدلی که الان روی سایت پیش‌بینی می‌کند نسخه‌ی ${number} است${since}؛ ${t.n(record.matches)} مسابقه‌اش با نتیجه سنجیده شده است.`,
        `The model forecasting on the site now is version ${number}${since}; ${plural(record.matches, 'of its matches has', 'of its matches have')} been scored against the result.`,
      ),
    );
    const of100 = (share: number) => t.n(Math.round(share * 100));
    const home = published.always_home ?? null;
    out.push(
      t(
        `از هر ۱۰۰ مسابقه حدود ${of100(record.accuracy.mean)} تا را درست گفته است؛ حدس یک‌سوم حدود ${of100(report.reference.uniform_accuracy)} تا${
          home === null
            ? ' را درست می‌گوید.'
            : ` و «همیشه میزبان» روی همین مسابقه‌ها ${of100(home.mean)} تا را درست می‌گوید.`
        }`,
        `Of every 100 matches it has been right in about ${of100(record.accuracy.mean)}; the one-third guess is right in about ${of100(report.reference.uniform_accuracy)}${home === null ? '.' : `, and “always home” on these same matches in ${of100(home.mean)}.`}`,
      ),
    );
    const low = record.accuracy.low;
    const high = record.log_loss?.high ?? null;
    out.push(
      record.matches < report.minimum_matches || low === null || high === null
        ? t(
            'این شمار هنوز برای نتیجه‌گیری کم است.',
            'This count is still too small to draw a conclusion.',
          )
        : low > report.reference.uniform_accuracy && high < report.reference.uniform_log_loss
          ? t(
              'با در نظر گرفتن خطای نمونه هم از حدس یک‌سوم بهتر است.',
              'Even allowing for sampling error, it is better than the one-third guess.',
            )
          : t(
              'با در نظر گرفتن خطای نمونه، هنوز نمی‌شود گفت از حدس یک‌سوم بهتر است.',
              'Allowing for sampling error, it cannot yet be said to be better than the one-third guess.',
            ),
    );
  }
  if (published.drift != null) out.push(driftSentence(published.drift, t));
  out.push(candidateSentence(report, lab, t));
  return out;
}
