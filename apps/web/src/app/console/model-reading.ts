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
import { fa, when } from './ui';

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

export const VERDICT_BADGE: Record<VersionVerdict['result'], string> = {
  refused: 'داوری شد: رد شد',
  passed: 'داوری شد: گذشت',
};

/** «۲۱ دسامبر ۲۰۲۶ روی ۱٬۰۲۷ مسابقه داوری شد: رد شد.» */
export const verdictSentence = (v: VersionVerdict): string =>
  `${when(v.on, false)}${v.matches === null ? '' : ` روی ${fa(v.matches)} مسابقه`} ${VERDICT_BADGE[v.result]}.`;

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
export const shadowWords = (report: ConsoleModelReport, modelVersion: string): string => {
  const runs = shadowRuns(report, modelVersion);
  return runs === null
    ? 'در shadow (سرویس مدل پاسخ نداد)'
    : runs
      ? 'در shadow الان'
      : 'دیگر در shadow اجرا نمی‌شود';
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
): string {
  const own = report.versions.filter((v) => v.model_version === versionId(number));
  if (own.some((v) => v.state === 'published_now')) return 'الان روی سایت';
  if (own.some((v) => v.state === 'shadow_now')) {
    const place = shadowWords(report, versionId(number));
    return verdict === null
      ? place
      : `${place}؛ ${verdict.result === 'refused' ? 'رد شد' : 'معیار را گذراند'}`;
  }
  if (own.some((v) => v.role === 'published')) return 'روی سایت بود؛ بازنشسته';
  if (own.length > 0) return 'فقط در shadow بود؛ بازنشسته';
  return FATE_WORDS[MODEL_VERSIONS[number].fate];
}

// --- Words for a number ---------------------------------------------------------------

/** A lead time in the unit it is read in. */
export const leadWords = (hours: number): string =>
  hours >= 48
    ? `${fa(Math.round(hours / 24))} روز`
    : hours >= 2
      ? `${fa(Math.round(hours))} ساعت`
      : `${fa(Math.round(hours * 60))} دقیقه`;

export const MISSING_WORDS: Record<ConsoleModelMissingReason, string> = {
  no_history: 'مدل از یکی از دو تیم سابقه‌ای ندارد',
  team_not_mapped: 'یکی از دو تیم در انبار آموزش شناخته نشد',
  division_not_loaded: 'نتیجه‌های این رقابت بار نشده بود',
  competition_not_mapped: 'این رقابت در مدل نیست',
  cross_competition: 'دو تیم از دو لیگ جدا هستند',
  model_unreachable: 'سرویس مدل پاسخ نداد',
  contract_violation: 'پاسخ سرویس مدل پذیرفتنی نبود',
  not_scored: 'پیش‌بینی به‌موقع بود، ولی سنجیده نشد',
  after_kickoff: 'فقط پس از شروع پیش‌بینی شد',
  no_forecast: 'هیچ پیش‌بینی‌ای ذخیره نشد',
};

/** Whether a difference's interval includes zero; null when it has none. */
export const spansZero = (e: { low: number | null; high: number | null }): boolean | null =>
  e.low === null || e.high === null ? null : e.low <= 0 && e.high >= 0;

/** The 28-day rule's outcome in one sentence, with what its interval does and does not show. */
export function driftSentence(drift: ConsoleModelDrift): string {
  if (drift.state === 'not_judgeable') {
    return `چهار هفته‌ی اخیر را هنوز نمی‌شود با چهار هفته‌ی پیش از آن سنجید: هر دو باید دست‌کم ${fa(CONSOLE_MODEL_DRIFT_MINIMUM)} مسابقه داشته باشند (الان ${fa(drift.last.matches)} و ${fa(drift.previous.matches)}).`;
  }
  const zero = drift.difference === null ? null : spansZero(drift.difference);
  if (drift.state === 'raised') {
    return `چهار هفته‌ی اخیر ضعیف‌تر از چهار هفته‌ی پیش از آن بوده و زنگ هشدار روشن است${
      zero === true
        ? '، ولی بازه‌ی اختلاف صفر را هم در بر می‌گیرد: بدتر شدن مدل ثابت نشده است.'
        : zero === false
          ? '؛ بازه‌ی اختلاف هم صفر را در بر نمی‌گیرد، پس بعید است فقط شانس باشد.'
          : '.'
    }`;
  }
  return 'چهار هفته‌ی اخیر در برابر چهار هفته‌ی پیش از آن زنگ هشداری ندارد.';
}

