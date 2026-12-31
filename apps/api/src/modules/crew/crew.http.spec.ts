import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  InternalServerErrorException,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { CrewResponse } from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { Pool, type PoolClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DatabaseModule,
  PG_JOBS_POOL,
  PG_POOL,
  PG_REQUEST_POOL,
} from '../../database/database.module';
import { inRequestScope, registerRequestScope } from '../../database/request-scope';
import { registerAccessLog, requestIdFrom } from '../../observability/http-observability';
import type { JsonLogger } from '../../observability/json-logger';
import { onePool } from '../../testing/one-pool';
import { insertCrew, insertRobot } from '../../testing/robot';
import { ConversationsStore } from '../conversations/internal/conversations-store';
import { IdentityModule } from '../identity/identity.module';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { SocialStore } from '../social/internal/social-store';
import { CrewSchedulerService } from './crew-scheduler.service';
import { CrewModule } from './crew.module';
import { CrewService } from './crew.service';
import { urlOf } from './internal/caller';
import { CrewJournalStore } from './internal/journal-store';
import type { CrewAct, Doer, Moment } from './internal/moment';
import { CrewWriter, NotYetError } from './internal/writer';

/**
 * Acting as a member from inside the server (T-2454, D-658): a session only
 * for the crew, a request like any member's, and what came of it written once.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

const PERSONA = {
  display_name: 'Agent Spec',
  display_name_fa: 'ربات آزمون',
  language: 'en',
  lean: 'form',
  mission: 'match_talk',
  voice: 'Dry.',
  teams: [],
  competitions: [],
  habits: { read: 3, predict: 3, talk: 3, social: 3, groups: 3 },
};

/** What the probe saw of the last request, and what it does at the next. */
const seen: { cookie: string; scope: boolean; agent: string; user: unknown; body: unknown }[] = [];
let stop: (() => Promise<void>) | null = null;

@Controller('crew-probe')
class ProbeController {
  constructor(private readonly identity: IdentityService) {}

  @Get()
  async look(@Req() request: FastifyRequest): Promise<{ found: string }> {
    await this.note(request, null);
    return { found: 'post-1' };
  }

  @Put(':id')
  async act(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
  ): Promise<{ post: { id: string } }> {
    await this.note(request, body);
    if (id === 'closed')
      throw new ForbiddenException({ error: 'panel_closed', message: 'Closed, dear Sara.' });
    if (id === 'broken') throw new InternalServerErrorException({ error: 'internal' });
    if (stop !== null) await stop();
    return { post: { id: 'post-1' } };
  }

  private async note(request: FastifyRequest, body: unknown): Promise<void> {
    const cookie = parseCookies(request.headers.cookie)[SESSION_COOKIE] ?? '';
    seen.push({
      cookie,
      scope: inRequestScope(),
      agent: String(request.headers['user-agent']),
      user: await this.identity.authenticate(cookie),
      body,
    });
  }
}

