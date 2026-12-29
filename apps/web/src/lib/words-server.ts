import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { intlLocale } from '@/i18n/format';
import {
  EN,
  TRANSLATION_FILES,
  resolveMessages,
  type MessageKey,
  type PluralForms,
  type PluralKey,
} from '@/i18n/messages';
import { FORECAST_BAR_KEYS, type ForecastBarWords } from '@/components/forecast-receipt';
import { STAGE_KEYS } from '@/lib/stage-label';
import type { ClientPlural, ClientWords } from '@/lib/words';

/**
 * The words the live surfaces need, resolved on the server for the reader's
 * locale and handed to their client components (T-1303, T-1040). Server
 * only: it reads the catalogues. The lists are the whole vocabulary of the
 * scores list and the match centre's live part; a key a client component
 * uses and this list lacks is a type error there.
 */

/** A plural's forms in `locale`, or the English marked `untranslated`, as `plural()` chooses. */
export function resolvePlural(locale: string, key: PluralKey): ClientPlural {
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const source = EN[key] as PluralForms;
  if (resolved === DEFAULT_LOCALE) {
    return { forms: source, rules: intlLocale(DEFAULT_LOCALE), status: 'source' };
  }
  const entry = (TRANSLATION_FILES as Partial<Record<Locale, (typeof TRANSLATION_FILES)['fa']>>)[
    resolved
  ]?.[key];
  const forms = entry?.forms;
  const has = forms !== undefined && typeof forms.other === 'string' && forms.other !== '';
  return has
    ? { forms: forms as ClientPlural['forms'], rules: intlLocale(resolved), status: 'translated' }
    : { forms: source, rules: intlLocale(DEFAULT_LOCALE), status: 'untranslated' };
}

function resolveWords<K extends MessageKey, P extends PluralKey>(
  locale: string,
  keys: readonly K[],
  plurals: readonly P[],
): ClientWords<K, P> {
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return {
    locale,
    m: resolveMessages(resolved, keys),
    p: Object.fromEntries(plurals.map((key) => [key, resolvePlural(locale, key)])) as Record<
      P,
      ClientPlural
    >,
  };
}

/** A live fixture's status cell and a coverage state: both surfaces say them. */
const STATUS_KEYS = [
  'status.live',
  'status.behind',
  'status.fullTime',
  'status.afterExtraTime',
  'status.penalties',
  'status.halfTime',
  'status.interval',
  'status.regularTime',
  'status.onPitch',
  'status.aggregate',
  'status.postponed',
  'status.suspended',
  'status.cancelled',
  'status.abandoned',
  'status.awarded',
  'status.awaitingUpdate',
  'status.coverage.available',
  'status.coverage.limited',
  'status.coverage.notSupplied',
  'status.coverage.delayed',
] as const;

/** The freshness line and the screen reader's announcements, on both surfaces. */
const LIVE_KEYS = [
  'scores.live.connecting',
  'scores.live.updated',
  'scores.live.stale',
  'scores.live.staleAt',
  'scores.live.unavailable',
  // The freshness stamp (T-1388): "Last checked 8 sec ago · may be behind".
  'freshness.checked',
  'freshness.behind',
  'scores.announce.kickOff',
  'scores.announce.fullTime',
  'scores.announce.awarded',
  'scores.announce.status',
  'scores.announce.scoreLine',
  'scores.announce.against',
  'scores.announce.corrected',
  'scores.announce.goal',
  'scores.announce.redCard',
] as const;

/** A goal, a card, a change: named the same on the card and in the timeline. */
const INCIDENT_KEYS = [
  'matchCentre.incident.goal',
  'matchCentre.incident.ownGoal',
  'matchCentre.incident.penaltyGoal',
  // A penalty scored in play; a shoot-out's kick keeps "Penalty" (D-322, D-396).
  'matchCentre.incident.penaltyGoalInPlay',
  'matchCentre.incident.penaltyMissed',
  'matchCentre.incident.yellowCard',
  'matchCentre.incident.secondYellow',
  'matchCentre.incident.redCard',
  'matchCentre.incident.substitution',
  'matchCentre.incident.var',
] as const;

