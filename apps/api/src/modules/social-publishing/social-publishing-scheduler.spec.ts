import type {
  SocialNetwork,
  SocialNotReadyReason,
  SocialPostKind,
  SocialPostState,
} from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import type {
  PostgresSocialPostStore,
  SocialFinish,
  SocialPostRecord,
} from './internal/social-post-store';
import { type NetworkState, nextNetworkState } from './internal/social-rules';
import { SocialPublishingScheduler } from './social-publishing-scheduler.service';
import type { PublishCheck, SocialPublishingService } from './social-publishing.service';
import {
  type SocialLookup,
  type SocialLookupQuery,
  type SocialPublication,
  type SocialPublisher,
  type SocialPublisherReadiness,
  SocialRefusal,
} from './social-publisher.port';

/**
 * The job's publishing step against an in-memory store and a scripted
 * publisher: which post goes out at which slot, and what each answer makes of
 * it. The database's own refusals (one claim, the switch, the cap) are proven
 * against the real schema in `social-publishing.http.spec.ts`.
 */

// November: London is on GMT, so these are London times too.
const at = (hhmm: string, day = '2026-11-16') => new Date(`${day}T${hhmm}:00Z`);

interface Row {
  id: string;
  kind: SocialPostKind;
  network: SocialNetwork;
  state: SocialPostState;
  rank: number | null;
  /** Its match's forecast went out on this network (T-2276). */
  announced: boolean;
  kick_off: string;
  expires_at: Date;
  updated_at: Date;
  slot: number | null;
  post_day: string | null;
  claimed_at: Date | null;
  provider_ref: string | null;
  error: string | null;
  /** How `finish` was told the post went: a publishing error, or nothing sent. */
  counted: 'error' | 'not_sent' | 'stopped' | null;
  /** The clip a video kind's post carries (T-1941); absent for a card. */
  video?: string;
  /** T-2149: the post's address, and its lookups. */
  url?: string | null;
  /** T-2495: it stood unanswered for an hour, so its kind's run ended. */
  lost?: boolean;
  lookedUp?: Date[];
}

