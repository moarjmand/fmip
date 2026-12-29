import type { ScoreCard, ScoresResponse } from '@fmip/contracts';
import type { Moment } from '../moment';
import { shuffled } from '../moment';

const day = (at: Date): string => at.toISOString().slice(0, 10);

/** The matches of today and the next `days`, as the site lists them for this member. */
export async function matchesFrom(moment: Moment, days: number): Promise<ScoreCard[]> {
  const to = new Date(moment.now.getTime() + days * 86_400_000);
  const answer = await moment.see<ScoresResponse>({
    route: 'GET /scores',
    query: {
      from: day(moment.now),
      to: day(to),
      timezone: 'UTC',
      locale: moment.persona.language,
    },
  });
  return [...answer.pinned, ...answer.groups.flatMap((group) => group.fixtures)];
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
