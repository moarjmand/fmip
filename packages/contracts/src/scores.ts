/**
 * `GET /scores` (T-030): the scores list of blueprint 4.1. A date range in
 * the user's timezone, filters, matches grouped by country and competition,
 * favourites pinned above the standard list.
 *
 * Every card carries the coverage state of its season's scores module and
 * the time its data last changed (rules 3 and 4).
 *
 * The model's forecast summary, the community totals and the viewing
 * indicator (T-940, D-114) are deliberately not on this shape. Each is its own
 * product with its own batch route (`GET /forecasts/pre-kickoff`,
 * `GET /consensus`, `GET /viewing`), which the page asks once per page, and
 * the stream stays scores only. One payload holding two prediction products is
 * what rule 6 forbids.
 */

import type { CoverageState } from './coverage';
import type { EntityMedia } from './media';

export type FixtureStatus =
  | 'scheduled'
  | 'live'
  | 'finished'
  | 'postponed'
  | 'suspended'
  | 'cancelled'
  | 'abandoned'
  | 'awarded';

export interface ScoreLine {
  home: number;
  away: number;
}

/**
 * A finished match whose recorded goals do not add up to its result (T-1717,
 * D-347): neither number is shown as final. Derived by the API at read time
 * from the stored score and goal incidents, never stored; absent or null when
 * they agree, when no goal is recorded, or when the match is not finished.
 */
export interface ScoreDispute {
  /** The goals in the match's incidents, a shoot-out's kicks left out (D-322). */
  recorded_goals: number;
  /** The result the score gives, as a page shows it (D-317: after extra time). */
  reported: ScoreLine;
}

/**
 * Why a finished match's stored scores contradict one another (T-1819, D-414;
 * the data auditor's invariants of the same names, D-317):
 * - `ninety_exceeds_final` (R7): a side has more goals after ninety minutes
 *   (`full_time`) than after play (`current`);
 * - `extra_time_sum` (R1): with an extra-time line on record, the ninety
 *   minutes plus extra time is not the score after play.
 */
export type ScoreConflictReason = 'ninety_exceeds_final' | 'extra_time_sum';

/**
 * A finished match whose stored scores do not reconcile with each other
 * (T-1819, D-414, the maintainer's rule N3). The match's score coverage is
 * `limited` for this reason, and the API withholds the lines in conflict
 * (`current`, `full_time`, `extra_time` are `null`), so no surface prints a
 * definite score: neither of the two numbers is picked and none is invented
 * (rule 3). Derived at read time, never stored; a repaired score clears it.
 */
export interface ScoreConflict {
  coverage: 'limited';
  /** Every invariant the stored lines break, in the order above; never empty. */
  reasons: ScoreConflictReason[];
}

/**
 * Whether a finished match's stored lines contradict one another (T-1819,
 * D-414): the data auditor's R7 and R1 on the same rows. Null when they
 * reconcile, when a line is missing, or when the match is not `finished`.
 * The fixtures read model and the forecast evaluation answer both judge by it.
 */
export function scoreConflictOf(
  status: FixtureStatus | string,
  scores: { current: ScoreLine | null; full_time: ScoreLine | null; extra_time: ScoreLine | null },
): ScoreConflict | null {
  if (status !== 'finished') return null;
  const { current, full_time: ninety, extra_time: extra } = scores;
  if (current === null || ninety === null) return null;
  const reasons: ScoreConflictReason[] = [];
  if (ninety.home > current.home || ninety.away > current.away) {
    reasons.push('ninety_exceeds_final');
  }
  if (
    extra !== null &&
    (ninety.home + extra.home !== current.home || ninety.away + extra.away !== current.away)
  ) {
    reasons.push('extra_time_sum');
  }
  return reasons.length === 0 ? null : { coverage: 'limited', reasons };
}

