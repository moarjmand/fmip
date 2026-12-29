import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * A robot has a place in few tables, and somebody decided which (T-2351,
 * D-610). Every column that points at an account is asked of the catalogue:
 * it is closed to robots by a trigger, or it stands below with its reason. A
 * table added later fails here until one of the two is done.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

/** Where a robot may stand. */
const OPEN: Record<string, string> = {
  'user_prediction.user_id': 'it predicts',
  'profile.user_id': 'it has a page that says what it is',
  'privacy_setting.user_id': 'its page has a setting, as every page',
  'rate_window.user_id': 'its own predictions of an hour are counted and capped',
  'member_follow.followed_id': 'a person may follow it',
  'user_block.blocked_id': 'a person may block it',
  'robot.user_id': 'it is one: the key takes no other account',
  'crew_member.user_id': 'the key takes one of the crew and no other account',
};

/** Columns that name who on the staff did it: a role is closed to robots, so no robot can. */
const STAFF = [
  'appeal_answer.moderator_id',
  'audience.created_by',
  'campaign.created_by',
  'campaign_dispatch.started_by',
  'community_analysis_review.reviewer_id',
  'contributor_flag.closed_by',
  'contributor_grant.granted_by',
  'contributor_grant_event.actor_id',
  'crew_contact.added_by',
  'crew_removal.asked_by',
  'data_quality_finding.reviewed_by',
  'fixture_note.created_by',
  'fixture_note.updated_by',
  'fixture_note.withdrawn_by',
  'fixture_refetch_request.requested_by',
  'forecast_exclusion.actor_id',
  'article_version.reviewed_by',
  'article_version.written_by',
  'homepage_feature.cleared_by',
  'homepage_feature.featured_by',
  'incident_switch.changed_by',
  'lineup_override.created_by',
  'lineup_override.released_by',
  'locale_hold.held_by',
  'locale_hold.released_by',
  'match_panel.closed_by',
  'match_panel.opened_by',
  'match_summary.requested_by',
  'moderation_decision.moderator_id',
  'person_merge.actor_id',
  'person_merge.undone_by',
  'person_not_duplicate.decided_by',
  'rating_threshold_version.set_by',
  'sanction.lifted_by',
  'signup_switch.changed_by',
  'story_breaking.cleared_by',
  'story_breaking.marked_by',
  'story_debate.cleared_by',
  'story_debate.selected_by',
  'story_hidden.hidden_by',
  'story_label.labelled_by',
  'team_merge.actor_id',
  'team_merge.undone_by',
  'translation_check_override.reviewer_id',
  'user_role.granted_by',
  'viewing_default.created_by',
  'viewing_default.removed_by',
  'viewing_default_skip.created_by',
];

/**
 * Done to a group's row by one of its members, and `group_member` is closed to robots. It is not
 * to the crew, which may close its own poll or take back its own line: its name falls away with
 * the account, and holds nothing (below).
 */
const GROUP = [
  'group_invite_link.revoked_by',
  'group_poll.closed_by',
  'group_poll.removed_by',
  'message.removed_by',
  'panel_post.removed_by',
];

/**
 * The guarded columns that stay closed to the crew too (T-2441, D-658), and why. Every other
 * guarded column is one of `crew_open_columns()`.
 */
const CLOSED_TO_CREW: Record<string, string> = {
  'audit_log.actor_id': 'such a row never goes, and would hold the account for good',
  'credential.user_id': 'it has no password',
  'email_token.user_id': 'it has no e-mail',
  'user_role.user_id': 'it holds no role',
  'console_user.member_id': 'nobody signs in to the console as it',
  'crew_contact.member_id': 'the list is of the members it may speak with',
  'platform_rules_acceptance.user_id': 'a robot accepts nothing',
  'notification_preference.user_id': 'nothing is sent to it',
  'notification_mute.user_id': 'nothing is sent to it',
  'quiet_hours.user_id': 'nothing is sent to it',
  'push_subscription.user_id': 'it has no phone',
  'member_briefing.user_id': 'a briefing costs a call to the model and nobody reads it',
  'campaign_send.user_id': 'campaigns are for people',
  'user_block.blocker_id': 'a robot shuts nobody out',
  'group_rules_version.created_by': 'it would be an actor in audit_log',
  'founder_analysis.author_id': 'that is the founder’s',
  'contributor_grant.user_id': 'a grant cannot be undone, and shows a badge',
  'contributor_eligibility_state.user_id': 'it earns no right',
  'contributor_flag.user_id': 'it earns no right',
  'sanction.user_id': 'it is stopped from the console, not sanctioned',
  'appeal_note.author_id': 'it is never sanctioned',
  'rating_snapshot.user_id': 'rule 8: ratings are people’s',
  'points_transaction.user_id': 'points are people’s',
  'achievement_unlocked.user_id': 'achievements are people’s',
  'pending_pick.user_id': 'only for a member who has not confirmed an e-mail',
};

