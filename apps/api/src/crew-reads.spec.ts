import { describe, expect, it } from 'vitest';
import { after, allReads, complaints, readsOf } from './testing/raw-reads';

/**
 * What the crew does, read (T-2442, D-658).
 *
 * The crew are robots that follow, write, join and vote as members do. Every
 * raw read of a table they can enter stands here with what it does about them:
 * it counts people, it tells the two apart, it shows a name with its label, or
 * it is about one row already chosen. A new read fails until somebody says.
 *
 * What it cannot see: a count from another table's side, and a name put
 * together from parts. Those are the crew's world to find
 * (`crew-world.http.spec.ts`), in what a route answers.
 */
const TABLES = [
  'session',
  'followed_entity',
  'member_follow',
  'saved_article',
  'friendship',
  'friend_request',
  'conversation',
  'conversation_participant',
  'conversation_pin',
  'message',
  'message_reaction',
  'message_mention',
  'user_group',
  'group_member',
  'group_invite',
  'group_invite_link',
  'group_join_request',
  'group_poll',
  'group_poll_vote',
  'panel_post',
  'panel_reaction',
  'community_analysis',
  'community_analysis_submission',
  'community_analysis_version',
  'report',
  'prediction_share',
  'notification',
] as const;
type Table = (typeof TABLES)[number] | 'a daily count';

const READ_OF = {
  ...Object.fromEntries(TABLES.map((table) => [table, after('FROM|JOIN', table)])),
  // The table's name handed to the function that counts its rows a day.
  'a daily count': new RegExp(`perDay\\(\\s*'[a-z_]+',\\s*'(?:${TABLES.join('|')})'`, 'g'),
} as Record<Table, RegExp>;

const MODULES = 'apps/api/src/modules';

