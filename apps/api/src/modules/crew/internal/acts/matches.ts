import type { ScoreCard, ScoresResponse } from '@fmip/contracts';
import type { Moment } from '../moment';
import { shuffled } from '../moment';

const day = (at: Date): string => at.toISOString().slice(0, 10);

/** A match that began this long ago may still be played, extra time and penalties with it. */
const PLAYED_MS = 4 * 3_600_000;

/**
 * The matches of today and the next `days`, as the site lists them for this
 * member, and those of last night that may still be played: a day of the crew
 * ends at midnight UTC, and a match does not (T-2487).
 */
export async function matchesFrom(moment: Moment, days: number): Promise<ScoreCard[]> {
  const at = moment.now.getTime();
  const lastNight = new Date(at - PLAYED_MS);
  const answer = await moment.see<ScoresResponse>({
    route: 'GET /scores',
    query: {
      from: day(lastNight),
      to: day(new Date(at + days * 86_400_000)),
      timezone: 'UTC',
      locale: moment.persona.language,
    },
  });
  const midnight = Date.parse(day(moment.now));
  const since = Math.min(midnight, lastNight.getTime());
  return [...answer.pinned, ...answer.groups.flatMap((group) => group.fixtures)].filter(
    (match) => Date.parse(match.kickoff_at) >= since,
  );
}

/** How much a match is this one's: its teams most, then its competitions, and seldom any other. */
export function interest({ persona }: Moment, match: ScoreCard): number {
  const own = persona.teams.some(({ id }) => id === match.home.id || id === match.away.id);
  const league = persona.competitions.some(({ id }) => id === match.competition.id);
  const abroad = persona.mission === 'many_competitions' ? 1 : 0.1;
  return own ? 8 : league ? 3 : abroad;
}

/** Those matches in the order this one would open them today. */
export const inItsOrder = (moment: Moment, matches: readonly ScoreCard[]): ScoreCard[] =>
  shuffled(moment.roll, matches, (match) => interest(moment, match));
