import { Injectable } from '@nestjs/common';
import type {
  CoverageState,
  KeyPlayers,
  MatchCentre,
  ScoresFilters,
  ScoresResponse,
} from '@fmip/contracts';
import { FeedStateService } from '../feed-state/feed-state.service';
import { MediaService } from '../media/media.service';
import { ProfileService } from '../profile/profile.service';
import { arrange, onlyFollowed } from './internal/arrange';
import { FixtureChangeFeed } from './internal/change-feed';
import {
  absencesCovered,
  covered,
  derived,
  expectedGoalsCovered,
  lineupsDeclared,
} from './internal/covered';
import { owedByFeed, withFeedDelay } from './internal/feed-delay';
import { PostgresFixtureNoteStore } from './internal/fixture-note-store';
import { availabilityOf, keyPlayersSide, pickKeyPlayers } from './internal/key-players';
import { PostgresKeyPlayersStore, type TeamSeason } from './internal/key-players-store';
import { FORM_WINDOW, PostgresMatchCentreStore } from './internal/match-centre-store';
import { PostgresScoresStore, type ScoredRow } from './internal/scores-store';
import { scoreConflictOf, withheld } from './internal/score-conflict';
import { scoreDisputeOf } from './internal/score-dispute';

// The module's public surface. Other modules import from this file only.
export {
  MAX_RANGE_DAYS,
  dateIn,
  isTimeZone,
  parseScoresQuery,
  type ParsedScoresQuery,
} from './internal/scores-query';
export { covered, derived } from './internal/covered';
export { OWED_RESULT_WINDOW_MS } from './internal/feed-delay';
export { AWAITING_UPDATE_AFTER_MS, listFreshnessOf } from './internal/freshness';
export { FORM_WINDOW } from './internal/match-centre-store';

export type ScoresOutcome = { kind: 'ok'; response: ScoresResponse } | { kind: 'needs_session' };

/**
 * The fixtures boundary's read side: the scores list (T-030) and the match
 * centre (T-033).
 *
 * The viewer's favourites come from the profile boundary's public service;
 * this module never reads `followed_entity` itself.
 */
@Injectable()
export class FixturesService {
  constructor(
    private readonly store: PostgresScoresStore,
    private readonly centre: PostgresMatchCentreStore,
    private readonly profiles: ProfileService,
    private readonly keyPlayers_: PostgresKeyPlayersStore,
    private readonly media: MediaService,
    private readonly notes: PostgresFixtureNoteStore,
    private readonly changes: FixtureChangeFeed,
    private readonly feed: FeedStateService,
  ) {}

  /**
   * Calls `listener` with a fixture's id each time it moves -- its score,
   * status, line-up or events change (T-232) -- until the returned function
   * is called. "A fixture moved" is a fact this boundary owns; the chat
   * gateway refreshes a shared card from it (T-2166: through this method,
   * not the feed behind it, so no module imports the fixtures internals).
   */
  async onFixtureMoved(listener: (fixtureId: string) => void): Promise<() => void> {
    return this.changes.subscribe((change) => listener(change.fixtureId));
  }

  /** The cards as they read while the provider refuses every request (T-2198, D-534). */
  private withFeedState(rows: ScoredRow[]): ScoredRow[] {
    const refusedSince = this.feed.refusedSince();
    if (refusedSince === null) return rows;
    const now = new Date();
    return rows.map((row) => ({ ...row, card: withFeedDelay(row.card, refusedSince, now) }));
  }

  /** Each card's crests and competition logo from our own origin (T-1320), in one query. */
  private async withMedia(rows: ScoredRow[]): Promise<ScoredRow[]> {
    if (rows.length === 0) return rows;
    const index = await this.media.index({
      team: rows.flatMap(({ card }) => [card.home.id, card.away.id]),
      competition: rows.map(({ card }) => card.competition.id),
    });
    return rows.map((row) => ({
      ...row,
      card: {
        ...row.card,
        competition: { ...row.card.competition, logo: index.logo(row.card.competition.id) },
        home: { ...row.card.home, crest: index.crest(row.card.home.id) },
        away: { ...row.card.away, crest: index.crest(row.card.away.id) },
      },
    }));
  }

