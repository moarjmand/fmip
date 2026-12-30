import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { type CrewMemberOfSpec, type CrewSite, crewSite } from '../../testing/crew-site';
import { IncidentSwitchesService, postingPaused } from '../incident/incident.service';
import { CrewWordsStore } from './internal/words-store';

/**
 * What the crew writes beside a match (T-2458, D-658), through the whole site:
 * with whom it speaks, when it holds its tongue, and that a shut door is shut.
 */
const DATABASE_URL = process.env['DATABASE_URL'];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the crew beside a match',
  () => {
    let site: CrewSite;
    let one: CrewMemberOfSpec;
    let other: CrewMemberOfSpec;
    beforeAll(async () => {
      site = await crewSite(DATABASE_URL!);
      [one, other] = site.crew;
    }, 240_000);
    afterAll(() => site?.close());
    beforeEach(async () => {
      site.model.answers = [];
      site.model.prompts = [];
      await site.client.query('SAVEPOINT one');
    });
    afterEach(() => site.client.query('ROLLBACK TO SAVEPOINT one'));

    const open = (fixture = site.match.live) =>
      site.client.query(
        `INSERT INTO match_panel (fixture_id, opened_by, reason) VALUES ($1, $2, 'spec')`,
        [fixture, site.people.fay.id],
      );
    const list = (person: { id: string }) =>
      site.client.query(`INSERT INTO crew_contact (member_id, reason) VALUES ($1, 'spec')`, [
        person.id,
      ]);
    /** What the spec's connection goes back to: `replica` where the database's guards have to be out of the way. */
    let role = 'DEFAULT';
    /** One transaction has one `now()`: what stands is moved back, so that the next is the newest. */
    const byHand = async <T>(work: () => Promise<T>): Promise<T> => {
      await site.client.query('SET LOCAL session_replication_role = replica');
      await site.client.query(
        `UPDATE panel_post SET created_at = created_at - interval '1 minute'`,
      );
      const done = await work();
      await site.client.query(`SET LOCAL session_replication_role = ${role}`);
      return done;
    };
    const act: CrewSite['act'] = async (...what) => {
      await byHand(() => Promise.resolve());
      return site.act(...what);
    };
    /** A person's post; the contributor's grant is another spec's matter. */
    const post = (author: { id: string }, body: string): Promise<string> =>
      byHand(async () => {
        const [id] = await site.ids(
          'INSERT INTO panel_post (fixture_id, author_id, body) VALUES ($1, $2, $3) RETURNING id',
          [site.match.live, author.id, body],
        );
        return id!;
      });

    it('writes in an open conversation, about what the table says', async () => {
      expect(await act(one, 'post_panel')).toMatchObject({
        status: 'skipped',
        reason: 'no_open_conversation',
      });
      await open();
      expect(await act(one, 'post_panel')).toMatchObject({
        status: 'skipped',
        reason: 'no_model',
      });
      site.model.answers = ['One goal so far, and the leaders have it.'];
      const row = await act(one, 'post_panel');
      expect(row).toMatchObject({
        status: 'done',
        http_status: 201,
        seen: true,
        target: { fixture: site.match.live },
        said: 'One goal so far, and the leaders have it.',
      });
      expect(site.model.prompts.at(-1)).toContain(
        'Being played, minute 60: Real Madrid 0, Manchester United 1 (Manchester United lead by 1)',
      );
      // It does not speak twice in a row.
      expect(await act(one, 'post_panel')).toMatchObject({
        status: 'skipped',
        reason: 'its_turn_is_over',
      });
    });

    it('answers a member on the list, and nobody who is not', async () => {
      const { ada } = site.people;
      await open();
      const first = await post(ada, 'Madrid look tired to me.');
      expect(await act(one, 'reply_panel')).toMatchObject({
        status: 'skipped',
        reason: 'not_on_the_list',
      });
      expect(site.model.prompts).toEqual([]);

      await list(ada);
      site.model.answers = ['The table leaves them time.'];
      expect(await act(one, 'reply_panel')).toMatchObject({
        status: 'done',
        seen: true,
        target: { fixture: site.match.live, post: first, person: ada.id },
      });
      expect(site.model.prompts.at(-1)).toContain('Madrid look tired to me.');

      // Taken off the list, the next line is not answered.
      await site.client.query('DELETE FROM crew_contact');
      await post(ada, 'Are you there?');
      expect(await act(other, 'reply_panel')).toMatchObject({ reason: 'not_on_the_list' });
    });

    it('neither answers nor hears a member it is blocked with (T-2480)', async () => {
      const { ada } = site.people;
      await open();
      await list(ada);
      await post(ada, 'Madrid look tired to me.');
      await site.client.query('INSERT INTO user_block (blocker_id, blocked_id) VALUES ($1, $2)', [
        ada.id,
        one.id,
      ]);
      expect(await act(one, 'reply_panel')).toMatchObject({ reason: 'not_on_the_list' });
      expect(site.model.prompts).toEqual([]);
      // Its own line in the open conversation is no answer to them.
      site.model.answers = ['The table leaves them time.'];
      const own = await act(one, 'post_panel');
      expect(own).toMatchObject({ status: 'done' });
      expect(own.target).not.toHaveProperty('person');
      // What they write goes to the model for the others only.
      const words = site.app.get(CrewWordsStore);
      expect((await words.heard(one.name)).contact.has(ada.id)).toBe(false);
      expect((await words.heard(other.name)).contact.has(ada.id)).toBe(true);
      expect((await words.heard(one.name)).crew.has(one.id)).toBe(true);
    });

    it('reads a long conversation to its end (T-2480)', async () => {
      const { ada } = site.people;
      await open();
      await list(ada);
      // More than one page, the last two of the crew: it is not the crew's turn.
      await byHand(() =>
        site.client.query(
          `INSERT INTO panel_post (fixture_id, author_id, body, created_at)
           SELECT $1, CASE WHEN n > 148 THEN $3::uuid ELSE $2::uuid END, 'Line ' || n,
                  now() - (200 - n) * interval '1 minute' FROM generate_series(1, 150) AS n`,
          [site.match.live, ada.id, other.id],
        ),
      );
      expect(await act(one, 'post_panel')).toMatchObject({ reason: 'its_turn_is_over' });
      const newest = await post(ada, 'Who takes this one?');
      site.model.answers = ['The table leans one way.'];
      expect(await act(one, 'reply_panel')).toMatchObject({
        status: 'done',
        seen: true,
        target: { post: newest, person: ada.id },
      });
      expect(site.model.prompts.at(-1)).toContain('Line 150');
    });

    it('is silent after two of the crew in a row, until a person writes again', async () => {
      const { ada } = site.people;
      await open();
      await list(ada);
      await post(ada, 'Goal!');
      site.model.answers = ['One.', 'دو.', 'Three.'];
      expect(await act(one, 'reply_panel')).toMatchObject({ status: 'done' });
      expect(await act(other, 'reply_panel')).toMatchObject({ status: 'done' });
      expect(await act(one, 'reply_panel')).toMatchObject({ reason: 'its_turn_is_over' });
      expect(await act(one, 'post_panel')).toMatchObject({ reason: 'its_turn_is_over' });
      await post(ada, 'And again.');
      expect(await act(one, 'reply_panel')).toMatchObject({ status: 'done' });
    });

    it('counts a post under a person’s line as an answer, and leaves another language alone', async () => {
      const { ada } = site.people;
      await open();
      await list(ada);
      await post(ada, 'این بازی را چه کسی می‌برد؟');
      expect(await act(one, 'reply_panel')).toMatchObject({ reason: 'another_language' });
      await post(ada, 'Who takes this one?');
      site.model.answers = ['The table leans one way.'];
      expect(await act(one, 'post_panel')).toMatchObject({
        status: 'done',
        target: { person: ada.id },
      });
      const { rows } = await site.client.query<{ name: string }>(
        `INSERT INTO crew_action (name, day, number, act, persona_version, seed, target, status,
                                  started_at, finished_at, planned_for, reason)
         SELECT $1, current_date, 900 + n, 'reply_panel', 1, 'spec', $2, 'failed',
                now(), now(), now(), 'no_answer' FROM generate_series(1, 11) AS n RETURNING name`,
        [one.name, JSON.stringify({ person: ada.id })],
      );
      expect(rows).toHaveLength(11);
      await post(ada, 'And now?');
      for (const what of ['post_panel', 'reply_panel'])
        expect(await act(other, what)).toMatchObject({ reason: 'enough_for_today' });
    });

    it('gets no second turn because its words were taken down', async () => {
      await open();
      site.model.answers = ['One goal so far.'];
      expect(await act(one, 'post_panel')).toMatchObject({ status: 'done' });
      await site.client.query(
        `UPDATE panel_post SET body = NULL, removed_at = now(), removed_by = $2,
                removed_kind = 'moderator' WHERE author_id = $1`,
        [one.id, site.people.bo.id],
      );
      expect(await act(one, 'post_panel')).toMatchObject({ reason: 'its_turn_is_over' });
    });

    it('leaves it while writing is paused for everybody, which is no fault', async () => {
      await open();
      site.model.answers = ['One goal so far.'];
      vi.spyOn(site.app.get(IncidentSwitchesService), 'assertOpen').mockRejectedValueOnce(
        postingPaused(),
      );
      expect(await act(one, 'post_panel')).toMatchObject({
        status: 'skipped',
        reason: 'posting_paused',
      });
    });

    it('reacts to the crew freely, and to one person at most twice a day in all', async () => {
      const { ada, bo } = site.people;
      await open();
      await post(bo, 'Not on the list.');
      expect(await act(one, 'react_panel')).toMatchObject({ reason: 'not_on_the_list' });
      await list(ada);
      for (const body of ['One', 'Two', 'Three']) await post(ada, body);
      for (const member of [one, other])
        expect(await act(member, 'react_panel')).toMatchObject({
          status: 'done',
          http_status: 204,
          seen: true,
          target: { person: ada.id },
        });
      expect(await act(one, 'react_panel', 'again')).toMatchObject({
        reason: 'enough_for_today',
      });
      site.model.answers = ['Nice evening for it.'];
      expect(await act(other, 'post_panel')).toMatchObject({ status: 'done' });
      const row = await act(one, 'react_panel', 'crew');
      expect(row).toMatchObject({ status: 'done', seen: true });
      expect(row.target).not.toHaveProperty('person');
    });

    it('finds a shut conversation shut, as it should, and calls it a fault when it is not', async () => {
      await site.client.query(
        `INSERT INTO crew_persona (name, version, persona)
       SELECT name, 2, persona || '{"mission":"odd_input"}' FROM crew_persona WHERE name = $1`,
        [one.name],
      );
      const knock = async () => {
        for (let n = 0; n < 12; n += 1) {
          const row = await act(one, 'post_panel', `door-${String(n)}`, 2);
          if (row.target['door'] === 'shut') return row;
        }
        throw new Error('it never knocked');
      };
      expect(await knock()).toMatchObject({
        status: 'refused',
        http_status: 403,
        refusal: 'forbidden',
        expected: true,
      });
      // Without its triggers, for this connection alone, the table takes the post.
      role = 'replica';
      expect(await knock()).toMatchObject({ status: 'failed', http_status: 201, reason: 'let_in' });
      role = 'DEFAULT';
    });

    it('sends one analysis a day to the editors, from the whole crew', async () => {
      const said = 'The table says a home win.\n\nIt says nothing about the day itself.';
      site.model.answers = [said, 'یک تحلیل دیگر.'];
      expect(await act(one, 'write_analysis')).toMatchObject({
        status: 'done',
        http_status: 204,
        seen: true,
        target: { fixture: site.match.tomorrow },
        said,
      });
      const { rows } = await site.client.query(
        `SELECT s.reasoning, a.author_id FROM community_analysis_submission s
         JOIN community_analysis a ON a.id = s.analysis_id WHERE a.fixture_id = $1`,
        [site.match.tomorrow],
      );
      expect(rows).toEqual([{ reasoning: said, author_id: one.id }]);
      expect(await act(other, 'write_analysis')).toMatchObject({ reason: 'enough_for_today' });
    });
  },
);
