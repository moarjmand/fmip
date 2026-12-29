import Link from '@/components/ui/link';
import type { ReactNode } from 'react';
import type { SquadPlayer, TeamCompetition, TeamPage, TeamPageFixture } from '@fmip/contracts';
import { stillToPlay } from '@fmip/contracts';
import { Coverage, MoreLink, When, zoneWords } from '@/components/competition-page';
import { EntityImage } from '@/components/entity-image';
import { OpponentLevelMark, OpponentLevelNote } from '@/components/opponent-level';
import { Score, ScorePair } from '@/components/score';
import { ResultSquare } from '@/components/form-squares';
import { Translated } from '@/components/translated';
import { inlineTargetClasses } from '@/components/ui';
import { cx } from '@/components/ui/cx';
import { formatDate, formatNumber, localDigits } from '@/i18n/format';
import type { MessageKey } from '@/i18n/messages';
import { plural } from '@/i18n/messages';
import { FORM_KEY, listText, pageLocale, say } from '@/lib/competition';
import { POSITION_KEY as PLAYER_POSITION_KEY } from '@/lib/player';
import {
  COMING_UP,
  OVERVIEW_SQUAD,
  RECENT_RESULTS,
  SPLIT_COLUMNS,
  SPLIT_COLUMN_KEY,
  SPLIT_RECORD_ROWS,
  afterTimeNote,
  chipCompetitions,
  fromTeamSide,
  homeAwayLean,
  mainStanding,
  noTableTag,
  recordFigures,
  shownCompetition,
  squadIncomplete,
  squadInOrder,
  splitNotes,
  tableCompetitions,
  teamCompetitionHref,
  teamTabHref,
  topScorerEntry,
} from '@/lib/team';
import { tabHref } from '@/lib/competition-overview';
import { awaitingUpdate } from '@/lib/live';
import { yearOfMatch } from '@/lib/match-year';
import { withTerritory } from '@/lib/viewing';

/**
 * The club page's Overview in the Stadiomind Club board (T-1499, D-276):
 * the main column's recent results and home and away record, the side
 * column's matches coming up, top scorer, squad and the table around the
 * club, and the band's standing. Each module states its coverage where the
 * API declares one (rule 3) and a figure it does not count is a sentence,
 * never a zero; no club colour appears here (D-204). The next match is
 * `NextMatchCard`; the page (`app/[locale]/team/[id]/page.tsx`) composes.
 */

/** A card of the Club board: a heading row over a body, flush lists inside. */
function Card({
  testId,
  title,
  aside,
  children,
  flush = false,
}: {
  testId: string;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  /** A list or a table that runs to the card's edges. */
  flush?: boolean;
}) {
  const headingId = `${testId}-heading`;
  return (
    <section
      aria-labelledby={headingId}
      data-testid={testId}
      className="flex min-w-0 flex-col overflow-hidden rounded-card border border-default bg-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-default px-4 py-3 sm:px-5">
        <h2
          id={headingId}
          className="text-base font-extrabold font-stretch-semi-expanded md:text-lg"
        >
          {title}
        </h2>
        {aside !== undefined && aside !== null && (
          <span className="inline-flex flex-wrap items-center gap-2 text-xs text-caption">
            {aside}
          </span>
        )}
      </div>
      <div className={cx('flex min-w-0 flex-col', flush ? '' : 'gap-3 px-4 py-4 sm:px-5')}>
        {children}
      </div>
    </section>
  );
}

/** The other side of the club's match. */
function opponentOf(fixture: TeamPageFixture, teamId: string): TeamPageFixture['home'] {
  return fromTeamSide(fixture, teamId).home ? fixture.away : fixture.home;
}

/** "v Fulham" at home, "at Barcelona" away: the club's side of a match in a word. */
function opponentText(locale: string, fixture: TeamPageFixture, teamId: string): string {
  const other = opponentOf(fixture, teamId);
  return say(locale, fromTeamSide(fixture, teamId).home ? 'teamPage.versus' : 'teamPage.at', {
    opponent: other.short_name ?? other.name,
  });
}

