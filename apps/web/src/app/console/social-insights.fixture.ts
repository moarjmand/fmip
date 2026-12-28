import type {
  SocialExperiment,
  SocialInsightComparison,
  SocialInsightPost,
  SocialInsightsView,
  SocialSuggestion,
} from '@fmip/contracts';

/**
 * The answer of `GET /console/social/insights` for the specs and the console's
 * two-language scan (T-2334): made-up posts and counts, one of every state the
 * page words. None of the figures is a real post's.
 */

const NOW = '2026-12-27T09:00:00Z';
const DAY_MS = 86_400_000;
const daysAgo = (days: number): string => new Date(Date.parse(NOW) - days * DAY_MS).toISOString();

const MATCHES: [string, string, string][] = [
  ['Newcastle United', 'Arsenal', 'Premier League'],
  ['Inter', 'Juventus', 'Serie A'],
  ['Real Madrid', 'Sevilla', 'La Liga'],
  ['Norway', 'Wales', 'UEFA Nations League A'],
];

/** The `n`th made-up post, sent `sent` days ago. */
export function insightPost(
  n: number,
  sent: number,
  more: Partial<SocialInsightPost> = {},
): SocialInsightPost {
  const [home, away, competition] = MATCHES[n % MATCHES.length]!;
  const reach = 40 + ((n * 37) % 90);
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    network: 'instagram',
    subject: 'model_verdict',
    medium: 'card',
    match: { id: `match-${n}`, home, away, competition, kick_off: daysAgo(sent + 0.2) },
    week: null,
    body: `${home} v ${away}\nThe model had this one right.`,
    url: `https://www.instagram.com/p/post${n}/`,
    published_at: daysAgo(sent),
    video_id: null,
    duration_ms: null,
    reading: {
      state: 'counted',
      as_of: daysAgo(0.3),
      counting: sent >= 30 ? 'ended' : 'going',
      figures: {
        reach: { value: reach },
        likes: { value: n % 7 },
        comments: { value: 0, unsure: true },
      },
    },
    at_week:
      sent >= 7
        ? { state: 'known', value: reach, as_of: daysAgo(sent - 7) }
        : { state: 'counting', from: daysAgo(sent - 7) },
    trail: [
      { day: 1, value: Math.round(reach / 2), as_of: daysAgo(sent - 1) },
      ...(sent >= 7 ? [{ day: 7, value: reach, as_of: daysAgo(sent - 7) }] : []),
    ],
    marks: [],
    ...more,
  };
}

const clip = (n: number, sent: number, reach: number): SocialInsightPost => ({
  ...insightPost(n, sent, {
    medium: 'clip',
    subject: 'forecast_pre_match',
    video_id: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
    duration_ms: 12_000,
  }),
  reading: {
    state: 'counted',
    as_of: daysAgo(0.3),
    counting: 'going',
    figures: {
      reach: { value: reach },
      views: { value: reach + 30 },
      likes: { value: 4 },
      watch_avg_ms: { value: 5_400 },
      watch_total_ms: { value: 960_000 },
    },
  },
  at_week: { state: 'known', value: reach, as_of: daysAgo(sent - 7) },
});

/** On X, whose posts carry a state each. */
const onX = (
  n: number,
  sent: number,
  reading: SocialInsightPost['reading'],
  at_week: SocialInsightPost['at_week'],
): SocialInsightPost =>
  insightPost(n, sent, {
    network: 'x',
    subject: 'result',
    url: n % 2 === 0 ? null : `https://x.com/stadiomind/status/${n}`,
    reading,
    at_week,
    trail: [],
  });
const empty = (state: Exclude<SocialInsightPost['reading']['state'], 'counted'>) =>
  ({ state, as_of: null, counting: 'going', figures: {} }) as const;

const MARKS: SocialInsightPost['marks'] = [
  {
    by: 'مصطفی',
    mine: true,
    verdict: 'good',
    about: 'angle',
    note: 'می‌گوید مدل درست گفته بود.',
    marked_at: daysAgo(0.5),
  },
  {
    by: 'محمد',
    mine: false,
    verdict: 'weak',
    about: 'readability',
    note: null,
    marked_at: daysAgo(0.4),
  },
];