  /**
   * The scores list. `locale` is the reader's (`?locale=`): it picks the
   * competitions' order, that language's own when it states one (T-1391,
   * D-207); `null` reads the default order.
   */
  async scores(
    filters: ScoresFilters,
    viewerId: string | null,
    locale: string | null = null,
  ): Promise<ScoresOutcome> {
    if (filters.favourites && viewerId === null) return { kind: 'needs_session' };

    const prefs = viewerId === null ? null : await this.profiles.favouriteIds(viewerId);
    let rows = await this.store.list(filters, locale);
    if (filters.favourites && prefs !== null) rows = onlyFollowed(rows, prefs);
    rows = await this.withMedia(this.withFeedState(rows));

    const { pinned, groups } = arrange(rows, prefs);
    return {
      kind: 'ok',
      response: {
        filters,
        generated_at: new Date().toISOString(),
        total: rows.length,
        pinned,
        groups,
      },
    };
  }

  /**
   * A guest's scores answer (no session, so nothing pinned) with each
   * competition's stated place, `null` for none (D-154; the reader's
   * language's own order, D-207), for a boundary that ranks matches the way
   * the scores page does (T-1641's moments, D-299). The same read as
   * `scores()`: one query for the cards and one for their media.
   */
  async rankedScores(
    filters: ScoresFilters,
    locale: string | null = null,
  ): Promise<{ response: ScoresResponse; statedOrder: ReadonlyMap<string, number | null> }> {
    const rows = await this.withMedia(this.withFeedState(await this.store.list(filters, locale)));
    const { pinned, groups } = arrange(rows, null);
    return {
      response: {
        filters,
        generated_at: new Date().toISOString(),
        total: rows.length,
        pinned,
        groups,
      },
      statedOrder: new Map(rows.map((row) => [row.card.competition.id, row.competitionOrder])),
    };
  }

  /**
   * Everything the match centre needs from our own tables, each module
   * labelled with a coverage state (blueprint 4.3). Null for an unknown id.
   */
  async matchCentre(fixtureId: string): Promise<MatchCentre | null> {
    const head = await this.centre.header(fixtureId);
    if (head === null) return null;
    const { header, homeParticipantId, awayParticipantId, detailOwed } = head;

    const [
      coverage,
      incidents,
      statistics,
      lineups,
      players,
      expected,
      absences,
      homeForm,
      awayForm,
      meetings,
      notes,
    ] = await Promise.all([
      this.centre.coverage(header.season.id),
      this.centre.incidents(fixtureId, homeParticipantId),
      this.centre.statistics(homeParticipantId, awayParticipantId),
      this.centre.lineups(homeParticipantId, awayParticipantId),
      this.centre.playerStatistics(homeParticipantId, awayParticipantId),
      this.centre.expectedGoals(fixtureId, homeParticipantId, awayParticipantId),
      this.centre.availability(fixtureId),
      this.centre.form(header.home.id, header.kickoff_at, fixtureId),
      this.centre.form(header.away.id, header.kickoff_at, fixtureId),
      this.centre.headToHead(header.home.id, header.away.id, header.kickoff_at, fixtureId),
      this.notes.shown(fixtureId),
    ]);

    // Crests, the logo and the line-up photos from our own origin (T-1320).
    const media = await this.media.index({
      team: [header.home.id, header.away.id],
      competition: [header.competition.id],
      person: [...lineups.home, ...lineups.away].map((p) => p.id),
      venue: header.venue === null ? [] : [header.venue.id],
    });
    const withPhoto = <P extends { id: string }>(p: P) => ({ ...p, photo: media.photo(p.id) });
    // Stored scores that contradict each other (T-1819, D-414): the lines in
    // conflict are withheld and the score is `limited`; the goals-against-result
    // dispute (D-347) has no result left to judge then.
    const conflict = scoreConflictOf(header.status, header.scores);
    // The provider refusing every request owes this match its news (T-2198, D-534).
    const refused = owedByFeed(header, this.feed.refusedSince(), new Date());
    const fixture = {
      ...header,
      freshness:
        refused && header.status === 'scheduled' ? ('awaiting_update' as const) : header.freshness,
      scores: withheld(header.scores, conflict),
      // The recorded goals against the result, from the rows loaded above (T-1717, D-347).
      score_dispute:
        conflict === null ? scoreDisputeOf(header.status, header.scores, incidents.rows) : null,
      score_conflict: conflict,
      competition: { ...header.competition, logo: media.logo(header.competition.id) },
      home: { ...header.home, crest: media.crest(header.home.id) },
      away: { ...header.away, crest: media.crest(header.away.id) },
      venue:
        header.venue === null || header.venue.details === undefined
          ? header.venue
          : {
              ...header.venue,
              details: { ...header.venue.details, image: media.venue(header.venue.id) },
            },
    };
    const bothSides = lineups.home.length > 0 && lineups.away.length > 0;
    // A finished match whose detail has not been asked for yet is owed it: a
    // module with nothing in it there is `delayed`, not the provider declining
    // (T-102). A module that has rows says what the season says, as ever.
    const owed = (empty: boolean, declared: CoverageState): CoverageState =>
      detailOwed && empty ? 'delayed' : declared;
    return {
      fixture,
      timeline: covered(
        incidents.rows,
        incidents.rows.length === 0,
        owed(incidents.rows.length === 0, coverage.incidents),
        incidents.lastUpdatedAt,
      ),
      statistics: covered(
        statistics.rows,
        statistics.rows.length === 0,
        owed(statistics.rows.length === 0, coverage.statistics),
        statistics.lastUpdatedAt,
      ),
      lineups: covered(
        {
          home: lineups.home.map(withPhoto),
          away: lineups.away.map(withPhoto),
          unidentified: lineups.unidentified,
        },
        !bothSides,
        // A place the feed names but nobody has identified (T-2015, D-485)
        // leaves the line-up incomplete: never `available`.
        lineupsDeclared(owed(!bothSides, coverage.lineups), lineups.unidentified),
        lineups.lastUpdatedAt,
      ),
      // Asked is answered, even when the answer is nobody (T-103), unless the
      // provider does not report absences for this season at all; an empty
      // list says why (T-1364). The ingestion job asks about the next three days.
      availability: absencesCovered(
        absences,
        { status: header.status, kickoffAt: header.kickoff_at },
        new Date(),
      ),
      // Player numbers arrive with the team's statistics and have no season
      // profile of their own, so the team statistics' declared state stands in.
      player_statistics: covered(
        players.rows,
        players.rows.length === 0,
        owed(players.rows.length === 0, coverage.statistics),
        players.lastUpdatedAt,
      ),
      // Another source's figures, apart from the table above (T-1432, D-224).
      player_expected_goals: expectedGoalsCovered(
        expected,
        { status: header.status, kickoffAt: header.kickoff_at },
        new Date(),
      ),
      form: {
        home: derived(homeForm, FORM_WINDOW, homeForm[0]?.kickoff_at ?? null),
        away: derived(awayForm, FORM_WINDOW, awayForm[0]?.kickoff_at ?? null),
      },
      head_to_head: derived(meetings, FORM_WINDOW, meetings[0]?.kickoff_at ?? null),
      // This match's score is limited whatever the season declares (D-414).
      // Nor is it on time while the provider refuses every request (D-534).
      coverage:
        conflict !== null
          ? { ...coverage, scores: conflict.coverage }
          : refused
            ? { ...coverage, scores: 'delayed' as const }
            : coverage,
      // An editor's sourced statements (T-1987, D-473): beside the feed's
      // facts, never merged into them; the score and the status are as above.
      notes,
    };
  }