// --- The summary ------------------------------------------------------------------------

/** Whether anything is up for promotion now, in one sentence. */
export function candidateSentence(report: ConsoleModelReport, lab: ConsoleModelLab | null): string {
  if (report.candidates.length === 0)
    return report.service === 'answered'
      ? 'الان هیچ نسخه‌ای نامزد ارتقا نیست و چیزی در shadow اجرا نمی‌شود.'
      : 'سرویس مدل پاسخ نداد؛ معلوم نیست الان نسخه‌ای در shadow اجرا می‌شود یا نه.';
  const said = report.candidates.map((c) => {
    const number = versionNumber(c.model_version);
    const verdict = versionVerdict(lab, c.model_version, report.generated_at);
    return {
      open: verdict?.result !== 'refused',
      words:
        verdict === null
          ? `نسخه‌ی ${number} ${
              c.in_service === null
                ? 'در shadow بود، ولی سرویس مدل پاسخ نداد،'
                : c.in_service
                  ? 'در shadow آزموده می‌شود'
                  : 'دیگر در shadow اجرا نمی‌شود'
            } و هنوز حکمی ندارد (${fa(c.paired.matches)} مسابقه‌ی مشترک از ${fa(lookNeeds(c.model_version))} مسابقه‌ی لازم)`
          : verdict.result === 'refused'
            ? `نسخه‌ی ${number} در ${when(verdict.on, false)} داوری و رد شد`
            : `نسخه‌ی ${number} در ${when(verdict.on, false)} معیار را گذراند و ارتقایش با نگهدارنده است`,
    };
  });
  const words = said.map((s) => s.words).join('؛ ');
  return said.some((s) => s.open) ? `${words}.` : `الان هیچ نسخه‌ای نامزد ارتقا نیست: ${words}.`;
}

/** The page's first lines for a reader who knows none of its words: three to five sentences. */
export function summarySentences(
  report: ConsoleModelReport,
  lab: ConsoleModelLab | null,
): string[] {
  const published = report.published;
  if (published === null)
    return ['الان هیچ نسخه‌ای از مدل روی سایت پیش‌بینی نمی‌کند.', candidateSentence(report, lab)];
  const number = versionNumber(published.model_version);
  const { record } = published;
  const since = published.since === null ? '' : `، از ${when(published.since, false)}`;
  const out: string[] = [];
  if (record.matches === 0 || record.accuracy === null) {
    out.push(
      `مدلی که الان روی سایت پیش‌بینی می‌کند نسخه‌ی ${number} است${since}؛ هنوز هیچ مسابقه‌ای از آن سنجیده نشده.`,
    );
  } else {
    out.push(
      `مدلی که الان روی سایت پیش‌بینی می‌کند نسخه‌ی ${number} است${since}؛ ${fa(record.matches)} مسابقه‌اش با نتیجه سنجیده شده است.`,
    );
    const of100 = (share: number) => fa(Math.round(share * 100));
    const home = published.always_home ?? null;
    out.push(
      `از هر ۱۰۰ مسابقه حدود ${of100(record.accuracy.mean)} تا را درست گفته است؛ حدس یک‌سوم حدود ${of100(report.reference.uniform_accuracy)} تا${
        home === null
          ? ' را درست می‌گوید.'
          : ` و «همیشه میزبان» روی همین مسابقه‌ها ${of100(home.mean)} تا را درست می‌گوید.`
      }`,
    );
    const low = record.accuracy.low;
    const high = record.log_loss?.high ?? null;
    out.push(
      record.matches < report.minimum_matches || low === null || high === null
        ? 'این شمار هنوز برای نتیجه‌گیری کم است.'
        : low > report.reference.uniform_accuracy && high < report.reference.uniform_log_loss
          ? 'با در نظر گرفتن خطای نمونه هم از حدس یک‌سوم بهتر است.'
          : 'با در نظر گرفتن خطای نمونه، هنوز نمی‌شود گفت از حدس یک‌سوم بهتر است.',
    );
  }
  if (published.drift != null) out.push(driftSentence(published.drift));
  out.push(candidateSentence(report, lab));
  return out;
}