export const POSTS: SocialInsightPost[] = [
  insightPost(1, 1, { marks: MARKS }),
  insightPost(2, 3),
  onX(3, 3, empty('none_yet'), { state: 'counting', from: daysAgo(-4) }),
  onX(4, 5, empty('none_given'), { state: 'counting', from: daysAgo(-2) }),
  ...Array.from({ length: 12 }, (_, i) => clip(10 + i, 8 + i, 150 + i * 9)),
  ...Array.from({ length: 12 }, (_, i) => insightPost(30 + i, 8.5 + i)),
  onX(50, 12, empty('not_listed'), { state: 'not_counted' }),
  onX(51, 13, empty('undated'), { state: 'not_counted' }),
  onX(52, 14, empty('not_read'), { state: 'not_counted' }),
  onX(
    53,
    15,
    {
      state: 'counted',
      as_of: daysAgo(1),
      counting: 'going',
      figures: { likes: { value: 2 }, comments: { value: 0 } },
    },
    { state: 'not_supplied' },
  ),
  onX(
    54,
    25,
    {
      state: 'counted',
      as_of: daysAgo(12),
      counting: 'cut_short',
      figures: { impressions: { value: 61 }, likes: { value: 1 } },
    },
    { state: 'late' },
  ),
  onX(
    55,
    26,
    {
      state: 'counted',
      as_of: daysAgo(6),
      counting: 'ended',
      figures: { impressions: { value: 0, unsure: true } },
    },
    { state: 'unsure' },
  ),
  insightPost(60, 40, {
    subject: 'weekly_model_check',
    medium: 'clip',
    match: null,
    week: '2026-W46',
    duration_ms: 20_000,
  }),
];

const spread = (values: number[]) => ({
  posts: values.length,
  median: values.length < 5 ? null : values[Math.floor(values.length / 2)]!,
  lowest: values.length === 0 ? null : Math.min(...values),
  highest: values.length === 0 ? null : Math.max(...values),
  values: [...values].sort((a, b) => b - a),
});
const CLIPS = Array.from({ length: 12 }, (_, i) => 150 + i * 9);
const CARDS = Array.from({ length: 12 }, (_, i) => 40 + i * 7);

/** One comparison of every verdict. */
export const COMPARISONS: SocialInsightComparison[] = [
  {
    network: 'instagram',
    by: 'medium',
    groups: [
      { key: 'clip', ...spread(CLIPS) },
      { key: 'card', ...spread(CARDS) },
    ],
    verdict: 'higher',
    ratio: 2.4,
    wins: 1,
    tangled: [],
    strong: true,
  },
  {
    network: 'instagram',
    by: 'moment',
    groups: [
      { key: 'before', ...spread(CLIPS) },
      { key: 'after', ...spread(CARDS) },
    ],
    verdict: 'higher',
    ratio: 2.4,
    wins: 1,
    tangled: ['medium', 'period'],
    strong: false,
  },
  {
    network: 'instagram',
    by: 'time',
    groups: [
      { key: 'evening', ...spread(CLIPS.slice(0, 8)) },
      { key: 'morning', ...spread(CARDS.slice(0, 8)) },
    ],
    verdict: 'higher',
    ratio: 2.8,
    wins: 1,
    tangled: [],
    strong: false,
  },
  {
    network: 'instagram',
    by: 'day',
    groups: [
      { key: 'weekday', ...spread([...CLIPS.slice(0, 6), ...CARDS.slice(0, 6)]) },
      { key: 'weekend', ...spread([...CLIPS.slice(6), ...CARDS.slice(6)]) },
    ],
    verdict: 'no_clear_difference',
    ratio: 1.1,
    wins: 0.54,
    tangled: [],
    strong: false,
  },
  {
    network: 'instagram',
    by: 'match',
    groups: [
      { key: 'top', ...spread(CLIPS) },
      { key: 'other', ...spread([62, 71, 80]) },
    ],
    verdict: 'too_few',
    ratio: null,
    wins: null,
    tangled: [],
    strong: false,
  },
  {
    network: 'x',
    by: 'subject',
    groups: [
      { key: 'result', ...spread([0, 0, 3, 5, 8, 9, 12, 14]) },
      { key: 'model_verdict', ...spread([0, 0, 0, 4, 6, 7, 9, 11]) },
    ],
    verdict: 'unsure',
    ratio: null,
    wins: null,
    tangled: [],
    strong: false,
  },
];

