import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { NotificationsService } from '../notifications/notifications.service';
import { BreakingAlertsService } from './breaking-alerts.service';
import { PostgresNewsStore, type EntityLink, type LinkRule } from './internal/news-store';
import { FIXTURE_WINDOW, MINIMUM_NAME_LENGTH } from './news-clustering.service';
import { NewsRelinkModule } from './news-relink.module';
import { NewsRelinkService, type RelinkPlan } from './news-relink.service';
import { NewsSchedulerService } from './news-scheduler.service';
import { StoryTypeAlertsService } from './story-type-alerts.service';

/**
 * Re-linking stored news with today's rule (T-1988, D-474) against the real
 * schema. Items are written and linked as the news job does; then the
 * catalogue learns an alias, as T-1843's did. The dry run lists exactly the
 * links the rule now makes and writes nothing; the real run adds only the
 * plan's rows the rule still makes, records one audit row naming each link,
 * removes nothing, touches no article or story and makes no notification; a
 * second run adds nothing.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const UNITED = randomUUID();
const OLDHAM = randomUUID();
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
    async function item(label: string, headline: string, publishedAt: string): Promise<void> {
      const { id } = await store.upsertArticle(
        source,
        randomUUID(),
        `https://relink.test/${label}`,
      );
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

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new PostgresNewsStore(pool);
      relink = new NewsRelinkService(store);
      await pool.query(
        `INSERT INTO team (id, country_id, name, kind, gender)
         VALUES ($1, $3, $4, 'club', 'men'), ($2, $3, $5, 'club', 'men')`,
        [UNITED, OLDHAM, ENGLAND, UNITED_NAME, OLDHAM_NAME],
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
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[UNITED, OLDHAM]]);
      // The administrator stays: the audit rows are immutable and name them.
      await pool.end();
    });

    it('the items were filed as the news job filed them before the alias', async () => {
      expect(await linksOf('short')).toEqual([]);
      expect(await linksOf('full')).toEqual([`team:${UNITED}`]);
      expect(await linksOf('both')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('stale')).toEqual([`team:${OLDHAM}`]);
    });

    it("the dry run lists exactly the links today's rule adds, by article time, and writes nothing", async () => {
      const before = await state();
      firstPlan = await relink.plan(WINDOW, QUICK);
      expect(await state()).toEqual(before);

      expect(firstPlan.articles).toBe(4);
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
      ]);
      expect(firstPlan.proposed[0]!.at).toBe('2011-05-17T09:00:00.000Z');
      // The stale link is counted, not proposed for removal.
      expect(firstPlan.kept).toEqual({ team: 1, competition: 0, fixture: 0, person: 0 });
    });

    it('the real run adds only the plan rows the rule still makes, audited, and removes nothing', async () => {
      const before = await state();
      // A reader struck the swap story's row; a row already stored and one
      // the rule does not make were left in.
      const plan: EntityLink[] = [
        { article_id: ids.short!, entity_type: 'team', entity_id: UNITED },
        { article_id: ids.full!, entity_type: 'team', entity_id: UNITED },
        { article_id: ids.stale!, entity_type: 'team', entity_id: UNITED },
      ];
      const outcome = await relink.apply(admin, 'aliases of T-1843 for older items', plan, {
        batch: 1,
        pauseMs: 0,
      });
      expect(outcome).toMatchObject({
        planned: 3,
        added: [{ article_id: ids.short, entity_type: 'team', entity_id: UNITED }],
        alreadyLinked: 1,
        noLongerProposed: 1,
        notInPlan: 0,
        persons: false,
      });

      const after = await state();
      // Exactly one link more, and every link there before is still there.
      expect(after.links).toHaveLength(before.links.length + 1);
      expect(after.links).toEqual(expect.arrayContaining(before.links));
      expect(await linksOf('short')).toEqual([`team:${UNITED}`]);
      expect(await linksOf('both')).toEqual([`team:${OLDHAM}`]);
      expect(await linksOf('stale')).toEqual([`team:${OLDHAM}`]);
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
        // The articles the run added to, and their links before and after.
        previous: { articles: 1, links: 0 },
        next: {
          task: 'T-1988',
          planned: 3,
          confirmed: 1,
          already_linked: 1,
          no_longer_proposed: 1,
          not_in_plan: 0,
          persons: false,
          articles: 1,
          links: 1,
          added: 1,
          added_links: [[ids.short, 'team', UNITED]],
        },
      });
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

    it('runs in a module that holds no notifications, alerts, queue or schedule', async () => {
      const mod = await Test.createTestingModule({
        imports: [DatabaseModule, NewsRelinkModule],
      }).compile();
      try {
        expect(mod.get(NewsRelinkService)).toBeInstanceOf(NewsRelinkService);
        for (const service of [
          NotificationsService,
          BreakingAlertsService,
          StoryTypeAlertsService,
          NewsSchedulerService,
        ]) {
          expect(() => mod.get(service, { strict: false }), service.name).toThrow();
        }
      } finally {
        await mod.close();
      }
    });
  },
);
