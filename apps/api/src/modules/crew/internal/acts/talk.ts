import {
  isCrewMember,
  type CommunityAnalysisWorkspace,
  type MatchPanelPage,
  type PanelLatestResponse,
  type PanelPermission,
  type PanelPost,
  type PanelReaction,
  type PredictionResponse,
  type SaveAnalysisDraftRequest,
  type ScoreCard,
} from '@fmip/contracts';
import {
  type CrewAct,
  CrewSawError,
  type Doer,
  type Found,
  type Known,
  type Moment,
  shuffled,
} from '../moment';
import { draw } from '../plan';
import { mayAnswer, mayPostAfter, mayTouch } from '../rules';
import type { ToSay } from '../writer';
import { matchFacts, pickFact, tableOf } from './facts';
import { inItsOrder, matchesFrom } from './matches';
import { pickFor } from './pick';
import { me, otherTongue } from './rooms';

/**
 * What the crew writes beside a match (T-2458, D-658): in the conversations an
 * administrator opened, and at most one analysis a day of the whole crew, which
 * waits for an editor like anybody's.
 */

/** A post is a thought, not an article. */
export const POST = 280;

const PANEL = 'GET /fixtures/:id/panel';
/** The most of one conversation it reads, in pages of a hundred. */
const PAGES = 20;

const pageOf = (
  moment: Moment,
  id: string,
  after: { cursor?: string } = {},
): Promise<MatchPanelPage> =>
  moment.see<MatchPanelPage>({ route: PANEL, params: { id }, query: { limit: '100', ...after } });

/** A conversation is given oldest first, and what counts here is its end: it is read to there. */
async function panelOf(moment: Moment, id: string): Promise<MatchPanelPage> {
  let page = await pageOf(moment, id);
  const posts = [...page.posts];
  for (let n = 1; n < PAGES && page.cursor !== null; n += 1) {
    page = await pageOf(moment, id, { cursor: page.cursor });
    posts.push(...page.posts);
  }
  return { ...page, posts };
}

interface Room {
  match: ScoreCard;
  /** Newest first, none that was taken down. */
  posts: PanelPost[];
  /** Who wrote, newest first, with what was taken down: a removed post gives nobody another turn. */
  voices: string[];
}

/** The matches near today whose conversation is open, in the order this one would look at them. */
async function rooms(moment: Moment): Promise<ScoreCard[]> {
  const matches = inItsOrder(moment, await matchesFrom(moment, 1)).slice(0, 50);
  if (matches.length === 0) return [];
  const { panels } = await moment.see<PanelLatestResponse>({
    route: 'GET /panels/latest',
    query: { fixture: matches.map((match) => match.id).join(',') },
  });
  const open = new Set(
    panels.filter((panel) => panel.state === 'open').map((panel) => panel.fixture_id),
  );
  return matches.filter((match) => open.has(match.id));
}

/** One so long that its end was not reached is left to people. */
async function openRoom(moment: Moment, match: ScoreCard): Promise<Room | 'too_long' | null> {
  const page = await panelOf(moment, match.id);
  if (page.state !== 'open') return null;
  if (page.cursor !== null) return 'too_long';
  const all = [...page.posts].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    match,
    posts: all.filter((post) => post.removed === null && post.body !== null),
    voices: all.map((post) => post.author.username),
  };
}

/** Whether it may write here now, by who wrote last. */
const turn = (moment: Moment, { voices }: Room): 'its_turn_is_over' | null =>
  voices[0] === me(moment)
    ? 'its_turn_is_over'
    : mayPostAfter(voices.map((author) => (isCrewMember(author) ? 'crew' : 'person')));

async function facts(moment: Moment, match: ScoreCard): Promise<string[]> {
  return matchFacts(moment.persona.language, match, await tableOf(moment, match.id));
}

/** The conversation as lines for the model, oldest first, with who wrote each. */
const linesOf = (
  posts: readonly PanelPost[],
  known: Map<string, Known>,
): NonNullable<ToSay['talk']> =>
  posts
    .slice(0, 6)
    .reverse()
    .flatMap((post) => {
      const author = known.get(post.author.username);
      return author === undefined
        ? []
        : [{ author_id: author.id, name: post.author.display_name, text: post.body ?? '' }];
    });