/**
 * A shoot-out as a page may say it (T-2011, D-481), read from the stored
 * result and the kicks recorded for it.
 *
 * - `score`: the shoot-out's score to print, or `null` when only the winner
 *   is known. A stored 1–0 or 0–1 is the provider's winner flag, not a score
 *   (356 past shoot-outs, audit `aud-2026-12-03-04`), unless the recorded
 *   kicks add up to exactly it: no real shoot-out ends 1–0 short of every
 *   kick being taken, and the kicks are then the proof.
 * - `winner`: from the stored result alone, never from the kicks.
 * - `kicks`: `none` when no kick is recorded; `complete` when the scored
 *   kicks are the result side by side; `incomplete` otherwise (a kick the
 *   feed left out, `aud-2026-11-29-02`): the list is drawn and labelled so,
 *   and never decides anything.
 *
 * Null when there is no shoot-out result.
 */
export interface ShootoutReading {
  score: ScoreLine | null;
  winner: 'home' | 'away' | null;
  kicks: 'none' | 'complete' | 'incomplete';
}

/** One recorded event as the reading counts it: a `penalty_goal` is a scored kick, a `penalty_missed` a missed one, any other kind is no kick. */
export interface ShootoutKick {
  kind: string;
  side: 'home' | 'away' | null;
}

/** The fewest kicks a shoot-out that really ends 1-0 has (see `readShootout`). */
const SHOOTOUT_ONE_NIL_KICKS = 9;

export function readShootout(
  penalties: ScoreLine | null,
  kicks: readonly ShootoutKick[] | null,
): ShootoutReading | null {
  if (penalties === null) return null;
  // Only kicks count: a card or any other event marked in the shoot-out is
  // no kick, and never adds to the nine a 1-0 needs.
  const sided = (kicks ?? []).filter(
    (k) => k.side !== null && (k.kind === 'penalty_goal' || k.kind === 'penalty_missed'),
  );
  const scored = (side: 'home' | 'away') =>
    sided.filter((k) => k.side === side && k.kind === 'penalty_goal').length;
  const adds =
    sided.length > 0 && scored('home') === penalties.home && scored('away') === penalties.away;
  const flag =
    (penalties.home === 1 && penalties.away === 0) ||
    (penalties.home === 0 && penalties.away === 1);
  // A real 1-0 is decided only once the losing side has taken all five kicks
  // and the winner at least four: nine kicks at least. A single trailing
  // penalty of play is no proof.
  const proven = adds && sided.length >= SHOOTOUT_ONE_NIL_KICKS;
  const winner =
    penalties.home === penalties.away ? null : penalties.home > penalties.away ? 'home' : 'away';
  return {
    score: flag && !proven ? null : penalties,
    winner,
    // A winner flag the kicks do not prove is no complete list either: fewer
    // than nine kicks cannot be the whole of a shoot-out that ended 1-0.
    kicks: sided.length === 0 ? 'none' : adds && (!flag || proven) ? 'complete' : 'incomplete',
  };
}

/**
 * Whether a match not yet finished is still on the calendar (T-1560): it is
 * to be played, or is being played. A cancelled, abandoned or awarded match
 * will not be played, and a postponed one has lost its date, so none of them
 * is anyone's "next match" or "coming up". They stay in a fixture list, each
 * with its status said.
 */
export function stillToPlay(status: FixtureStatus | string): boolean {
  return status === 'scheduled' || status === 'live' || status === 'suspended';
}

/**
 * Freshness of a fixture's data (rule 4, T-083, D-045). A match in
 * progress whose data has not changed for this long is `stale`: the feed
 * is behind, and the page must say so instead of showing the last minute as
 * the current one. Not applicable (`null`) before kick-off or after the end.
 *
 * `awaiting_update` (T-1708, D-343): the status is still `scheduled` and the
 * kick-off was more than three hours ago -- longer than ninety minutes,
 * half-time, added time, extra time and a shoot-out together -- so the match's
 * state is not known and it is never shown as still to come. The API derives
 * it when it answers, and at once from the kick-off while the provider refuses
 * every request (T-2198, D-534) (`freshnessOf`, `AWAITING_UPDATE_AFTER_MS`); nothing is
 * stored. The rule lives there, not here: this package is in every page's
 * JavaScript, and a reader only needs the word.
 */
