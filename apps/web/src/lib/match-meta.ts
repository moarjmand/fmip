import { scoreConflictOf, type MatchHeader, type ScoreLine } from '@fmip/contracts';
import { formatDate, formatNumber, localDigits } from '@/i18n/format';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { interpolate, t, withoutIsolates, type MessageKey } from '@/i18n/messages';
import { defaultTimeZone, zoneWords } from './reader-time-zone';
import { resultLine } from './scores';

/** What the match page's description is built from: the header, nothing else. */
export type MetaFixture = Pick<
  MatchHeader,
  'kickoff_at' | 'status' | 'competition' | 'season' | 'home' | 'away' | 'scores'
>;

/**
 * The match page's meta description (T-2004, finding seo-2026-11-09-02): one
 * sentence a search snippet or a chat app's card can show as it is -- the
 * teams, the competition and season, and where the match stands, with the
 * day and kick-off in words in the site's zone for the locale (UK time on
 * `/en`, Tehran time on `/fa`, D-207, D-337), never the raw ISO stamp.
 *
 * - **Upcoming and live**: the kick-off, day and clock, with the zone
 *   named -- and nothing more for a live match: a snippet or a card outlives
 *   the minute it was read in, so neither its score nor "live now" is said
 *   (rule 4). The kick-off stays true after the final whistle.
 * - **Finished**: the result (after extra time when there was some, and the
 *   shoot-out's winner), and the day. No score when there is none, or when
 *   the stored lines contradict each other (`scoreConflictOf`): the sentence
 *   then says the match is over without inventing a number (rule 3).
 * - **Postponed, suspended, cancelled, abandoned, awarded**: said in words.
 *
 * The usual pitch of the page ("Line-ups, statistics, ...") follows only
 * while the whole stays within `DESCRIPTION_LIMIT`, the length a search
 * snippet shows; the facts are never cut for it.
 *
 * Metadata is copied, not laid out, so the text carries no bidi isolates;
 * numbers are in the locale's digits as everywhere else on `/fa`.
 */
/** The length a search snippet shows (the team's SEO check holds 50 to 160). */
export const DESCRIPTION_LIMIT = 160;

export function matchMetaDescription(locale: string, f: MetaFixture): string {
  const l: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const zone = defaultTimeZone(l);
  const say = (key: MessageKey, params: Record<string, string> = {}): string =>
    interpolate(t(l, key), params);

  // ICU writes a Persian full date year first with a Latin comma
  // («۱۴۰۵ آذر ۱۰, سه‌شنبه»), so on `/fa` the day and the year are asked
  // apart and joined the way the sentence reads: «سه‌شنبه ۱۰ آذر ۱۴۰۵».
  const day =
    l === 'fa'
      ? `${formatDate(l, f.kickoff_at, zone, { weekday: 'long', day: 'numeric', month: 'long' })} ${formatDate(l, f.kickoff_at, zone, { year: 'numeric' })}`
      : formatDate(l, f.kickoff_at, zone, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
  const clock = formatDate(l, f.kickoff_at, zone, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const kickoff = `${day}${l === 'fa' ? '، ' : ', '}${clock} ${zoneWords(l, zone)}`;
  const score = (line: ScoreLine): string =>
    `${formatNumber(l, line.home)}–${formatNumber(l, line.away)}`;

  const settled =
    f.status === 'finished' && scoreConflictOf(f.status, f.scores) === null
      ? resultLine(f.scores)
      : null;
  const match =
    settled === null
      ? say('matchCentre.fixtureTitle', { home: f.home.name, away: f.away.name })
      : say('matchCentre.metaResult', {
          home: f.home.name,
          away: f.away.name,
          score: score(settled),
        });

  const status = ((): string => {
    switch (f.status) {
      case 'scheduled':
      case 'live':
        return say('matchCentre.metaUpcoming', { kickoff });
      case 'finished': {
        const ended = say(
          f.scores.extra_time !== null ? 'matchCentre.metaExtraTime' : 'matchCentre.metaFinal',
          { day },
        );
        const shootout = f.scores.penalties;
        if (settled === null || shootout === null || shootout.home === shootout.away) return ended;
        const winner = shootout.home > shootout.away ? f.home.name : f.away.name;
        const kicks: ScoreLine =
          shootout.home > shootout.away ? shootout : { home: shootout.away, away: shootout.home };
        return say('matchCentre.metaShootout', {
          status: ended,
          team: winner,
          score: score(kicks),
        });
      }
      case 'postponed':
        return say('matchCentre.metaPostponed', { kickoff });
      case 'suspended':
        return say('matchCentre.metaSuspended', { kickoff });
      case 'cancelled':
        return say('matchCentre.metaCancelled', { kickoff });
      case 'abandoned':
        return say('matchCentre.metaAbandoned', { kickoff });
      case 'awarded':
        return say('matchCentre.metaAwarded', { day });
    }
  })();

  const season = f.season.label.trim();
  const competition =
    season === '' ? f.competition.name : `${f.competition.name} ${localDigits(l, season)}`;
  const facts = withoutIsolates(say('matchCentre.metaDescription', { match, competition, status }));
  const whole = `${facts} ${say('matchCentre.metaMore')}`;
  return whole.length <= DESCRIPTION_LIMIT ? whole : facts;
}