describe('the address of a request', () => {
  it('writes each value as one part of it, and none that is missing', () => {
    expect(urlOf({ route: 'GET /members/:username/posts', params: { username: 'a/../b?c' } })).toBe(
      '/members/a%2F..%2Fb%3Fc/posts',
    );
    expect(urlOf({ route: 'GET /search', query: { q: 'گل & بازی' } })).toBe(
      `/search?${new URLSearchParams({ q: 'گل & بازی' }).toString()}`,
    );
    expect(() => urlOf({ route: 'GET /fixtures/:id' })).toThrow('without its id');
    expect(() => urlOf({ route: 'GET /fixtures/:id', params: { id: '' } })).toThrow();
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('one of the crew', () => {
  let real: Pool;
  let client: PoolClient;
  let app: NestFastifyApplication;
  let crew: CrewService;
  let journal: CrewJournalStore;
  let userId = '';
  const logged: string[] = [];

  beforeAll(async () => {
    real = new Pool({ connectionString: DATABASE_URL, max: 1 });
    client = await real.connect();
    const pool = onePool(client);
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, IdentityModule, CrewModule],
      controllers: [ProbeController],
    })
      .overrideProvider(PG_POOL)
      .useValue(pool)
      .overrideProvider(PG_REQUEST_POOL)
      .useValue(pool)
      .overrideProvider(PG_JOBS_POOL)
      .useValue(pool)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({
        genReqId: (request: { headers: Record<string, string | string[] | undefined> }) =>
          requestIdFrom(request.headers['x-request-id']),
      }),
    );
    const server = app.getHttpAdapter().getInstance();
    registerRequestScope(server);
    const logger = {
      event: (...words: unknown[]) => logged.push(JSON.stringify(words)),
    } as unknown as JsonLogger;
    registerAccessLog(server, logger);
    await app.init();
    crew = app.get(CrewService);
    journal = app.get(CrewJournalStore);
  }, 60_000);
  afterAll(async () => {
    await app?.close();
    client.release();
    await real.end();
  });
  beforeEach(async () => {
    seen.length = 0;
    logged.length = 0;
    stop = null;
    await client.query('BEGIN');
    userId = await insertCrew(client, 'spec');
    await client.query(
      `INSERT INTO crew_member (name, user_id, acting) VALUES ('spec', $1, true)`,
      [userId],
    );
    await client.query(`INSERT INTO crew_persona (name, version, persona) VALUES ('spec', 1, $1)`, [
      JSON.stringify(PERSONA),
    ]);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await client.query('ROLLBACK');
  });

  let number = 0;
  const plan = async (when = "now() - interval '1 minute'"): Promise<string> => {
    number += 1;
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed)
       VALUES ('spec', 1, '2026-12-30', $1, ${when}, 'post_panel', 's')
       RETURNING id`,
      [number],
    );
    return rows[0]!.id;
  };
  const row = async (id: string): Promise<Record<string, unknown>> =>
    (await client.query<Record<string, unknown>>('SELECT * FROM crew_action WHERE id = $1', [id]))
      .rows[0]!;
  const sessions = async (): Promise<{ open: number; all: number }> =>
    (
      await client.query<{ open: number; all: number }>(
        `SELECT count(*) FILTER (WHERE revoked_at IS NULL)::int AS open, count(*)::int AS all
           FROM session WHERE user_id = $1`,
        [userId],
      )
    ).rows[0]!;
  const act =
    (id: string, over: (moment: Moment) => Partial<CrewAct> = () => ({})): Doer =>
    async (moment) => ({
      target: { fixture: 'f' },
      act: {
        request: { route: 'PUT /crew-probe/:id', params: { id }, body: { body: 'One goal.' } },
        expects: ['panel_closed'],
        made: (body) => ({ post: (body as { post: { id: string } }).post.id }),
        ...over(moment),
      },
    });
  /** Plans one, takes it and does it; the row it left. */
  const done = async (what: Doer): Promise<Record<string, unknown>> => {
    const id = await plan();
    const taken = await journal.take();
    expect(taken).toMatchObject({ id, name: 'spec', user_id: userId, persona: { voice: 'Dry.' } });
    await crew.perform(taken!, what);
    return row(id);
  };

  it('names to a visitor those that are shown, and what each is there to try', async () => {
    const seen = async () => {
      const answer = await app.inject({ method: 'GET', url: '/crew' });
      expect(answer.statusCode).toBe(200);
      return answer.json<CrewResponse>().crew.filter((one) => one.username === 'agent-crew-spec');
    };
    const face = {
      username: 'agent-crew-spec',
      mission: 'match_talk',
      language: 'en',
      acting: true,
    };
    expect(await seen()).toEqual([face]);
    await client.query("UPDATE crew_member SET acting = false WHERE name = 'spec'");
    expect(await seen()).toEqual([{ ...face, acting: false }]);
    // Hidden from visitors, as a new one is.
    await client.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [userId]);
    expect(await seen()).toEqual([]);
  });

  it('gives a session to the crew alone: an hour, and nothing of a person in it', async () => {
    const identity = app.get(IdentityService);
    const person = (
      await client.query<{ id: string }>(
        `WITH place AS (INSERT INTO country (code, name) VALUES ('ZCS', 'Crew session spec')
                        ON CONFLICT (code) DO UPDATE SET name = excluded.name RETURNING id)
         INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone, accepted_rules_at)
         SELECT 'crew_session_spec', 'Spec', 'crew-session@example.test', id, 'en', 'UTC', now()
           FROM place RETURNING id`,
      )
    ).rows[0]!.id;
    expect(await identity.startCrewSession(person)).toBeNull();
    expect(await identity.startCrewSession(await insertRobot(client, 'spec'))).toBeNull();
    const token = await identity.startCrewSession(userId);
    expect(token).not.toBeNull();
    const { rows } = await client.query(
      `SELECT user_agent, expires_at <= now() + interval '1 hour 1 minute'
                          AND expires_at > now() + interval '59 minutes' AS an_hour,
              token_hash = $2 AS bare
         FROM session WHERE user_id = ANY ($1::uuid[])`,
      [[person, userId], token],
    );
    expect(rows).toEqual([{ user_agent: 'fmip-crew', an_hour: true, bare: false }]);
    // It may do what a confirmed member may, and has no address and no country made up for it.
    expect(await identity.authenticate(token!)).toMatchObject({
      username: 'agent-crew-spec',
      email: '',
      country_id: '',
      email_verified: true,
    });

    await client.query(`UPDATE user_account SET status = 'suspended' WHERE id = $1`, [userId]);
    expect(await identity.startCrewSession(userId)).toBeNull();
    expect(await identity.authenticate(token!)).toBeNull();
  });

  it('counts as a member with a confirmed address where one is asked for', async () => {
    const pool = onePool(client);
    await insertRobot(client, 'spec');
    for (const store of [new SocialStore(pool), new ConversationsStore(pool)]) {
      expect(await store.memberByUsername('agent-crew-spec')).toMatchObject({
        email_verified: true,
      });
      expect(await store.memberByUsername('agent-spec')).toMatchObject({ email_verified: false });
    }
  });

  it('asks as a member does, in the request pool, and writes what came of it', async () => {
    const left = await done(
      act('open', ({ see }) => ({
        look: async (made) =>
          (await see<{ found: string }>({ route: 'GET /crew-probe' })).found === made?.['post'],
      })),
    );
    expect(left).toMatchObject({
      status: 'done',
      route: 'PUT /crew-probe/:id',
      http_status: 200,
      target: { fixture: 'f' },
      made: { post: 'post-1' },
      seen: true,
      refusal: null,
      expected: null,
      reason: null,
    });
    expect(left['took_ms']).toEqual(expect.any(Number));
    expect(left['finished_at']).not.toBeNull();
    expect(inRequestScope()).toBe(false);
    expect(seen).toHaveLength(2);
    for (const one of seen)
      expect(one).toMatchObject({
        scope: true,
        agent: 'fmip-crew',
        user: { username: 'agent-crew-spec' },
      });
    expect(seen[0]!.body).toEqual({ body: 'One goal.' });
    // One session for the act, ended with it.
    expect(new Set(seen.map((one) => one.cookie)).size).toBe(1);
    expect(await sessions()).toEqual({ open: 0, all: 1 });
  });

  it('leaves its key in no log, and the act’s id in each line', async () => {
    const id = await plan();
    const taken = await journal.take();
    const printed: string[] = [];
    for (const out of [process.stdout, process.stderr])
      vi.spyOn(out, 'write').mockImplementation((line) => {
        printed.push(String(line));
        return true;
      });
    await crew.perform(taken!, act('broken'));
    vi.restoreAllMocks();
    const key = seen[0]!.cookie;
    expect(key.length).toBeGreaterThan(20);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(`crew-${id}`);
    expect([...logged, ...printed].join('\n')).not.toContain(key);
    expect(JSON.stringify(await row(id))).not.toContain(key);
  });

  it('writes a refusal with the site’s word for it, and whether it was known', async () => {
    const known = await done(act('closed'));
    expect(known).toMatchObject({
      status: 'refused',
      http_status: 403,
      refusal: 'panel_closed',
      expected: true,
      made: null,
      seen: null,
    });
    // What the site wrote to the member is not kept: it may name somebody.
    expect(JSON.stringify(known)).not.toContain('Sara');
    expect(await done(act('closed', () => ({ expects: [] })))).toMatchObject({
      status: 'refused',
      expected: false,
    });
    const missing = await done(act('x', () => ({ request: { route: 'GET /crew-nowhere' } })));
    expect(missing).toMatchObject({ status: 'refused', http_status: 404, expected: false });
  });

  it('writes a fault of the site, and throws only one of its own', async () => {
    expect(await done(act('broken'))).toMatchObject({
      status: 'failed',
      http_status: 500,
      reason: 'site_fault',
    });
    const id = await plan();
    const taken = await journal.take();
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    await expect(
      crew.perform(
        taken!,
        act('open', () => ({ request: { route: 'PUT /crew-probe/:id' } })),
      ),
    ).rejects.toThrow('without its id');
    expect(await row(id)).toMatchObject({ status: 'failed', reason: 'own_fault' });
    expect(await sessions()).toMatchObject({ open: 0 });
  });

  it('keeps an act as done when what it made cannot be read', async () => {
    vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    const unread: NonNullable<CrewAct['made']>[] = [
      () => ({ post: 'سلام به همه' }),
      () => {
        throw new TypeError('another shape');
      },
      () => ({ post: undefined }) as unknown as Record<string, string>,
    ];
    for (const made of unread)
      expect(await done(act('open', () => ({ made })))).toMatchObject({
        status: 'done',
        made: null,
      });
  });

  it('asks nothing once it is stopped, before the act or in the middle of it', async () => {
    const halt = async () => {
      await client.query(`UPDATE crew_member SET acting = false WHERE name = 'spec'`);
    };
    const id = await plan();
    const taken = await journal.take();
    await halt();
    await crew.perform(taken!, act('open'));
    expect(seen).toEqual([]);
    expect(await row(id)).toMatchObject({ status: 'skipped', reason: 'stopped', route: null });
    // Nothing more is taken either.
    await plan();
    expect(await journal.take()).toBeNull();

    // Stopped while its post is written: the post stands, and the second look is not made.
    await client.query(`UPDATE crew_member SET acting = true WHERE name = 'spec'`);
    const next = await journal.take();
    stop = halt;
    await crew.perform(
      next!,
      act('open', ({ see }) => ({
        look: async () => (await see({ route: 'GET /crew-probe' })) !== null,
      })),
    );
    expect(seen).toHaveLength(1);
    expect(await row(next!.id)).toMatchObject({ status: 'done', seen: null });
  });

  it('writes down what it could not see before the act, and what it has nothing to do with', async () => {
    const blind: Doer = async ({ see }) => {
      await see({ route: 'GET /crew-nowhere' });
      return { skip: 'never' };
    };
    expect(await done(blind)).toMatchObject({
      status: 'refused',
      route: 'GET /crew-nowhere',
      http_status: 404,
      expected: false,
      target: {},
    });
    expect(await done(async () => ({ skip: 'no_match' }))).toMatchObject({
      status: 'skipped',
      reason: 'no_match',
      http_status: null,
    });
  });

  it('ends what a restart cut off, and what is long past its hour', async () => {
    const cut = await plan();
    await client.query(
      `UPDATE crew_action SET status = 'running', started_at = now() - interval '16 minutes'
        WHERE id = $1`,
      [cut],
    );
    const late = await plan("now() - interval '3 hours'");
    const due = await plan();
    expect(await journal.close()).toBe(2);
    expect(await row(cut)).toMatchObject({ status: 'failed', reason: 'cut_off' });
    expect(await row(late)).toMatchObject({ status: 'skipped', reason: 'too_late' });
    expect(await row(due)).toMatchObject({ status: 'planned' });
  });

  it('takes what is due, the oldest first, each once', async () => {
    await plan("now() + interval '1 hour'");
    const second = await plan("now() - interval '1 minute'");
    const first = await plan("now() - interval '5 minutes'");
    expect((await journal.take())?.id).toBe(first);
    expect((await journal.take())?.id).toBe(second);
    expect(await journal.take()).toBeNull();
    // An act ends once.
    await journal.finish(first, { status: 'skipped', reason: 'too_late' });
    await expect(journal.finish(first, { status: 'skipped', reason: 'again' })).rejects.toThrow(
      'not under way',
    );
  });

  it('ends an act whose beginning is ahead of the clock, set back meanwhile (T-2478)', async () => {
    const id = await plan("now() - interval '5 minutes'");
    expect((await journal.take())?.id).toBe(id);
    await client.query(
      "UPDATE crew_action SET started_at = now() + interval '3 seconds' WHERE id = $1",
      [id],
    );
    await journal.finish(id, { status: 'skipped', reason: 'no_request' });
    expect(await row(id)).toMatchObject({ status: 'skipped', reason: 'no_request' });
  });

  describe('its turn, every ten minutes (T-2461)', () => {
    const planned = async (): Promise<{ n: number; first: Date; days: number }> =>
      (
        await client.query<{ n: number; first: Date; days: number }>(
          `SELECT count(*)::int AS n, min(planned_for) AS first, count(DISTINCT day)::int AS days
             FROM crew_action WHERE name = 'spec'`,
        )
      ).rows[0]!;
    /** A day no act of which is due yet. */
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

    it('does nothing while nobody acts', async () => {
      await client.query('UPDATE crew_member SET acting = false');
      expect(await crew.tick(new Date(`${day}T00:07:00Z`))).toEqual({
        closed: 0,
        planned: 0,
        acted: 0,
      });
    });

    it('plans a day once, and of a day under way only what is ahead', async () => {
      const morning = await crew.tick(new Date(`${day}T00:07:00Z`));
      expect(morning.planned).toBeGreaterThan(5);
      expect(await planned()).toMatchObject({ n: morning.planned, days: 1 });
      expect(await crew.tick(new Date(`${day}T09:07:00Z`))).toMatchObject({ planned: 0 });
    });

    it('starts at noon with the afternoon', async () => {
      const noon = new Date(`${day}T14:07:00Z`);
      const { planned: n } = await crew.tick(noon);
      expect(n).toBeGreaterThan(0);
      expect((await planned()).first.getTime()).toBeGreaterThan(noon.getTime());
    });

    it('does what is due one after another, and a refusal is no fault of the job', async () => {
      const ids = [await plan(), await plan()];
      // This server has none of the site's routes, so each is answered 404.
      expect(await crew.tick(new Date(`${day}T23:59:59Z`))).toMatchObject({ acted: 2 });
      for (const id of ids)
        expect(await row(id)).toMatchObject({ status: 'refused', http_status: 404 });
    });

    it('closes what a restart cut off, and what is too late', async () => {
      const cut = await plan();
      await journal.take();
      await client.query(`UPDATE crew_action SET started_at = now() - interval '1 hour'`);
      const late = await plan("now() - interval '3 hours'");
      expect(await crew.tick(new Date(`${day}T23:59:59Z`))).toMatchObject({ closed: 2, acted: 0 });
      expect(await row(cut)).toMatchObject({ status: 'failed', reason: 'cut_off' });
      expect(await row(late)).toMatchObject({ status: 'skipped', reason: 'too_late' });
    });

    it('fails for faults of its own alone, and stops at the third', async () => {
      for (let n = 0; n < 5; n += 1) await plan();
      const broken = vi.spyOn(crew, 'perform').mockRejectedValue(new Error('no such column'));
      await expect(crew.tick(new Date(`${day}T23:59:59Z`))).rejects.toThrow(
        '3 act(s) broke: post_panel: no such column',
      );
      expect(broken).toHaveBeenCalledTimes(3);
    });

    it('has a day for everybody else when one persona cannot be read', async () => {
      const id = await plan();
      vi.spyOn(journal, 'unplanned').mockImplementation(async (of) => {
        vi.mocked(journal.unplanned).mockRestore();
        return [
          { ...(await journal.unplanned(of))[0]!, name: 'bad', persona: {} },
          ...(await journal.unplanned(of)),
        ];
      });
      await expect(crew.tick(new Date(`${day}T00:07:00Z`))).rejects.toThrow(
        /^no day planned for bad: /,
      );
      // The other's day is there, and what was due was done.
      expect((await planned()).n).toBeGreaterThan(5);
      expect(await row(id)).toMatchObject({ status: 'refused' });
    });

    it('is told to end before the server closes, not after it', async () => {
      const [left, gone] = [vi.fn(), vi.fn()];
      const scheduler = new CrewSchedulerService(
        { leaving: left } as never,
        { leaving: gone } as never,
        {} as never,
      );
      await scheduler.beforeApplicationShutdown();
      expect([left.mock.calls.length, gone.mock.calls.length]).toEqual([1, 1]);
      expect(scheduler).not.toHaveProperty('onApplicationShutdown');
    });

    it('is not waited for longer than a release can wait, and is no fault then', async () => {
      const dropped = vi.fn();
      const scheduler = new CrewSchedulerService(
        { leaving: vi.fn(), dropped } as never,
        { leaving: vi.fn() } as never,
        {} as never,
      );
      const close = vi.fn(() => new Promise<void>(() => undefined));
      Object.assign(scheduler, { worker: { close }, leaves: 20 });
      await scheduler.beforeApplicationShutdown();
      expect([close.mock.calls.length, dropped.mock.calls.length]).toEqual([1, 1]);
      close.mockResolvedValueOnce();
      Object.assign(scheduler, { worker: { close }, leaves: 60_000 });
      await scheduler.beforeApplicationShutdown();
      expect(dropped).toHaveBeenCalledOnce();

      const id = await plan();
      const taken = (await journal.take())!;
      const other = Object.assign(Object.create(crew) as CrewService, {});
      other.dropped();
      await other.perform(taken, () => Promise.reject(new Error('the server is closed')));
      expect(await row(id)).toMatchObject({ status: 'failed', reason: 'cut_off' });
    });

    it('says whether anything of a stopped one is still under way', async () => {
      const id = await plan();
      await journal.take();
      expect(await crew.quiet('spec', 0)).toBe(1);
      expect(await crew.quiet(null, 0)).toBe(1);
      expect(await crew.quiet('another', 0)).toBe(0);
      const ending = crew.quiet('spec', 30);
      await client.query(
        `UPDATE crew_action SET status = 'skipped', reason = 'stopped', finished_at = now()
          WHERE id = $1`,
        [id],
      );
      expect(await ending).toBe(0);
    });

    describe('with something to say in a minute the model was asked in', () => {
      /** One that is told to wait the first time, and how often it began. */
      const waits = (): { doer: Doer; began: () => number } => {
        let began = 0;
        return {
          began: () => began,
          doer: async (moment) => {
            began += 1;
            await moment.see({ route: 'GET /crew-probe' });
            if (began === 1) throw new NotYetError();
            return act('open')(moment);
          },
        };
      };
      const waiting = async (
        doer: Doer,
        turn: (mine: CrewService) => boolean | Promise<boolean>,
        waits = 60_000,
      ) => {
        const mine = Object.assign(Object.create(crew) as CrewService, { looksUp: 1, waits });
        const asked = vi
          .spyOn(app.get(CrewWriter), 'itsTurn')
          .mockImplementation(() => Promise.resolve(turn(mine)));
        const id = await plan();
        await mine.perform((await journal.take())!, doer);
        const times = asked.mock.calls.length;
        asked.mockRestore();
        return { ...(await row(id)), times };
      };

      it('waits its turn, and then reads again what it speaks about', async () => {
        const { doer, began } = waits();
        let looked = 0;
        expect(await waiting(doer, () => (looked += 1) === 3)).toMatchObject({
          status: 'done',
          times: 3,
        });
        expect(began()).toBe(2);
        expect(seen.map((one) => one.body !== undefined && one.body !== null)).toEqual([
          false,
          false,
          true,
        ]);
        expect((await sessions()).open).toBe(0);
      });

      it('ends the wait with a stop, and with the process', async () => {
        const stopped = waits();
        const stop = async (): Promise<boolean> => {
          await client.query("UPDATE crew_member SET acting = false WHERE name = 'spec'");
          return false;
        };
        expect(await waiting(stopped.doer, stop)).toMatchObject({
          status: 'skipped',
          reason: 'stopped',
          times: 1,
        });
        await client.query("UPDATE crew_member SET acting = true WHERE name = 'spec'");
        // Even where its turn comes in the same moment.
        const leaves = waits();
        const leave = (mine: CrewService): boolean => {
          mine.leaving();
          return true;
        };
        expect(await waiting(leaves.doer, leave)).toMatchObject({
          status: 'skipped',
          reason: 'too_soon',
          times: 1,
        });
        // And with nobody's word at all, after a while.
        const forever = waits();
        expect(await waiting(forever.doer, () => false, 40)).toMatchObject({
          status: 'skipped',
          reason: 'too_soon',
        });
        expect([stopped.began(), leaves.began(), forever.began()]).toEqual([1, 1, 1]);
      });
    });

    it('takes nothing more once the process is going down', async () => {
      const id = await plan();
      const other = Object.assign(Object.create(crew) as CrewService, {});
      other.leaving();
      expect(await other.tick(new Date(`${day}T23:59:59Z`))).toMatchObject({ acted: 0 });
      expect(await row(id)).toMatchObject({ status: 'planned' });
    });
  });
});
