import { MemberWords } from '@/components/member-words';
import Link from '@/components/ui/link';
import type { ReactNode } from 'react';
import type {
  FounderAnalysisResponse,
  FounderAnalysisSummary,
  FounderOutcome,
} from '@fmip/contracts';
import { formatKickoff } from '@/lib/scores';
import { FounderVoice } from '@/components/voices';
import { FilledMessage } from '@/components/filled-message';
import { Score, ScorePair } from '@/components/score';
import { Translated } from '@/components/translated';
import { CoverageBadge } from '@/components/ui/coverage-badge';
import { interpolate, message, t } from '@/i18n/messages';
import {
  asLocale,
  confidenceText,
  isoDay,
  matchTitle,
  outcomeText,
  plainNumber,
  richMessage,
  scoreText,
} from '@/lib/prediction-text';

/**
 * The founder's analysis on the pages a reader meets it (blueprint 6.5, T-132).
 *
 * **Always attributed and signed.** Every rendering here carries the author's
 * name and the publication time, because the blueprint asks that each entry be
 * written and signed personally — and because the whole value of it is knowing
 * *who* said *what*, and *when*.
 *
 * **Never blended.** This component takes only a founder analysis. It cannot
 * render a model forecast or a community consensus, and the panel says out loud
 * which of the three it is, because a reader who cannot tell them apart is
 * reading something the product did not say (rule 6). Its words are its own
 * keys (`analysis.founder.*`), in every language (T-1307).
 */

function outcomeLabel(locale: string, outcome: FounderOutcome, home: string, away: string): string {
  if (outcome === 'draw') return outcomeText(locale, 'draw');
  return interpolate(t(asLocale(locale), 'predictions.outcome.teamWin'), {
    team: outcome === 'home' ? home : away,
  });
}

function Signature({
  author,
  publishedAt,
  version,
  timeZone,
  locale,
}: {
  author: string;
  publishedAt: string;
  version: number;
  timeZone: string;
  locale: string;
}) {
  const l = asLocale(locale);
  const key = version > 1 ? 'analysis.founder.signedUpdated' : 'analysis.founder.signed';
  return (
    <p className="text-xs text-muted" data-testid="founder-signature">
      {richMessage(
        {
          ...message(l, key),
          text: interpolate(t(l, key), { author, version: plainNumber(l, version) }),
        },
        {
          time: (
            <time dateTime={publishedAt}>
              {isoDay(l, publishedAt, timeZone)} {formatKickoff(locale, publishedAt, timeZone)}
            </time>
          ),
        },
      )}
    </p>
  );
}

/**
 * The founder's analysis on the match centre. With one published, the full
 * analysis in the founder's voice; after full time (`result`) it also says
 * whether the published call matched the result and whether the score was
 * exact -- settled on the founder's own record, never with the model's or
 * the community's (rule 6). A match that went past ninety minutes is read at
 * the ninety and says so, or says that score is not supplied (T-2415, D-647). With none -- most matches, the blueprint scopes
 * this to important fixtures -- one compact row that says so (T-1744, D-365),
 * where a card would have looked like something to read.
 */