/** The opponent's crest before "v Fulham" (T-1617). */
function OpponentCrest({ fixture, teamId }: { fixture: TeamPageFixture; teamId: string }) {
  const other = opponentOf(fixture, teamId);
  return <EntityImage media={other.crest} kind="crest" name={other.name} size={20} />;
}

const RESULT_WORD: Record<'W' | 'D' | 'L', MessageKey> = {
  W: 'teamPage.row.won',
  D: 'teamPage.row.drawn',
  L: 'teamPage.row.lost',
};

/** The result from the club's side as a letter tile (the letter is the meaning, not the colour). */
function ResultTile({ locale, result }: { locale: string; result: 'W' | 'D' | 'L' }) {
  return (
    <ResultSquare result={result} testId="result-letter">
      {say(locale, FORM_KEY[result])}
    </ResultSquare>
  );
}

// ---------------------------------------------------------------------------
// The band's standing
// ---------------------------------------------------------------------------

/**
 * Where the club stands, at the end of the band (T-1499): the competition,
 * the place as an ordinal in the narrow display face and the points from
 * the matches on that table. Nothing when no table places the club; "Around
 * them" says so.
 *
 * On a phone (T-1741, D-362) it is one line under the club's name --
 * "Premier League · 1st · 24 pts from 9" -- so the band stays one row; from
 * 768px it is the three stacked lines at the band's end.
 */