export const STALE_LIVE_AFTER_MS = 120_000;
export type Freshness = 'current' | 'stale' | 'awaiting_update';

/**
 * The minutes at which a match's stored clock stands still while the match
 * goes on (T-1394, D-209): the feed counts added time apart from the minute,
 * so the minute stays at 45 through first-half added time and the half-time
 * interval, at 90 through second-half added time and the break before extra
 * time, at 105 through the extra-time interval and at 120 through the
 * shoot-out.
 */
export const STOPPED_CLOCK_MINUTES: readonly number[] = [45, 90, 105, 120];

/**
 * The moment a live match's freshness is measured from (T-1394, D-209), in
 * ms since the epoch. Normally its last change (`last_updated_at`): in play
 * the minute moves, so a row unchanged for `STALE_LIVE_AFTER_MS` is a feed
 * that stopped. Where no clock moves the row -- the stored minute at one of
 * `STOPPED_CLOCK_MINUTES`, or the match suspended -- an unchanged row is
 * expected, so the time the provider's live list last answered with the
 * match in it (`live_answered_at`) counts too: half-time is not "behind"
 * while the provider is still answering, and is the moment it stops.
 */
export function liveFreshnessFrom(fixture: {
  status: FixtureStatus;
  minute?: number | null;
  last_updated_at: string;
  live_answered_at?: string | null;
}): number {
  const changed = Date.parse(fixture.last_updated_at);
  const stopped =
    fixture.status === 'suspended' ||
    (fixture.status === 'live' &&
      fixture.minute != null &&
      STOPPED_CLOCK_MINUTES.includes(fixture.minute));
  if (!stopped || fixture.live_answered_at == null) return changed;
  const answered = Date.parse(fixture.live_answered_at);
  return Number.isNaN(answered) ? changed : Math.max(changed, answered);
}

/**
 * With `?locale=` (T-1312), on this and on every answer that names a team, a
 * competition or a country as `{ id, name }`: `name` is the reader's where
 * one is written (the canonical name where none is), and an English
 * `short_name` is `null` beside a localised name.
 */
export interface ScoreCardTeam {
  id: string;
  name: string;
  short_name: string | null;
  code: string | null;
  /** The team's crest from our own origin (T-1320); absent where a builder does not attach media. */
  crest?: EntityMedia;
}

/** The incidents a list card shows: goals, red cards and VAR decisions. */
export type ScoreCardIncidentKind =
  | 'goal'
  | 'own_goal'
  | 'penalty_goal'
  | 'penalty_missed'
  | 'red_card'
  | 'second_yellow_card'
  | 'var';

export interface ScoreCardIncident {
  kind: ScoreCardIncidentKind;
  minute: number;
  added_time: number | null;
  /** The side credited; `null` for a VAR review that belongs to neither. */
  side: 'home' | 'away' | null;
  /** The player's display name, or `null` when the incident has no player. */
  player: string | null;
  /** A kick of a penalty shoot-out (T-1673, D-322), as on `MatchIncident`. */
  in_shootout?: boolean;
}

/**
 * Who linked a match to its stage (`fixture.stage_source`, T-2008, D-480):
 * the provider's feed, or an administrator by hand (T-2191).
 */
export type StageSource = 'provider' | 'editor';

