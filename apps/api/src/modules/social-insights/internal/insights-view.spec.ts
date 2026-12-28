import type { SocialInsightsView } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import type { PostOutcomes, PublishedPost } from '../../social-publishing/social-ledger.service';
import {
  type Figures,
  type InsightsInput,
  type PostReadings,
  insightsView,
  postAddress,
} from './insights-view';

const DAY_MS = 86_400_000;
const NOW = new Date('2051-06-20T12:00:00Z');
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

const READING: SocialInsightsView['reading'] = {
  on: true,
  changed_at: daysAgo(30).toISOString(),
  changed_by: 'a person',
  reason: 'to see',
  last_run: { at: daysAgo(0.1).toISOString(), refusal: null },
  last_good_at: daysAgo(0.1).toISOString(),
  refused_since: null,
  newest_as_of: daysAgo(0.5).toISOString(),
};
const OUTCOMES: PostOutcomes = {
  outcomes: [
    { network: 'x', approved: 0, published: 0, open: 0, withdrawn: 0, lost: {} },
    { network: 'instagram', approved: 0, published: 0, open: 0, withdrawn: 0, lost: {} },
  ],
  losses: [],
  wait: null,
  weeks: [],
  approvals_from: null,
  stopped_since: null,
  waiting: [],
  networks: (['x', 'instagram'] as const).map((network) => ({
    network,
    ready: true,
    reason: null,
    since: daysAgo(3).toISOString(),
    checked_at: daysAgo(0.1).toISOString(),
  })),
};

let n = 0;
const post = (sentDaysAgo: number, more: Partial<PublishedPost> = {}): PublishedPost => ({
  id: `post ${(n += 1)}`,
  network: 'instagram',
  subject: 'result',
  medium: 'card',
  match: {
    id: `match ${n}`,
    home: 'Home',
    away: 'Away',
    competition: `Competition ${n % 6}`,
    kick_off: daysAgo(sentDaysAgo + 0.2).toISOString(),
  },
  week: null,
  body: 'Full time',
  url: 'https://www.instagram.com/p/abc/',
  sent_at: daysAgo(sentDaysAgo),
  video_id: null,
  duration_ms: null,
  competition_id: `competition ${n % 6}`,
  competition_rank: 3,
  ...more,
});

/** Readings of a post at some ages, the last the latest, as the store gives them. */
const read = (of: PublishedPost, at: Record<number, Figures>): PostReadings => {
  const rows = Object.entries(at)
    .map(([age, figures]) => ({
      age: Math.floor(Number(age)),
      as_of: new Date(of.sent_at.getTime() + Number(age) * DAY_MS),
      figures,
    }))
    .sort((a, b) => a.as_of.getTime() - b.as_of.getTime());
  const highest: Figures = {};
  for (const { figures } of rows) {
    for (const [k, v] of Object.entries(figures) as [keyof Figures, number][]) {
      highest[k] = Math.max(highest[k] ?? 0, v);
    }
  }
  return { latest: rows.at(-1)!, at_age: new Map(rows.map((r) => [r.age, r])), highest };
};

const view = (
  posts: [PublishedPost, Record<number, Figures> | null][],
  more: Partial<InsightsInput> = {},
) =>
  insightsView({
    now: NOW,
    since: daysAgo(90),
    reading: READING,
    posts: posts.map(([p]) => p),
    readings: new Map(posts.flatMap(([p, at]) => (at === null ? [] : [[p.id, read(p, at)]]))),
    checks: new Map(),
    outcomes: OUTCOMES,
    marks: new Map(),
    experiments: [],
    followers: [],
    ...more,
  });

