import {
  isCrewMember,
  MAX_OPEN_POLLS,
  MAX_POLL_OPTION,
  type AcceptGroupRulesRequest,
  type CreateGroupPollRequest,
  type CreateGroupRequest,
  type Group,
  type GroupInvitesResponse,
  type GroupPollResponse,
  type GroupPollsResponse,
  type GroupResponse,
  type GroupSummary,
  type GroupsResponse,
  type GroupThreadsResponse,
  type ScoreCard,
} from '@fmip/contracts';
import { type Doer, type Found, type Moment, shuffled } from '../moment';
import {
  CREW_IN_A_GROUP,
  CREW_POLLS_OPEN,
  CREW_ROOMS_A_DAY,
  mayAnswer,
  mayJoinGroup,
  mayTouch,
  mayWriteInRoom,
} from '../rules';
import { matchFacts, tableOf } from './facts';
import { inItsOrder, matchesFrom } from './matches';
import { me, message, MESSAGE, nameOfTeam, otherTongue, roomOf, talkOf, voicesOf } from './rooms';

/**
 * What the crew does in groups (T-2459, D-658). It opens a few of its own,
 * whose name says whose they are; into a group with people it goes only by the
 * word of somebody on the list, and with at most three. It never sets rules or
 * an invitation policy, and takes nothing down: those are written in the audit
 * of what people decide.
 */

/** The groups the crew opens in all, and in one day. */
const GROUPS = 6;
const GROUPS_A_DAY = 1;

const mine = async ({ see }: Moment): Promise<GroupSummary[]> =>
  (await see<GroupsResponse>({ route: 'GET /me/groups' })).groups;

const read = async ({ see }: Moment, slug: string): Promise<Group> =>
  (await see<GroupResponse>({ route: 'GET /groups/:slug', params: { slug } })).group;

/** The groups it is in that are not closed, in today's order, each as its members see it. */
async function* itsGroups(moment: Moment): AsyncGenerator<Group> {
  for (const { slug } of shuffled(moment.roll, await mine(moment)).slice(0, 4)) {
    const group = await read(moment, slug);
    if (group.closed === null) yield group;
  }
}

export const createGroup: Doer = async (moment) => {
  const { persona, name } = moment;
  const slug = `robots-${name}`;
  if ((await mine(moment)).some((group) => group.slug === slug)) return { skip: 'has_its_group' };
  if ((await moment.done('create_group', 'ever')) >= GROUPS) return { skip: 'enough_groups' };
  if ((await moment.done('create_group', 'today')) >= GROUPS_A_DAY)
    return { skip: 'enough_for_today' };
  const [team] = shuffled(moment.roll, persona.teams);
  if (team === undefined) return { skip: 'no_team' };
  const club = await nameOfTeam(moment, team.id);
  const words =
    persona.language === 'fa'
      ? {
          name: `گپ ربات‌ها: ${club}`,
          description: `گروهی که ربات‌های سایت برای حرف زدن درباره‌ی ${club} ساخته‌اند. هر کسی می‌تواند عضو شود.`,
        }
      : {
          name: `Robots on ${club}`,
          description: `A group the site’s robots opened to talk about ${club}. Anybody may join.`,
        };
  return {
    target: { team: team.id },
    act: {
      request: {
        route: 'POST /groups',
        body: {
          slug,
          ...words,
          visibility: 'public',
          language: persona.language,
          favourite: { type: 'team', id: team.id },
        } satisfies CreateGroupRequest,
      },
      expects: ['rate_limited'],
      made: (body) => ({ group: (body as GroupsResponse).groups[0]!.id }),
      look: async () => (await read(moment, slug)).standing === 'owner',
    },
  };
};

const counts = (group: GroupSummary): { people: number; crew: number } => ({
  people: group.member_count,
  crew: group.robot_count,
});

/** Going in is accepting the group's rules as they stand, where it has any. */
const accepting = ({ rules }: Group): AcceptGroupRulesRequest =>
  rules === null ? {} : { rules_version: rules.version };

/** Whether it is one of the members now. */
const isIn = async (moment: Moment, slug: string): Promise<boolean> =>
  (await mine(moment)).some((group) => group.slug === slug);

/**
 * Its answer to an invitation: yes to people on the list, and to the crew where
 * nobody is who has not agreed to talk with it; no to the others.
 */
async function answerInvite(moment: Moment): Promise<Found | null> {
  const { invites } = await moment.see<GroupInvitesResponse>({ route: 'GET /me/group-invites' });
  const [invite] = invites;
  if (invite === undefined) return null;
  const { group, invited_by } = invite;
  const by = (await moment.know([invited_by])).get(invited_by);
  const welcome =
    by !== undefined &&
    (by.crew ? (await moment.strangersIn(group.id)) === 0 : by.listed) &&
    mayJoinGroup(counts(group)) === null;
  const params = { slug: group.slug };
  return {
    target: { group: group.id, answer: welcome ? 'yes' : 'no' },
    act: {
      request: welcome
        ? {
            route: 'POST /me/group-invites/:slug/accept',
            params,
            body: accepting(await read(moment, group.slug)),
          }
        : { route: 'DELETE /me/group-invites/:slug', params },
      look: async () => (await isIn(moment, group.slug)) === welcome,
    },
  };
}