  /**
   * The match centre's key players (T-841, blueprint 4.2): per side, the
   * players with the most minutes in this competition's season before the
   * match (`pickKeyPlayers`), with their season figures and what the provider
   * said about this match (T-103). Null for an unknown fixture.
   */
  async keyPlayers(fixtureId: string): Promise<KeyPlayers | null> {
    const fixture = await this.keyPlayers_.fixture(fixtureId);
    if (fixture === null) return null;
    const [home, away, stored] = await Promise.all([
      this.keyPlayers_.teamSeason(fixture.season.id, fixture.home.id, fixture.kickoffAt),
      this.keyPlayers_.teamSeason(fixture.season.id, fixture.away.id, fixture.kickoffAt),
      this.centre.availability(fixtureId),
    ]);
    // An ask in a season the provider has no absences for is no answer: no
    // player is "not on the absence list" there (T-1364). Why nothing is
    // claimed is the match centre's own state for the match, from the same
    // rule, so the two modules never disagree (T-1371).
    const centre = absencesCovered(
      stored,
      { status: fixture.status, kickoffAt: fixture.kickoffAt },
      new Date(),
    );
    const absences =
      stored.notCovered && stored.rows.length === 0 ? { ...stored, askedAt: null } : stored;
    const side = (team: { id: string; name: string }, season: TeamSeason) =>
      keyPlayersSide(
        team,
        season,
        pickKeyPlayers(season.players).map((p) => ({
          ...p,
          availability: availabilityOf(p.id, absences.rows, absences.askedAt),
        })),
        season.lastUpdatedAt,
      );
    return {
      fixture_id: fixture.id,
      competition: fixture.competition,
      season: fixture.season,
      home: side(fixture.home, home),
      away: side(fixture.away, away),
      availability_asked_at: absences.askedAt,
      availability_gap: centre.gap ?? null,
    };
  }
}