/** Left out in silence instead of refused, since a whole audience is one statement. */
const LEFT_OUT = ['notification.user_id', 'notification.source_id'];

const REFERENCES = `
  SELECT c.relname || '.' || a.attname AS "column"
    FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.conkey[1]
   WHERE k.contype = 'f' AND k.confrelid = 'user_account'::regclass
   ORDER BY 1`;

// `tgtype`: 1 row, 2 before, 4 insert, 16 update. The arguments are the closed columns, and an
// update is watched on the same ones.
const CLOSED = `
  SELECT c.relname || '.' || m.member AS "column"
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    CROSS JOIN LATERAL unnest(string_to_array(encode(t.tgargs, 'escape'), '\\000')) AS m(member)
   WHERE t.tgfoid = 'refuse_robot_row()'::regprocedure
     AND t.tgenabled = 'O' AND t.tgqual IS NULL AND t.tgtype = 1 + 2 + 4 + 16
     AND m.member <> ''
     AND EXISTS (
       SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = m.member AND a.attnum = ANY (t.tgattr))
   ORDER BY 1`;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('a robot’s row', () => {
  let client: Client;
  let made = 0;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });
  // Everything here is one transaction's: a spec leaves no account behind. Its
  // country is its own, so it waits for no other spec's transaction.
  beforeEach(async () => {
    await client.query('BEGIN');
  });
  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  const columns = async (sql: string): Promise<string[]> =>
    (await client.query<{ column: string }>(sql)).rows.map((row) => row.column);

  /** The columns nobody has decided about. */
  async function undecided(): Promise<string[]> {
    const closed = await columns(CLOSED);
    const decided = new Set([...closed, ...Object.keys(OPEN), ...STAFF, ...GROUP, ...LEFT_OUT]);
    return (await columns(REFERENCES)).filter((column) => !decided.has(column));
  }

  async function account(kind: 'person' | 'robot' | 'crew'): Promise<string> {
    made += 1;
    if (kind !== 'person') {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO user_account
           (kind, username, display_name, preferred_language, timezone, accepted_rules_version)
         VALUES ($1, $2, 'Guard Spec', 'en', 'UTC', NULL) RETURNING id`,
        [kind, `agent-${kind === 'crew' ? 'crew-' : ''}guard-spec-${made}`],
      );
      return rows[0]!.id;
    }
    const { rows } = await client.query<{ id: string }>(
      `WITH place AS (
         INSERT INTO country (code, name) VALUES ('ZGS', 'Guard Spec')
         ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id
       )
       INSERT INTO user_account
         (username, display_name, preferred_language, timezone, email, country_id, accepted_rules_at)
       SELECT $1::text, 'Guard Spec', 'en', 'UTC', $1::text || '@example.test', id, now()
         FROM place RETURNING id`,
      [`guard_spec_${made}`],
    );
    return rows[0]!.id;
  }

  /** The refusal of one statement, the transaction kept. */
  async function refusal(sql: string, values: unknown[]): Promise<string | undefined> {
    await client.query('SAVEPOINT attempt');
    try {
      await client.query(sql, values);
      return undefined;
    } catch (error) {
      return (error as { code?: string }).code;
    } finally {
      await client.query('ROLLBACK TO SAVEPOINT attempt');
    }
  }

  it('is refused in every table where a member acts, or its place has a reason', async () => {
    // A column listed here is closed with a `refuse_robot_row` trigger in its
    // own migration (see 1765901991000), or named above with its reason.
    expect(await undecided()).toEqual([]);
  });

  it('is decided once for each column, and for none that is gone', async () => {
    const all = await columns(REFERENCES);
    const closed = await columns(CLOSED);
    const named = [...Object.keys(OPEN), ...STAFF, ...GROUP, ...LEFT_OUT];
    expect(named.filter((column) => !all.includes(column))).toEqual([]);
    expect(named.filter((column) => closed.includes(column))).toEqual([]);
    expect(closed.filter((column) => !all.includes(column))).toEqual([]);
    expect(closed).toHaveLength(all.length - named.length);
  });

  it('holds no account of the crew by a column it may stand in unguarded', async () => {
    const { rows } = await client.query<{ column: string }>(
      `SELECT c.relname || '.' || a.attname AS "column"
         FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.conkey[1]
        WHERE k.contype = 'f' AND k.confrelid = 'user_account'::regclass
          AND c.relname || '.' || a.attname = ANY ($1::text[]) AND k.confdeltype <> 'n'`,
      [GROUP],
    );
    expect(rows).toEqual([]);
  });

  it('is asked about in a table nobody has thought of', async () => {
    await client.query(
      'CREATE TABLE guard_probe (member_id uuid NOT NULL REFERENCES user_account (id))',
    );
    expect(await undecided()).toEqual(['guard_probe.member_id']);
    await client.query(
      `CREATE TRIGGER guard_probe_no_robot BEFORE INSERT OR UPDATE OF member_id ON guard_probe
         FOR EACH ROW EXECUTE FUNCTION refuse_robot_row('member_id')`,
    );
    expect(await undecided()).toEqual([]);
    const [person, robot] = [await account('person'), await account('robot')];
    const insert = 'INSERT INTO guard_probe (member_id) VALUES ($1)';
    expect(await refusal(insert, [robot])).toBe('PL026');
    await client.query(insert, [person]);
    expect(await refusal('UPDATE guard_probe SET member_id = $1', [robot])).toBe('PL026');
  });

  it('is refused in every guarded column, and the crew’s in all but the open ones', async () => {
    const guarded = await columns(CLOSED);
    const { rows } = await client.query<{ open: string[] }>('SELECT crew_open_columns() AS open');
    const open = rows[0]!.open;
    expect(open.filter((column) => !guarded.includes(column))).toEqual([]);
    // One decision a column, written down here or in the function.
    expect(guarded.filter((column) => !open.includes(column))).toEqual(
      Object.keys(CLOSED_TO_CREW).sort(),
    );
    const [robot, crew] = [await account('robot'), await account('crew')];
    const refusedAt = async (who: string): Promise<string[]> => {
      const refused: string[] = [];
      for (const column of guarded) {
        const [table, member] = column.split('.');
        // Asked on a table of the same name that has no other guard to speak first; that this
        // one stands on the real table is what `CLOSED` reads.
        await client.query('SAVEPOINT probe');
        await client.query(`CREATE TEMP TABLE ${table} (${member} uuid)`);
        await client.query(
          `CREATE TRIGGER probe BEFORE INSERT ON pg_temp.${table}
             FOR EACH ROW EXECUTE FUNCTION refuse_robot_row('${member}')`,
        );
        const insert = `INSERT INTO pg_temp.${table} (${member}) VALUES ($1)`;
        if ((await refusal(insert, [who])) === 'PL026') refused.push(column);
        await client.query('ROLLBACK TO SAVEPOINT probe');
      }
      return refused;
    };
    expect(await refusedAt(robot)).toEqual(guarded);
    expect(await refusedAt(crew)).toEqual(Object.keys(CLOSED_TO_CREW).sort());
  });

  it('is refused on either side of a friendship, and only as the one who follows or blocks', async () => {
    const [person, robot] = [await account('person'), await account('robot')];
    const ask = 'INSERT INTO friend_request (requester_id, addressee_id) VALUES ($1, $2)';
    expect(await refusal(ask, [robot, person])).toBe('PL026');
    expect(await refusal(ask, [person, robot])).toBe('PL026');
    const follow = 'INSERT INTO member_follow (follower_id, followed_id) VALUES ($1, $2)';
    expect(await refusal(follow, [robot, person])).toBe('PL026');
    expect(await refusal(follow, [person, robot])).toBeUndefined();
    const block = 'INSERT INTO user_block (blocker_id, blocked_id) VALUES ($1, $2)';
    expect(await refusal(block, [robot, person])).toBe('PL026');
    expect(await refusal(block, [person, robot])).toBeUndefined();
  });

  it('is left out of an audience whose other notifications are written', async () => {
    const people = [await account('person'), await account('person'), await account('person')];
    const robot = await account('robot');
    const write = `INSERT INTO notification (user_id, kind, subject_type, subject_id, source_id)
                   SELECT id, 'prediction_settled', 'fixture', 'guard-spec', $2
                     FROM unnest($1::uuid[]) AS id`;
    await client.query(write, [[people[0], robot, people[1], people[2]], null]);
    // What a robot did is told to nobody either.
    await client.query(write, [[people[0]], robot]);
    const { rows } = await client.query<{ user_id: string }>(
      `SELECT user_id FROM notification WHERE subject_id = 'guard-spec'`,
    );
    expect(rows.map((row) => row.user_id).sort()).toEqual([...people].sort());
  });

  it('tells the crew nothing, and what the crew did inside the site only', async () => {
    const [person, crew, friend] = [
      await account('person'),
      await account('crew'),
      await account('person'),
    ];
    const write = `INSERT INTO notification (user_id, kind, subject_type, subject_id, source_id)
                   VALUES ($1, 'friend_request', 'member', 'guard-crew', $2)`;
    await client.query(write, [crew, person]);
    await client.query(write, [person, crew]);
    await client.query(write, [person, friend]);
    const { rows } = await client.query(
      `SELECT n.user_id, n.source_id, d.email, d.push, d.carried_at IS NOT NULL AS carried
         FROM notification n LEFT JOIN notification_delivery d ON d.notification_id = n.id
        WHERE n.subject_id = 'guard-crew' ORDER BY d.email NULLS LAST`,
    );
    expect(rows).toEqual([
      { user_id: person, source_id: crew, email: 'skipped', push: 'skipped', carried: true },
      { user_id: person, source_id: friend, email: null, push: null, carried: false },
    ]);
  });

  /** A match in three days, of a league of its own. */
  async function match(): Promise<string> {
    const { rows: fixtures } = await client.query<{ id: string }>(
      `WITH league AS (
         INSERT INTO competition (name, kind, scope, gender, age_group)
         VALUES ('Guard Spec league', 'league', 'continental', 'men', 'senior') RETURNING id
       ), year AS (
         INSERT INTO season (competition_id, label, start_date, end_date)
         SELECT id, 'guard spec', current_date - 30, current_date + 30 FROM league RETURNING id
       )
       INSERT INTO fixture (season_id, kickoff_at)
       SELECT id, now() + interval '3 days' FROM year RETURNING id`,
    );
    return fixtures[0]!.id;
  }

  it('is one version of a prediction, and never a second', async () => {
    const fixture = await match();
    const say = async (who: string) => {
      const { rows } = await client.query<{ id: string }>(
        'INSERT INTO user_prediction (user_id, fixture_id) VALUES ($1, $2) RETURNING id',
        [who, fixture],
      );
      const version = `INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
                       VALUES ($1, $2, 'home', 3)`;
      await client.query(version, [rows[0]!.id, 1]);
      return refusal(version, [rows[0]!.id, 2]);
    };
    expect(await say(await account('robot'))).toBe('PL026');
    expect(await say(await account('person'))).toBeUndefined();
    // The crew does what a member does, and a member may think again.
    expect(await say(await account('crew'))).toBeUndefined();
  });

  it('writes an analysis or in a match conversation only as the crew, without a grant', async () => {
    const fixture = await match();
    const opener = await account('person');
    await client.query(
      `INSERT INTO match_panel (fixture_id, opened_by, reason) VALUES ($1, $2, 'guard spec')`,
      [fixture, opener],
    );
    const post = 'INSERT INTO panel_post (fixture_id, author_id, body) VALUES ($1, $2, $3)';
    const write = 'INSERT INTO community_analysis (fixture_id, author_id) VALUES ($1, $2)';
    const [person, robot, crew] = [
      await account('person'),
      await account('robot'),
      await account('crew'),
    ];
    expect(await refusal(post, [fixture, person, 'Hello.'])).toBe('PL014');
    expect(await refusal(write, [fixture, person])).toBe('PL014');
    for (const [who, code] of [
      [robot, 'PL014'],
      [crew, undefined],
    ] as const) {
      expect(await refusal(post, [fixture, who, 'Hello.'])).toBe(code);
      expect(await refusal(write, [fixture, who])).toBe(code);
    }
    // The grant itself, and the badge that shows it, stay people's.
    const { rows } = await client.query<{ may: boolean }>(
      'SELECT member_may_contribute($1) AS may',
      [crew],
    );
    expect(rows).toEqual([{ may: false }]);
  });
});
