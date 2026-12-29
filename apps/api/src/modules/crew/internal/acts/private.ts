import type {
  ConversationsResponse,
  ConversationSummary,
  FriendRequestsResponse,
  FriendsResponse,
  FriendStatusResponse,
} from '@fmip/contracts';
import { CrewSawError, type Doer, type Known, type Moment, shuffled } from '../moment';
import { mayAnswer, mayTouch, mayWriteInRoom } from '../rules';
import { matchFacts, tableOf } from './facts';
import { inItsOrder, matchesFrom } from './matches';
import { MESSAGE, me, message, roomOf, talkOf, voicesOf } from './rooms';

/**
 * Friends and private messages (T-2460, D-658 point 6): with the others of the
 * crew, and with the members on the list. The routes keep to the list
 * themselves (`database/crew-contact.ts`); here nobody else is even tried.
 */

/** One request, and one first message, in three goes to a person. */
const TO_A_PERSON = 1 / 3;

const aimed = (who: Known): Record<string, string> =>
  who.crew ? { member: who.id } : { person: who.id };

const standing = async ({ see }: Moment, username: string) =>
  (
    await see<FriendStatusResponse>({
      route: 'GET /me/friend-status/:username',
      params: { username },
    })
  ).status;

export const friendRequest: Doer = async (moment) => {
  const first = moment.roll() < TO_A_PERSON;
  const [people, others] = await Promise.all([moment.listed(), moment.others()]);
  const candidates = [first ? people : others, first ? others : people].flatMap((some) =>
    shuffled(moment.roll, some),
  );
  const known = await moment.know(candidates);
  for (const username of candidates) {
    const who = known.get(username);
    if (who === undefined || (!who.crew && mayTouch(who) !== null)) continue;
    // Nobody is asked twice by the same one, whatever they said the first time.
    const target = { ...aimed(who), by: moment.name };
    if (await moment.before('friend_request', target)) continue;
    if ((await standing(moment, username)) !== 'none') continue;
    return {
      target,
      act: {
        request: { route: 'POST /me/friend-requests/:username', params: { username } },
        // `conflict` is a member who takes none from it, which the site does not explain.
        expects: ['conflict', 'rate_limited'],
        look: async () => ['request_sent', 'friends'].includes(await standing(moment, username)),
      },
    };
  }
  return { skip: 'nobody_to_ask' };
};

export const answerRequests: Doer = async (moment) => {
  const { incoming } = await moment.see<FriendRequestsResponse>({
    route: 'GET /me/friend-requests',
  });
  const known = await moment.know(incoming.map(({ member }) => member.username));
  // A person first, and who has waited longest.
  const [next] = incoming
    .flatMap(({ member, sent_at }) => {
      const who = known.get(member.username);
      return who === undefined ? [] : [{ username: member.username, sent_at, who }];
    })
    .sort((a, b) => Number(a.who.crew) - Number(b.who.crew) || (a.sent_at < b.sent_at ? -1 : 1));
  if (next === undefined) return { skip: 'no_request' };
  const { username, who } = next;
  // Asked while on the list and taken off since: nobody waits for an answer that cannot come.
  const yes = who.crew || who.listed;
  return {
    target: { ...aimed(who), answer: yes ? 'yes' : 'no' },
    act: {
      request: {
        route: yes
          ? 'POST /me/friend-requests/:username/accept'
          : 'DELETE /me/friend-requests/:username',
        params: { username },
      },
      look: async () => {
        const now = await standing(moment, username);
        return yes ? now === 'friends' : now !== 'request_received';
      },
    },
  };
};

/** What it can say in private: the match it cares about most, by the site's own figures. */
async function factsOf(moment: Moment): Promise<string[] | null> {
  const [match] = inItsOrder(moment, await matchesFrom(moment, 2));
  return match === undefined
    ? null
    : matchFacts(moment.persona.language, match, await tableOf(moment, match.id));
}

const privateOnes = async ({ see, persona }: Moment): Promise<ConversationSummary[]> =>
  (
    await see<ConversationsResponse>({
      route: 'GET /me/conversations',
      query: { locale: persona.language },
    })
  ).conversations.filter((one) => one.kind === 'direct' && !one.left);