describe('one post (T-2332, D-601)', () => {
  it('says when its counts were taken, and which day the one it is compared by is of', () => {
    const p = post(12);
    const [shown] = view([
      [p, { 1.4: { reach: 40 }, 3.2: { reach: 80 }, 7.1: { reach: 95 }, 11: { reach: 99 } }],
    ]).posts;
    expect(shown).toMatchObject({
      published_at: p.sent_at.toISOString(),
      reading: {
        state: 'counted',
        as_of: daysAgo(1).toISOString(),
        counting: 'going',
        figures: { reach: { value: 99 } },
      },
      at_week: { state: 'known', value: 95 },
      trail: [
        { day: 1, value: 40 },
        { day: 3, value: 80 },
        { day: 7, value: 95 },
      ],
    });
    // Neither our rank nor anything publishing keeps for itself leaves with it.
    for (const own of ['competition_rank', 'competition_id', 'sent_at']) {
      expect(Object.keys(shown!)).not.toContain(own);
    }
  });

  it('on its way there a 0 is not told apart from a count that was left out either', () => {
    const p = post(12, { network: 'x' });
    const [shown] = view([[p, { 1: { impressions: 0 }, 3: { impressions: 4 } }]]).posts;
    expect(shown!.trail).toEqual([
      expect.objectContaining({ day: 1, value: 0, unsure: true }),
      { day: 3, value: 4, as_of: daysAgo(9).toISOString() },
    ]);
  });

  it('is compared by its seventh day, its eighth when that was missed, and by no other', () => {
    const at = (sent: number, readings: Record<number, Figures> | null) =>
      view([[post(sent), readings]]).posts[0]!.at_week;
    expect(at(20, { 8.5: { reach: 60 }, 19: { reach: 90 } })).toMatchObject({ value: 60 });
    expect(at(5, { 4: { reach: 60 } })).toEqual({
      state: 'counting',
      from: daysAgo(-2).toISOString(),
    });
    // Its week is over, and today's reading may still come.
    expect(at(8, { 6.5: { reach: 60 } })).toMatchObject({ state: 'counting' });
    expect(at(20, { 9: { reach: 60 } })).toEqual({ state: 'late' });
    expect(at(20, { 2: { reach: 60 } })).toEqual({ state: 'not_counted' });
    expect(at(20, null)).toEqual({ state: 'not_counted' });
    expect(at(20, { 7: { likes: 6 } })).toEqual({ state: 'not_supplied' });
    expect(at(20, { 7: { reach: 0 } })).toEqual({ state: 'unsure' });
  });

  it('says why there are no counts', () => {
    const state = (
      sent: number,
      found?: 'none_yet' | 'undated' | 'not_listed',
      checked_at = daysAgo(0),
    ) => {
      const p = post(sent);
      return view([[p, null]], {
        checks: new Map(found === undefined ? [] : [[p.id, { found, checked_at }]]),
      }).posts[0]!.reading;
    };
    expect(state(1)).toEqual({ state: 'not_read', as_of: null, counting: 'going', figures: {} });
    expect(state(1, 'none_yet').state).toBe('none_yet');
    // After two days there should be some: not "not yet" any more.
    expect(state(2, 'none_yet').state).toBe('none_given');
    // Asked about once, hours after it went out: that it is old by now is no answer.
    expect(state(6, 'none_yet', daysAgo(5.6)).state).toBe('none_yet');
    expect(state(2, 'undated').state).toBe('undated');
    // Asked about to the end of its days, and never counted: nothing more will come.
    expect(state(40, 'not_listed')).toMatchObject({ state: 'not_listed', counting: 'ended' });
    expect(state(40, 'none_yet', daysAgo(20))).toMatchObject({
      state: 'none_given',
      counting: 'cut_short',
    });
  });

  it('a network stops counting: X after twenty days, Instagram after thirty', () => {
    const counting = (network: 'x' | 'instagram', sent: number, readTo: number) =>
      view([[post(sent, { network }), { [readTo]: { likes: 1 } }]]).posts[0]!.reading.counting;
    expect([counting('x', 19, 18), counting('x', 20, 19)]).toEqual(['going', 'ended']);
    expect([counting('instagram', 29, 28), counting('instagram', 30, 28)]).toEqual([
      'going',
      'ended',
    ]);
    // Reading was off when its days ended: the last counts we hold are not its last.
    expect(counting('instagram', 40, 10)).toBe('cut_short');
  });

  describe('a 0', () => {
    const zero = (own: Record<number, Figures>, other: [PublishedPost, Figures] | null) =>
      view([
        [post(10), own],
        ...(other === null
          ? []
          : [[other[0], { 1: other[1] }] as [PublishedPost, Record<number, Figures>]]),
      ]).posts[0]!.reading.figures;

    it('is none when the network gave that count for another post like it', () => {
      expect(zero({ 9: { reach: 50, saves: 0 } }, [post(5), { reach: 9, saves: 2 }])).toEqual({
        reach: { value: 50 },
        saves: { value: 0 },
      });
    });

    it('is otherwise "none, or not reported"', () => {
      const unsure = { value: 0, unsure: true };
      const own = { 9: { reach: 50, saves: 0 } };
      expect(zero(own, null).saves).toEqual(unsure);
      // Another network's, a clip's beside a card, or one read long ago shows nothing of it.
      expect(zero(own, [post(5, { network: 'x' }), { saves: 2 }]).saves).toEqual(unsure);
      expect(zero(own, [post(5, { medium: 'clip' }), { saves: 2 }]).saves).toEqual(unsure);
      expect(zero(own, [post(40), { saves: 2 }]).saves).toEqual(unsure);
      // It was higher before: a count does not come down to nothing.
      expect(
        zero({ 3: { reach: 40, saves: 1 }, 9: { reach: 50, saves: 0 } }, [post(5), { saves: 2 }])
          .saves,
      ).toEqual(unsure);
      // Nobody is known to have seen it.
      expect(zero({ 9: { reach: 0, saves: 0 } }, [post(5), { saves: 2, reach: 4 }])).toEqual({
        reach: unsure,
        saves: unsure,
      });
    });
  });

  it('links to the network it is on, and to nowhere else', () => {
    expect(postAddress('instagram', 'https://www.instagram.com/p/abc/')).toBe(
      'https://www.instagram.com/p/abc/',
    );
    expect(postAddress('x', 'https://x.com/stadiomind/status/1')).not.toBeNull();
    for (const bad of [
      null,
      'not an address',
      'http://www.instagram.com/p/abc/',
      'https://instagram.com.example.test/p/abc/',
      'https://user:pass@www.instagram.com/p/abc/',
      'https://www.instagram.com:8443/p/abc/',
      'javascript:alert(1)',
      'https://x.com/stadiomind/status/1',
    ]) {
      expect(postAddress('instagram', bad)).toBeNull();
    }
  });
});