/** Every kind of suggestion, in the API's order. */
export const SUGGESTIONS: SocialSuggestion[] = [
  { kind: 'conclude', network: 'instagram', experiment: 'exp-1', title: 'کلیپ کوتاه‌تر' },
  { kind: 'no_counts', posts: 3 },
  {
    kind: 'connect',
    network: 'x',
    reason: 'channel_none',
    since: daysAgo(9),
    waiting: 8,
  },
  { kind: 'too_many', network: 'instagram', waiting: 6, room: 2 },
  { kind: 'approve_sooner', lost: 9, approved: 40, wait_minutes: 700 },
  { kind: 'choose_fewer', network: 'instagram', lost: 7, approved: 30 },
  {
    kind: 'more_of',
    network: 'instagram',
    by: 'medium',
    group: 'clip',
    over: 'card',
    posts: [12, 12],
    ratio: 2.4,
    wins: 1,
  },
  {
    kind: 'untangle',
    network: 'instagram',
    by: 'moment',
    group: 'before',
    over: 'after',
    with: ['medium', 'period'],
  },
  { kind: 'keep_collecting', network: 'x', by: 'medium', have: 3, need: 8 },
];

const side = (posts: number, median: number | null) => ({
  posts,
  median,
  lowest: median === null ? null : 20,
  highest: median === null ? null : 160,
});
/** One of each network that is open, and an ended one: made up, as everything here. */
export const EXPERIMENTS: SocialExperiment[] = [
  {
    id: 'e-open',
    network: 'instagram',
    title: 'کلیپ پیش از بازی',
    change: 'پیش‌نمایش هر بازی به شکل کلیپ می‌رود.',
    expected: 'میانه‌ی دیده شدن بیشتر شود.',
    from: '2026-11-25',
    until: '2026-12-15',
    by: 'مصطفی',
    created_at: daysAgo(33),
    ended_at: null,
    ended_by: null,
    conclusion: null,
    baseline: { from: '2026-11-04', until: '2026-11-24' },
    result: {
      state: 'up',
      published: { before: 12, during: 14 },
      before: side(11, 60),
      during: side(14, 90),
      tangled: ['time', 'competition'],
      ratio: 1.5,
      wins: 0.74,
    },
  },
  {
    id: 'e-planned',
    network: 'x',
    title: 'متن کوتاه‌تر',
    change: 'متن هر پست در یک خط.',
    expected: 'بازنشر بیشتر شود.',
    from: '2026-12-29',
    until: '2027-01-18',
    by: 'محمد',
    created_at: daysAgo(1),
    ended_at: null,
    ended_by: null,
    conclusion: null,
    baseline: { from: '2026-12-08', until: '2026-12-28' },
    result: { state: 'planned' },
  },
  {
    id: 'e-ended',
    network: 'x',
    title: 'پست پیش از ظهر',
    change: 'پست‌ها پیش از ظهر لندن می‌روند.',
    expected: 'بیشتر دیده شوند.',
    from: '2026-10-20',
    until: '2026-11-10',
    by: 'محمد',
    created_at: daysAgo(70),
    ended_at: daysAgo(35),
    ended_by: 'مصطفی',
    conclusion: 'شبکه عددی نداد؛ چیزی یاد نگرفتیم.',
    baseline: { from: '2026-09-28', until: '2026-10-19' },
    result: {
      state: 'not_counted',
      published: { before: 9, during: 10 },
      before: side(0, null),
      during: side(0, null),
      tangled: [],
      ratio: null,
      wins: null,
    },
  },
];

