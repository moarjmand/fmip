import type { MatchSummaryReason, MatchSummaryResponse, SummaryGrounding } from '@fmip/contracts';
import { ActionForm } from '@/components/action-form';
import { Translated } from '@/components/translated';
import { formatDateTime, formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import { type MessageKey, message } from '@/i18n/messages';
import { regenerateSummaryAction } from '@/lib/summary-actions';
import { Notice } from '@/components/ui';

/**
 * The match summary on the match centre (E41, T-413): what a language model
 * wrote from the record beside it, labelled as a machine's with the model,
 * the version and the time, and never mistaken for the founder's analysis,
 * the forecast or the community's view (rule 6). A finished match with no
 * summary shows the sentence that says why -- no model, not yet, or the last
 * attempt rejected -- and never an empty box; a match that is not over shows
 * nothing, because a summary is of the full record.
 */
const REASON_KEY: Record<MatchSummaryReason, MessageKey> = {
  not_finished: 'summary.reason.notFinished',
  no_model: 'summary.reason.noModel',
  not_generated: 'summary.reason.notGenerated',
  thin_record: 'summary.reason.thinRecord',
  rejected: 'summary.reason.rejected',
  withheld: 'summary.reason.withheld',
};

const PART_KEY: Record<keyof SummaryGrounding, MessageKey> = {
  timeline: 'summary.part.timeline',
  statistics: 'summary.part.statistics',
  lineups: 'summary.part.lineups',
  forecast: 'summary.part.forecast',
  consensus: 'summary.part.consensus',
};

export function MatchSummaryPanel({
  locale,
  timeZone,
  fixtureId,
  status,
  summary,
  editor,
}: {
  locale: string;
  timeZone: string;
  fixtureId: string;
  status: string;
  /** `null` when the summary service could not be reached. */
  summary: MatchSummaryResponse | null;
  editor: boolean;
}) {
  if (status !== 'finished') return null;
  const t = (key: MessageKey): string =>
    message(isLocale(locale) ? locale : DEFAULT_LOCALE, key).text;
  const data = summary?.summary.data ?? null;
  const state =
    summary === null
      ? 'unreachable'
      : data !== null
        ? 'published'
        : (summary.reason ?? 'not_generated');
  return (
    <section className="flex flex-col gap-3" data-testid="match-summary" data-state={state}>
      <h2 className="text-lg font-semibold">
        <Translated locale={locale} message="summary.title" />
      </h2>
      {summary === null && (
        <Notice tone="danger">
          <Translated locale={locale} message="summary.unreachable" />
        </Notice>
      )}
      {summary !== null && data === null && summary.reason !== null && (
        <p className="text-sm text-muted" data-testid="match-summary-reason">
          {/* A text held back, one draft or all of them (D-644), is the desk's
              business (T-1799, F4): a reader is told only that there is no
              summary, an editor why. */}
          <Translated
            locale={locale}
            message={
              (summary.reason === 'rejected' || summary.reason === 'withheld') && !editor
                ? 'summary.reason.held'
                : REASON_KEY[summary.reason]
            }
          />
        </p>
      )}
      {data !== null && (
        <>
          <p className="text-xs text-muted" data-testid="match-summary-label">
            <Translated locale={locale} message="summary.label" />
          </p>
          <div
            className="flex flex-col gap-2"
            lang={data.language}
            data-testid="match-summary-text"
          >
            {plainSummary(data.text)
              .split(/\n{2,}/)
              .map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
          </div>
          <p className="text-xs text-muted" data-testid="match-summary-meta">
            <Translated locale={locale} message="summary.model" /> {data.model} {'· '}
            <Translated locale={locale} message="summary.version" />{' '}
            {formatNumber(locale, data.version_number)} {'· '}
            <Translated locale={locale} message="summary.written" />{' '}
            <time dateTime={data.generated_at}>
              {formatDateTime(locale, data.generated_at, timeZone)}
            </time>
            {' · '}
            <Translated locale={locale} message="summary.groundedOn" />{' '}
            {(Object.keys(PART_KEY) as (keyof SummaryGrounding)[])
              .filter((part) => data.grounded_on[part] !== 'not_supplied')
              .map((part) => t(PART_KEY[part]))
              .join(', ') || t('summary.part.score')}
          </p>
        </>
      )}
      {editor && summary !== null && (
        <ActionForm
          action={regenerateSummaryAction.bind(null, locale, fixtureId)}
          fields={[
            {
              name: 'reason',
              label: t('matchCentre.summary.reason'),
              type: 'text',
              required: true,
            },
          ]}
          submitLabel={t('matchCentre.summary.regenerate')}
          testId="match-summary-regenerate"
        />
      )}
    </section>
  );
}

/**
 * The summary as plain prose (T-2044): a model sometimes answers in markdown,
 * and the page showed its `**` and `__` emphasis raw (seo-search, 2026-12-07,
 * e.g. the Libertadores final). The stored text is immutable, so the markers
 * are dropped when it is shown; the words are untouched, and a lone `*` or
 * `_` inside a word is left alone. Pure.
 */
export function plainSummary(text: string): string {
  // A marker counts only outside a word: `__init__`, `a__b__c` and `2**3`
  // stay as stored (review of #1049).
  return text
    .replace(/(?<![\p{L}\p{N}])\*\*(\S(?:[^*]*?\S)?)\*\*(?![\p{L}\p{N}])/gu, '$1')
    .replace(/(?<![\p{L}\p{N}])__(\S(?:[^_]*?\S)?)__(?![\p{L}\p{N}])/gu, '$1');
}