export function FounderAnalysisPanel({
  analysis,
  result = null,
  pastNinety = false,
  home,
  away,
  timeZone,
  locale,
}: {
  analysis: FounderAnalysisResponse | null;
  /** The score after ninety minutes, once the match is over and it is stored. */
  result?: { home: number; away: number } | null;
  /** The match is over and went to extra time or penalties. */
  pastNinety?: boolean;
  home: string;
  away: string;
  timeZone: string;
  locale: string;
}) {
  const l = asLocale(locale);
  const current = analysis?.analysis?.versions[0] ?? null;
  if (analysis === null || analysis.analysis === null || current === null) {
    // Most matches have none — the blueprint scopes this to important fixtures —
    // so its absence is stated once and quietly, not as a gap.
    return (
      <FounderVoice
        locale={l}
        testId="founder-analysis"
        state="none"
        empty={<Translated locale={l} message="analysis.founder.none" />}
        row={
          <CoverageBadge
            state="not_supplied"
            label={<Translated locale={l} message="lanes.row.none" />}
          />
        }
      />
    );
  }
  const actual: FounderOutcome | null =
    result === null
      ? null
      : result.home > result.away
        ? 'home'
        : result.home < result.away
          ? 'away'
          : 'draw';
  const exact =
    result !== null &&
    current.predicted_score !== null &&
    current.predicted_score.home === result.home &&
    current.predicted_score.away === result.away;

  const sections: [string, ReactNode, string | null][] = [
    [
      'lineup',
      <Translated key="lineup" locale={l} message="analysis.founder.lineup" />,
      current.lineup_impact,
    ],
    [
      'players',
      <Translated key="players" locale={l} message="analysis.founder.keyPlayers" />,
      current.key_players,
    ],
    [
      'form',
      <Translated key="form" locale={l} message="analysis.founder.form" />,
      current.form_and_context,
    ],
  ];

  return (
    // Its own lane, colour and name (T-1388, rule 6): one person's view, signed.
    <FounderVoice locale={l}>
      <section
        className="flex flex-col gap-3"
        data-testid="founder-analysis"
        data-state="available"
        data-settled={
          actual === null ? undefined : current.predicted_outcome === actual ? 'right' : 'wrong'
        }
      >
        <h2 className="text-lg font-semibold">
          <Translated locale={l} message="analysis.founder.title" />
        </h2>
        <p className="text-xs text-muted">
          <Translated locale={l} message="analysis.founder.notOthers" />
        </p>

        <p className="text-sm">
          <strong>{outcomeLabel(l, current.predicted_outcome, home, away)}</strong>
          {current.predicted_score !== null ? (
            <>
              {' — '}
              <ScorePair locale={l} testId="founder-score">
                {scoreText(l, current.predicted_score.home, current.predicted_score.away)}
              </ScorePair>
            </>
          ) : null}{' '}
          <span className="text-muted">· {confidenceText(l, current.confidence)}</span>
        </p>

        {/* After full time: the published call against the result. */}
        {actual !== null && (
          <p className="text-sm font-semibold" data-testid="founder-verdict-settled">
            {pastNinety && result !== null ? (
              <FilledMessage
                message={message(
                  l,
                  current.predicted_outcome === actual
                    ? 'analysis.founder.verdict.rightNinety'
                    : 'analysis.founder.verdict.wrongNinety',
                )}
                params={{ score: <Score home={result.home} away={result.away} locale={l} /> }}
              />
            ) : (
              <Translated
                locale={l}
                message={
                  current.predicted_outcome === actual
                    ? 'analysis.founder.verdict.right'
                    : 'analysis.founder.verdict.wrong'
                }
              />
            )}
            {exact && (
              <>
                {' '}
                <Translated locale={l} message="analysis.founder.verdict.exact" />
              </>
            )}
          </p>
        )}
        {actual === null && pastNinety && (
          <p className="text-sm text-muted" data-testid="founder-verdict-no-ninety">
            <Translated locale={l} message="analysis.founder.verdict.noNinety" />
          </p>
        )}

        {/* The founder's voice (D-206): his own face (`font-founder`, T-2074), in italic where the
          script has one (Newsreader; Persian has no italic to fake). */}
        <MemberWords
          text={current.reasoning}
          className="font-founder text-article whitespace-pre-line italic [:root:is(:lang(fa),:lang(ar))_&]:not-italic"
          data-testid="founder-voice"
        />

        {sections.map(([id, label, text]) =>
          text === null ? null : (
            <div key={id} className="flex flex-col gap-0.5">
              <h3 className="text-sm font-medium">{label}</h3>
              <MemberWords text={text} className="text-sm whitespace-pre-line text-muted" />
            </div>
          ),
        )}

        <Signature
          author={analysis.analysis.author.display_name}
          publishedAt={current.published_at}
          version={current.version_number}
          timeZone={timeZone}
          locale={locale}
        />

        {analysis.analysis.versions.length > 1 && (
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">
              <Translated
                locale={l}
                message="analysis.founder.versions"
                count={analysis.analysis.versions.length}
              />
            </summary>
            <ol className="mt-2 flex flex-col gap-2">
              {analysis.analysis.versions.slice(1).map((version) => (
                <li key={version.id}>
                  <time dateTime={version.published_at}>
                    {interpolate(t(l, 'predictions.versionShort'), {
                      version: plainNumber(l, version.version_number),
                    })}{' '}
                    · {isoDay(l, version.published_at)}
                  </time>{' '}
                  · {outcomeLabel(l, version.predicted_outcome, home, away)} ·{' '}
                  {confidenceText(l, version.confidence)}
                  <MemberWords text={version.reasoning} className="mt-1 whitespace-pre-line" />
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>
    </FounderVoice>
  );
}

/**
 * The founder's lane on the homepage's "three forecasts" (T-1382, D-200):
 * the call, the score and the confidence, the start of the reasoning in the
 * founder's voice, the signature, and the way to the whole analysis on the
 * match centre. Published before kick-off and shown as published (blueprint
 * 6.5): nothing here is sealed. With none written, it says so in one folded
 * row (D-383).
 */
export function FounderAnalysisBrief({
  analysis,
  home,
  away,
  href,
  timeZone,
  locale,
}: {
  analysis: FounderAnalysisResponse | null;
  home: string;
  away: string;
  /** The match centre's analysis, where the rest of it is. */
  href: string;
  timeZone: string;
  locale: string;
}) {
  const l = asLocale(locale);
  const current = analysis?.analysis?.versions[0] ?? null;
  if (analysis === null || analysis.analysis === null || current === null) {
    // One 48px line, the word on it and the sentence behind it (T-1773,
    // D-383), where a 111px card said only that there is none. A request
    // that failed says it was not loaded, never that none exists (rule 3).
    const unreachable = analysis === null;
    return (
      <FounderVoice
        locale={l}
        testId="founder-brief"
        state={unreachable ? 'unreachable' : 'none'}
        empty={
          <Translated
            locale={l}
            message={unreachable ? 'predictions.page.founderUnreachable' : 'analysis.founder.none'}
          />
        }
        row={
          <CoverageBadge
            state="not_supplied"
            label={
              <Translated
                locale={l}
                message={unreachable ? 'lanes.row.unreachable' : 'lanes.row.none'}
              />
            }
          />
        }
      />
    );
  }
  return (
    <FounderVoice locale={l}>
      <div className="flex flex-col gap-2" data-testid="founder-brief" data-state="available">
        <p className="text-sm">
          <strong>{outcomeLabel(l, current.predicted_outcome, home, away)}</strong>
          {current.predicted_score !== null ? (
            <>
              {' — '}
              <ScorePair locale={l}>
                {scoreText(l, current.predicted_score.home, current.predicted_score.away)}
              </ScorePair>
            </>
          ) : null}{' '}
          <span className="text-muted">· {confidenceText(l, current.confidence)}</span>
        </p>
        <MemberWords
          text={current.reasoning}
          className="line-clamp-4 font-founder text-base whitespace-pre-line italic [:root:is(:lang(fa),:lang(ar))_&]:not-italic"
          data-testid="founder-voice"
        />
        <Signature
          author={analysis.analysis.author.display_name}
          publishedAt={current.published_at}
          version={current.version_number}
          timeZone={timeZone}
          locale={locale}
        />
        <Link href={href} className="text-sm font-bold text-founder underline">
          <Translated locale={l} message="analysis.founder.read" />
        </Link>
      </div>
    </FounderVoice>
  );
}

/**
 * The feed entry, for the homepage and the team and competition pages.
 *
 * Deliberately an excerpt with a link: a feed that reprinted the whole analysis
 * would make the match centre pointless and would put a signed opinion in front
 * of readers who did not choose to read it.
 */
export function FounderAnalysisFeed({
  analyses,
  locale,
  timeZone,
  heading,
}: {
  analyses: FounderAnalysisSummary[];
  locale: string;
  timeZone: string;
  /** The section's heading; a server page may pass a `<Translated>` message. */
  heading?: ReactNode;
}) {
  if (analyses.length === 0) return null;
  const l = asLocale(locale);

  return (
    <section className="flex flex-col gap-2" data-testid="founder-feed">
      <h2 className="text-lg font-semibold">
        {heading ?? <Translated locale={l} message="feed.kind.founderAnalysis" />}
      </h2>
      <ul className="flex flex-col gap-3">
        {analyses.map((entry) => (
          <li key={entry.fixture.id} className="flex flex-col gap-1">
            <Link href={`/${locale}/match/${entry.fixture.id}`} className="text-sm underline">
              {matchTitle(l, entry.fixture.home.name, entry.fixture.away.name)}
            </Link>
            <p className="text-xs text-muted">
              {entry.fixture.competition.name} ·{' '}
              <time dateTime={entry.fixture.kickoff_at}>
                {isoDay(l, entry.fixture.kickoff_at, timeZone)}{' '}
                {formatKickoff(locale, entry.fixture.kickoff_at, timeZone)}
              </time>
            </p>
            <p className="text-sm">
              <strong>
                {outcomeLabel(
                  l,
                  entry.predicted_outcome,
                  entry.fixture.home.name,
                  entry.fixture.away.name,
                )}
              </strong>
              {entry.predicted_score !== null ? (
                <>
                  {' — '}
                  <ScorePair locale={l}>
                    {scoreText(l, entry.predicted_score.home, entry.predicted_score.away)}
                  </ScorePair>
                </>
              ) : null}{' '}
              <span className="text-muted">· {confidenceText(l, entry.confidence)}</span>
            </p>
            <p className="text-sm text-muted">{entry.excerpt}</p>
            <Signature
              author={entry.author.display_name}
              publishedAt={entry.published_at}
              version={entry.version_number}
              timeZone={timeZone}
              locale={locale}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