function world(clock: { now: Date }) {
  const rows = new Map<string, Row>();
  let stopped = false;
  /** T-2276: the day's limit per network, and what was noted of each network. */
  const limits = { x: 5, instagram: 5 };
  const noted: [SocialNetwork, string | null][] = [];
  const states = new Map<SocialNetwork, NetworkState>();
  const failing = new Set<string>();
  /** The clips still there, by id, as the publisher is handed them. */
  const clips = new Map<string, SocialPublication['medium']>();
  const add = (id: string, over: Partial<Row> = {}) =>
    rows.set(id, {
      id,
      kind: 'result',
      network: 'x',
      state: 'approved',
      rank: 1,
      announced: false,
      kick_off: '2026-11-16T09:00:00Z',
      expires_at: at('16:30', '2026-11-17'),
      updated_at: at('10:00'),
      slot: null,
      post_day: null,
      claimed_at: null,
      provider_ref: null,
      error: null,
      counted: null,
      ...over,
    });
  const held = (network: SocialNetwork, day: string) =>
    [...rows.values()]
      .filter(
        (r) =>
          r.network === network &&
          r.post_day === day &&
          ['publishing', 'published', 'unknown'].includes(r.state),
      )
      .map((r) => r.slot!);

  const store = {
    stopped: async () => stopped,
    exclusive: async <T>(work: () => Promise<T>) => work(),
    heldSlots: async (network: SocialNetwork, day: string) => held(network, day),
    publishable: async (network: SocialNetwork, now: Date) =>
      [...rows.values()]
        .filter(
          (r) =>
            r.network === network &&
            (r.state === 'approved' || r.state === 'refused') &&
            r.expires_at > now,
        )
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          state: r.state,
          approved_by_name: 'p',
          updated_at: r.updated_at,
          expires_at: r.expires_at,
          kick_off: r.kick_off,
          announced: r.announced,
          late: false,
          competition_rank: r.rank,
          knockout: false,
          stories: 0,
        })),
    staleClaims: async (before: Date) =>
      [...rows.values()]
        .filter((r) => r.state === 'publishing' && r.claimed_at! < before)
        .map((r) => r.id),
    lastByNetwork: async () => [],
    // T-2149: the pacing is the SQL's (social-publishing.http.spec); here every candidate is due.
    toLookUp: async () =>
      [...rows.values()]
        .filter((r) => r.state === 'unknown' || (r.state === 'published' && !r.url))
        .map((r) => ({
          id: r.id,
          state: r.state,
          network: r.network,
          body: `body of ${r.id}`,
          claimed_at: r.claimed_at ?? at('12:00'),
          provider_ref: r.provider_ref,
        })),
    lookedUp: async (id: string, now: Date) => {
      const row = rows.get(id)!;
      row.lookedUp = [...(row.lookedUp ?? []), now];
    },
    setProviderUrl: async (id: string, url: string) => {
      const row = rows.get(id)!;
      if (row.state !== 'published' || row.url) return false;
      row.url = url;
      return true;
    },
    settleFromProvider: async (
      id: string,
      to: { state: 'published' | 'refused'; providerRef: string; url?: string | null },
    ) => {
      const row = rows.get(id)!;
      if (row.state !== 'unknown') return false;
      if (to.state === 'published') {
        Object.assign(row, { state: 'published', provider_ref: to.providerRef, url: to.url });
      } else {
        Object.assign(row, { state: 'refused', slot: null, post_day: null, claimed_at: null });
      }
      return true;
    },
    // What it does to the kind's run is the SQL's (social-publishing.http.spec).
    unansweredTooLong: async (before: Date) => {
      const lost = [...rows.values()].filter(
        (r) => r.state === 'unknown' && !r.lost && (r.claimed_at ?? before) < before,
      );
      for (const r of lost) r.lost = true;
      return lost.length;
    },
  } as unknown as PostgresSocialPostStore;

  const social = {
    draftCandidates: async () => ({}),
    dailyLimit: async (network: SocialNetwork) => limits[network],
    noteNetwork: async (network: SocialNetwork, reason: SocialNotReadyReason | null, now: Date) => {
      noted.push([network, reason]);
      states.set(network, nextNetworkState(states.get(network) ?? null, reason, now).state);
    },
    networkStates: async () => states,
    advanceVideos: async () => null,
    sweepVideoFiles: async () => 0,
    clipMedium: async (post: { video_id: string | null }) =>
      post.video_id === null ? null : (clips.get(post.video_id) ?? null),
    checkAtPublishing: async (id: string): Promise<PublishCheck> => {
      const r = rows.get(id)!;
      if (failing.has(id)) {
        r.state = 'expired';
        return { go: false, why: 'expired', failed: ['freshness'] };
      }
      return {
        go: true,
        post: {
          id,
          network: r.network,
          kind: r.kind,
          body: `post ${id}`,
          video_id: r.video ?? null,
        } as SocialPostRecord,
      };
    },
    claim: async (id: string, slot: number) => {
      const r = rows.get(id)!;
      const day = clock.now.toISOString().slice(0, 10);
      if (stopped) return { ok: false, refusal: 'stopped' };
      if (r.state !== 'approved' && r.state !== 'refused')
        return { ok: false, refusal: 'not_claimable' };
      if (held(r.network, day).includes(slot)) return { ok: false, refusal: 'slot_taken' };
      Object.assign(r, { state: 'publishing', slot, post_day: day, claimed_at: clock.now });
      return { ok: true, value: { post_day: day, slot } };
    },
    finish: async (id: string, answer: SocialFinish) => {
      const r = rows.get(id)!;
      r.state = answer.state;
      r.updated_at = clock.now;
      if (answer.state === 'published') r.provider_ref = answer.providerRef;
      else {
        r.error = answer.error;
        r.counted = answer.state === 'refused' ? (answer.notSent ?? 'error') : 'error';
      }
      if (answer.state === 'refused')
        Object.assign(r, { slot: null, post_day: null, claimed_at: null });
      return { ok: true, value: answer.state };
    },
  } as unknown as SocialPublishingService;

  return {
    rows,
    limits,
    noted,
    states,
    clips,
    add,
    failing,
    stop: (on: boolean) => {
      stopped = on;
    },
    store,
    social,
  };
}