const written = (moment: Moment, match: ScoreCard, said: string): Omit<CrewAct, 'words'> => ({
  request: { route: 'POST /fixtures/:id/panel', params: { id: match.id }, body: { body: said } },
  expects: ['rate_limited'],
  made: (body) => ({ post: (body as PanelPost).id }),
  look: async (made) =>
    (await panelOf(moment, match.id)).posts.some(
      (post) => post.id === made?.['post'] && post.body === said,
    ),
});

/** What is written at a door that has to be shut; ours, so that nothing odd stands if it is not. */
const KNOCK = {
  en: 'Is this conversation open? I am checking the site.',
  fa: 'این گفت‌وگو باز است؟ دارم سایت را امتحان می‌کنم.',
};
const KNOCKS = 0.5;

/** A match whose conversation nobody opened, or that is over: writing there has to be refused. */
async function shutRoom(moment: Moment): Promise<Found | null> {
  for (const match of inItsOrder(moment, await matchesFrom(moment, 1)).slice(0, 5)) {
    if ((await pageOf(moment, match.id)).state === 'open') continue;
    return {
      target: { fixture: match.id, door: 'shut' },
      act: {
        ...written(moment, match, KNOCK[moment.persona.language]),
        expects: ['forbidden'],
        shut: true,
      },
    };
  }
  return null;
}

export const postPanel: Doer = async (moment) => {
  if (moment.persona.mission === 'odd_input' && moment.roll() < KNOCKS) {
    const shut = await shutRoom(moment);
    if (shut !== null) return shut;
  }
  let skip = 'no_open_conversation';
  for (const match of (await rooms(moment)).slice(0, 4)) {
    const room = await openRoom(moment, match);
    if (room === null) continue;
    if (room === 'too_long') {
      skip = 'conversation_too_long';
      continue;
    }
    const refusal = turn(moment, room);
    if (refusal !== null) {
      skip = refusal;
      continue;
    }
    const known = await moment.know([...new Set(room.posts.map((post) => post.author.username))]);
    // Right under a line of somebody on the list it is an answer to them, and counted as one.
    const last = known.get(room.posts[0]?.author.username ?? '');
    const to = last === undefined || last.crew || !last.listed ? null : last;
    if (to !== null && mayAnswer(to) !== null) {
      skip = 'enough_for_today';
      continue;
    }
    const said = await moment.say({
      place: 'match_talk',
      max: POST,
      facts: await facts(moment, match),
      talk: linesOf(room.posts, known),
    });
    if (!said.ok) return { skip: said.reason };
    return {
      target: { fixture: match.id, ...(to === null ? {} : { person: to.id }) },
      act: { ...written(moment, match, said.words.said), words: said.words },
    };
  }
  return { skip };
};

export const replyPanel: Doer = async (moment) => {
  let skip = 'nobody_to_answer';
  for (const match of (await rooms(moment)).slice(0, 4)) {
    const room = await openRoom(moment, match);
    if (room === null) continue;
    if (room === 'too_long') {
      skip = 'conversation_too_long';
      continue;
    }
    const last = room.posts[0];
    if (last === undefined) continue;
    const refusal = turn(moment, room);
    if (refusal !== null) {
      skip = refusal;
      continue;
    }
    const known = await moment.know([...new Set(room.posts.map((post) => post.author.username))]);
    const author = known.get(last.author.username);
    if (author === undefined) continue;
    const no = author.crew ? null : (mayAnswer(author) ?? otherTongue(moment, last.body));
    if (no !== null) {
      skip = no;
      continue;
    }
    const said = await moment.say({
      place: 'reply',
      max: POST,
      facts: await facts(moment, match),
      talk: linesOf(room.posts, known),
    });
    if (!said.ok) return { skip: said.reason };
    return {
      target: {
        fixture: match.id,
        post: last.id,
        ...(author.crew ? {} : { person: author.id }),
      },
      act: { ...written(moment, match, said.words.said), words: said.words },
    };
  }
  return { skip };
};

/** Never a dig: `disagree` and `sad` stay with people. */
const REACTIONS: readonly (readonly [PanelReaction, number])[] = [
  ['agree', 5],
  ['laugh', 1],
  ['surprise', 2],
  ['celebrate', 1],
];