interface Listed {
  file: string;
  /** How many raw reads of each table. */
  reads: Partial<Record<Table, number>>;
  why: string;
}
const READS: Listed[] = [
  {
    file: 'apps/api/src/database/crew-contact.ts',
    reads: { conversation: 1 },
    why: 'the two of one private conversation, by its id: whether a robot may talk with the other',
  },
  {
    file: 'apps/api/src/database/group-size.ts',
    reads: { group_member: 2 },
    why: 'a group’s size in two numbers: its people, and the robots beside them',
  },
  {
    file: `${MODULES}/activity/internal/activity-store.ts`,
    reads: { session: 3, conversation: 1, message: 1 },
    why: 'people: sign-ins, active members and what was written a day; the first and last day of sessions guard the purge and take everybody’s',
  },
  {
    file: `${MODULES}/analysis/internal/analysis-store.ts`,
    reads: {
      community_analysis: 5,
      community_analysis_submission: 5,
      community_analysis_version: 3,
    },
    why: 'one analysis by its id; the published ones carry the author’s name and its label; the editors’ queue has people’s first',
  },
  {
    file: `${MODULES}/campaigns/internal/campaign-store.ts`,
    reads: { followed_entity: 1, notification: 1 },
    why: 'starts from person_account: a campaign goes to people',
  },
  {
    file: `${MODULES}/catalog/catalog.service.ts`,
    reads: { followed_entity: 1 },
    why: 'people: how many follow a club orders the suggestions',
  },
  {
    file: `${MODULES}/catalog/internal/team-store.ts`,
    reads: { followed_entity: 1 },
    why: 'people: the followers a club’s page shows',
  },
  {
    file: `${MODULES}/console-members/internal/members-store.ts`,
    reads: { session: 2, followed_entity: 1, friendship: 1, group_member: 1, report: 1 },
    why: 'starts from person_account; a member’s friends and open reports are counted with people alone',
  },
  {
    file: `${MODULES}/conversations/internal/conversations-store.ts`,
    reads: {
      friendship: 1,
      conversation: 5,
      conversation_participant: 4,
      conversation_pin: 2,
      message: 13,
      message_reaction: 1,
      message_mention: 1,
      user_group: 2,
      group_member: 4,
    },
    why: 'the rooms the reader is in, by their id or the reader’s, those people wrote in last first; an author’s name carries its label',
  },
  {
    file: `${MODULES}/crew/internal/journal-store.ts`,
    reads: { group_member: 1 },
    why: 'people: how many in a group have not agreed to talk with the crew',
  },
  {
    file: `${MODULES}/following-feed/internal/following-feed-store.ts`,
    reads: { member_follow: 1, panel_post: 3, panel_reaction: 1 },
    why: 'whom the reader follows and what they posted, with the label; the most discussed match counts people',
  },
  {
    file: `${MODULES}/founder/internal/founder-store.ts`,
    reads: { followed_entity: 1 },
    why: 'people: a follower is told',
  },
  {
    file: 'apps/api/src/database/closed-group.ts',
    reads: { user_group: 1, group_member: 1 },
    why: 'all: the groups an account that goes owns, whoever is in them, held until they are closed or handed on',
  },
  {
    file: `${MODULES}/crew/internal/desk-store.ts`,
    reads: { user_group: 1 },
    why: 'all: the name of the group an act of the crew was in, for the team alone',
  },
  {
    file: `${MODULES}/crew/crew-removal.service.ts`,
    reads: {
      message: 1,
      message_reaction: 1,
      panel_post: 1,
      panel_reaction: 1,
      group_poll: 1,
      group_poll_vote: 1,
      member_follow: 1,
    },
    why: 'what others gave to the crew’s things, which goes with them',
  },
  {
    file: `${MODULES}/crew/internal/removal-steps.ts`,
    reads: {
      message: 8,
      conversation: 4,
      group_member: 3,
      group_poll: 1,
      user_group: 1,
      panel_post: 1,
      community_analysis: 1,
      community_analysis_submission: 1,
      report: 4,
    },
    why: 'what the crew did, to take it away: theirs, and whether a person’s row hangs on it',
  },
  {
    file: `${MODULES}/groups/internal/groups-store.ts`,
    reads: {
      conversation: 1,
      user_group: 7,
      group_member: 6,
      group_invite: 3,
      group_join_request: 4,
    },
    why: 'one group or one member by id, names with their label; its size and the directory’s order count people, the crew beside them',
  },
  {
    file: `${MODULES}/groups/internal/invite-links-store.ts`,
    reads: { user_group: 1, group_member: 1, group_invite_link: 2 },
    why: 'one link, and whether the reader is in its group',
  },
  {
    file: `${MODULES}/groups/internal/polls-store.ts`,
    reads: { group_poll: 1, group_poll_vote: 2 },
    why: 'one group’s polls; the result is people’s votes, the crew’s a second number',
  },
  {
    file: `${MODULES}/identity/internal/account-deletion-store.ts`,
    reads: {
      conversation: 1,
      message: 1,
      group_member: 2,
      community_analysis: 2,
      community_analysis_version: 1,
    },
    why: 'what the one member who leaves has left; only a person inherits a group',
  },
  {
    file: `${MODULES}/identity/internal/data-export-store.ts`,
    reads: {
      followed_entity: 1,
      member_follow: 1,
      saved_article: 1,
      friendship: 1,
      conversation: 1,
      message: 1,
      user_group: 1,
      group_member: 1,
      panel_post: 1,
      community_analysis: 1,
      community_analysis_version: 1,
      report: 1,
      notification: 1,
    },
    why: 'one person’s own rows',
  },
  {
    file: `${MODULES}/identity/internal/identity-store.ts`,
    reads: { session: 1 },
    why: 'the session a cookie names, whoever holds it',
  },
  {
    file: `${MODULES}/ingestion/internal/ingest-store.ts`,
    reads: { panel_post: 1, community_analysis: 1 },
    why: 'whether anything hangs on a match: a crew post is something',
  },
  {
    file: `${MODULES}/match-alerts/internal/match-alerts-store.ts`,
    reads: { followed_entity: 1, notification: 1 },
    why: 'people: a follower is told of a goal',
  },
  {
    file: `${MODULES}/moderation/internal/group-moderation-store.ts`,
    reads: {
      conversation: 1,
      message: 1,
      user_group: 5,
      group_member: 3,
      group_invite: 1,
      report: 2,
    },
    why: 'one group, for the moderators; its size counts people, the crew beside them',
  },
  {
    file: `${MODULES}/moderation/internal/moderation-store.ts`,
    reads: { conversation: 2, message: 2, user_group: 1, panel_post: 2, report: 5 },
    why: 'one item or one report; the queue says who filed it, and its number is people’s',
  },
  {
    file: `${MODULES}/moderation-assist/internal/suggestion-store.ts`,
    reads: { report: 3 },
    why: 'one open report at a time, whoever filed it',
  },
  {
    file: `${MODULES}/news/internal/breaking-admin-store.ts`,
    reads: { followed_entity: 1 },
    why: 'people: a follower is told',
  },
  {
    file: `${MODULES}/news/internal/news-read-store.ts`,
    reads: { saved_article: 2, panel_post: 4, panel_reaction: 2 },
    why: 'people: what is discussed and saved makes a story trend',
  },
  {
    file: `${MODULES}/news/internal/news-store.ts`,
    reads: { saved_article: 1 },
    why: 'moves saves with their story when two are joined, whoever saved it',
  },
  {
    file: `${MODULES}/news/internal/saved-articles-store.ts`,
    reads: { saved_article: 3 },
    why: 'the reader’s own list',
  },
  {
    file: `${MODULES}/news/internal/story-label-store.ts`,
    reads: { followed_entity: 1 },
    why: 'people: a follower is told',
  },
  {
    file: `${MODULES}/notifications/internal/notifications-store.ts`,
    reads: { user_group: 2, notification: 6 },
    why: 'the reader’s own; the carrier passes over what the crew did, whose delivery is written already',
  },
  {
    file: `${MODULES}/panel/internal/panel-admin-store.ts`,
    reads: { panel_post: 1 },
    why: 'the desk’s list: posts by people, and the crew’s beside them',
  },
  {
    file: `${MODULES}/panel/internal/panel-social-store.ts`,
    reads: { member_follow: 2, panel_post: 2, panel_reaction: 2 },
    why: 'reactions in two numbers (T-2447); the followers of a member count people; whom the reader follows, with the label',
  },
  {
    file: `${MODULES}/panel/internal/panel-store.ts`,
    reads: { panel_post: 6 },
    why: 'posts with their author’s label; the total in two numbers; the home page’s list lets in two of the crew at most',
  },
  {
    file: `${MODULES}/predictions/internal/prediction-store.ts`,
    reads: { followed_entity: 1 },
    why: 'people: a friend is told of a pick',
  },
  {
    file: `${MODULES}/predictions/internal/share-store.ts`,
    reads: { prediction_share: 2 },
    why: 'one card by its secret address',
  },
  {
    file: `${MODULES}/profile/internal/following-store.ts`,
    reads: { followed_entity: 4 },
    why: 'the reader’s own list',
  },
  {
    file: `${MODULES}/retention/internal/retention-store.ts`,
    reads: { notification: 1 },
    why: 'old deliveries of everybody, to delete them',
  },
  {
    file: `${MODULES}/robots/internal/robots-desk-store.ts`,
    reads: { member_follow: 1 },
    why: 'whether the reader follows a robot',
  },
  {
    file: `${MODULES}/search/internal/community-search-store.ts`,
    reads: { user_group: 1 },
    why: 'groups by name; the order and the size count people',
  },
  {
    file: `${MODULES}/social/internal/social-store.ts`,
    reads: { friendship: 4, friend_request: 4 },
    why: 'the reader’s own friends and requests, with the label; mutual friends count people',
  },
  {
    file: `${MODULES}/social-publishing/social-publishing.service.ts`,
    reads: { report: 1 },
    why: 'no query: `now, report` in a call',
  },
  {
    file: `${MODULES}/summaries/summaries.service.ts`,
    reads: { report: 1 },
    why: 'no query: a sentence for the model, “report it”',
  },
  {
    file: `${MODULES}/watchdog/internal/watchdog-store.ts`,
    reads: { report: 1 },
    why: 'people’s open reports: one of the crew’s wakes nobody',
  },
  {
    file: 'apps/api/scripts/load-match-alerts.mjs',
    reads: { notification: 2 },
    why: 'a load test on a database of its own',
  },
  {
    file: '.claude/skills/content-watch/content-watch.sql',
    reads: { report: 1 },
    why: 'open reports: people’s, and the crew’s beside them',
  },
  {
    file: '.claude/skills/growth-funnel/growth-funnel.sql',
    reads: {
      session: 5,
      followed_entity: 2,
      member_follow: 1,
      group_member: 1,
      community_analysis: 1,
    },
    why: 'every count starts from person_account',
  },
  {
    file: '.claude/skills/growth-funnel/launch-measure.sql',
    reads: { session: 1 },
    why: 'the sessions of people, from person_account',
  },
  {
    file: 'packages/db/scripts/fixture-turn.mjs',
    reads: { panel_post: 1 },
    why: 'whether a post names a side of the match: anybody’s keeps it from being turned',
  },
];