export const SCORES_KEYS = [
  ...STATUS_KEYS,
  ...LIVE_KEYS,
  ...INCIDENT_KEYS,
  ...STAGE_KEYS,
  'scores.empty',
  'scores.liveEmpty',
  'scores.filteredEmpty',
  'scores.filter.clear',
  'scores.favourites',
  'scores.loadedAt',
  'scores.updated',
  'scores.updatedBetween',
  'scores.unchangedSince',
  // The title row's clock when nothing listed is in play (T-1778, D-385).
  'scores.checkedAt',
  'scores.card.leg',
  'scores.card.aggregate',
  'scores.card.penalties',
  'scores.card.penaltiesWinner',
  'scores.card.kick',
  'scores.card.redCard',
  'scores.card.oneListing',
  'scores.card.behind',
  // A match stopped, or held in play without an answer (T-2022, D-491).
  'scores.card.suspendedAt',
  'scores.card.suspendedScore',
  'scores.card.suspendedMinute',
  'scores.card.resumesAt',
  'scores.card.awaitingInPlay',
  'scores.card.awaitingInPlayNever',
  // A result the recorded goals disagree with (T-1717, D-347).
  'matchCentre.scoreUnclear',
  'scores.card.details',
  'scores.card.kickoff',
  'scores.card.coverage',
  'scores.card.watch',
  'scores.card.nothingListed',
  'scores.card.noSchedule',
  'scores.card.chooseTerritory',
  'scores.card.unreachable',
  'scores.card.notLoaded',
  'scores.card.lineUnreachable',
  'scores.card.lineNotLoaded',
  'scores.card.draw',
  'scores.card.model.label',
  'scores.card.model.version',
  'scores.card.model.noProbabilities',
  'scores.card.model.couldNotAnswer',
  'scores.card.model.noneBefore',
  'scores.card.model.notYet',
  'scores.card.community.label',
  // The match row and its preview (T-1496).
  'forecastBar.label',
  // What happened, said in the row bar's accessible name (T-1749).
  'forecastBar.happened',
  'scores.unpickedEmpty',
  'scores.row.pick',
  'scores.row.picked',
  'scores.row.view',
  'scores.row.pickLabel',
  'scores.row.pickedLabel',
  'scores.row.viewLabel',
  'scores.row.modelNotLoaded',
  'scores.row.communitySealed',
  'forecast.reason.teamNotMapped',
  'forecast.reason.noHistory',
  'forecast.reason.divisionNotLoaded',
  'forecast.reason.competitionNotMapped',
  'forecast.reason.crossCompetition',
  'forecast.reason.modelUnreachable',
  'forecast.reason.contractViolation',
] as const;

export const SCORES_PLURALS = [
  'scores.card.redCards',
  'scores.card.listings',
  'scores.card.community.sample',
  'scores.card.community.belowFloor',
] as const;

export type ScoresWords = ClientWords<
  (typeof SCORES_KEYS)[number],
  (typeof SCORES_PLURALS)[number]
>;

export function scoresWords(locale: string): ScoresWords {
  return resolveWords(locale, SCORES_KEYS, SCORES_PLURALS);
}