export function BandStanding({
  page,
  locale,
  chosen = null,
}: {
  page: TeamPage;
  locale: string;
  /** The competition chosen on the chips (T-1764): the band reads its table when it places the club. */
  chosen?: TeamCompetition | null;
}) {
  const standing = mainStanding(page.competitions, page.team.id, chosen);
  if (standing === null) return null;
  const { entry, context, played } = standing;
  // Between the parts on the phone's one line; the stacked lines need none.
  const dot = (
    <span aria-hidden="true" className="text-muted md:hidden">
      ·
    </span>
  );
  return (
    <div
      className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 md:flex-col md:items-end"
      data-testid="band-standing"
    >
      <span className="text-sm text-muted">
        {entry.competition.short_name ?? entry.competition.name}
      </span>
      {dot}
      <span className="font-sans text-sm font-extrabold md:text-display-2 md:leading-none md:font-black md:font-stretch-condensed">
        {plural(pageLocale(locale), 'team.position', context.position).text}
      </span>
      {dot}
      <span className="text-sm text-muted">
        {played === null
          ? say(locale, 'teamPage.contextLine', {
              position: plural(pageLocale(locale), 'team.position', context.position).text,
              total: formatNumber(locale, context.total),
              points: formatNumber(locale, context.points),
            })
          : say(locale, 'teamPage.standing.points', {
              points: formatNumber(locale, context.points),
              played: formatNumber(locale, played),
            })}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recent results
// ---------------------------------------------------------------------------

/**
 * "Recent results" (T-1499): the last `RECENT_RESULTS` across competitions,
 * each a link to its match -- the day, the result tile, the opponent with
 * "v" or "at" and "home", the score from the club's side (its goals first,
 * at the line's start, D-276) and the competition. On a phone the day and
 * the competition go under the opponent, and the form leads the card.
 */
export function RecentResults({
  page,
  locale,
  timeZone,
}: {
  page: TeamPage;
  locale: string;
  timeZone: string;
}) {
  const teamId = page.team.id;
  const shown = page.results.slice(0, RECENT_RESULTS);
  const sides = shown.map((fixture) => ({ fixture, side: fromTeamSide(fixture, teamId) }));
  const letters = sides.flatMap(({ side }) => (side.result === null ? [] : [side.result]));
  return (
    <Card
      testId="recent-results"
      title={<Translated locale={locale} message="teamPage.recentResults" />}
      aside={<Translated locale={locale} message="teamPage.allCompetitions" />}
      flush
    >
      {shown.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted sm:px-5" data-testid="recent-results-empty">
          <Translated locale={locale} message="teamPage.noResults" />
        </p>
      ) : (
        <>
          {letters.length > 0 && (
            <div
              role="img"
              aria-label={say(locale, 'teamPage.form', {
                results: listText(
                  locale,
                  letters.map((letter) => say(locale, RESULT_WORD[letter])),
                ),
              })}
              className="flex gap-1.5 border-b border-default px-4 py-3 md:hidden"
              data-testid="form-strip"
            >
              {letters.map((letter, i) => (
                <ResultTile key={i} locale={locale} result={letter} />
              ))}
            </div>
          )}
          <ul className="flex flex-col">
            {sides.map(({ fixture, side }) => {
              const note = afterTimeNote(locale, fixture, teamId);
              const day = formatDate(locale, fixture.kickoff_at, timeZone, {
                weekday: 'short',
                day: 'numeric',
                month: 'short',
              });
              const year = yearOfMatch(locale, fixture.kickoff_at, timeZone);
              const competition = fixture.competition.short_name ?? fixture.competition.name;
              const mine = fixture.score === null ? null : side.home ? 'home' : 'away';
              return (
                <li
                  key={fixture.id}
                  className="border-b border-default last:border-b-0"
                  data-testid="match-line"
                >
                  <Link
                    href={`/${locale}/match/${fixture.id}`}
                    className="grid min-h-13 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2 text-sm hover:bg-surface-raised focus-visible:bg-surface-raised sm:px-5 md:grid-cols-[5.5rem_auto_minmax(0,1fr)_4rem_minmax(0,11rem)]"
                    data-testid="match-link"
                  >
                    <time dateTime={fixture.kickoff_at} className="hidden text-caption md:block">
                      {day}
                      {year !== null && ` ${year}`}
                    </time>
                    {side.result === null ? (
                      <span aria-hidden="true" className="size-6" />
                    ) : (
                      <ResultTile locale={locale} result={side.result} />
                    )}
                    <span className="flex min-w-0 flex-col">
                      <span className="flex min-w-0 items-center gap-2 font-semibold">
                        <OpponentCrest fixture={fixture} teamId={teamId} />
                        <span className="min-w-0 truncate">
                          <bdi>{opponentText(locale, fixture, teamId)}</bdi>
                          {side.home && (
                            <span className="font-normal text-caption">
                              {' '}
                              <Translated locale={locale} message="teamPage.atHome" />
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="text-xs text-caption md:hidden">
                        <bdi>{competition}</bdi> · {day}
                        {year !== null && ` ${year}`}
                        {note !== null && ` · ${note}`}
                      </span>
                      {note !== null && (
                        <span
                          className="hidden text-xs text-caption md:block"
                          data-testid="after-time-note"
                        >
                          {note}
                        </span>
                      )}
                    </span>
                    {fixture.score === null || mine === null ? (
                      <span className="text-caption">–</span>
                    ) : (
                      <Score
                        home={mine === 'home' ? fixture.score.home : fixture.score.away}
                        away={mine === 'home' ? fixture.score.away : fixture.score.home}
                        locale={locale}
                        className="font-sans text-base font-black font-stretch-condensed tabular-nums"
                        testId="match-score"
                      />
                    )}
                    <span className="hidden min-w-0 items-center gap-2 text-caption md:flex">
                      {fixture.competition.logo !== undefined && (
                        <EntityImage
                          media={fixture.competition.logo}
                          kind="logo"
                          name={fixture.competition.name}
                          size={20}
                        />
                      )}
                      <bdi className="min-w-0 truncate">{competition}</bdi>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {page.results.length > shown.length && (
            <div className="border-t border-default px-4 sm:px-5">
              <MoreLink href={teamTabHref(locale, teamId, 'results')}>
                <Translated locale={locale} message="teamPage.allResults" />
              </MoreLink>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Home and away
// ---------------------------------------------------------------------------

/**
 * The record tiles on a phone (T-2009): each column as wide as its figure
 * and words, spread across the card, so "برد · مساوی · شکست" keeps one line
 * at 375px where equal thirds left "شکست" alone on a second one. Logical
 * only: the columns follow the page's direction.
 */
export const RECORD_TILES = 'grid grid-cols-[repeat(3,auto)] justify-between gap-x-3 md:hidden';
/** A tile's words: when a column must still wrap (a narrower phone), its lines are even. */
export const TILE_LABEL = 'text-xs text-balance text-caption';

/**
 * "Premier League so far" (T-1499): the home and away record of one
 * competition, a row per split and a column per figure on a desktop (the
 * Club board's table, scrolling in its own box when narrow), tiles and the
 * sentence on which side the club does better on a phone (ClubPhone). The
 * figures are the API's, counted from the stored finished matches (T-632).
 */
export function RecordPanel({
  page,
  locale,
  chosen = null,
}: {
  page: TeamPage;
  locale: string;
  /** The competition chosen on the chips (T-1764); none is the club's league. */
  chosen?: TeamCompetition | null;
}) {
  const figures = recordFigures(page.competitions, page.splits, chosen);
  if (figures === null) {
    return (
      <Card testId="record" title={<Translated locale={locale} message="teamPage.splits" />}>
        <p className="text-sm text-muted" data-testid="record-empty">
          <Translated locale={locale} message="teamPage.noCompetition" />
        </p>
      </Card>
    );
  }
  const { entry, splits } = figures;
  const competition = entry.competition.short_name ?? entry.competition.name;
  const n = (value: number) => formatNumber(locale, value);
  const counted = splits !== null && splits.total.played > 0;
  const lean = counted ? homeAwayLean(locale, splits) : null;
  return (
    <Card
      testId="record"
      title={say(locale, 'teamPage.soFar', { competition })}
      aside={localDigits(locale, entry.season.label)}
    >
      {!counted ? (
        <p className="text-sm text-muted" data-testid="record-empty">
          <Translated locale={locale} message="teamPage.splitsEmpty" />
        </p>
      ) : (
        <>
          <div className={RECORD_TILES} data-testid="record-tiles">
            <span className="flex flex-col">
              <b className="font-sans text-display-1 leading-none font-black font-stretch-condensed tabular-nums">
                <ScorePair locale={locale}>
                  {n(splits.total.won)}-{n(splits.total.drawn)}-{n(splits.total.lost)}
                </ScorePair>
              </b>
              <span className={TILE_LABEL}>
                <Translated locale={locale} message="teamPage.tile.record" />
              </span>
            </span>
            <span className="flex flex-col">
              <b className="font-sans text-display-1 leading-none font-black font-stretch-condensed tabular-nums">
                <ScorePair locale={locale}>
                  {n(splits.total.goals_for)}:{n(splits.total.goals_against)}
                </ScorePair>
              </b>
              <span className={TILE_LABEL}>
                <Translated locale={locale} message="teamPage.tile.goals" />
              </span>
            </span>
            <span className="flex flex-col">
              <b className="font-sans text-display-1 leading-none font-black font-stretch-condensed tabular-nums">
                {n(splits.total.clean_sheets)}
              </b>
              <span className={TILE_LABEL}>
                <Translated locale={locale} message="teamPage.row.cleanSheets" />
              </span>
            </span>
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[32rem] text-center text-sm tabular-nums">
              <caption className="sr-only">
                {say(locale, 'teamPage.record.caption', {
                  name: page.team.localised_name ?? page.team.name,
                  competition,
                })}
              </caption>
              <thead>
                <tr className="text-xs text-caption">
                  <th scope="col" className="py-2 text-start font-semibold">
                    <span className="sr-only">
                      <Translated locale={locale} message="teamPage.figure" />
                    </span>
                  </th>
                  {SPLIT_RECORD_ROWS.map((row) => (
                    <th key={row.key} scope="col" className="px-1 py-2 font-semibold">
                      <Translated locale={locale} message={row.label} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SPLIT_COLUMNS.map((column) => (
                  <tr
                    key={column}
                    className={cx(
                      'border-t border-default',
                      column === 'total' && 'font-extrabold',
                    )}
                    data-testid={`record-${column}`}
                  >
                    <th scope="row" className="py-2.5 text-start font-bold">
                      <Translated locale={locale} message={SPLIT_COLUMN_KEY[column]} />
                    </th>
                    {SPLIT_RECORD_ROWS.map((row) => (
                      <td key={row.key} className="px-1 py-2.5">
                        {n(splits[column][row.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {lean !== null && (
            <p className="text-sm text-muted" data-testid="record-lean">
              {lean}
            </p>
          )}
          {splitNotes(locale, splits).map((note) => (
            <p key={note} className="text-xs text-muted">
              {note}
            </p>
          ))}
          <MoreLink href={teamTabHref(locale, page.team.id, 'stats')}>
            <Translated locale={locale} message="teamPage.splits" />
          </MoreLink>
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// The side column
// ---------------------------------------------------------------------------

/**
 * "Coming up" (T-1499): the `COMING_UP` matches after the next one (the
 * card above has that one), each with its day and kick-off in the reader's
 * zone, "v" or "at" the opponent, and the competition. A club with none
 * after the next says so.
 */
export function ComingUp({
  page,
  locale,
  timeZone,
  territory,
  freshness,
}: {
  page: TeamPage;
  locale: string;
  timeZone: string;
  territory: string | undefined;
  /** Beside the heading: how fresh a live list is (rule 4). */
  freshness: ReactNode;
}) {
  const teamId = page.team.id;
  const nextId = page.next_match?.id;
  // Only matches still to play (T-1560): a cancelled or postponed one is
  // listed with its status on the Fixtures tab, not "coming up"; so is one
  // still scheduled long after its kick-off (T-1710, D-343).
  const later = page.fixtures.filter(
    (f) => f.id !== nextId && stillToPlay(f.status) && !awaitingUpdate(f),
  );
  const shown = later.slice(0, COMING_UP);
  return (
    <Card
      testId="coming-up"
      title={<Translated locale={locale} message="teamPage.comingUp" />}
      aside={freshness}
      flush
    >
      {shown.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted sm:px-5" data-testid="coming-up-empty">
          <Translated locale={locale} message="teamPage.noFixtures" />
        </p>
      ) : (
        <>
          <ul className="flex flex-col">
            {shown.map((fixture) => (
              <li
                key={fixture.id}
                className="border-b border-default last:border-b-0"
                data-testid="match-line"
              >
                <Link
                  href={`/${locale}/match/${fixture.id}`}
                  className="grid min-h-13 grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-2.5 px-4 py-2 text-sm hover:bg-surface-raised focus-visible:bg-surface-raised"
                  data-testid="match-link"
                >
                  <When fixture={fixture} locale={locale} timeZone={timeZone} />
                  <span className="flex min-w-0 items-center gap-2">
                    <OpponentCrest fixture={fixture} teamId={teamId} />
                    <span className="min-w-0">
                      <b className="font-bold">
                        <bdi>{opponentText(locale, fixture, teamId)}</bdi>
                      </b>{' '}
                      <span className="text-caption">
                        · <bdi>{fixture.competition.short_name ?? fixture.competition.name}</bdi>
                      </span>
                      <OpponentLevelMark level={fixture.opponent_level} locale={locale} />
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="px-4 pt-2 text-xs text-muted">{zoneWords(locale, timeZone)}</p>
          <OpponentLevelNote levels={shown.map((f) => f.opponent_level)} locale={locale} />
          {page.fixtures.length > shown.length + (nextId === undefined ? 0 : 1) && (
            <div className="px-4">
              <MoreLink href={withTerritory(teamTabHref(locale, teamId, 'fixtures'), territory)}>
                <Translated locale={locale} message="teamPage.allFixtures" />
              </MoreLink>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/**
 * The top scorer (T-1499, T-1528, D-275): the club's leading scorer in one
 * competition from our recorded goals, with the photo we hold, everyone level
 * on the most named. With no goal recorded, or no goals sent, a sentence
 * under the badge -- never a scorer on nought.
 */
export function TopScorerCard({
  page,
  locale,
  chosen = null,
}: {
  page: TeamPage;
  locale: string;
  /** The competition chosen on the chips (T-1764); none is the club's league. */
  chosen?: TeamCompetition | null;
}) {
  const entry = topScorerEntry(page, chosen);
  const competition =
    entry === null ? null : (entry.competition.short_name ?? entry.competition.name);
  const scorers = entry?.scorers.data ?? null;
  const state = entry?.scorers.coverage ?? 'not_supplied';
  return (
    <section
      aria-labelledby="top-scorer-heading"
      className="flex min-w-0 items-center gap-3.5 rounded-card border border-default bg-surface p-4"
      data-testid="top-scorer"
      data-coverage={state}
    >
      {scorers !== null && scorers.length > 0 && (
        <EntityImage
          media={scorers[0]!.person.photo}
          kind="photo"
          name={scorers[0]!.person.name}
          size={48}
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="top-scorer-heading"
            className="text-xs font-extrabold text-caption uppercase ltr:tracking-wider"
          >
            {competition === null ? (
              <Translated locale={locale} message="teamPage.topScorer.title" />
            ) : (
              say(locale, 'teamPage.topScorer', { competition })
            )}
          </h2>
          <Coverage locale={locale} state={state} />
        </div>
        {scorers !== null && scorers.length > 0 ? (
          <>
            <p className="text-base font-extrabold">
              {scorers.map((s, i) => (
                <span key={s.person.id}>
                  {i > 0 && say(locale, 'competitionPage.list.separator')}
                  <Link
                    href={`/${locale}/player/${s.person.id}`}
                    className={inlineTargetClasses('hover:underline')}
                  >
                    <bdi>{s.person.name}</bdi>
                  </Link>
                </span>
              ))}
            </p>
            <p className="text-sm text-muted" data-testid="top-scorer-goals">
              {plural(pageLocale(locale), 'teamPage.topScorer.goals', scorers[0]!.goals).text}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted" data-testid="top-scorer-none">
            {entry === null || scorers === null
              ? say(locale, 'teamPage.topScorer.notSupplied')
              : say(locale, 'teamPage.topScorer.none', { competition: competition! })}
          </p>
        )}
      </div>
    </section>
  );
}

/** "Goalkeeper · No. 1", or what we have of it. */
function squadRole(locale: string, player: SquadPlayer): string {
  return [
    ...(player.position !== null ? [say(locale, PLAYER_POSITION_KEY[player.position])] : []),
    ...(player.shirt_number !== null
      ? [say(locale, 'playerPage.shirt', { number: formatNumber(locale, player.shirt_number) })]
      : []),
  ].join(' · ');
}

/**
 * The squad in the side column (T-1499): its coverage on the badge, the
 * first `OVERVIEW_SQUAD` in the Squad tab's order as links, and the whole
 * squad a tab away; with none on record the sentence the board shows, under
 * the badge.
 */
export function SquadCard({ page, locale }: { page: TeamPage; locale: string }) {
  const players = page.squad.data;
  const ordered = players === null ? [] : squadInOrder(locale, players);
  const shown = ordered.slice(0, OVERVIEW_SQUAD);
  return (
    <Card
      testId="squad"
      title={<Translated locale={locale} message="teamPage.squad" />}
      aside={<Coverage locale={locale} state={page.squad.coverage} />}
      flush={players !== null && players.length > 0}
    >
      {players === null || players.length === 0 ? (
        <p className="text-sm text-muted" data-testid="squad-empty">
          <Translated locale={locale} message="teamPage.noSquad" />
        </p>
      ) : (
        <>
          {squadIncomplete(players) && (
            <p className="px-4 pt-3 text-xs text-muted" data-testid="squad-incomplete">
              <Translated locale={locale} message="teamPage.squadIncomplete" />
            </p>
          )}
          <ul className="flex flex-col">
            {shown.map((player) => (
              <li
                key={player.person.id}
                className="border-b border-default last:border-b-0"
                data-testid="player"
              >
                <Link
                  href={`/${locale}/player/${player.person.id}`}
                  className="flex min-h-touch items-center justify-between gap-3 px-4 py-1.5 text-sm hover:bg-surface-raised focus-visible:bg-surface-raised"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {/* The photo we hold, or the lettered circle (T-1617). */}
                    <EntityImage
                      media={player.person.photo}
                      kind="photo"
                      name={player.person.name}
                      size={22}
                    />
                    <b className="min-w-0 truncate font-semibold">
                      <bdi>{player.person.name}</bdi>
                    </b>
                  </span>
                  <span className="shrink-0 text-xs text-caption">
                    {squadRole(locale, player)}
                    {player.on_loan && (
                      <>
                        {squadRole(locale, player) !== '' && ' · '}
                        <Translated locale={locale} message="teamPage.onLoan" />
                      </>
                    )}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="px-4">
            <MoreLink href={teamTabHref(locale, page.team.id, 'squad')}>
              <Translated locale={locale} message="teamPage.wholeSquad" count={ordered.length} />
            </MoreLink>
          </div>
        </>
      )}
    </Card>
  );
}

/**
 * The club's competitions as a row of chips (T-1764, D-379, the P5-4
 * board): server-rendered links (`?competition=<id>`, none for the default),
 * 44px tall, in the API's order -- the league first. The chosen one (the
 * default when none is asked) is `aria-current` and drawn with a thicker
 * border and heavier type, never by colour alone. A competition without a
 * table carries "cup, no table" in words, and when it is the chosen one the
 * sentence under the row says why it has no table. Not drawn for a club in
 * one competition: there is nothing to choose.
 */
export function CompetitionChips({
  page,
  locale,
  chosen = null,
  territory,
}: {
  page: TeamPage;
  locale: string;
  chosen?: TeamCompetition | null;
  /** A guest's territory, kept on the links as the tabs keep it. */
  territory: string | undefined;
}) {
  // One chip per competition, however many of its seasons the club is in.
  const competitions = chipCompetitions(page.competitions);
  if (competitions.length < 2) return null;
  const shown = shownCompetition(page.competitions, chosen)!;
  const noTable = noTableTag(shown);
  return (
    <nav
      aria-label={say(locale, 'teamPage.chips.label')}
      className="flex min-w-0 flex-col gap-2"
      data-testid="competition-chips"
    >
      {/* The row scrolls sideways on a phone, as the tab row does. */}
      <ul className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap">
        {competitions.map((entry) => {
          const on = entry.competition.id === shown.competition.id;
          const tag = noTableTag(entry);
          return (
            <li key={entry.season.id} className="shrink-0">
              <Link
                href={withTerritory(
                  teamCompetitionHref(locale, page.team.id, entry.competition.id, competitions),
                  territory,
                )}
                scroll={false}
                aria-current={on ? 'true' : undefined}
                className={cx(
                  'inline-flex min-h-touch items-center gap-2 rounded-pill ps-3 pe-3 text-sm whitespace-nowrap',
                  on
                    ? // The browser opens a scrolled row at the chosen chip.
                      'border-2 border-accent bg-brand/14 font-extrabold [scroll-initial-target:nearest]'
                    : 'border border-default bg-surface font-semibold hover:border-strong',
                )}
                data-testid="competition-chip"
                data-competition={entry.competition.id}
              >
                <bdi>{entry.competition.short_name ?? entry.competition.name}</bdi>
                {tag !== null && (
                  <span
                    className="rounded-pill bg-surface-raised px-1.5 text-xs font-semibold text-muted"
                    data-testid="competition-chip-tag"
                  >
                    <Translated locale={locale} message={tag} />
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      {noTable !== null && (
        <p className="text-sm text-muted" data-testid="competition-no-table">
          {say(
            locale,
            shown.competition.kind === 'friendly'
              ? 'teamPage.chips.friendlyNoTable'
              : 'teamPage.chips.cupNoTable',
            { competition: shown.competition.short_name ?? shown.competition.name },
          )}{' '}
          <Link
            href={tabHref(locale, shown.competition.id, shown.season, 'matches')}
            className={inlineTargetClasses('font-semibold text-accent hover:underline')}
          >
            <Translated locale={locale} message="teamPage.chips.rounds" />
          </Link>
        </p>
      )}
    </nav>
  );
}

/**
 * "Around them" (T-1499, from T-036): the club's row on each current table
 * and its neighbours -- place, name, points -- its own row tinted and in
 * bold, the table's coverage on the badge, the whole table a link away. A
 * competition whose table does not place the club says so. Since T-1764
 * (D-379) only a competition with a table gets a card, league first: a cup
 * played in knockout rounds is a chip, not a "not supplied" card. A cup with
 * group tables, or a continental cup whose league phase we do not hold, has
 * a table (code review, 2026-11-07): its card says the club's place is not
 * supplied, its full table a link away.
 */
export function AroundThem({ page, locale }: { page: TeamPage; locale: string }) {
  const teamId = page.team.id;
  const tables = tableCompetitions(page.competitions);
  if (tables.length === 0) return null;
  return (
    <div className="flex flex-col gap-5" data-testid="competitions">
      {tables.map((entry) => {
        const competition = entry.competition.short_name ?? entry.competition.name;
        const context = entry.context.data;
        const rows = context?.rows ?? [];
        return (
          <section
            key={entry.season.id}
            id={`table-${entry.season.id}`}
            aria-labelledby={`table-${entry.season.id}-heading`}
            className="flex min-w-0 flex-col overflow-hidden rounded-card border border-default bg-surface"
            data-testid="competition"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-default px-4 py-3">
              {/* The competition's logo before the heading (T-1617), where the API sent one. */}
              {entry.competition.logo !== undefined && (
                <EntityImage
                  media={entry.competition.logo}
                  kind="logo"
                  name={entry.competition.name}
                  size={20}
                />
              )}
              <h2
                id={`table-${entry.season.id}-heading`}
                className="me-auto min-w-0 text-sm font-extrabold"
              >
                <Translated locale={locale} message="teamPage.aroundThem" />
                <span className="font-semibold text-caption">
                  {' · '}
                  <bdi>{competition}</bdi>
                </span>
              </h2>
              <Coverage locale={locale} state={entry.context.coverage} />
            </div>
            {context === null || rows.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted">
                <Translated locale={locale} message="teamPage.noPosition" />
              </p>
            ) : (
              <table className="w-full text-sm tabular-nums">
                <caption className="sr-only">
                  {say(locale, 'teamPage.places', {
                    competition,
                    from: formatNumber(locale, rows[0]!.position),
                    to: formatNumber(locale, rows[rows.length - 1]!.position),
                  })}
                </caption>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">
                      <Translated locale={locale} message="competitionPage.col.team" />
                    </th>
                    <th scope="col">
                      <Translated locale={locale} message="competitionPage.col.pointsTitle" />
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const own = row.team.id === teamId;
                    return (
                      <tr
                        key={row.team.id}
                        className={cx(
                          'border-b border-default last:border-b-0',
                          own && 'bg-accent/10 font-extrabold',
                        )}
                        aria-current={own ? 'true' : undefined}
                      >
                        <td className="w-10 py-2 ps-4 text-caption">
                          {formatNumber(locale, row.position)}
                        </td>
                        <td className="py-2 pe-2">
                          <span className="flex min-w-0 items-center gap-2">
                            {/* Each row's crest (T-1617). */}
                            <EntityImage
                              media={row.team.crest}
                              kind="crest"
                              name={row.team.name}
                              size={20}
                            />
                            {own ? (
                              <bdi>{row.team.name}</bdi>
                            ) : (
                              <Link
                                href={`/${locale}/team/${row.team.id}`}
                                className={inlineTargetClasses('hover:underline')}
                              >
                                <bdi>{row.team.name}</bdi>
                              </Link>
                            )}
                          </span>
                        </td>
                        <td className="py-2 pe-4 text-end font-black font-stretch-condensed">
                          {formatNumber(locale, row.points)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            <div className="border-t border-default px-4">
              <MoreLink href={tabHref(locale, entry.competition.id, entry.season, 'table')}>
                <Translated locale={locale} message="competitionPage.fullTable" />
              </MoreLink>
            </div>
          </section>
        );
      })}
    </div>
  );
}