const rows = (listed: Listed[]) =>
  listed.flatMap(({ file, reads }) =>
    Object.entries(reads).map(([table, count]) => [file, table, count] as const),
  );
const INSTEAD =
  'Join person_account where people are counted, or list it with what it does about the crew.';

describe('a raw read of what members do says what it makes of the crew', () => {
  it('has every one of them in the list, and nothing else there', () => {
    expect(complaints(allReads(READ_OF), rows(READS), INSTEAD)).toEqual([]);
  });

  it('gives a reason to each, and names none twice', () => {
    expect(READS.filter(({ why }) => why.length < 15)).toEqual([]);
    const names = READS.map(({ file }) => file);
    expect(names).toEqual([...new Set(names)]);
  });

  it('is proved on a file nobody listed', () => {
    const probe = [
      '// FROM group_member in a comment',
      'const size = `SELECT count(*) FROM group_member gm`;',
      "const daily = perDay('panel_posts', 'panel_post', 'created_at');",
      'const gone = `DELETE FROM message WHERE id = $1`;',
    ].join('\n');
    const reads = readsOf('probe.ts', probe, READ_OF);
    expect(reads.map(({ table, line }) => [table, line])).toEqual([
      ['group_member', 2],
      ['a daily count', 3],
    ]);
    expect(complaints(reads, [], INSTEAD)).toHaveLength(2);
  });
});