export const INSIGHTS: SocialInsightsView = {
  checked_at: NOW,
  reading: {
    on: true,
    changed_at: daysAgo(20),
    changed_by: 'مصطفی',
    reason: 'برای دیدن بازخورد',
    last_run: { at: daysAgo(0.3), refusal: null },
    last_good_at: daysAgo(0.3),
    refused_since: null,
    newest_as_of: daysAgo(0.4),
  },
  networks: [
    {
      network: 'x',
      ready: false,
      reason: 'channel_none',
      since: daysAgo(9),
      checked_at: daysAgo(0.01),
      headline: 'impressions',
      posts: 8,
      at_week: { posts: 0, median: null, lowest: null, highest: null },
    },
    {
      network: 'instagram',
      ready: true,
      reason: null,
      since: daysAgo(30),
      checked_at: daysAgo(0.01),
      headline: 'reach',
      posts: 27,
      at_week: { posts: 24, median: 128, lowest: 40, highest: 249 },
    },
  ],
  outcomes: [
    {
      network: 'x',
      approved: 20,
      published: 8,
      open: 2,
      withdrawn: 1,
      lost: { not_connected: 6, network_refused: 1, stopped: 1, not_recorded: 1 },
    },
    {
      network: 'instagram',
      approved: 45,
      published: 27,
      open: 3,
      withdrawn: 1,
      lost: { too_late: 6, crowded: 3, day_full: 2, forecast_changed: 2, check_failed: 1 },
    },
  ],
  losses: (
    [
      ['too_late', 'instagram'],
      ['crowded', 'instagram'],
      ['day_full', 'instagram'],
      ['forecast_changed', 'instagram'],
      ['check_failed', 'instagram'],
      ['not_connected', 'x'],
      ['stopped', 'x'],
      ['network_refused', 'x'],
      ['not_recorded', 'x'],
    ] as const
  ).map(([cause, network], i) => {
    const { id, subject, medium, match, week } = insightPost(70 + i, 4 + i);
    return {
      id,
      subject,
      medium,
      match,
      week,
      network,
      cause,
      approved_at: daysAgo(5 + i),
      ended_at: daysAgo(4 + i),
    };
  }),
  wait: { minutes: 700, posts: 51 },
  weeks: Array.from({ length: 8 }, (_, i) => ({
    from: `2026-${['12-21', '12-14', '12-07', '11-30', '11-23', '11-16', '11-09', '11-02'][i]!}`,
    open: i === 0,
    stories: { made: 300 + i * 20, approved: i > 5 ? 0 : 12 - i, published: i > 5 ? 0 : 7 - i },
    wait: i > 5 ? null : { minutes: 600 + i * 45, posts: 12 - i },
  })),
  approvals_from: '2026-11-17T08:00:00Z',
  stopped_since: null,
  waiting: [
    { network: 'x', posts: 8, room: 4, first_ends_at: daysAgo(-0.4) },
    { network: 'instagram', posts: 6, room: 2, first_ends_at: daysAgo(-0.2) },
  ],
  posts: POSTS,
  comparisons: COMPARISONS,
  experiments: EXPERIMENTS,
  followers: [
    { network: 'instagram', day: '2026-12-13', followers: 118, by: 'محمد' },
    { network: 'instagram', day: '2026-12-20', followers: 131, by: 'محمد' },
    { network: 'instagram', day: '2026-12-27', followers: 129, by: 'مصطفی' },
  ],
  suggestions: SUGGESTIONS,
};

/** The first day: reading is off, nothing was ever published, and nothing is claimed. */
export const INSIGHTS_EMPTY: SocialInsightsView = {
  ...INSIGHTS,
  reading: {
    on: false,
    changed_at: null,
    changed_by: null,
    reason: null,
    last_run: null,
    last_good_at: null,
    refused_since: null,
    newest_as_of: null,
  },
  networks: INSIGHTS.networks.map((n) => ({
    ...n,
    ready: null,
    reason: null,
    since: null,
    checked_at: null,
    posts: 0,
    at_week: { posts: 0, median: null, lowest: null, highest: null },
  })),
  outcomes: (['x', 'instagram'] as const).map((network) => ({
    network,
    approved: 0,
    published: 0,
    open: 0,
    withdrawn: 0,
    lost: {},
  })),
  losses: [],
  wait: null,
  weeks: INSIGHTS.weeks.map((w) => ({
    ...w,
    open: false,
    stories: { made: 0, approved: 0, published: 0 },
    wait: null,
  })),
  approvals_from: null,
  waiting: [],
  posts: [],
  comparisons: [],
  experiments: [],
  followers: [],
  suggestions: [{ kind: 'turn_on' }],
};

/** Buffer has refused for three days: the numbers are the last good reading's. */
export const INSIGHTS_REFUSED: SocialInsightsView = {
  ...INSIGHTS,
  reading: {
    ...INSIGHTS.reading,
    last_run: { at: daysAgo(0.2), refusal: 'no_permission' },
    last_good_at: daysAgo(3),
    refused_since: daysAgo(2.6),
    newest_as_of: daysAgo(3.1),
  },
  suggestions: [{ kind: 'reading_refused', refusal: 'no_permission', since: daysAgo(2.6) }],
  stopped_since: daysAgo(1),
};

/** The job has not run for four days, and nothing says why. */
export const INSIGHTS_OLD: SocialInsightsView = {
  ...INSIGHTS,
  reading: { ...INSIGHTS.reading, last_good_at: daysAgo(4), last_run: null },
  suggestions: [],
};