describe('the posts together (T-2332, D-601)', () => {
  /** Clips and cards of the same weeks and kinds, sent at the same hour. */
  const many = (count: number, clip: number, card: number) =>
    Array.from({ length: count }, (_, i) => [
      [post(10 + i, { medium: 'clip' }), { 7: { reach: clip + i } }],
      [post(10 + i), { 7: { reach: card + i } }],
    ]).flat() as [PublishedPost, Record<number, Figures>][];

  it('compares within a network, and suggests only from twelve a side', () => {
    const v = view(many(12, 200, 50));
    expect(v.networks.find((x) => x.network === 'instagram')).toMatchObject({
      headline: 'reach',
      posts: 24,
      at_week: { posts: 24, lowest: 50, highest: 211 },
    });
    expect(v.networks.find((x) => x.network === 'x')).toMatchObject({
      headline: 'impressions',
      posts: 0,
      at_week: { posts: 0, median: null },
    });
    expect(v.comparisons.find((c) => c.by === 'medium')).toMatchObject({
      network: 'instagram',
      verdict: 'higher',
      strong: true,
      groups: [{ key: 'clip' }, { key: 'card' }],
    });
    expect(v.suggestions).toContainEqual(
      expect.objectContaining({ kind: 'more_of', by: 'medium', group: 'clip', posts: [12, 12] }),
    );
    expect(view(many(9, 200, 50)).suggestions.map((s) => s.kind)).not.toContain('more_of');
  });

  it('knows a competition by its id, whatever name each post carries', () => {
    const one = many(12, 200, 50).map(([p, at], i): [PublishedPost, Record<number, Figures>] => [
      {
        ...p,
        competition_id: p.medium === 'clip' ? 'one competition' : p.competition_id,
        match: { ...p.match!, competition: i < 12 ? 'Old name' : 'New name' },
      },
      at,
    ]);
    const v = view(one);
    expect(v.comparisons.find((c) => c.by === 'medium')).toMatchObject({
      verdict: 'higher',
      tangled: ['competition'],
      strong: false,
    });
    expect(v.suggestions.map((s) => s.kind)).not.toContain('more_of');
  });

  it('groups by what a post says, the hour and day in London, and the match', () => {
    const sent = (iso: string, more: Partial<PublishedPost> = {}) =>
      [post(0, { sent_at: new Date(iso), ...more }), { 7: { reach: 5 } }] as [
        PublishedPost,
        Record<number, Figures>,
      ];
    const v = view([
      // 10:59 and 11:00 UTC are 11:59 and 12:00 in London in June; the 10th is a Saturday.
      sent('2051-06-10T10:59:00Z', { subject: 'forecast_pre_match', competition_rank: 5 }),
      sent('2051-06-07T11:00:00Z', { subject: 'model_verdict', competition_rank: 6 }),
      sent('2051-06-07T16:00:00Z', {
        subject: 'weekly_model_check',
        medium: 'clip',
        match: null,
        week: '2051-W22',
        competition_rank: null,
      }),
    ]);
    const keys = (by: string) =>
      v.comparisons
        .find((c) => c.by === by)
        ?.groups.map((g) => g.key)
        .sort();
    expect(keys('moment')).toEqual(['after', 'before']);
    expect(keys('match')).toEqual(['other', 'top']);
    expect(keys('day')).toEqual(['weekday', 'weekend']);
    expect(keys('time')).toEqual(['afternoon', 'morning']);
  });

  it('says what stands in the way of an answer when two things differ at once', () => {
    const mixed = Array.from({ length: 9 }, (_, i) => [
      [post(10 + i, { medium: 'clip', subject: 'forecast_pre_match' }), { 7: { reach: 200 + i } }],
      [post(10 + i, { subject: 'model_verdict' }), { 7: { reach: 50 + i } }],
    ]).flat() as [PublishedPost, Record<number, Figures>][];
    expect(view(mixed).suggestions).toContainEqual({
      kind: 'untangle',
      network: 'instagram',
      by: 'medium',
      group: 'clip',
      over: 'card',
      with: ['moment'],
    });
  });
});