function scriptedPublisher(
  answers: (() => { providerRef: string })[] = [],
  readiness: SocialPublisherReadiness = { ready: true },
) {
  const sent: SocialPublication[] = [];
  let i = 0;
  const publisher: SocialPublisher & {
    sent: SocialPublication[];
    ready: SocialPublisherReadiness;
    lookups: SocialLookupQuery[];
    found: () => SocialLookup;
  } = {
    provider: 'scripted',
    sent,
    ready: readiness,
    readiness: async () => publisher.ready,
    keyState: async () => 'set',
    keyChanged: () => undefined,
    channelsReadAt: () => null,
    pausedUntil: () => null,
    lookups: [] as SocialLookupQuery[],
    found: (): SocialLookup => ({ found: 'none' }),
    lookup: async (query) => {
      publisher.lookups.push(query);
      return publisher.found();
    },
    publish: async (post) => {
      sent.push(post);
      const answer = answers[Math.min(i, answers.length - 1)];
      i += 1;
      return answer === undefined ? { providerRef: `ref-${sent.length}` } : answer();
    },
  };
  return publisher;
}

function setup(answers?: (() => { providerRef: string })[]) {
  const clock = { now: at('12:05') };
  const w = world(clock);
  const publisher = scriptedPublisher(answers);
  const scheduler = new SocialPublishingScheduler(w.social, w.store, publisher, {
    origin: 'https://stadiomind.test',
  });
  const publish = (network: SocialNetwork, when: Date) => {
    clock.now = when;
    return scheduler.publishDue(network, when);
  };
  return { ...w, clock, publisher, scheduler, publish };
}

