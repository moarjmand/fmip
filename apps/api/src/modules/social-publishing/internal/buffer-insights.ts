import type { SocialFigure, SocialReadRefusal } from '@fmip/contracts';
import type {
  SocialInsightsSource,
  SocialPostReading,
  SocialReadings,
  SocialReadingsQuery,
} from '../social-insights-source.port';
import {
  BUFFER_PROVIDER,
  type BufferClient,
  type GraphAnswer,
  hasCode,
  refusesKey,
} from './buffer-client';

/**
 * How our posts were received, read from Buffer (T-2330, D-600).
 *
 * What Buffer's documentation says (read 2026-12-27, developers.buffer.com):
 * - `Post.metrics: [PostMetric!]`, null until Buffer has read the network
 *   once (within about a day of sending), and `Post.metricsUpdatedAt`, when
 *   it last did: once a day, for 30 days after sending (20 on X); the values
 *   then stay (guides/post-metrics).
 * - The list names every metric the network offers for that kind of post. A
 *   metric the network left out of its report is there with 0, so a 0 is
 *   "nothing, or not reported"; one that is absent is not offered.
 * - `PostMetric { type value unit }`: names shared by the networks
 *   (`reactions` is likes, `reposts` retweets) and some of one network's own
 *   (`saves`, `follows`); `averageTimeWatched` in seconds and
 *   `totalTimeWatched` in minutes; `unit` is `count` or `percentage`
 *   (types/PostMetricType, types/PostMetric).
 * - Only a personal key with the `insightsRead` scope may read them, and a
 *   key keeps the scopes it was made with (guides/authentication). A key that
 *   may not answers `FORBIDDEN`; one Buffer does not know `UNAUTHORIZED`
 *   (guides/error-handling).
 * - `posts(first, after, input)` with `pageInfo { hasNextPage endCursor }`,
 *   20 to 50 a page (guides/pagination). No followers and no channel totals.
 *
 * Ours, not Buffer's: the names below are the whole list we keep, any other is
 * left out and counted; a value must be finite, not negative and, for a count,
 * whole. A refusal is a closed word and the HTTP status, never Buffer's text.
 * `UNAUTHORIZED` after the same key has just listed the account's
 * organizations is the counts being refused, not the key. Nothing here is
 * known to `BufferPublisher` but the pause a 429 names, which is the account's.
 */

/** Posts a page, and pages an organization: 400 posts, some four times what 45 days can hold. */
export const INSIGHTS_PAGE = 50;
export const INSIGHTS_PAGES_MAX = 8;
/** A reading's time may be this far ahead of our clock and still be true. */
const CLOCK_SLACK_MS = 10 * 60 * 1000;

const ORGANIZATIONS = `query FmipOrganizations { account { organizations { id } } }`;

/** Our sent posts with their counts, newest first. */
const POST_METRICS = `query FmipPostMetrics($input: PostsInput!, $first: Int, $after: String) {
  posts(first: $first, after: $after, input: $input) {
    edges { node { id metrics { type value unit } metricsUpdatedAt } }
    pageInfo { hasNextPage endCursor }
  }
}`;

/** Buffer's names for the counts we keep. */
const COUNTS: Readonly<Record<string, SocialFigure>> = {
  reach: 'reach',
  impressions: 'impressions',
  views: 'views',
  reactions: 'likes',
  comments: 'comments',
  shares: 'shares',
  reposts: 'reposts',
  saves: 'saves',
  clicks: 'clicks',
  follows: 'follows',
};
/** Its times, and how many milliseconds one of each is. */
const TIMES: Readonly<Record<string, { figure: SocialFigure; ms: number }>> = {
  averageTimeWatched: { figure: 'watch_avg_ms', ms: 1_000 },
  totalTimeWatched: { figure: 'watch_total_ms', ms: 60_000 },
};
/** Known and not kept: a rate of the counts above, and other networks' own. */
const LEFT_OUT = new Set([
  'engagementRate',
  'likes',
  'quotes',
  'viewers',
  'freeSubscriptions',
  'paidSubscriptions',
  'postCount',
]);

type Refusal = Extract<SocialReadings, { ok: false }>;

export class BufferInsights implements SocialInsightsSource {
  readonly source = BUFFER_PROVIDER;

  constructor(private readonly client: BufferClient) {}

