import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RelinkCliModule } from '../../cli/relink-news';
import { MediaSchedulerService } from '../media/media-scheduler.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BreakingAlertsService } from './breaking-alerts.service';
import { GNewsIngestionService } from './gnews-ingestion.service';
import { PostgresNewsStore, type EntityLink, type LinkRule } from './internal/news-store';
import { FIXTURE_WINDOW, MINIMUM_NAME_LENGTH } from './news-clustering.service';
import { NewsIngestionService } from './news-ingestion.service';
import { NewsRelinkService, type RelinkPlan } from './news-relink.service';
import { NewsSchedulerService } from './news-scheduler.service';
import { StoryTypeAlertsService } from './story-type-alerts.service';

/**
 * Re-linking stored news with today's rule (T-1988, D-474) against the real
 * schema. Items are written and linked as the news job does; then the
 * catalogue learns an alias, as T-1843's did. The dry run lists exactly the
 * links the rule now makes and writes nothing, and skips an item the lists
 * leave out for what it is; the real run adds only the plan's rows the rule
 * still makes, not a match that rested on a struck team, records one audit
 * row naming each link, removes nothing, touches no article or story and
 * makes no notification; a second run adds nothing.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const UNITED = randomUUID();
const OLDHAM = randomUUID();
const COMPETITION = randomUUID();
const SEASON = randomUUID();
const STAGE = randomUUID();
const MATCH = randomUUID();
const UNITED_NAME = `Relinkford United ${RUN}`;
const OLDHAM_NAME = `Oldlinkham ${RUN}`;
/** The alias the catalogue learns after the items were written. */
const SHORT = `Relinky ${RUN}`;
/** A day no other spec writes news on, so the window holds this spec's items only. */
const WINDOW = { since: '2011-05-17T00:00:00.000Z', until: '2011-05-18T00:00:00.000Z' };
const RULE: LinkRule = {
  minimumKeyLength: MINIMUM_NAME_LENGTH,
  fixtureWindow: FIXTURE_WINDOW,
  persons: false,
};
const QUICK = { batch: 2, pauseMs: 0 };

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  're-linking stored news (T-1988)',
  () => {
    let pool: Pool;
    let store: PostgresNewsStore;
    let relink: NewsRelinkService;
    let source: string;
    let admin: string;
    let follower: string;
    const ids: Record<string, string> = {};
    let firstPlan: RelinkPlan;

    /** An item written and linked as the news job writes and links it. */
    async function item(
      label: string,
      headline: string,
      publishedAt: string,
      url = `https://relink.test/news/${label}`,
      categories: string[] = [],
    ): Promise<void> {
      const { id } = await store.upsertArticle(source, randomUUID(), url);
      await store.replaceCategories(id, categories);
      await store.addVersion(id, 'en', 1, {
        headline,
        summary: null,
        byline: null,
        published_at: publishedAt,
      });
      await store.linkEntities(id, RULE);
      await store.promoteOriginal(await store.storyOf(id));
      ids[label] = id;
    }

    /** Everything a relink could disturb, for this spec's items and follower. */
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
      const notes = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM notification WHERE user_id = $1`,
        [follower],
      );
      const audits = await pool.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM audit_log WHERE actor_id = $1 AND action = 'news.relink'`,
        [admin],
      );
      return {
        links: links.rows,
        items: items.rows,
        notifications: Number(notes.rows[0]!.n),
        audits: Number(audits.rows[0]!.n),
      };
    }

    const linksOf = async (label: string): Promise<string[]> =>
      (await state()).links
        .filter((l) => l.article_id === ids[label])
        .map((l) => `${l.entity_type}:${l.entity_id}`);

    const row = (label: string, type: EntityLink['entity_type'], entity: string): EntityLink => ({
      article_id: ids[label]!,
      entity_type: type,
      entity_id: entity,
    });

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new PostgresNewsStore(pool);
      relink = new NewsRelinkService(store);
      await pool.query(
        `INSERT INTO team (id, country_id, name, kind, gender)
         VALUES ($1, $3, $4, 'club', 'men'), ($2, $3, $5, 'club', 'men')`,
        [UNITED, OLDHAM, ENGLAND, UNITED_NAME, OLDHAM_NAME],
      );
      // A match of the two on the day, in a competition of this spec's own.
      await pool.query(
        `INSERT INTO competition (id, country_id, name, kind, scope, gender)
         VALUES ($1, $2, $3, 'league', 'domestic', 'men')`,
        [COMPETITION, ENGLAND, `Relinkshire League ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2010/11', DATE '2010-08-01', DATE '2011-05-31', false)`,
        [SEASON, COMPETITION],
      );
      await pool.query(
        `INSERT INTO stage (id, season_id, name, kind, sort_order)
         VALUES ($1, $2, 'Regular season', 'league', 1)`,
        [STAGE, SEASON],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
         VALUES ($1, $2, $3, 'Matchday 38', '2011-05-17T15:00:00Z', 'finished')`,
        [MATCH, SEASON, STAGE],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [MATCH, UNITED, OLDHAM],
      );
      const src = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://relink.test', $2, 'rss', 'headline', 'en') RETURNING id`,
        [`Relink ${RUN}`, `https://relink.test/feed-${RUN}.xml`],
      );
      source = src.rows[0]!.id;
      const users = await pool.query<{ id: string }>(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, email_verified_at)
         VALUES ($1 || '_admin', 'Relink admin', $1 || '_admin@example.test', $2, 'en', 'Europe/London', now(), now()),
                ($1 || '_fan', 'Relink fan', $1 || '_fan@example.test', $2, 'en', 'Europe/London', now(), now())
         RETURNING id`,
        [`rl_${RUN}`, ENGLAND],
      );
      [admin, follower] = users.rows.map((r) => r.id) as [string, string];
      await pool.query(
        `INSERT INTO user_role (user_id, role, granted_by, reason) VALUES ($1, 'admin', $1, 'relink spec')`,
        [admin],
      );
      // A member following the club the relink files stories under: any
      // alert or push the relink caused would be a notification row of theirs.
      await pool.query(
        `INSERT INTO followed_entity (user_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
        [follower, UNITED],
      );

      // Written before the catalogue knew the short name: filed to nothing.
      await item(
        'short',
        `${SHORT} in for £40m leader who ticks a lot of boxes`,
        '2011-05-17T09:00:00Z',
      );
      // Written by the club's full name: filed then.
      await item('full', `${UNITED_NAME} sack their manager`, '2011-05-17T10:00:00Z');
      // Filed to Oldlinkham only; the short name is the other club.
      await item('both', `${SHORT} and ${OLDHAM_NAME} agree a swap deal`, '2011-05-17T11:00:00Z');
      // A link an older rule made that today's would not: the relink keeps it.
      await item('stale', `Weather warning for the weekend ${RUN}`, '2011-05-17T12:00:00Z');
      await pool.query(
        `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
        [ids.stale, OLDHAM],
      );
      // About the match: with the short name known, both sides and the match.
      await item(
        'match',
        `${SHORT} v ${OLDHAM_NAME}: team news and predicted line-ups`,
        '2011-05-17T13:00:00Z',
      );
      // Left out of the lists for what they are: a betting section's page
      // (D-469) and another sport's section; the relink must not file them.
      await item(
        'betting',
        `${SHORT} target a new striker`,
        '2011-05-17T14:00:00Z',
        `https://relink.test/betting/football/${RUN}-tips`,
      );
      await item(
        'cricket',
        `${SHORT} complete a signing`,
        '2011-05-17T14:30:00Z',
        `https://relink.test/news/${RUN}-signing`,
        ['Cricket'],
      );
      // Outside the window.
      await item('later', `${SHORT} eye a new striker`, '2011-05-19T09:00:00Z');

      // Then the catalogue learns the alias (T-1843's migration did this).
      await pool.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, kind, source)
         VALUES ('team', $1, $2, 'alias', 'admin')`,
        [UNITED, SHORT],
      );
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
      await pool.query(`DELETE FROM entity_alias WHERE entity_type = 'team' AND entity_id = $1`, [
        UNITED,
      ]);
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [MATCH]);
      await pool.query(`DELETE FROM stage WHERE id = $1`, [STAGE]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [SEASON]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [COMPETITION]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[UNITED, OLDHAM]]);
      // The administrator stays: the audit rows are immutable and name them.
      await pool.end();
    });

    it('the items were filed as the news job filed them before the alias', async () => {
      expect(await linksOf('short')).toEqual([]);
      expect(await linksOf('full')).toEqual([`team:${UNITED}`]);
      expect(await linksOf('both')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('stale')).toEqual([`team:${OLDHAM}`]);
      // One side alone is no match.
      expect(await linksOf('match')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('betting')).toEqual([]);
      expect(await linksOf('cricket')).toEqual([]);
    });

    it("the dry run lists exactly the links today's rule adds, by article time, and writes nothing", async () => {
      const before = await state();
      firstPlan = await relink.plan(WINDOW, QUICK);
      expect(await state()).toEqual(before);

      expect(firstPlan.articles).toBe(7);
      expect(firstPlan.persons).toBe(false);
      expect(
        firstPlan.proposed.map((p) => [
          p.article_id,
          p.entity_type,
          p.entity_id,
          p.label,
          p.headline,
        ]),
      ).toEqual([
        [
          ids.short,
          'team',
          UNITED,
          UNITED_NAME,
          `${SHORT} in for £40m leader who ticks a lot of boxes`,
        ],
        [ids.both, 'team', UNITED, UNITED_NAME, `${SHORT} and ${OLDHAM_NAME} agree a swap deal`],
        [
          ids.match,
          'fixture',
          MATCH,
          `${UNITED_NAME} v ${OLDHAM_NAME}, 2011-05-17`,
          `${SHORT} v ${OLDHAM_NAME}: team news and predicted line-ups`,
        ],
        [
          ids.match,
          'team',
          UNITED,
          UNITED_NAME,
          `${SHORT} v ${OLDHAM_NAME}: team news and predicted line-ups`,
        ],
      ]);
      expect(firstPlan.proposed[0]).toMatchObject({
        at: '2011-05-17T09:00:00.000Z',
        translation: null,
      });
      // The stale link is counted, not proposed for removal.
      expect(firstPlan.kept).toEqual({ team: 1, competition: 0, fixture: 0, person: 0 });
      // The betting page and the cricket item are skipped, not filed.
      expect(firstPlan.skippedHidden).toEqual({ betting_section: 1, other_sport_section: 1 });
    });

    it('the real run adds only the plan rows the rule still makes, audited, and removes nothing', async () => {
      const before = await state();
      // A reader struck the swap story's row and the match story's team but
      // kept its match; a row already stored, one the rule does not make and
      // one for the betting page were left in.
      const plan: EntityLink[] = [
        row('short', 'team', UNITED),
        row('full', 'team', UNITED),
        row('stale', 'team', UNITED),
        row('match', 'fixture', MATCH),
        row('betting', 'team', UNITED),
      ];
      const outcome = await relink.apply(admin, 'aliases of T-1843 for older items', plan, {
        batch: 1,
        pauseMs: 0,
      });
      expect(outcome).toMatchObject({
        planned: 5,
        added: [{ article_id: ids.short, entity_type: 'team', entity_id: UNITED }],
        alreadyLinked: 1,
        noLongerProposed: 1,
        // The match rested on the struck team: not added.
        dependentOnStruck: 1,
        skippedHidden: 1,
        // The struck team itself.
        notInPlan: 1,
        persons: false,
      });

      const after = await state();
      // Exactly one link more, and every link there before is still there.
      expect(after.links).toHaveLength(before.links.length + 1);
      expect(after.links).toEqual(expect.arrayContaining(before.links));
      expect(await linksOf('short')).toEqual([`team:${UNITED}`]);
      expect(await linksOf('both')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('stale')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('match')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('betting')).toEqual([]);
      // No article, version or story moved, and nobody was notified.
      expect(after.items).toEqual(before.items);
      expect(after.notifications).toBe(before.notifications);

      // One audit row, naming the run's every link.
      expect(after.audits).toBe(before.audits + 1);
      const { rows } = await pool.query<{
        id: string;
        target_type: string;
        reason: string;
        previous: Record<string, unknown>;
        next: Record<string, unknown>;
      }>(
        `SELECT id, target_type, reason, previous, next FROM audit_log
          WHERE actor_id = $1 AND action = 'news.relink' ORDER BY created_at DESC LIMIT 1`,
        [admin],
      );
      expect(rows[0]).toMatchObject({
        id: outcome.auditId,
        target_type: 'news',
        reason: 'aliases of T-1843 for older items',
        // How many articles the run added to, and their links before and after.
        previous: { articles: 1, links: 0 },
        next: {
          task: 'T-1988',
          planned: 5,
          confirmed: 1,
          already_linked: 1,
          no_longer_proposed: 1,
          dependent_on_struck: 1,
          skipped_hidden: 1,
          not_in_plan: 1,
          persons: false,
          articles: 1,
          links: 1,
          added: 1,
          added_links: [[ids.short, 'team', UNITED]],
        },
      });
    });

    it('a match is added with the team it rests on', async () => {
      const outcome = await relink.apply(
        admin,
        'the match story, team and match',
        [row('match', 'team', UNITED), row('match', 'fixture', MATCH)],
        QUICK,
      );
      expect(outcome).toMatchObject({ dependentOnStruck: 0, notInPlan: 0 });
      expect(outcome.added.map((l) => l.entity_type).sort()).toEqual(['fixture', 'team']);
      expect((await linksOf('match')).sort()).toEqual(
        [`fixture:${MATCH}`, `team:${OLDHAM}`, `team:${UNITED}`].sort(),
      );
    });

    it('a second run adds nothing, and the dry run then lists only the struck row', async () => {
      const before = await state();
      const again = await relink.apply(
        admin,
        'the same plan again',
        firstPlan.proposed.filter((p) => p.article_id === ids.short),
        QUICK,
      );
      expect(again).toMatchObject({ added: [], alreadyLinked: 1, noLongerProposed: 0 });
      const after = await state();
      expect(after.links).toEqual(before.links);
      expect(after.audits).toBe(before.audits + 1);

      const plan = await relink.plan(WINDOW, QUICK);
      expect(plan.proposed.map((p) => [p.article_id, p.entity_id])).toEqual([[ids.both, UNITED]]);
      expect(after.notifications).toBe(0);
    });

    it('runs in the module the command boots, which holds no notifications, alerts, queue or schedule', async () => {
      const mod = await Test.createTestingModule({ imports: [RelinkCliModule] }).compile();
      try {
        expect(mod.get(NewsRelinkService)).toBeInstanceOf(NewsRelinkService);
        for (const service of [
          NotificationsService,
          BreakingAlertsService,
          StoryTypeAlertsService,
          NewsSchedulerService,
          NewsIngestionService,
          GNewsIngestionService,
          MediaSchedulerService,
        ]) {
          expect(() => mod.get(service, { strict: false }), service.name).toThrow();
        }
      } finally {
        await mod.close();
      }
    });
  },
);
