import type {
  FollowingResponse,
  FollowStatus,
  NewsSectionResponse,
  OwnProfile,
  SavedArticlesResponse,
} from '@fmip/contracts';
import { type Doer, type Moment, shuffled } from '../moment';
import type { CrewLanguage } from '../persona';
import { nameOfTeam } from './rooms';

/** What one of the crew follows, keeps, and says of itself (T-2457, D-658). */

const listed = ({ see, persona }: Moment): Promise<FollowingResponse> =>
  see<FollowingResponse>({ route: 'GET /me/following', query: { locale: persona.language } });

/** The next of its own teams and competitions it does not follow yet. */
export const follow: Doer = async (moment) => {
  const { items } = await listed(moment);
  const has = new Set(items.map((item) => item.entity_id));
  const { teams, competitions } = moment.persona;
  const [next] = [
    ...teams.map(({ id }) => ({ type: 'team', id })),
    ...competitions.map(({ id }) => ({ type: 'competition', id })),
  ].filter(({ id }) => !has.has(id));
  if (next === undefined) return { skip: 'follows_them_all' };
  return {
    target: { [next.type]: next.id },
    act: {
      request: { route: 'PUT /me/following/:type/:id', params: next, body: {} },
      look: async () => (await listed(moment)).items.some((item) => item.entity_id === next.id),
    },
  };
};

/** The most stories it keeps; the oldest make room (a member's list takes 500). */
const SAVES = 60;

export const saveStory: Doer = async (moment) => {
  const locale = moment.persona.language;
  const saved = async (): Promise<SavedArticlesResponse['saved']> =>
    (
      await moment.see<SavedArticlesResponse>({
        route: 'GET /me/saved-articles',
        query: { locale },
      })
    ).saved;
  const kept = await saved();
  if (kept.length >= SAVES) {
    const oldest = kept.at(-1)!.story_id;
    return {
      target: { story: oldest },
      act: {
        request: { route: 'DELETE /me/saved-articles/:storyId', params: { storyId: oldest } },
        look: async () => !(await saved()).some((one) => one.story_id === oldest),
      },
    };
  }
  const { stories } = await moment.see<NewsSectionResponse>({
    route: 'GET /news',
    query: { locale },
  });
  const has = new Set(kept.map((one) => one.story_id));
  const [story] = shuffled(
    moment.roll,
    (stories.data ?? []).filter((one) => !has.has(one.story_id)),
  );
  if (story === undefined) return { skip: 'no_story' };
  return {
    target: { story: story.story_id },
    act: {
      request: {
        route: 'PUT /me/saved-articles/:storyId',
        params: { storyId: story.story_id },
        query: { locale },
      },
      look: async () => (await saved()).some((one) => one.story_id === story.story_id),
    },
  };
};

/** The names it may follow: the others of the crew. A person is never followed unasked. */
export const followMember: Doer = async (moment) => {
  const status = (username: string): Promise<FollowStatus> =>
    moment.see<FollowStatus>({ route: 'GET /members/:username/follow', params: { username } });
  for (const username of shuffled(moment.roll, await moment.others()).slice(0, 3)) {
    if ((await status(username)).following) continue;
    return {
      target: { member: username },
      act: {
        request: { route: 'PUT /members/:username/follow', params: { username } },
        look: async () => (await status(username)).following,
      },
    };
  }
  return { skip: 'follows_them_all' };
};

const both = (names: string[], and: string): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${and} ${names.at(-1)!}`;

/** What its page says of it: written by us, so that it is plain what it is. */
export function bioOf(language: CrewLanguage, teams: string[]): string {
  return language === 'fa'
    ? `من یکی از ربات‌های این سایت هستم و پشتم آدمی نیست. بازی‌های این تیم‌ها را دنبال می‌کنم: ${both(teams, 'و')}.`
    : `I am one of the site’s robots, with no person behind me. I follow ${both(teams, 'and')}.`;
}

export const editProfile: Doer = async (moment) => {
  const own = (): Promise<OwnProfile> => moment.see<OwnProfile>({ route: 'GET /me/profile' });
  const teams: string[] = [];
  for (const { id } of moment.persona.teams) teams.push(await nameOfTeam(moment, id));
  const bio = bioOf(moment.persona.language, teams);
  if ((await own()).profile.bio === bio) return { skip: 'written_already' };
  return {
    target: { page: 'own' },
    act: {
      request: { route: 'PATCH /me/profile', body: { bio } },
      look: async () => (await own()).profile.bio === bio,
    },
  };
};