export const reactPanel: Doer = async (moment) => {
  let skip = 'nothing_to_react_to';
  for (const match of (await rooms(moment)).slice(0, 4)) {
    const room = await openRoom(moment, match);
    if (room === null) continue;
    if (room === 'too_long') {
      skip = 'conversation_too_long';
      continue;
    }
    const mine = async (): Promise<PanelPermission['my_reactions']> =>
      (
        await moment.see<PanelPermission>({
          route: 'GET /fixtures/:id/panel/permission',
          params: { id: match.id },
        })
      ).my_reactions;
    const reacted = new Set((await mine()).map((one) => one.post_id));
    const others = room.posts.filter(
      (post) => post.author.username !== me(moment) && !reacted.has(post.id),
    );
    const known = await moment.know([...new Set(others.map((post) => post.author.username))]);
    for (const post of shuffled(moment.roll, others)) {
      const author = known.get(post.author.username);
      if (author === undefined) continue;
      const no = author.crew ? null : mayTouch(author);
      if (no !== null) {
        skip = no;
        continue;
      }
      const reaction = draw(moment.roll, REACTIONS)!;
      return {
        target: {
          fixture: match.id,
          post: post.id,
          ...(author.crew ? {} : { person: author.id }),
        },
        act: {
          request: {
            route: 'PUT /panel-posts/:postId/reactions/:reaction',
            params: { postId: post.id, reaction },
          },
          look: async () =>
            (await mine()).some(
              (one) => one.post_id === post.id && one.reactions.includes(reaction),
            ),
        },
      };
    }
  }
  return { skip };
};

/** The most the whole crew sends to the editors in a day. */
const ANALYSES_A_DAY = 1;
export const ANALYSIS = 1200;
/** An editor needs time to read it before the match begins. */
const AHEAD_MS = 6 * 3_600_000;

export const writeAnalysis: Doer = async (moment) => {
  if ((await moment.done('write_analysis', 'today')) >= ANALYSES_A_DAY)
    return { skip: 'enough_for_today' };
  const language = moment.persona.language;
  const from = moment.now.getTime() + AHEAD_MS;
  const open = (await matchesFrom(moment, 3)).filter(
    (match) => match.status === 'scheduled' && Date.parse(match.kickoff_at) > from,
  );
  const workspace = async (fixtureId: string): Promise<CommunityAnalysisWorkspace | null> => {
    const route = 'GET /me/analyses/:fixtureId';
    const answer = await moment.ask({ route, params: { fixtureId } });
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw new CrewSawError(route, answer);
    return answer.body as CommunityAnalysisWorkspace;
  };
  for (const match of inItsOrder(moment, open).slice(0, 4)) {
    if ((await workspace(match.id)) !== null) continue;
    const sides = await tableOf(moment, match.id);
    // With no table there is nothing to analyse.
    if (sides.home === null || sides.away === null) continue;
    const own = await moment.ask({
      route: 'GET /fixtures/:fixtureId/prediction',
      params: { fixtureId: match.id },
    });
    const made = own.status === 200 ? (own.body as PredictionResponse).prediction.latest : null;
    // What it says here is what it predicted, where it has.
    const pick =
      made === null || made.score === null
        ? pickFor(moment.persona.lean, sides, moment.roll)
        : {
            outcome: made.outcome,
            score: made.score,
            confidence: made.confidence,
            reason_tags: [],
          };
    const said = await moment.say({
      place: 'analysis',
      max: ANALYSIS,
      facts: [...matchFacts(language, match, sides), pickFact(language, match, pick)],
    });
    if (!said.ok) return { skip: said.reason };
    const route = 'PUT /me/analyses/:fixtureId';
    const params = { fixtureId: match.id };
    const draft = await moment.ask({
      route,
      params,
      body: {
        predicted_outcome: pick.outcome,
        predicted_home: pick.score.home,
        predicted_away: pick.score.away,
        confidence: pick.confidence as SaveAnalysisDraftRequest['confidence'],
        reasoning: said.words.said,
        lineup_impact: null,
        key_players: null,
        form_and_context: null,
      } satisfies SaveAnalysisDraftRequest,
    });
    if (draft.status !== 204) throw new CrewSawError(route, draft);
    return {
      target: { fixture: match.id },
      act: {
        request: { route: 'POST /me/analyses/:fixtureId/submit', params },
        look: async () => ((await workspace(match.id))?.submissions.length ?? 0) > 0,
        words: said.words,
      },
    };
  }
  return { skip: 'no_match' };
};