export interface ScoreCard {
  id: string;
  /** ISO 8601, UTC. The page renders it in the user's timezone. */
  kickoff_at: string;
  status: FixtureStatus;
  /** Live display minute; `null` unless live. */
  minute: number | null;
  /**
   * The live match is at the half-time interval, as the feed last said
   * (T-1551, T-2435); `false` for every match that is not live. Optional: a
   * builder that does not read it says nothing.
   */
  at_half_time?: boolean;
  /**
   * The database has held this match in play or over (`fixture.first_live_at`
   * set, T-2026, D-493): predictions on it are locked whatever its kick-off
   * and status read now (T-2043, sec-2026-12-06-01). Optional: a builder that
   * does not read it says nothing.
   */
  ever_in_play?: boolean;
  competition: {
    id: string;
    name: string;
    short_name: string | null;
    country_id: string | null;
    /** The competition's logo from our own origin (T-1320). */
    logo?: EntityMedia;
  };
  season: { id: string; label: string };
  /**
   * `source`: who linked this match to the stage (`fixture.stage_source`,
   * T-2008, D-480). `editor`: an administrator did, and the provider's
   * `round` is not a second name for it (T-2191). Optional: a builder that
   * does not read it says nothing.
   */
  stage: { id: string; name: string; kind: string; source?: StageSource } | null;
  round: string | null;
  leg: 1 | 2 | null;
  home: ScoreCardTeam;
  away: ScoreCardTeam;
  scores: {
    current: ScoreLine | null;
    half_time: ScoreLine | null;
    full_time: ScoreLine | null;
    extra_time: ScoreLine | null;
    penalties: ScoreLine | null;
    aggregate: ScoreLine | null;
  };
  /** Players sent off so far, per side (red and second yellow). */
  red_cards: { home: number; away: number };
  /** Goals, red cards and VAR decisions in match order. */
  incidents: ScoreCardIncident[];
  venue: { id: string; name: string; city: string | null } | null;
  /** The season's scores-module coverage; `limited` when no profile is recorded. */
  coverage: CoverageState;
  /** When the fixture, its scores or its incidents last changed. */
  last_updated_at: string;
  /**
   * When the provider's live list last answered while this match was live
   * or suspended, changed or not (T-1394, D-209); null otherwise, or when no
   * answer is recorded. `liveFreshnessFrom` reads it where no clock moves.
   */
  live_answered_at?: string | null;
  /**
   * `stale` when live and unchanged for `STALE_LIVE_AFTER_MS` (see `liveFreshnessFrom`);
   * `awaiting_update` when still scheduled over three hours after kick-off (T-1708),
   * or at once while the provider refuses every request (T-2198, D-534); else `null`.
   */
  freshness: Freshness | null;
  /** The recorded goals disagree with the result (T-1717, D-347); see `ScoreDispute`. */
  score_dispute?: ScoreDispute | null;
  /**
   * The stored scores contradict each other (T-1819, D-414): the lines in
   * conflict are withheld, `coverage` is `limited`. See `ScoreConflict`.
   */
  score_conflict?: ScoreConflict | null;
  /** Ranked above the standard list because of the viewer's favourites. */
  pinned: boolean;
}

export interface ScoresGroup {
  /** `null` for continental and international competitions. */
  country: { id: string; name: string; code: string } | null;
  competition: {
    id: string;
    name: string;
    short_name: string | null;
    /** The competition's logo from our own origin, as its cards carry it (T-1321). */
    logo?: EntityMedia;
  };
  /** Kick-off order. */
  fixtures: ScoreCard[];
}

export type ScoresAgeFilter = 'senior' | 'youth';

/** The query as the API understood it, echoed so the page can show it. */
export interface ScoresFilters {
  /** Inclusive ISO dates, interpreted in `timezone`. */
  from: string;
  to: string;
  /** IANA name, e.g. `Asia/Tehran`. */
  timezone: string;
  live: boolean;
  /** Only fixtures involving something the viewer follows. Needs a session. */
  favourites: boolean;
  country_id: string | null;
  competition_id: string | null;
  stage_id: string | null;
  gender: 'men' | 'women' | null;
  age: ScoresAgeFilter | null;
}

export interface ScoresResponse {
  filters: ScoresFilters;
  generated_at: string;
  /** Cards in `pinned` plus cards in every group. */
  total: number;
  /** Favourite teams and competitions first; empty for a guest. */
  pinned: ScoreCard[];
  /** Grouped by competition, ordered by the viewer's follows, then country, then name. */
  groups: ScoresGroup[];
}