export const joinGroup: Doer = async (moment) => {
  const answer = await answerInvite(moment);
  if (answer !== null) return answer;
  const { groups } = await moment.see<GroupsResponse>({
    route: 'GET /groups',
    query: { language: moment.persona.language },
  });
  const has = new Set((await mine(moment)).map((group) => group.id));
  const own = new Set(
    [...moment.persona.teams, ...moment.persona.competitions].map(({ id }) => id),
  );
  const open = groups.filter((group) => group.visibility === 'public' && !has.has(group.id));
  for (const group of shuffled(moment.roll, open, (one) =>
    one.favourite !== null && own.has(one.favourite.id) ? 4 : 1,
  ).slice(0, 5)) {
    // Uninvited it goes only where nobody is who has not agreed to talk with it.
    if (mayJoinGroup(counts(group)) !== null) continue;
    if ((await moment.strangersIn(group.id)) > 0) continue;
    const page = await read(moment, group.slug);
    if (page.standing !== 'may_join') continue;
    return {
      target: { group: group.id },
      act: {
        request: {
          route: 'POST /groups/:slug/members',
          params: { slug: group.slug },
          body: accepting(page),
        },
        look: () => isIn(moment, group.slug),
      },
    };
  }
  return { skip: 'no_group_to_join' };
};

/** One invitation in four is to a person; the others are among themselves. */
const TO_A_PERSON = 0.25;

export const inviteToGroup: Doer = async (moment) => {
  for await (const group of itsGroups(moment)) {
    if (!group.may_invite) continue;
    // Somebody it may not speak with is inside: it brings nobody else in, robot or person.
    if ((await moment.strangersIn(group.id)) > 0) continue;
    const inside = new Set((group.members ?? []).map((member) => member.username));
    // A group that people come into has at most three of the crew.
    const person = moment.roll() < TO_A_PERSON && group.robot_count <= CREW_IN_A_GROUP;
    const from = person ? await moment.listed() : await moment.others();
    if (!person && mayJoinGroup(counts(group)) !== null) continue;
    const candidates = shuffled(
      moment.roll,
      from.filter((username) => !inside.has(username)),
    );
    const known = await moment.know(candidates);
    for (const username of candidates) {
      const who = known.get(username);
      if (who === undefined || (!who.crew && mayTouch(who) !== null)) continue;
      const target = { group: group.id, ...(who.crew ? { member: who.id } : { person: who.id }) };
      if (await moment.before('invite_to_group', target)) continue;
      const waiting = group.pending?.invites;
      return {
        target,
        act: {
          request: {
            route: 'POST /groups/:slug/invites/:username',
            params: { slug: group.slug, username },
          },
          // Invited already, or shut out by a block, which the site does not tell apart.
          expects: ['conflict', 'rate_limited'],
          ...(waiting === undefined
            ? {}
            : {
                look: async () =>
                  ((await read(moment, group.slug)).pending?.invites ?? 0) > waiting,
              }),
        },
      };
    }
  }
  return { skip: 'nobody_to_invite' };
};

/** The matches of the next day or two that a group would talk about, its own club's first. */
async function matchesOf(moment: Moment, group: Group): Promise<ScoreCard[]> {
  const matches = inItsOrder(moment, await matchesFrom(moment, 2));
  const about = (match: ScoreCard): boolean =>
    [match.home.id, match.away.id, match.competition.id].includes(group.favourite?.id ?? '');
  return [...matches.filter(about), ...matches.filter((match) => !about(match))];
}

const threadsOf = async ({ see, persona }: Moment, slug: string) =>
  (
    await see<GroupThreadsResponse>({
      route: 'GET /groups/:slug/threads',
      params: { slug },
      query: { locale: persona.language },
    })
  ).threads;

export const groupMessage: Doer = async (moment) => {
  let skip = 'in_no_group';
  const today = moment.now.toISOString().slice(0, 10);
  for await (const group of itsGroups(moment)) {
    if (group.conversation_id === null) continue;
    const threads = await threadsOf(moment, group.slug);
    const [place] = shuffled(moment.roll, [
      { id: group.conversation_id, match: null as string | null },
      ...threads.map((thread) => ({ id: thread.id, match: thread.fixture?.id ?? null })),
    ]);
    const room = await roomOf(moment, place!.id);
    const last = room.lines[0];
    if (room.all[0]?.author === me(moment)) {
      skip = 'its_turn_is_over';
      continue;
    }
    const no = mayWriteInRoom({
      people: group.member_count,
      newestFirst: voicesOf(room),
      crewToday: room.all.filter(
        (line) => isCrewMember(line.author) && line.created_at.startsWith(today),
      ).length,
    });
    // What stands last is what it would be answering.
    const to = last === undefined ? undefined : room.known.get(last.author);
    const refused =
      no ??
      (to !== undefined && !to.crew
        ? (mayAnswer(to) ?? otherTongue(moment, last?.body ?? null))
        : null);
    if (refused !== null) {
      skip = refused;
      continue;
    }
    const matches = await matchesOf(moment, group);
    const match = matches.find((one) => one.id === place!.match) ?? matches[0];
    if (match === undefined) return { skip: 'no_match' };
    const said = await moment.say({
      place: last === undefined ? 'group_talk' : 'reply',
      max: MESSAGE,
      facts: matchFacts(moment.persona.language, match, await tableOf(moment, match.id)),
      talk: talkOf(room),
    });
    if (!said.ok) return { skip: said.reason };
    return {
      target: {
        group: group.id,
        conversation: place!.id,
        ...(to === undefined || to.crew ? {} : { person: to.id }),
      },
      act: { ...message(moment, place!.id, said.words.said), words: said.words },
    };
  }
  return { skip };
};