describe('what to try next (T-2332, D-601)', () => {
  const kinds = (v: SocialInsightsView) => v.suggestions.map((s) => s.kind);
  const without = (count: number, sent = 5) => {
    const posts = Array.from({ length: count }, () => post(sent));
    return view(
      posts.map((p) => [p, null]),
      {
        checks: new Map(
          posts.map((p) => [p.id, { found: 'none_yet' as const, checked_at: daysAgo(0) }]),
        ),
      },
    );
  };

  it('to turn reading on, while it is off, and nothing about counts', () => {
    const off = { ...READING, on: false, last_run: null, last_good_at: null, newest_as_of: null };
    expect(kinds(view([[post(5), null]], { reading: off }))).toEqual(['turn_on']);
  });

  it('why the counts do not come, since when', () => {
    const refused = {
      ...READING,
      last_run: { at: daysAgo(0.1).toISOString(), refusal: 'no_permission' as const },
      refused_since: daysAgo(2).toISOString(),
    };
    expect(view([], { reading: refused }).suggestions).toEqual([
      { kind: 'reading_refused', refusal: 'no_permission', since: daysAgo(2).toISOString() },
    ]);
    // Good readings, and not one count after two days: the key may not be allowed to.
    expect(without(3).suggestions).toEqual([{ kind: 'no_counts', posts: 3 }]);
    expect(kinds(without(2))).toEqual([]);
    expect(kinds(without(3, 1))).toEqual([]);
  });

  it('what keeps the approved posts from going out, with the numbers', () => {
    const v = view([], {
      outcomes: {
        ...OUTCOMES,
        outcomes: [
          { network: 'x', approved: 10, published: 2, open: 1, withdrawn: 0, lost: { crowded: 1 } },
          {
            network: 'instagram',
            approved: 20,
            published: 8,
            open: 2,
            withdrawn: 0,
            lost: { too_late: 6, crowded: 3, day_full: 1 },
          },
        ],
        wait: { minutes: 700, posts: 30 },
        waiting: [
          { network: 'x', posts: 4, room: 4, first_ends_at: daysAgo(-1).toISOString() },
          { network: 'instagram', posts: 6, room: 2, first_ends_at: daysAgo(-1).toISOString() },
        ],
        networks: [
          {
            network: 'x',
            ready: false,
            reason: 'channel_none',
            since: daysAgo(3).toISOString(),
            checked_at: daysAgo(0).toISOString(),
          },
          // The service did not answer about it: that is no fault of the network's.
          {
            network: 'instagram',
            ready: null,
            reason: 'paused',
            since: daysAgo(0).toISOString(),
            checked_at: daysAgo(0).toISOString(),
          },
        ],
      },
    });
    expect(v.suggestions).toEqual([
      {
        kind: 'connect',
        network: 'x',
        reason: 'channel_none',
        since: daysAgo(3).toISOString(),
        waiting: 4,
      },
      { kind: 'too_many', network: 'instagram', waiting: 6, room: 2 },
      { kind: 'approve_sooner', lost: 6, approved: 30, wait_minutes: 700 },
      { kind: 'choose_fewer', network: 'instagram', lost: 4, approved: 20 },
    ]);
  });

  it('how far the first answer is', () => {
    const some = Array.from({ length: 6 }, (_, i) => [
      post(10 + i, { medium: i < 2 ? 'clip' : 'card' }),
      { 7: { reach: 10 + i } },
    ]) as [PublishedPost, Record<number, Figures>][];
    const [last] = view(some).suggestions.slice(-1);
    expect(last).toMatchObject({ kind: 'keep_collecting', network: 'instagram', need: 8 });
  });
});