describe('the social posts job', () => {
  it('sends a video kind’s post with its clip, and nothing once the clip is gone (T-1941)', async () => {
    const s = setup();
    const clip: SocialPublication['medium'] = {
      kind: 'video',
      url: 'https://stadiomind.test/social-videos/v1/video.mp4',
      posterUrl: 'https://stadiomind.test/social-videos/v1/poster.png',
      durationMs: 15_000,
      bytes: 1_068_936,
      width: 1080,
      height: 1350,
    };
    s.clips.set('v1', clip);
    // The clip's post ranks as the card it stands in for would.
    s.add('clip', { kind: 'video_full_time_result' as Row['kind'], video: 'v1' });
    s.add('card-later', { kick_off: '2026-11-16T11:00:00Z' });
    expect(await s.publish('x', at('12:05'))).toMatchObject({ kind: 'published', id: 'clip' });
    expect(s.publisher.sent).toEqual([{ network: 'x', text: 'post clip', medium: clip }]);

    // A clip discarded or deleted since: nothing is sent, the post is not published.
    s.add('gone', { kind: 'video_full_time_result' as Row['kind'], video: 'v2', rank: 0 });
    expect(await s.publish('x', at('16:30'))).toMatchObject({
      kind: 'not_sent',
      id: 'gone',
      why: 'not_sent',
    });
    expect(s.publisher.sent).toHaveLength(1);
    expect(s.rows.get('gone')!.state).toBe('refused');
  });

  it('publishes the best-ranked post at the slot due, with its card, and records the reference', async () => {
    const s = setup();
    s.add('late-kick-off', { kick_off: '2026-11-16T11:00:00Z' });
    s.add('lower-rank', { rank: 7, kick_off: '2026-11-16T08:00:00Z' });
    s.add('best');
    s.add('instagram', { network: 'instagram' });

    expect(await s.publish('x', at('12:05'))).toEqual({
      kind: 'published',
      id: 'best',
      providerRef: 'ref-1',
      slot: 2,
    });
    expect(s.publisher.sent).toEqual([
      {
        network: 'x',
        text: 'post best',
        medium: { kind: 'image', url: 'https://stadiomind.test/social-card/best/card.png' },
      },
    ]);
    expect(s.rows.get('best')).toMatchObject({
      state: 'published',
      provider_ref: 'ref-1',
      slot: 2,
    });
    // One post a slot: the next tick in the same slot publishes nothing more.
    expect(await s.publish('x', at('12:10'))).toEqual({ kind: 'no_slot' });
    // The next slot takes the next in rank.
    expect(await s.publish('x', at('16:30'))).toMatchObject({
      kind: 'published',
      id: 'late-kick-off',
      slot: 3,
    });
  });

  it('never pads: no candidate, no post; nothing in the quiet hours or before the first slot', async () => {
    const s = setup();
    expect(await s.publish('x', at('12:05'))).toEqual({ kind: 'nothing' });
    s.add('a');
    expect(await s.publish('x', at('23:10'))).toEqual({ kind: 'no_slot' });
    expect(await s.publish('x', at('07:30'))).toEqual({ kind: 'no_slot' });
    expect(s.publisher.sent).toEqual([]);
  });

  it('a refusal gives the slot back and tries the post again at the next slot, not the same one', async () => {
    const s = setup([
      () => {
        throw new SocialRefusal('buffer refused (InvalidInputError): nope');
      },
      () => ({ providerRef: 'second-try' }),
    ]);
    s.add('a');
    expect(await s.publish('x', at('12:05'))).toEqual({
      kind: 'refused',
      id: 'a',
      error: 'buffer refused (InvalidInputError): nope',
    });
    expect(s.rows.get('a')).toMatchObject({ state: 'refused', slot: null, counted: 'error' });
    // The slot is free again, but the refused post waits for a slot after its refusal.
    expect(await s.publish('x', at('12:10'))).toEqual({ kind: 'nothing' });
    expect(await s.publish('x', at('16:35'))).toMatchObject({
      kind: 'published',
      id: 'a',
      providerRef: 'second-try',
      slot: 3,
    });
  });

  it('a 429 is a refusal before sending (slot back, run kept), and its pause holds the next ticks', async () => {
    const s = setup([
      () => {
        throw SocialRefusal.beforeSend('buffer rate limit: paused for 753 s', 753_000);
      },
    ]);
    s.add('a');
    expect(await s.publish('x', at('12:05'))).toMatchObject({
      kind: 'not_sent',
      id: 'a',
      why: 'not_sent',
    });
    expect(s.rows.get('a')).toMatchObject({ state: 'refused', slot: null, counted: 'not_sent' });
    s.publisher.ready = { ready: false, reason: 'paused', until: at('12:18') };
    expect(await s.publish('x', at('16:30'))).toEqual({ kind: 'not_ready', reason: 'paused' });
    expect(s.publisher.sent).toHaveLength(1);
  });

  it('no answer is unknown: the slot kept, and the job never tries it again', async () => {
    const s = setup([
      () => {
        throw new Error('buffer did not answer: TimeoutError');
      },
    ]);
    s.add('a');
    expect(await s.publish('x', at('12:05'))).toEqual({
      kind: 'unknown',
      id: 'a',
      error: 'buffer did not answer: TimeoutError',
    });
    expect(s.rows.get('a')).toMatchObject({ state: 'unknown', slot: 2 });
    expect(await s.publish('x', at('16:30'))).toEqual({ kind: 'nothing' });
    expect(s.publisher.sent).toHaveLength(1);
  });

  it('counts a post as an error only once it stood unanswered for an hour (T-2495, D-660)', async () => {
    const s = setup([
      () => {
        throw new Error('buffer did not answer: TimeoutError');
      },
    ]);
    s.add('a');
    await s.publish('x', at('12:05'));
    s.publisher.found = () => ({ found: 'pending' });
    await s.scheduler.reconcile(at('12:10'));
    await s.scheduler.reconcile(at('13:04'));
    await s.scheduler.countUnanswered(at('13:04'));
    expect(s.rows.get('a')!.lost).toBeUndefined();
    await s.scheduler.countUnanswered(at('13:10'));
    expect(s.rows.get('a')).toMatchObject({ state: 'unknown', lost: true });
  });

  it('settles an unknown post from what Buffer lists, with no person (T-2149)', async () => {
    const s = setup([
      () => {
        throw new Error('buffer did not answer: TimeoutError');
      },
    ]);
    s.add('a');
    await s.publish('x', at('12:05'));
    expect(s.rows.get('a')!.state).toBe('unknown');

    // Still queued in Buffer: it waits.
    s.publisher.found = () => ({ found: 'pending' });
    expect(await s.scheduler.reconcile(at('12:10'))).toMatchObject({ waiting: 1, published: 0 });
    expect(s.publisher.lookups[0]).toMatchObject({ network: 'x', text: 'body of a' });
    // Looked up from two minutes before the claim.
    expect(s.publisher.lookups[0]!.createdAfter.getTime()).toBe(
      s.rows.get('a')!.claimed_at!.getTime() - 120_000,
    );

    // Sent: published with Buffer's id and the post's address.
    s.publisher.found = () => ({
      found: 'sent',
      providerRef: 'buf-9',
      url: 'https://x.com/stadiomind/status/1',
      sentAt: at('12:06'),
    });
    expect(await s.scheduler.reconcile(at('12:15'))).toMatchObject({ published: 1 });
    expect(s.rows.get('a')).toMatchObject({
      state: 'published',
      provider_ref: 'buf-9',
      url: 'https://x.com/stadiomind/status/1',
    });
    // Published and addressed: never looked up again.
    s.publisher.lookups.length = 0;
    await s.scheduler.reconcile(at('12:20'));
    expect(s.publisher.lookups).toEqual([]);
  });

  it('gives back the slot of a post Buffer holds as failed, and stops asking while Buffer cannot answer (T-2149)', async () => {
    const s = setup([
      () => {
        throw new Error('buffer did not answer: TimeoutError');
      },
    ]);
    s.add('a');
    s.add('b', {
      network: 'instagram',
      state: 'unknown',
      slot: 2,
      post_day: '2026-11-16',
      claimed_at: at('12:00'),
    });
    await s.publish('x', at('12:05'));
    s.publisher.found = () => {
      throw new Error('buffer rate limit');
    };
    expect(await s.scheduler.reconcile(at('12:10'))).toMatchObject({ failed: 1 });
    // The first failure stops the round: one lookup, not two.
    expect(s.publisher.lookups).toHaveLength(1);
    s.publisher.found = () => ({ found: 'failed', providerRef: 'buf-err' });
    expect(await s.scheduler.reconcile(at('12:15'))).toMatchObject({ refused: 2 });
    expect(s.rows.get('a')).toMatchObject({ state: 'refused', slot: null });
  });

  it('fills in the address of a post published normally, when Buffer gives it (T-2149)', async () => {
    const s = setup([() => ({ providerRef: 'buf-1' })]);
    s.add('a');
    await s.publish('x', at('12:05'));
    expect(s.rows.get('a')).toMatchObject({ state: 'published', provider_ref: 'buf-1' });
    // Another post's address is not this one's.
    s.publisher.found = () => ({
      found: 'sent',
      providerRef: 'buf-2',
      url: 'https://x.com/s/2',
      sentAt: null,
    });
    expect(await s.scheduler.reconcile(at('12:10'))).toMatchObject({ urls: 0 });
    s.publisher.found = () => ({
      found: 'sent',
      providerRef: 'buf-1',
      url: 'https://x.com/s/1',
      sentAt: null,
    });
    expect(await s.scheduler.reconcile(at('12:15'))).toMatchObject({ urls: 1 });
    expect(s.rows.get('a')!.url).toBe('https://x.com/s/1');
  });

  it('publishes nothing while stopped, with no key or with an unreadable key', async () => {
    const s = setup();
    s.add('a');
    s.stop(true);
    expect(await s.publish('x', at('12:05'))).toEqual({ kind: 'stopped' });
    s.stop(false);
    for (const reason of ['not_set', 'unreadable'] as const) {
      s.publisher.ready = { ready: false, reason };
      expect(await s.publish('x', at('12:05'))).toEqual({ kind: 'not_ready', reason });
    }
    expect(s.publisher.sent).toEqual([]);
    expect(s.rows.get('a')!.state).toBe('approved');
  });

  it('a stop committed after the claim is "stopped": nothing sent, slot back, run kept', async () => {
    const s = setup();
    s.add('a');
    const claim = s.social.claim.bind(s.social);
    s.social.claim = (async (id: string, slot: number) => {
      const claimed = await claim(id, slot);
      s.stop(true);
      return claimed;
    }) as typeof s.social.claim;
    expect(await s.publish('x', at('12:05'))).toEqual({
      kind: 'not_sent',
      id: 'a',
      why: 'stopped',
      error: 'publishing was stopped before sending',
    });
    expect(s.publisher.sent).toEqual([]);
    expect(s.rows.get('a')).toMatchObject({ state: 'refused', slot: null, counted: 'stopped' });
  });

  it("refusals before sending -- no channel, unreachable, too long -- keep the run; Buffer's own refusal does not", async () => {
    for (const [refusal, counted] of [
      [SocialRefusal.beforeSend('no connected, unlocked instagram channel on Buffer'), 'not_sent'],
      [SocialRefusal.beforeSend('buffer unreachable: ENOTFOUND'), 'not_sent'],
      [SocialRefusal.beforeSend('the text is longer than Buffer takes for x'), 'not_sent'],
      [new SocialRefusal('buffer refused (InvalidInputError): nope'), 'error'],
    ] as const) {
      const s = setup([
        () => {
          throw refusal;
        },
      ]);
      s.add('a');
      await s.publish('x', at('12:05'));
      expect(s.rows.get('a')).toMatchObject({ state: 'refused', slot: null, counted });
    }
  });

  it('checks the network channel before claiming: none, and nothing is claimed', async () => {
    const s = setup();
    s.add('a');
    s.publisher.ready = { ready: false, reason: 'channel', fault: 'none', detail: 'no x channel' };
    expect(await s.publish('x', at('12:05'))).toEqual({ kind: 'not_ready', reason: 'channel' });
    expect(s.rows.get('a')).toMatchObject({ state: 'approved', slot: null });
    expect(s.publisher.sent).toEqual([]);
    // Kept for the console, with what is wrong; and again when the network is back (T-2276).
    expect(s.noted).toEqual([['x', 'channel_none']]);
    s.publisher.ready = { ready: true };
    expect(await s.publish('x', at('12:10'))).toMatchObject({ kind: 'published' });
    expect(s.noted.at(-1)).toEqual(['x', null]);
  });

  it('publishes all the same when the state of a network cannot be recorded (T-2276)', async () => {
    const s = setup();
    s.add('a');
    s.social.noteNetwork = async () => {
      throw new Error('no such table');
    };
    expect(await s.publish('x', at('12:05'))).toMatchObject({ kind: 'published', id: 'a' });
  });

  describe('a network at fault, asked about again with no post approved (T-2395)', () => {
    function faulty() {
      const s = setup();
      const asked: string[] = [];
      s.publisher.readiness = async (_now, network) => {
        // Without a network it is the key and the pause alone, and both are fine.
        if (network === undefined) return { ready: true };
        if (network === 'x') asked.push(s.clock.now.toISOString().slice(11, 16));
        return s.publisher.ready;
      };
      const tick = (when: Date) => {
        s.clock.now = when;
        return s.scheduler.tick(when);
      };
      s.states.set('x', { reason: 'channel_none', since: at('00:00'), checked_at: at('00:00') });
      s.publisher.ready = { ready: false, reason: 'channel', fault: 'none', detail: 'no channel' };
      const day = async () => {
        for (let minutes = 0; minutes < 24 * 60; minutes += 5)
          await tick(new Date(at('00:00').getTime() + minutes * 60_000));
      };
      return { ...s, asked, tick, day };
    }

    it('asks every two hours, and says it is ready once it is, though sending is stopped', async () => {
      const s = faulty();
      await s.tick(at('01:55'));
      expect(s.asked).toEqual([]);
      await s.tick(at('02:00'));
      expect(s.asked).toEqual(['02:00']);
      expect(s.noted).toEqual([['x', 'channel_none']]);
      s.publisher.ready = { ready: true };
      s.stop(true);
      await s.tick(at('04:00'));
      expect(s.noted.at(-1)).toEqual(['x', null]);
      // Nothing known against it any more: not asked about without a post.
      await s.tick(at('06:00'));
      expect(s.asked).toEqual(['02:00', '04:00']);
      expect(s.publisher.sent).toEqual([]);
    });

    it('costs at most twelve looks a day, a publisher that does not answer included', async () => {
      const standing = faulty();
      await standing.day();
      expect(standing.asked).toHaveLength(11);
      const silent = faulty();
      silent.publisher.ready = { ready: false, reason: 'channel', fault: 'unread', detail: '500' };
      await silent.day();
      expect(silent.asked).toHaveLength(11);
      // No answer says nothing of the channel: the record's last look stays what it was.
      expect(silent.states.get('x')!.checked_at).toEqual(at('00:00'));
    });

    it('still owes the look when the pause of a rate limit ends', async () => {
      const s = faulty();
      s.publisher.ready = { ready: false, reason: 'paused', until: at('02:20') };
      await s.tick(at('02:00'));
      s.publisher.ready = { ready: true };
      await s.tick(at('02:20'));
      expect(s.states.get('x')!.reason).toBeNull();
    });

    it('records the time the channels were read, not the time the kept list was looked at', async () => {
      const s = faulty();
      s.publisher.channelsReadAt = () => at('01:30');
      await s.tick(at('02:00'));
      expect(s.states.get('x')!.checked_at).toEqual(at('01:30'));
      await s.tick(at('03:30'));
      expect(s.asked).toEqual(['02:00', '03:30']);
    });
  });

  it("stops at the day's limit, except for the verdict of a published forecast (T-2276)", async () => {
    const s = setup();
    s.limits.x = 2;
    for (const id of ['a', 'b', 'c']) s.add(id);
    expect(await s.publish('x', at('08:30'))).toMatchObject({ kind: 'published', id: 'a' });
    expect(await s.publish('x', at('12:00'))).toMatchObject({ kind: 'published', id: 'b' });
    expect(await s.publish('x', at('16:30'))).toEqual({ kind: 'nothing' });
    // The post past the limit stays approved, to go tomorrow or expire: nothing is deleted.
    expect(s.rows.get('c')!.state).toBe('approved');
    s.add('verdict', { kind: 'model_verdict', announced: true, rank: 9 });
    expect(await s.publish('x', at('16:35'))).toMatchObject({ id: 'verdict', slot: 3 });
    expect(await s.publish('x', at('19:00'))).toEqual({ kind: 'nothing' });
    // Raised in the day: the next slot takes the one that waited.
    s.limits.x = 5;
    expect(await s.publish('x', at('19:05'))).toMatchObject({ id: 'c', slot: 4 });
  });

  it('sends the verdict of a published forecast before a new forecast of a better match (T-2276)', async () => {
    const s = setup();
    s.add('new-forecast', { kind: 'forecast_pre_match', rank: 1 });
    s.add('verdict', { kind: 'model_verdict', announced: true, rank: 9 });
    expect(await s.publish('x', at('12:05'))).toMatchObject({ id: 'verdict' });
    expect(await s.publish('x', at('16:30'))).toMatchObject({ id: 'new-forecast' });
  });

  it('skips a post whose gate fails at publishing and takes the next', async () => {
    const s = setup();
    s.add('stale');
    s.add('next', { kick_off: '2026-11-16T10:00:00Z' });
    s.failing.add('stale');
    expect(await s.publish('x', at('12:05'))).toMatchObject({ kind: 'published', id: 'next' });
    expect(s.rows.get('stale')!.state).toBe('expired');
    expect(s.publisher.sent.map((p) => p.text)).toEqual(['post next']);
  });

  it('loses the slot to another scheduler without calling the network', async () => {
    const s = setup();
    s.add('a');
    s.add('other', { state: 'published', slot: 2, post_day: '2026-11-16' });
    // The other scheduler's claim landed after this one read the held slots.
    const heldSlots = s.store.heldSlots.bind(s.store);
    s.store.heldSlots = async () => [];
    expect(await s.publish('x', at('12:05'))).toEqual({ kind: 'lost_slot' });
    s.store.heldSlots = heldSlots;
    expect(s.publisher.sent).toEqual([]);
  });

  it('makes a claim left without an answer unknown after ten minutes', async () => {
    const s = setup();
    s.add('lost', {
      state: 'publishing',
      slot: 1,
      post_day: '2026-11-16',
      claimed_at: at('08:30'),
    });
    s.add('fresh', {
      state: 'publishing',
      slot: 2,
      post_day: '2026-11-16',
      claimed_at: at('12:04'),
    });
    s.clock.now = at('12:05');
    expect(await s.scheduler.settleStale(at('12:05'))).toBe(1);
    expect(s.rows.get('lost')).toMatchObject({ state: 'unknown', slot: 1 });
    expect(s.rows.get('fresh')!.state).toBe('publishing');
  });

  it('runs a tick through each network and says what it did', async () => {
    const s = setup();
    s.add('a');
    s.add('b', { network: 'instagram' });
    s.clock.now = at('12:05');
    const tick = await s.scheduler.tick(at('12:05'));
    expect(tick?.published).toMatchObject({
      x: { kind: 'published', id: 'a' },
      instagram: { kind: 'published', id: 'b' },
    });
  });

  it('counts the unanswered though settling fails (T-2495)', async () => {
    const s = setup();
    s.add('a', { state: 'unknown', slot: 1, claimed_at: at('11:00') });
    s.scheduler.reconcile = async () => {
      throw new Error('another post has this reference');
    };
    s.clock.now = at('12:05');
    await expect(s.scheduler.tick(at('12:05'))).rejects.toThrow('another post has this reference');
    expect(s.rows.get('a')!.lost).toBe(true);
  });
});