export const MATCH_KEYS = [
  ...STATUS_KEYS,
  ...LIVE_KEYS,
  ...INCIDENT_KEYS,
  ...STAGE_KEYS,
  // What a VAR review decided, in the timeline (T-1378).
  'matchCentre.incidentDetail.goalCancelled',
  'matchCentre.incidentDetail.goalConfirmed',
  'matchCentre.incidentDetail.penaltyAwarded',
  'matchCentre.incidentDetail.penaltyCancelled',
  'matchCentre.incidentDetail.penaltyConfirmed',
  'matchCentre.incidentDetail.cardUpgraded',
  'matchCentre.incidentDetail.cardCancelled',
  'scores.card.leg',
  'scores.card.kickoff',
  'matchCentre.group',
  // The marker after an own goal's minute in the band (T-2122).
  'matchCentre.scorers.ownGoal',
  'matchCentre.behind',
  'matchCentre.neutralVenue',
  'matchCentre.referee',
  'matchCentre.attendance',
  // The ground's card (T-1438).
  'matchCentre.venue.title',
  'matchCentre.venue.capacity',
  'matchCentre.venue.surface.grass',
  'matchCentre.venue.surface.artificial',
  'matchCentre.venue.surface.hybrid',
  'matchCentre.venue.notSupplied',
  'matchCentre.venue.notYet',
  'matchCentre.lastUpdate',
  'matchCentre.lastChecked',
  'matchCentre.onThisPage',
  'matchCentre.nav.timeline',
  'matchCentre.nav.stats',
  'matchCentre.nav.context',
  'matchCentre.lineups',
  'matchCentre.keyPlayers.title',
  'forecast.title',
  'matchCentre.nav.analysis',
  'matchCentre.nav.community',
  'matchCentre.nav.discussion',
  'nav.watch',
  'nav.news',
  'matchCentre.timeline',
  'matchCentre.statistics',
  'matchCentre.playerStatistics',
  'matchCentre.recentForm',
  'matchCentre.headToHead',
  'player.availability.title',
  'matchCentre.coverage',
  'matchCentre.moduleCoverage',
  'matchCentre.notYet',
  'matchCentre.moduleDelayed',
  'matchCentre.moduleNotSupplied',
  'matchCentre.lineupsNotYet',
  'matchCentre.absencesNotCovered',
  'matchCentre.absencesNotYet',
  'matchCentre.assist',
  'matchCentre.stat.possession',
  'matchCentre.stat.shots',
  'matchCentre.stat.shotsOnTarget',
  'matchCentre.stat.shotsOffTarget',
  'matchCentre.stat.blockedShots',
  'matchCentre.stat.corners',
  'matchCentre.stat.offsides',
  'matchCentre.stat.fouls',
  'matchCentre.stat.yellowCards',
  'matchCentre.stat.redCards',
  'matchCentre.stat.passes',
  'matchCentre.stat.passesAccurate',
  'matchCentre.stat.passAccuracy',
  'matchCentre.stat.saves',
  'matchCentre.stat.expectedGoals',
  'matchCentre.xgNotSupplied',
  // "Stats updated 2 min ago" under a live match's statistics (T-1782).
  'matchCentre.statsUpdated',
  'matchCentre.playerColumn',
  'matchCentre.playerStatistics.scroll',
  'matchCentre.playerStatistics.region',
  'matchCentre.player.minutes',
  'matchCentre.player.rating',
  'matchCentre.player.goals',
  'matchCentre.player.assists',
  'matchCentre.player.shots',
  'matchCentre.player.keyPasses',
  'matchCentre.player.tackles',
  'matchCentre.expectedGoals',
  'matchCentre.expectedGoals.note',
  'matchCentre.expectedGoals.none',
  'matchCentre.expectedGoals.unplaced',
  'matchCentre.expectedGoals.region',
  'matchCentre.expectedGoals.xg',
  'matchCentre.expectedGoals.xa',
  'matchCentre.expectedGoals.xgot',
  'matchCentre.noAbsences',
  'matchCentre.noAbsencesAsked',
  'player.availability.stale',
  'matchCentre.out',
  'matchCentre.doubtful',
  // Who will miss the match, in our words (T-1601, T-1626), and when the feed
  // was asked; the line-ups' badge before kick-off (T-1627).
  'matchCentre.absencesAsked',
  'player.availability.kind.injury',
  'player.availability.kind.suspension',
  'player.availability.kind.illness',
  'player.availability.kind.other',
  'matchCentre.absenceReason.injury',
  'matchCentre.absenceReason.knee',
  'matchCentre.absenceReason.muscle',
  'matchCentre.absenceReason.thigh',
  'matchCentre.absenceReason.hamstring',
  'matchCentre.absenceReason.groin',
  'matchCentre.absenceReason.calf',
  'matchCentre.absenceReason.ankle',
  'matchCentre.absenceReason.achilles',
  'matchCentre.absenceReason.foot',
  'matchCentre.absenceReason.heel',
  'matchCentre.absenceReason.toe',
  'matchCentre.absenceReason.leg',
  'matchCentre.absenceReason.hip',
  'matchCentre.absenceReason.pelvis',
  'matchCentre.absenceReason.back',
  'matchCentre.absenceReason.abdomen',
  'matchCentre.absenceReason.chest',
  'matchCentre.absenceReason.ribs',
  'matchCentre.absenceReason.shoulder',
  'matchCentre.absenceReason.collarbone',
  'matchCentre.absenceReason.arm',
  'matchCentre.absenceReason.wrist',
  'matchCentre.absenceReason.hand',
  'matchCentre.absenceReason.head',
  'matchCentre.absenceReason.eye',
  'matchCentre.absenceReason.tendon',
  'matchCentre.absenceReason.lower_body',
  'matchCentre.absenceReason.upper_body',
  'matchCentre.absenceReason.knock',
  'matchCentre.absenceReason.fracture',
  'matchCentre.absenceReason.surgery',
  'matchCentre.absenceReason.concussion',
  'matchCentre.absenceReason.hernia',
  'matchCentre.absenceReason.illness',
  'matchCentre.absenceReason.heart',
  'matchCentre.absenceReason.health',
  'matchCentre.absenceReason.red_card',
  'matchCentre.absenceReason.yellow_cards',
  'matchCentre.absenceReason.suspended',
  'matchCentre.absenceReason.doping',
  'matchCentre.absenceReason.inactive',
  'matchCentre.absenceReason.off_roster',
  'matchCentre.absenceReason.lacking_fitness',
  'matchCentre.absenceReason.coach_decision',
  'matchCentre.absenceReason.rest',
  'matchCentre.absenceReason.personal',
  'matchCentre.absenceReason.overload',
  'matchCentre.absenceReason.loan_agreement',
  'matchCentre.absenceReason.international_duty',
  'matchCentre.absenceReason.disciplinary',
  'matchCentre.coach',
  'matchCentre.captain',
  'matchCentre.bench',
  'matchCentre.noForm',
  'matchCentre.form.won',
  'matchCentre.form.drawn',
  'matchCentre.form.lost',
  'matchCentre.form.versus',
  'matchCentre.form.at',
  'matchCentre.module.scores',
  'matchCentre.module.incidents',
  'matchCentre.module.lineups',
  'matchCentre.module.statistics',
  'matchCentre.module.standings',
  'matchCentre.module.availability',
  'matchCentre.module.advancedStatistics',
  // The Hybrid match centre (T-1384): the phone's tabs, the key events and
  // the line-ups on a pitch.
  'matchCentre.tab.summary',
  'matchCentre.tab.predictions',
  'matchCentre.keyEvents',
  'matchCentre.kickedOff',
  'matchCentre.subOn',
  'matchCentre.subOff',
  'matchCentre.fixtureTitle',
  // The compact score bar (T-1742): "Everton v Coventry" before kick-off.
  'home.versus',
  // The phone's freshness line and its details (T-1743).
  'matchCentre.freshness.checked',
  'matchCentre.freshness.stale',
  'matchCentre.freshness.details',
  'matchCentre.kickoffIn',
  'matchCentre.shootout',
  'matchCentre.noEventsYet',
  'matchCentre.lineups.pitchLabel',
  'matchCentre.lineups.pitchNote',
  'matchCentre.lineups.pitchNoteGrid',
  'matchCentre.lineups.pitchNoteMixed',
  'matchCentre.lineups.bothSides',
  'matchCentre.lineups.bothSidesNote',
  'matchCentre.lineups.noFormation',
  'matchCentre.lineups.noRoles',
  'matchCentre.lineups.short',
  // T-2015 (D-485): a place the data source names but nobody has identified.
  'matchCentre.lineups.unidentified',
  'matchCentre.lineups.unidentifiedNote',
  'matchCentre.lineups.linesUnknown',
  'matchCentre.lineups.mismatch',
  // The Stadiomind match centre (T-1497): the axis, the live "Not in yet"
  // state and the best rated.
  'matchCentre.axis',
  'matchCentre.notInYet',
  'matchCentre.notInYetWhy',
  'matchCentre.fromKickoffWhy',
  // Before kick-off, the one card of what will come (T-1745, D-366).
  'matchCentre.coming.title',
  'matchCentre.coming.atKickoff',
  'matchCentre.coming.limited',
  'matchCentre.coming.limitedWhy',
  'matchCentre.coming.notSupplied',
  'matchCentre.coming.notSuppliedWhy',
  // After the match, the one line of what it has no data for (T-2284, D-572).
  'matchCentre.absent.title',
  'summary.title',
  // The absences grouped by status and reason, a long group folded (T-1746).
  'matchCentre.absences.group',
  'matchCentre.absences.groupPlain',
  'matchCentre.absences.more',
  'matchCentre.absences.names',
  'matchCentre.notPlayed',
  'matchCentre.notPlayedWhy',
  'matchCentre.topRated',
  'matchCentre.bestSix',
  'matchCentre.minutesPlayed',
  'matchCentre.ratingsNote',
  // The stats groups, the tables' legend, the team-only xG sentence and the
  // line-up marks are said on the server only (`match-stats-panels.tsx`).
] as const;

export type MatchWords = ClientWords<(typeof MATCH_KEYS)[number]>;

export function matchWords(locale: string): MatchWords {
  return resolveWords(locale, MATCH_KEYS, []);
}

/** The model's forecast bar (T-1388), for a server page or a client card alike. */
export function forecastBarWords(locale: string): ForecastBarWords {
  return resolveWords(locale, FORECAST_BAR_KEYS, []).m;
}
