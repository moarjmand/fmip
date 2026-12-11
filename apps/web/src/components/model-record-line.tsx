import type { PublicModelAccuracyResponse } from '@fmip/contracts';
import Link from '@/components/ui/link';
import { FilledMessage } from '@/components/filled-message';
import { MessageText } from '@/components/message-text';
import { Translated } from '@/components/translated';
import { formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { type Message, type MessageKey, interpolate, message, plural } from '@/i18n/messages';
import { accuracyHref, edgeOverGuess, formatEdge } from '@/lib/accuracy-edge';
import { formatPercent } from '@/lib/words';

/**
 * The model's record in the match's own competition (T-2058, readiness
 * 8836c94a): beside the forecast on the match page, how many of this
 * competition's matches the published model has been scored on, how often its
 * likeliest outcome happened, and its error against a guess of one third
 * each, with a link to the whole record. The model's and only the model's
 * (rule 6); from `GET /model/accuracy`, read, never computed here a second
 * time (rule 8). Under the sample rule it says so beside the figures, since
 * a dozen matches is not a finding. Nothing scored here, or no answer: null,
 * and no line at all (rule 3).
 *
 * The figures count every published version together, while the card beside
 * the line names one (T-2082, the model scientist's 2026-12-10 note), so the
 * sentence says "all its versions together": one version's record is only
 * on the accuracy page's per-version section.
 */
export interface CompetitionModelRecord {
  competition: string;
  matches: number;
  /** The share whose likeliest outcome happened, 0 to 1. */
  correct: number;
  /** The signed whole percent of a guess's RPS error the model avoided; null without both RPS figures. */
  edge: number | null;
  /** Under the sample rule (`limited`): an early record. */
  early: boolean;
  minimum: number;
}

export function competitionModelRecord(
  answer: PublicModelAccuracyResponse | null,
  competitionId: string,
  competitionName: string,
): CompetitionModelRecord | null {
  if (answer === null) return null;
  const series = answer.competitions.find((s) => s.competition?.id === competitionId);
  if (series === undefined) return null;
  const total = series.total;
  if (total.coverage === 'not_supplied' || total.matches === 0 || total.accuracy === null) {
    return null;
  }
  return {
    competition: competitionName,
    matches: total.matches,
    correct: total.accuracy,
    edge: edgeOverGuess(total.rps, total.uniform_rps)?.percent ?? null,
    early: total.coverage !== 'available',
    minimum: answer.minimum_matches,
  };
}

/** How long one answer serves every match page (the figures move only when a match is scored). */
const SHARED_FOR_MS = 5 * 60 * 1000;
let shared: { at: number; answer: Promise<PublicModelAccuracyResponse | null> } | null = null;

/**
 * One `GET /model/accuracy` for every match page for five minutes, not one a
 * view: the match page is the most read and the record changes only when a
 * match is scored. A failed answer is not kept. `now` and `read` are for the spec.
 */
export function sharedModelAccuracy(
  read: () => Promise<PublicModelAccuracyResponse | null>,
  now: number = Date.now(),
): Promise<PublicModelAccuracyResponse | null> {
  if (shared !== null && now - shared.at < SHARED_FOR_MS) return shared.answer;
  // A read that throws is a read that failed: the page gets no line, never
  // an error, and the next page asks again (rev-2026-12-08-07).
  const answer: Promise<PublicModelAccuracyResponse | null> = read()
    .catch(() => null)
    .then((value) => {
      if (value === null && shared?.answer === answer) shared = null;
      return value;
    });
  shared = { at: now, answer };
  return answer;
}

/** For the spec: forget the shared answer. */
export function forgetSharedModelAccuracy(): void {
  shared = null;
}

/** A sentence of the line with its numbers filled, marked as English where it is the fallback. */
function sentence(locale: Locale, key: MessageKey, params: Record<string, string>): Message {
  const said = message(locale, key);
  return { ...said, text: interpolate(said.text, params) };
}

export function ModelRecordLine({
  record,
  locale: raw,
}: {
  record: CompetitionModelRecord | null;
  locale: string;
}) {
  if (record === null) return null;
  const locale: Locale = isLocale(raw) ? raw : DEFAULT_LOCALE;
  // The competition is left as a slot and drawn isolated: a Latin name in a
  // Persian sentence keeps its own direction.
  const line = plural(locale, 'forecast.record.line', record.matches, {
    competition: '{competition}',
    correct: formatPercent(locale, record.correct * 100, 1),
  });
  const edge =
    record.edge === null
      ? null
      : record.edge === 0
        ? message(locale, 'forecast.record.same')
        : sentence(locale, record.edge > 0 ? 'forecast.record.less' : 'forecast.record.more', {
            edge: formatEdge(locale, Math.abs(record.edge), false),
          });
  return (
    <p
      className="text-sm text-muted"
      data-testid="model-record-line"
      data-early={record.early ? 'true' : 'false'}
    >
      <FilledMessage message={line} params={{ competition: <bdi>{record.competition}</bdi> }} />
      {edge !== null && (
        <>
          {' '}
          <MessageText message={edge} />
        </>
      )}
      {record.early && (
        <>
          {' '}
          <strong className="font-semibold text-warning" data-testid="model-record-early">
            <MessageText
              message={sentence(locale, 'forecast.record.early', {
                minimum: formatNumber(locale, record.minimum),
              })}
            />
          </strong>
        </>
      )}{' '}
      <Link href={accuracyHref(locale, {})} className="font-bold text-fg underline">
        <Translated locale={locale} message="forecast.record.link" />
      </Link>
    </p>
  );
}
