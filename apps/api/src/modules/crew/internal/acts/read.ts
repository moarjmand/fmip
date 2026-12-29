import type { NewsSectionResponse, TeamPage } from '@fmip/contracts';
import type { CrewRequest } from '../caller';
import { type Doer, type Found, type Moment, shuffled } from '../moment';
import { draw } from '../plan';
import { inItsOrder, matchesFrom } from './matches';

/**
 * What one of the crew reads (T-2457, D-658). A page of the site is several
 * routes: each act opens one of them, so that a fault is found by its route.
 */
const read = (request: CrewRequest, target: Record<string, string> = {}): Found => ({
  target,
  act: { request },
});

const query = ({ persona }: Moment): { locale: string } => ({ locale: persona.language });

const pick = (moment: Moment, routes: readonly (readonly [string, number])[]): string =>
  draw(moment.roll, routes)!;

export const readHome: Doer = async (moment) => {
  const route = pick(moment, [
    ['GET /featured-matches', 2],
    ['GET /news/breaking', 2],
    ['GET /panels/latest', 2],
    ['GET /me/friends/predictions', 2],
    ['GET /me/feed', 3],
    ['GET /me/following', 1],
    ['GET /me/favourites', 1],
    ['GET /follow-suggestions', 1],
    ['GET /competitions/directory', 1],
    ['GET /highlights', 1],
  ]);
  if (route !== 'GET /panels/latest') return read({ route, query: query(moment) });
  // The first page asks for the talk of the matches it shows.
  const shown = inItsOrder(moment, await matchesFrom(moment, 1)).slice(0, 6);
  if (shown.length === 0) return { skip: 'no_match' };
  return read({ route, query: { fixture: shown.map((match) => match.id).join(',') } });
};

export const readMatch: Doer = async (moment) => {
  const matches = await matchesFrom(moment, 1);
  const live = matches.filter((match) => match.status === 'live');
  const from = moment.persona.mission === 'live_match' && live.length > 0 ? live : matches;
  const [match] = inItsOrder(moment, from);
  if (match === undefined) return { skip: 'no_match' };
  const route = pick(moment, [
    ['GET /fixtures/:id', 6],
    ['GET /fixtures/:id/competition-context', 2],
    ['GET /fixtures/:id/key-players', 1],
    ['GET /fixtures/:id/news', 1],
    ['GET /fixtures/:id/panel', 2],
    ['GET /fixtures/:id/community-analyses', 1],
    ['GET /fixtures/:id/viewing', 1],
  ]);
  return read({ route, params: { id: match.id }, query: query(moment) }, { fixture: match.id });
};

export const readStory: Doer = async (moment) => {
  const { stories } = await moment.see<NewsSectionResponse>({
    route: 'GET /news',
    query: query(moment),
  });
  const [story] = shuffled(moment.roll, stories.data ?? []);
  if (story === undefined) return { skip: 'no_story' };
  return read(
    { route: 'GET /news/stories/:id', params: { id: story.story_id }, query: query(moment) },
    { story: story.story_id },
  );
};

export const readTable: Doer = async (moment) => {
  const [competition] = shuffled(moment.roll, moment.persona.competitions);
  if (competition === undefined) return { skip: 'no_competition' };
  const route = pick(moment, [
    ['GET /competitions/:id/table', 4],
    ['GET /competitions/:id', 2],
    ['GET /competitions/:id/news', 1],
  ]);
  return read(
    { route, params: { id: competition.id }, query: query(moment) },
    { competition: competition.id },
  );
};

export const readTeam: Doer = async (moment) => {
  const [team] = shuffled(moment.roll, moment.persona.teams);
  if (team === undefined) return { skip: 'no_team' };
  const route = pick(moment, [
    ['GET /teams/:id', 5],
    ['GET /teams/:id/news', 1],
    ['GET /teams/:id/transfers', 1],
    ['GET /teams/:id/season-stats', 1],
  ]);
  return read({ route, params: { id: team.id }, query: query(moment) }, { team: team.id });
};

export const readPlayer: Doer = async (moment) => {
  const [team] = shuffled(moment.roll, moment.persona.teams);
  if (team === undefined) return { skip: 'no_team' };
  const page = await moment.see<TeamPage>({
    route: 'GET /teams/:id',
    params: { id: team.id },
    query: query(moment),
  });
  const [player] = shuffled(moment.roll, page.squad.data ?? []);
  if (player === undefined) return { skip: 'no_player' };
  return read(
    { route: 'GET /players/:id', params: { id: player.person.id }, query: query(moment) },
    { player: player.person.id },
  );
};

export const readNotifications: Doer = async (moment) =>
  read({ route: 'GET /me/notifications', query: query(moment) });

/** What people type into a search box and nobody tries: none of it may break the site. */
export const ODD_SEARCHES = [
  '%',
  "' OR 1=1 --",
  '<b>Real</b>',
  '⚽⚽⚽',
  '\u202eلاغم',
  'ي ك ة',
  '  arsenal  ',
  'á ß ø ñ',
  '0',
  'a',
  '\\',
  'x'.repeat(200),
  'پرسپولیس Persepolis ۲۰۲۶',
] as const;

export const search: Doer = async (moment) => {
  const { teams, competitions, mission } = moment.persona;
  const [known] = shuffled(moment.roll, [...teams, ...competitions]);
  const odd = mission === 'odd_input' ? 0.6 : 0.1;
  const words = known?.name ?? 'football';
  const q =
    moment.roll() < odd
      ? shuffled(moment.roll, ODD_SEARCHES)[0]!
      : // Half a name, as it is typed.
        words.slice(0, moment.roll() < 0.5 ? 4 : words.length);
  return {
    target: { q },
    act: {
      request: { route: 'GET /search', query: { q, ...query(moment) } },
      // Too short or too long is told in words; anything else is a fault.
      expects: ['validation'],
    },
  };
};