describe('experiments beside the posts (T-2333, D-602)', () => {
  const experiment = (from: number, until: number, more = {}): InsightsInput['experiments'][0] => ({
    id: 'an experiment',
    network: 'instagram',
    title: 'Clips before the match',
    change: 'Clips.',
    expected: 'More reach.',
    from: daysAgo(from).toISOString().slice(0, 10),
    until: daysAgo(until).toISOString().slice(0, 10),
    by: 'a person',
    created_at: daysAgo(from + 1),
    ended_at: null,
    ended_by: null,
    conclusion: null,
    ...more,
  });
  /** One post a day, `reach` at seven days. */
  const run = (from: number, days: number, reach: number) =>
    Array.from(
      { length: days },
      (_, i) =>
        [post(from - i), { 7: { reach: reach + i } }] as [PublishedPost, Record<number, Figures>],
    );

  it('are read against older posts than the page shows', () => {
    const posts = [...run(80, 20, 200), ...run(100, 20, 100)];
    const { posts: shown, experiments } = view(posts, { experiments: [experiment(80, 61)] });
    expect(experiments[0]).toMatchObject({
      created_at: daysAgo(81).toISOString(),
      ended_at: null,
      result: { state: 'up', before: { posts: 20 }, during: { posts: 20 } },
    });
    expect(shown.every((p) => p.published_at >= daysAgo(90).toISOString())).toBe(true);
    expect(shown.length).toBeLessThan(posts.length);
  });

  it('that can be read ask for their conclusion, and no other change is offered meanwhile', () => {
    const cards = run(45, 14, 100).map(([p, r]): [PublishedPost, Record<number, Figures>] => [
      { ...p, medium: 'card' },
      r,
    ]);
    const clips = run(44.9, 14, 300).map(([p, r]): [PublishedPost, Record<number, Figures>] => [
      { ...p, medium: 'clip' },
      r,
    ]);
    const kinds = (experiments: InsightsInput['experiments']) =>
      view([...cards, ...clips], { experiments }).suggestions.map((s) => s.kind);
    expect(kinds([])).toContain('more_of');
    expect(kinds([experiment(3, -10)])).not.toContain('more_of');
    expect(kinds([experiment(3, -10)])).not.toContain('conclude');
    expect(kinds([experiment(40, 30)])).toContain('conclude');
    // One of another network leaves this one's suggestions alone.
    expect(kinds([experiment(3, -10, { network: 'x' })])).toContain('more_of');
    const done = { ended_at: daysAgo(20), ended_by: 'a person', conclusion: 'It did.' };
    expect(kinds([experiment(40, 30, done)])).not.toContain('conclude');
  });

  it('does not ask for fewer posts beside an open experiment: that is a change too (D-602)', () => {
    const lost = { approved: 20, published: 8, open: 2, withdrawn: 0, lost: { crowded: 4 } };
    const outcomes = {
      ...OUTCOMES,
      outcomes: [
        { network: 'x' as const, ...lost },
        { network: 'instagram' as const, ...lost },
      ],
    };
    const asked = (experiments: InsightsInput['experiments']) =>
      view([], { outcomes, experiments }).suggestions.flatMap((s) =>
        s.kind === 'choose_fewer' ? [s.network] : [],
      );
    expect(asked([])).toEqual(['x', 'instagram']);
    expect(asked([experiment(3, -10)])).toEqual(['x']);
  });

  it("a post carries what the console's people said of it", () => {
    const p = post(3);
    const mark = {
      by: 'a person',
      mine: true,
      verdict: 'weak' as const,
      about: 'caption' as const,
      note: null,
      marked_at: daysAgo(1).toISOString(),
    };
    const shown = view([[p, null]], { marks: new Map([[p.id, [mark]]]) }).posts;
    expect(shown[0]!.marks).toEqual([mark]);
    expect(view([[p, null]]).posts[0]!.marks).toEqual([]);
  });
});
