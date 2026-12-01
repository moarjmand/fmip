import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresNewsStore, type EntityLink, type LinkRule } from './internal/news-store';
import { FIXTURE_WINDOW, MINIMUM_NAME_LENGTH } from './news-clustering.service';
import { NewsRelinkService, type RelinkDropPlan } from './news-relink.service';

/**
 * Removing the stored links the women's and youth evidence rules out
 * (T-1996, D-476 point 5) against the real schema. Items are stored with the
 * links an older rule made (inserted as it inserted them); the removal's dry
 * run lists exactly the links today's rule would not make and the evidence
 * refuses, with that evidence, and writes nothing; the real run removes only
 * the plan's rows still stored and still ruled out -- not a struck row, not a
 * match whose struck team stays, not a link the rule makes, not one refused
 * for another reason -- with one `news.unlink` audit row naming each removed
 * link, no notification and no article or story touched; a second run
 * removes nothing; and the re-link's own dry run never proposes them again.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ENGLAND_COUNTRY = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const FA_CUP = '00000000-0000-4000-8000-000000000204';
const CHAMPIONS_LEAGUE = '00000000-0000-4000-8000-000000000205';
const CITY = randomUUID();
const WESTLEY = randomUUID();
const FRAXONIA = randomUUID();
const ITALONIA = randomUUID();
const CITY_MATCH = randomUUID();
const NATIONS_MATCH = randomUUID();
const CITY_NAME = `Dropton City ${RUN}`;
const WESTLEY_NAME = `Westley ${RUN}`;
const FRAXONIA_NAME = `Fraxonia ${RUN}`;
const ITALONIA_NAME = `Italonia ${RUN}`;
/** A day no other spec writes news on. */
const WINDOW = { since: '2011-06-21T00:00:00.000Z', until: '2011-06-22T00:00:00.000Z' };
const RULE: LinkRule = {
  minimumKeyLength: MINIMUM_NAME_LENGTH,
  fixtureWindow: FIXTURE_WINDOW,
  persons: false,
};
const QUICK = { batch: 2, pauseMs: 0 };
const SHAW_PATH = `/sport/football/dropton-westley-wsl-results-${RUN}.html`;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "removing stored links women's and youth evidence rules out (T-1996)",
  () => {
    let pool: Pool;
    let store: PostgresNewsStore;
    let relink: NewsRelinkService;
    let source: string;
    let admin: string;
    let follower: string;
    const ids: Record<string, string> = {};
    let dryRun: RelinkDropPlan;

    /**
     * An item stored as the news job stored it: linked by today's rule, or,
     * with `stored`, with the links an older rule made.
     */
    async function item(
      label: string,
      headline: string,
      at: string,
      options: {
        summary?: string;
        url?: string;
        stored?: [EntityLink['entity_type'], string][];
      } = {},
    ): Promise<void> {
      const { id } = await store.upsertArticle(
        source,
        randomUUID(),
        options.url ?? `https://drops.test/football/${label}-${RUN}`,
      );
      await store.addVersion(id, 'en', 1, {
        headline,
        summary: options.summary ?? null,
        byline: null,
        published_at: at,
      });
      if (options.stored === undefined) {
        await store.linkEntities(id, RULE);
      } else {
        for (const [type, entity] of options.stored) {
          await pool.query(
            `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, $2, $3)`,
            [id, type, entity],
          );
        }
      }
      await store.promoteOriginal(await store.storyOf(id));
      ids[label] = id;
    }

    async function state() {
      const articles = Object.values(ids);
      const links = await pool.query<EntityLink>(
        `SELECT article_id, entity_type, entity_id FROM article_entity
          WHERE article_id = ANY($1::uuid[]) ORDER BY article_id, entity_type, entity_id`,
        [articles],
      );
      const items = await pool.query(
        `SELECT a.id, a.story_id, a.updated_at, a.fetched_at, v.published_at, v.version_number
           FROM article a JOIN article_version v ON v.article_id = a.id
          WHERE a.id = ANY($1::uuid[]) ORDER BY a.id`,
        [articles],
      );
      const stories = await pool.query(
        `SELECT s.* FROM story s WHERE s.id IN (SELECT story_id FROM article WHERE id = ANY($1::uuid[]))
          ORDER BY s.id`,
        [articles],
      );
      const notes = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notification WHERE user_id = $1`,
        [follower],
      );
      const audits = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log WHERE actor_id = $1`,
        [admin],
      );
      return {
        links: links.rows,
        items: items.rows,
        stories: stories.rows,
        notifications: Number(notes.rows[0]!.n),
        audits: Number(audits.rows[0]!.n),
      };
    }

    const linksOf = async (label: string): Promise<string[]> =>
      (await state()).links
        .filter((l) => l.article_id === ids[label])
        .map((l) => `${l.entity_type}:${l.entity_id}`)
        .sort();

    const row = (label: string, type: EntityLink['entity_type'], entity: string): EntityLink => ({
      article_id: ids[label]!,
      entity_type: type,
      entity_id: entity,
    });

    const labelOf = (articleId: string): string =>
      Object.entries(ids).find(([, id]) => id === articleId)?.[0] ?? articleId;

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new PostgresNewsStore(pool);
      relink = new NewsRelinkService(store);
      await pool.query(
        `INSERT INTO team (id, country_id, name, kind, gender)
         VALUES ($1, $5, $6, 'club', 'men'), ($2, $5, $7, 'club', 'men'),
                ($3, $5, $8, 'national', 'men'), ($4, $5, $9, 'national', 'men')`,
        [
          CITY,
          WESTLEY,
          FRAXONIA,
          ITALONIA,
          ENGLAND_COUNTRY,
          CITY_NAME,
          WESTLEY_NAME,
          FRAXONIA_NAME,
          ITALONIA_NAME,
        ],
      );
      for (const [match, home, away, kickoff] of [
        [CITY_MATCH, CITY, WESTLEY, '2011-06-21T19:00:00Z'],
        [NATIONS_MATCH, FRAXONIA, ITALONIA, '2011-06-20T19:00:00Z'],
      ] as const) {
        await pool.query(
          `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
           VALUES ($1, $2, $3, 'Matchday 1', $4, 'finished')`,
          [match, PL_2025, REGULAR_SEASON, kickoff],
        );
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side)
           VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
          [match, home, away],
        );
      }
      const src = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://drops.test', $2, 'rss', 'summary', 'en') RETURNING id`,
        [`Drops ${RUN}`, `https://drops.test/feed-${RUN}.xml`],
      );
      source = src.rows[0]!.id;
      const users = await pool.query<{ id: string }>(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, email_verified_at)
         VALUES ($1 || '_admin', 'Drops admin', $1 || '_admin@example.test', $2, 'en', 'Europe/London', now(), now()),
                ($1 || '_fan', 'Drops fan', $1 || '_fan@example.test', $2, 'en', 'Europe/London', now(), now())
         RETURNING id`,
        [`dr_${RUN}`, ENGLAND_COUNTRY],
      );
      [admin, follower] = users.rows.map((r) => r.id) as [string, string];
      await pool.query(
        `INSERT INTO user_role (user_id, role, granted_by, reason) VALUES ($1, 'admin', $1, 'drops spec')`,
        [admin],
      );
      // A member following the club the women's stories were filed under.
      await pool.query(
        `INSERT INTO followed_entity (user_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
        [follower, CITY],
      );

      // A women's story only a listed name marks: the club and the
      // Champions League an older rule filed it under.
      await item(
        'fowler',
        `Fowler helps ${CITY_NAME} fly to Champions League win`,
        '2011-06-21T09:00:00Z',
        {
          summary: 'Mary Fowler has played a key role in the first win of the competition.',
          stored: [
            ['team', CITY],
            ['competition', CHAMPIONS_LEAGUE],
          ],
        },
      );
      // One only its address marks: both clubs and their match.
      await item(
        'shaw',
        `Shaw’s hat-trick leads ${CITY_NAME} to victory over ${WESTLEY_NAME}`,
        '2011-06-21T10:00:00Z',
        {
          url: `https://drops.test${SHAW_PATH}`,
          stored: [
            ['team', CITY],
            ['team', WESTLEY],
            ['fixture', CITY_MATCH],
          ],
        },
      );
      // A mixed story whose summary names the women's cup: the reader strikes it.
      await item('mixed', 'Mitre unveils the new ball for the FA Cup', '2011-06-21T11:00:00Z', {
        summary: 'The ball will be used in the FA Cup and the Women’s FA Cup this season.',
        stored: [['competition', FA_CUP]],
      });
      // A youth report filed under the senior teams and their match; the
      // reader strikes one team, so the match stays with it.
      await item(
        'u21',
        `U21 | ${FRAXONIA_NAME} 1-2 ${ITALONIA_NAME}: late winner seals it`,
        '2011-06-21T12:00:00Z',
        {
          stored: [
            ['team', FRAXONIA],
            ['team', ITALONIA],
            ['fixture', NATIONS_MATCH],
          ],
        },
      );
      // A youth competition's story: the club stays, the Premier League goes,
      // and a stale club link refused for another reason stays too.
      await item(
        'youthStale',
        `${CITY_NAME} learn u18 Premier League Cup quarter-final draw`,
        '2011-06-21T13:00:00Z',
        {
          stored: [
            ['team', CITY],
            ['team', WESTLEY],
            ['competition', PREMIER_LEAGUE],
          ],
        },
      );
      // Filed rightly by today's rule: an academy story, a men's match, a
      // men's story that names a woman.
      await item('academy', `${CITY_NAME} academy talent raises eyebrows`, '2011-06-21T14:00:00Z');
      await item('men', `${CITY_NAME} v ${WESTLEY_NAME}: team news`, '2011-06-21T15:00:00Z');
      await item(
        'referee',
        `Rebecca Welch to referee ${CITY_NAME} v ${WESTLEY_NAME}`,
        '2011-06-21T16:00:00Z',
        {
          summary: 'Welch will become the first woman to referee the fixture.',
        },
      );
      // Outside the window: never read.
      await item('later', `Fowler stars again for ${CITY_NAME}`, '2011-06-23T09:00:00Z', {
        summary: 'Mary Fowler scored twice.',
        stored: [['team', CITY]],
      });
    });

    afterAll(async () => {
      const stories = await pool.query<{ story_id: string }>(
        `SELECT story_id FROM article WHERE id = ANY($1::uuid[])`,
        [Object.values(ids)],
      );
      await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
      await pool.query(`DELETE FROM story WHERE id = ANY($1::uuid[])`, [
        stories.rows.map((r) => r.story_id),
      ]);
      await pool.query(`DELETE FROM followed_entity WHERE user_id = $1`, [follower]);
      await pool.query(`DELETE FROM user_account WHERE id = $1`, [follower]);
      await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = ANY($1::uuid[])`, [
        [CITY_MATCH, NATIONS_MATCH],
      ]);
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [
        [CITY_MATCH, NATIONS_MATCH],
      ]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [
        [CITY, WESTLEY, FRAXONIA, ITALONIA],
      ]);
      // The administrator stays: the audit rows are immutable and name them.
      await pool.end();
    });

    it('today’s rule files the men’s stories and none of the stored women’s or youth links', async () => {
      expect(await linksOf('academy')).toEqual([`team:${CITY}`]);
      expect(await linksOf('men')).toEqual(
        [`fixture:${CITY_MATCH}`, `team:${CITY}`, `team:${WESTLEY}`].sort(),
      );
      expect(await linksOf('referee')).toEqual(
        [`fixture:${CITY_MATCH}`, `team:${CITY}`, `team:${WESTLEY}`].sort(),
      );
    });

    it('the dry run lists each ruled-out link with its evidence, and writes nothing', async () => {
      const before = await state();
      dryRun = await relink.planDrops(WINDOW, QUICK);
      expect(await state()).toEqual(before);

      expect(dryRun.articles).toBe(8);
      // Only the articles with a link and women's or youth evidence are probed.
      expect(dryRun.examined).toBe(5);
      expect(
        dryRun.ruledOut
          .map((r) => `${labelOf(r.article_id)} ${r.entity_type}:${r.entity_id} ${r.evidence}`)
          .sort(),
      ).toEqual(
        [
          `fowler competition:${CHAMPIONS_LEAGUE} women: name Mary Fowler`,
          `fowler team:${CITY} women: name Mary Fowler`,
          `shaw fixture:${CITY_MATCH} women: address ${SHAW_PATH}`,
          `shaw team:${CITY} women: address ${SHAW_PATH}`,
          `shaw team:${WESTLEY} women: address ${SHAW_PATH}`,
          `mixed competition:${FA_CUP} women: words`,
          `u21 fixture:${NATIONS_MATCH} youth: age-group label`,
          `u21 team:${FRAXONIA} youth: age-group label`,
          `u21 team:${ITALONIA} youth: age-group label`,
          `youthStale competition:${PREMIER_LEAGUE} youth: youth competition`,
        ].sort(),
      );
      // By article time, with the entity's name and the publisher's headline.
      expect(dryRun.ruledOut.map((r) => labelOf(r.article_id))).toEqual([
        'fowler',
        'fowler',
        'shaw',
        'shaw',
        'shaw',
        'mixed',
        'u21',
        'u21',
        'u21',
        'youthStale',
      ]);
      expect(dryRun.ruledOut.find((r) => r.entity_id === CHAMPIONS_LEAGUE)).toMatchObject({
        label: 'UEFA Champions League',
        at: '2011-06-21T09:00:00.000Z',
        headline: `Fowler helps ${CITY_NAME} fly to Champions League win`,
      });
      // The stale club link of the youth story is refused for another reason: kept.
      expect(dryRun.otherwise).toEqual({ team: 1, competition: 0, fixture: 0, person: 0 });
      expect(dryRun.persons).toBe(0);
    });

    it('the real run removes only the plan rows still ruled out, audited, and nothing else', async () => {
      const before = await state();
      // A reader struck the mixed story's row and one team of the youth
      // report; a row not stored, one the rule makes and one refused for
      // another reason were left in.
      const plan: EntityLink[] = [
        ...dryRun.ruledOut
          .filter((r) => r.entity_id !== FA_CUP && r.entity_id !== FRAXONIA)
          .map(({ article_id, entity_type, entity_id }) => ({
            article_id,
            entity_type,
            entity_id,
          })),
        row('men', 'competition', PREMIER_LEAGUE),
        row('academy', 'team', CITY),
        row('youthStale', 'team', WESTLEY),
      ];
      const outcome = await relink.applyDrops(admin, "D-476: women's and youth stories", plan, {
        batch: 1,
        pauseMs: 0,
      });
      const removed = [
        row('fowler', 'team', CITY),
        row('fowler', 'competition', CHAMPIONS_LEAGUE),
        row('shaw', 'team', CITY),
        row('shaw', 'team', WESTLEY),
        row('shaw', 'fixture', CITY_MATCH),
        row('u21', 'team', ITALONIA),
        row('youthStale', 'competition', PREMIER_LEAGUE),
      ];
      const key = (l: EntityLink) => `${l.article_id}/${l.entity_type}/${l.entity_id}`;
      expect(outcome).toMatchObject({
        planned: 11,
        notStored: 1,
        madeByRule: 1,
        notRuledOut: 1,
        // The youth report's match stays with the struck team.
        keptWithStruck: 1,
      });
      expect(outcome.removed.map(key).sort()).toEqual(removed.map(key).sort());

      const after = await state();
      expect(after.links).toHaveLength(before.links.length - 7);
      expect(await linksOf('fowler')).toEqual([]);
      expect(await linksOf('shaw')).toEqual([]);
      expect(await linksOf('mixed')).toEqual([`competition:${FA_CUP}`]);
      expect(await linksOf('u21')).toEqual([`fixture:${NATIONS_MATCH}`, `team:${FRAXONIA}`].sort());
      expect(await linksOf('youthStale')).toEqual([`team:${CITY}`, `team:${WESTLEY}`].sort());
      expect(await linksOf('academy')).toEqual([`team:${CITY}`]);
      expect(await linksOf('later')).toEqual([`team:${CITY}`]);
      // No article, version or story moved, and nobody was notified.
      expect(after.items).toEqual(before.items);
      expect(after.stories).toEqual(before.stories);
      expect(after.notifications).toBe(before.notifications);

      // One audit row naming every removed link as the previous value.
      expect(after.audits).toBe(before.audits + 1);
      const { rows } = await pool.query<{
        id: string;
        action: string;
        target_type: string;
        reason: string;
        previous: { articles: number; links: number; removed_links: string[][] };
        next: Record<string, unknown>;
      }>(
        `SELECT id, action, target_type, reason, previous, next FROM audit_log
          WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [admin],
      );
      expect(rows[0]).toMatchObject({
        id: outcome.auditId,
        action: 'news.unlink',
        target_type: 'news',
        reason: "D-476: women's and youth stories",
        // The articles a removed link belonged to, and their links before and after.
        previous: { articles: 4 },
        next: {
          task: 'T-1996',
          planned: 11,
          confirmed: 7,
          not_stored: 1,
          made_by_rule: 1,
          not_ruled_out: 1,
          kept_with_struck: 1,
          articles: 4,
          removed: 7,
          by_type: { team: 4, competition: 2, fixture: 1, person: 0 },
        },
      });
      expect(rows[0]!.previous.removed_links.map((l) => l.join('/')).sort()).toEqual(
        removed.map(key).sort(),
      );
      expect(rows[0]!.previous.links - (rows[0]!.next.links as number)).toBe(7);
    });

    it('a second run removes nothing, and the dry runs then list only the struck rows', async () => {
      const before = await state();
      const again = await relink.applyDrops(
        admin,
        'the same plan again',
        dryRun.ruledOut.filter((r) => r.article_id === ids.fowler),
        QUICK,
      );
      expect(again).toMatchObject({ removed: [], notStored: 2 });
      const after = await state();
      expect(after.links).toEqual(before.links);
      expect(after.audits).toBe(before.audits + 1);

      const plan = await relink.planDrops(WINDOW, QUICK);
      expect(
        plan.ruledOut.map((r) => `${labelOf(r.article_id)} ${r.entity_type}:${r.entity_id}`).sort(),
      ).toEqual(
        [
          `mixed competition:${FA_CUP}`,
          `u21 fixture:${NATIONS_MATCH}`,
          `u21 team:${FRAXONIA}`,
        ].sort(),
      );
      // The re-link's adding dry run never proposes a removed link again.
      const adds = await relink.plan(WINDOW, QUICK);
      expect(
        adds.proposed.filter((p) =>
          ['fowler', 'shaw', 'u21', 'youthStale'].includes(labelOf(p.article_id)),
        ),
      ).toEqual([]);
      expect(after.notifications).toBe(0);
    });
  },
);