export const directMessage: Doer = async (moment) => {
  const own = me(moment);
  const rooms = (await privateOnes(moment)).flatMap((room) => {
    const other = room.members.find((member) => member.username !== own)?.username;
    return other === undefined ? [] : [{ room, other }];
  });
  const known = await moment.know(rooms.map(({ other }) => other));
  let skip = 'nobody_to_write_to';

  // Who wrote to it comes first, and a person before another robot.
  const waiting = rooms
    .flatMap(({ room, other }) => {
      const who = known.get(other);
      const last = room.last_message;
      return who === undefined || last === null || last.author === own
        ? []
        : [{ id: room.id, who, at: last.created_at }];
    })
    .sort((a, b) => Number(a.who.crew) - Number(b.who.crew) || (a.at < b.at ? -1 : 1));
  for (const { id, who } of waiting) {
    const no = who.crew ? null : mayAnswer(who);
    if (no !== null) {
      skip = no;
      continue;
    }
    const room = await roomOf(moment, id);
    // Nothing left to answer: what stood there has been taken back.
    if (room.lines[0] === undefined || room.lines[0].author === own) continue;
    const today = moment.now.toISOString().slice(0, 10);
    const enough = mayWriteInRoom({
      people: who.crew ? 0 : 1,
      newestFirst: voicesOf(room),
      crewToday: room.all.filter((line) => line.created_at.startsWith(today)).length,
    });
    if (enough !== null) {
      skip = enough;
      continue;
    }
    // It has opened the conversation, and its page says so to the other, as a member's would.
    const route = 'POST /me/conversations/:id/read';
    const read = await moment.ask({ route, params: { id }, body: { seq: room.page.latest_seq } });
    if (read.status >= 300)
      throw new CrewSawError(route, read, { conversation: id, ...aimed(who) });
    const facts = await factsOf(moment);
    if (facts === null) return { skip: 'no_match' };
    const said = await moment.say({
      place: 'direct_message',
      max: MESSAGE,
      facts,
      talk: talkOf(room),
    });
    if (!said.ok) return { skip: said.reason };
    return {
      target: { conversation: id, ...aimed(who), reply: 'yes' },
      act: {
        ...message(moment, id, said.words.said),
        expects: ['conflict', 'rate_limited'],
        words: said.words,
      },
    };
  }

  // Then somebody it has not written to yet. A line nobody answered stays the last one.
  const has = new Set(rooms.flatMap(({ room, other }) => (room.last_message ? [other] : [])));
  const { friends } = await moment.see<FriendsResponse>({ route: 'GET /me/friends' });
  const names = shuffled(
    moment.roll,
    friends.map(({ member }) => member.username).filter((username) => !has.has(username)),
  );
  const them = await moment.know(names);
  const first = moment.roll() < TO_A_PERSON;
  const next = names
    .flatMap((username) => {
      const who = them.get(username);
      return who === undefined || (!who.crew && mayTouch(who) !== null) ? [] : [{ username, who }];
    })
    .sort((a, b) => (first ? 1 : -1) * (Number(a.who.crew) - Number(b.who.crew)))[0];
  if (next === undefined) return { skip };
  const facts = await factsOf(moment);
  if (facts === null) return { skip: 'no_match' };
  // The words first: a conversation is not opened to stay empty.
  const said = await moment.say({ place: 'direct_message', max: MESSAGE, facts });
  if (!said.ok) return { skip: said.reason };
  const open = {
    route: 'POST /me/conversations/direct/:username',
    params: { username: next.username },
  };
  const opened = await moment.ask(open);
  if (opened.status !== 201) throw new CrewSawError(open.route, opened, aimed(next.who));
  const { id } = opened.body as { id: string };
  return {
    target: { conversation: id, ...aimed(next.who) },
    act: {
      ...message(moment, id, said.words.said),
      expects: ['conflict', 'rate_limited'],
      words: said.words,
    },
  };
};
