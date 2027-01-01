import type { CommunityConsensus } from '@fmip/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CrewSite, crewSite } from '../../testing/crew-site';

/**
 * What the crew does alone (T-2457, D-658): it reads, follows, saves and
 * predicts through the whole site, and each act is looked at again.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('the crew, alone', () => {
  let site: CrewSite;
  beforeAll(async () => {
    site = await crewSite(DATABASE_URL!);
  }, 240_000);
  afterAll(() => site?.close());

  const READS: Record<string, string[]> = {
    read_home: [
      'GET /competitions/directory',
      'GET /featured-matches',
      'GET /follow-suggestions',
      'GET /highlights',
      'GET /me/favourites',
      'GET /me/feed',
      'GET /me/following',
      'GET /me/friends/predictions',
      'GET /news/breaking',
      'GET /panels/latest',
    ],
    read_match: [
      'GET /fixtures/:id',
      'GET /fixtures/:id/community-analyses',
      'GET /fixtures/:id/competition-context',
      'GET /fixtures/:id/key-players',
      'GET /fixtures/:id/news',
      'GET /fixtures/:id/panel',
      'GET /fixtures/:id/viewing',
    ],
    read_story: ['GET /news/stories/:id'],
    read_table: [
      'GET /competitions/:id',
      'GET /competitions/:id/news',
      'GET /competitions/:id/table',
    ],
    read_team: [
      'GET /teams/:id',
      'GET /teams/:id/news',
      'GET /teams/:id/season-stats',
      'GET /teams/:id/transfers',
    ],
    read_notifications: ['GET /me/notifications'],
  };

  it.each(Object.entries(READS))(
    '%s opens every page it may, and each answers',
    async (act, routes) => {
      const rows = await site.acts(site.crew[0], act, routes.length === 1 ? 2 : 60);
      expect(rows.filter((row) => row.status !== 'done')).toEqual([]);
      expect([...new Set(rows.map((row) => row.route))].sort()).toEqual(routes);
      // Another file's story may be gone before it is opened: the site's own is the only one met.
      if (act === 'read_story')
        expect(rows.map((row) => row.target)).toEqual(rows.map(() => ({ story: site.story })));
    },
    240_000,
  );

  it('opens a player of a team it follows, or finds no squad and says so', async () => {
    const rows = await site.acts(site.crew[0], 'read_player', 12);
    const [seen, none] = [
      rows.filter((row) => row.status === 'done'),
      rows.filter((row) => row.status !== 'done'),
    ];
    expect(seen.length).toBeGreaterThan(0);
    for (const row of seen) expect(Object.keys(row.target)).toEqual(['player']);
    for (const row of none) expect(row).toMatchObject({ status: 'skipped', reason: 'no_player' });
  });

  it('searches as people type, and is told in words when it cannot be', async () => {
    const rows = await site.acts(site.crew[0], 'search', 60);
    const ends = new Set(rows.map((row) => `${row.status} ${String(row.http_status)}`));
    expect(ends).toEqual(new Set(['done 200', 'refused 400']));
    expect(rows.filter((row) => row.status === 'refused' && row.expected !== true)).toEqual([]);
  }, 240_000);

  it('follows its own teams and competitions, and then has nothing left to follow', async () => {
    const [writer] = site.crew;
    for (const kind of ['team', 'team', 'competition']) {
      const row = await site.act(writer, 'follow');
      expect(row).toMatchObject({ status: 'done', http_status: 200, seen: true });
      expect(Object.keys(row.target)).toEqual([kind]);
    }
    expect(await site.act(writer, 'follow')).toMatchObject({
      status: 'skipped',
      reason: 'follows_them_all',
    });
  });

  it('follows the other of the crew, and never a person', async () => {
    const [writer, other] = site.crew;
    expect(await site.act(writer, 'follow_member')).toMatchObject({
      status: 'done',
      target: { member: other.username },
      seen: true,
    });
    expect(await site.act(writer, 'follow_member')).toMatchObject({ status: 'skipped' });
    const people = await site.ids(
      `SELECT f.followed_id AS id FROM member_follow f JOIN user_account a ON a.id = f.followed_id
        WHERE f.follower_id = $1 AND a.kind = 'person'`,
      [writer.id],
    );
    expect(people).toEqual([]);
  });

  it('keeps a story, and says on its page what it is', async () => {
    const [writer, persian] = site.crew;
    // Another spec's story may be gone between the list and the save: the site says 404 then.
    let row = await site.act(writer, 'save_story');
    for (let again = 0; again < 4 && row.http_status === 404; again += 1)
      row = await site.act(writer, 'save_story');
    expect(row).toMatchObject({ status: 'done', seen: true });
    expect(Object.keys(row.target)).toEqual(['story']);
    for (const [member, words] of [
      [writer, 'I am one of the site’s robots, with no person behind me.'],
      [persian, 'من یکی از ربات‌های این سایت هستم و پشتم آدمی نیست.'],
    ] as const) {
      expect(await site.act(member, 'edit_profile')).toMatchObject({ status: 'done', seen: true });
      expect(await site.act(member, 'edit_profile')).toMatchObject({
        status: 'skipped',
        reason: 'written_already',
      });
      const page = await site.app.inject({ method: 'GET', url: `/profiles/${member.username}` });
      expect(page.body).toContain(words);
    }
  });

  it('predicts with a reason, changes its mind twice, and moves nothing of the community', async () => {
    const [writer] = site.crew;
    const { people, match, client, model } = site;
    const everybody = Object.values(people).map((one) => one.id);
    await client.query(
      `WITH p AS (INSERT INTO user_prediction (user_id, fixture_id)
                  SELECT unnest($1::uuid[]), $2 RETURNING id)
       INSERT INTO prediction_version (prediction_id, version_number, outcome, confidence)
       SELECT id, 1, 'away', 3 FROM p`,
      [everybody, match.tomorrow],
    );
    const split = async (): Promise<CommunityConsensus> => {
      const answer = await site.app.inject({
        method: 'GET',
        url: `/fixtures/${match.tomorrow}/consensus`,
      });
      expect(answer.statusCode).toBe(200);
      return JSON.parse(
        JSON.stringify(answer.json(), (key, value: unknown) => (/_at$/.test(key) ? null : value)),
      ) as CommunityConsensus;
    };
    const before = await split();
    expect(JSON.stringify(before)).toContain('6');

    // The dice of this seed give a reason too: the second try is another seed.
    model.answers = ['Four wins from four.'];
    await client.query('SAVEPOINT unsaid');
    let row = await site.act(writer, 'predict', 'reason-0');
    for (let n = 1; row.said === null && n < 12; n += 1) {
      await client.query('ROLLBACK TO SAVEPOINT unsaid');
      row = await site.act(writer, 'predict', `reason-${String(n)}`);
    }
    expect(row).toMatchObject({
      status: 'done',
      target: { fixture: match.tomorrow },
      http_status: 200,
      seen: true,
      said: 'Four wins from four.',
    });
    // What the model was given: the match, the two rows of the table and its own pick.
    expect(model.prompts.at(-1)).toContain('Manchester United: 12 points from 4 matches');
    expect(model.prompts.at(-1)).toContain('Your own pick: Manchester United to win');
    expect(model.prompts.at(-1)).not.toMatch(/forecast|community|%/i);

    expect(await site.act(writer, 'predict')).toMatchObject({
      status: 'skipped',
      reason: 'predicted_already',
    });
    for (const seed of ['a', 'b'])
      expect(await site.act(writer, 'change_prediction', seed)).toMatchObject({
        status: 'done',
        target: { fixture: match.tomorrow },
        seen: true,
      });
    expect(await site.act(writer, 'change_prediction')).toMatchObject({
      status: 'skipped',
      reason: 'no_open_pick',
    });
    expect(await split()).toEqual(before);

    // The pick is where a member's pick is, and none of the twelve's.
    const [id] = await site.ids(
      `SELECT p.id FROM user_prediction p JOIN prediction_version v ON v.prediction_id = p.id
        WHERE p.user_id = $1 AND v.explanation = 'Four wins from four.'`,
      [writer.id],
    );
    expect(row.made).toEqual({ prediction: id });
  }, 240_000);
});