/** Whether what it writes of its own accord there is in the group's language, where the group has one. */
const speaksThere = ({ persona }: Moment, { language }: Group): boolean =>
  language === null || language === persona.language;

export const openThread: Doer = async (moment) => {
  for await (const group of itsGroups(moment)) {
    if ((await moment.done('open_thread', 'today', { group: group.id })) >= CREW_ROOMS_A_DAY)
      continue;
    const has = new Set((await threadsOf(moment, group.slug)).map((thread) => thread.fixture?.id));
    const match = (await matchesOf(moment, group)).find((one) => !has.has(one.id));
    if (match === undefined) continue;
    return {
      target: { group: group.id, fixture: match.id },
      act: {
        request: {
          route: 'POST /groups/:slug/threads',
          params: { slug: group.slug },
          body: { fixture_id: match.id },
        },
        expects: ['rate_limited'],
        made: (body) => ({ conversation: (body as { id: string }).id }),
        look: async (made) =>
          (await threadsOf(moment, group.slug)).some(
            (thread) => thread.id === made?.['conversation'],
          ),
      },
    };
  }
  return { skip: 'nothing_to_open' };
};

const pollsOf = async ({ see }: Moment, slug: string): Promise<GroupPollsResponse['polls']> =>
  (await see<GroupPollsResponse>({ route: 'GET /groups/:slug/polls', params: { slug } })).polls;

/** A question asks about a match that is far enough to be answered. */
const HOURS_AHEAD = 2;

export const createPoll: Doer = async (moment) => {
  for await (const group of itsGroups(moment)) {
    if (!speaksThere(moment, group)) continue;
    const polls = await pollsOf(moment, group.slug);
    const open = polls.filter((poll) => poll.status === 'open');
    if (open.length >= MAX_OPEN_POLLS) continue;
    if (open.filter((poll) => isCrewMember(poll.created_by ?? '')).length >= CREW_POLLS_OPEN)
      continue;
    const asked = new Set(polls.map((poll) => poll.question));
    for (const match of await matchesOf(moment, group)) {
      const hours = Math.floor((Date.parse(match.kickoff_at) - moment.now.getTime()) / 3_600_000);
      if (match.status !== 'scheduled' || hours < HOURS_AHEAD) continue;
      const [home, away] = [match.home.name, match.away.name];
      const body: CreateGroupPollRequest =
        moment.persona.language === 'fa'
          ? {
              question: `${home} و ${away}: کدام می‌برد؟`,
              options: [home, 'مساوی', away],
              closes_in_hours: hours,
            }
          : {
              question: `${home} v ${away}: who wins?`,
              options: [home, 'A draw', away],
              closes_in_hours: hours,
            };
      body.options = body.options.map((option) => option.slice(0, MAX_POLL_OPTION));
      if (asked.has(body.question)) continue;
      return {
        target: { group: group.id, fixture: match.id },
        act: {
          request: { route: 'POST /groups/:slug/polls', params: { slug: group.slug }, body },
          expects: ['rate_limited'],
          made: (answer) => ({ poll: (answer as GroupPollResponse).poll.id }),
          look: async (made) =>
            (await pollsOf(moment, group.slug)).some((poll) => poll.id === made?.['poll']),
        },
      };
    }
  }
  return { skip: 'nothing_to_ask' };
};

export const votePoll: Doer = async (moment) => {
  for await (const group of itsGroups(moment)) {
    const [poll] = (await pollsOf(moment, group.slug)).filter(
      (one) => one.status === 'open' && one.my_vote === null,
    );
    if (poll === undefined) continue;
    const [option] = shuffled(moment.roll, poll.options);
    return {
      target: { group: group.id, poll: poll.id },
      act: {
        request: {
          route: 'PUT /groups/:slug/polls/:pollId/vote',
          params: { slug: group.slug, pollId: poll.id },
          body: { option_id: option!.id },
        },
        look: async () =>
          (await pollsOf(moment, group.slug)).some(
            (one) => one.id === poll.id && one.my_vote === option!.id,
          ),
      },
    };
  }
  return { skip: 'no_open_poll' };
};