  async read(query: SocialReadingsQuery): Promise<SocialReadings> {
    let requests = 0;
    const refuse = (reason: SocialReadRefusal, status: number | null = null): Refusal => ({
      ok: false,
      reason,
      status,
      requests,
    });
    const ask = async (
      key: string,
      text: string,
      variables: Record<string, unknown>,
      unauthorized: SocialReadRefusal,
    ): Promise<{ data: Record<string, unknown> } | Refusal> => {
      requests += 1;
      let answer: GraphAnswer;
      try {
        answer = await this.client.request(key, text, variables);
      } catch {
        return refuse('unreachable');
      }
      if (this.client.pauseIfLimited(answer) !== null) return refuse('paused', answer.status);
      if (refusesKey(answer)) return refuse(unauthorized, answer.status);
      if (answer.status === 403 || hasCode(answer, 'FORBIDDEN')) {
        return refuse('no_permission', answer.status);
      }
      if (answer.status !== 200 || (answer.body?.errors?.length ?? 0) > 0) {
        return refuse('refused', answer.status);
      }
      const data = answer.body?.data ?? null;
      return data === null ? refuse('unexpected', answer.status) : { data };
    };

    if (this.client.pausedUntil() !== null) return refuse('paused');
    const opened = await this.client.readKey();
    if (opened.state !== 'set') return refuse(opened.state);

    const account = await ask(opened.key, ORGANIZATIONS, {}, 'rejected');
    if ('ok' in account) return account;
    const organizations = idsOf(account.data);
    if (organizations === null) return refuse('unexpected', 200);

    const wanted = new Set(query.refs);
    const posts = new Map<string, SocialPostReading>();
    let complete = true;
    let dropped = 0;
    for (const organizationId of organizations) {
      let after: string | null = null;
      for (let page = 1; posts.size < wanted.size; page += 1) {
        if (page > INSIGHTS_PAGES_MAX) {
          complete = false;
          break;
        }
        const answer = await ask(
          opened.key,
          POST_METRICS,
          {
            first: INSIGHTS_PAGE,
            after,
            input: {
              organizationId,
              filter: { status: ['sent'], createdAt: { start: query.since.toISOString() } },
              sort: [{ field: 'createdAt', direction: 'desc' }],
            },
          },
          'no_permission',
        );
        if ('ok' in answer) return answer;
        const listed = pageOf(answer.data);
        if (listed === null) return refuse('unexpected', 200);
        for (const node of listed.nodes) {
          if (typeof node.id !== 'string' || !wanted.has(node.id)) continue;
          const reading = readingOf(node, query.since, new Date(this.client.clock()));
          posts.set(node.id, reading.post);
          dropped += reading.dropped;
        }
        if (listed.next === null) break;
        after = listed.next;
      }
    }
    return { ok: true, posts, complete, dropped, requests };
  }
}

type Node = Record<string, unknown>;

function idsOf(data: Record<string, unknown>): string[] | null {
  const account = data.account as { organizations?: unknown } | null | undefined;
  if (!Array.isArray(account?.organizations)) return null;
  return (account.organizations as Node[])
    .map((o) => o?.id)
    .filter((id): id is string => typeof id === 'string');
}

function pageOf(data: Record<string, unknown>): { nodes: Node[]; next: string | null } | null {
  const posts = data.posts as
    | { edges?: unknown; pageInfo?: { hasNextPage?: unknown; endCursor?: unknown } }
    | null
    | undefined;
  if (!Array.isArray(posts?.edges)) return null;
  const nodes = (posts.edges as { node?: Node }[])
    .map((e) => e?.node)
    .filter((n): n is Node => typeof n === 'object' && n !== null);
  if (posts.pageInfo?.hasNextPage !== true) return { nodes, next: null };
  // "There is more" with no way to ask for it is not an answer we can finish.
  return typeof posts.pageInfo.endCursor === 'string'
    ? { nodes, next: posts.pageInfo.endCursor }
    : null;
}

/** One post's counts as our names and units, and how many of them were left out. */
function readingOf(
  node: Node,
  since: Date,
  now: Date,
): { post: SocialPostReading; dropped: number } {
  if (!Array.isArray(node.metrics) || node.metrics.length === 0) {
    return { post: { state: 'none_yet' }, dropped: 0 };
  }
  const asOf = typeof node.metricsUpdatedAt === 'string' ? new Date(node.metricsUpdatedAt) : null;
  if (
    asOf === null ||
    Number.isNaN(asOf.getTime()) ||
    asOf < since ||
    asOf.getTime() > now.getTime() + CLOCK_SLACK_MS
  ) {
    return { post: { state: 'undated' }, dropped: 0 };
  }
  const figures: Partial<Record<SocialFigure, number>> = {};
  let dropped = 0;
  for (const metric of node.metrics as (Node | null)[]) {
    const type = typeof metric?.type === 'string' ? metric.type : '';
    if (LEFT_OUT.has(type)) continue;
    const count = Object.hasOwn(COUNTS, type) ? COUNTS[type] : undefined;
    const time = Object.hasOwn(TIMES, type) ? TIMES[type] : undefined;
    const value = metric?.value;
    const sound =
      metric?.unit === 'count' &&
      typeof value === 'number' &&
      value >= 0 &&
      value * (time?.ms ?? 1) <= Number.MAX_SAFE_INTEGER &&
      (time !== undefined || Number.isInteger(value));
    if (!sound || (count === undefined && time === undefined)) {
      dropped += 1;
      continue;
    }
    if (count !== undefined) figures[count] = value;
    if (time !== undefined) figures[time.figure] = Math.round(value * time.ms);
  }
  return { post: { state: 'read', asOf, figures }, dropped };
}
