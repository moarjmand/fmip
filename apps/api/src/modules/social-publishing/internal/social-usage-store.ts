import { Inject, Injectable } from '@nestjs/common';
import type { SocialLlmUse, SocialUsage, SocialUsageDay } from '@fmip/contracts';
import { SOCIAL_TIME_ZONE } from '@fmip/contracts/console';
import type { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

/** How many London days the console shows (T-2146). */
export const USAGE_DAYS = 30;

/** The publisher's answers that mean no call was sent (`social.finish` reasons). */
const NOT_SENT = ['nothing was sent', 'stopped'];

interface ClipRow {
  day: string;
  rendered: number;
  discarded: number;
  failed: number;
  measured: number;
  render_ms: number | null;
  cpu_ms: number | null;
  peak: number | null;
}

/**
 * What the social desk used, from what the database records (T-2146, D-522):
 * per London day, the clips by outcome with the cost the worker measured, the
 * posts drafted by medium, and the post-creation calls sent to the publisher
 * (`social.finish` audit rows, which name the network's answer). Nothing here
 * is estimated: a figure no row holds is null or zero as the row says.
 */
@Injectable()
export class PostgresSocialUsageStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async usage(now: Date = new Date()): Promise<SocialUsage> {
    const tz = SOCIAL_TIME_ZONE;
    const since = `((($1::timestamptz AT TIME ZONE '${tz}')::date - ${USAGE_DAYS - 1})::timestamp AT TIME ZONE '${tz}')`;
    const day = (column: string) => `to_char(${column} AT TIME ZONE '${tz}', 'YYYY-MM-DD')`;
    const [clips, posts, calls, disk, llm] = await Promise.all([
      this.pool.query<ClipRow>(
        `SELECT ${day('created_at')} AS day,
                count(*) FILTER (WHERE state = 'rendered')::int AS rendered,
                count(*) FILTER (WHERE state = 'discarded')::int AS discarded,
                count(*) FILTER (WHERE state = 'failed')::int AS failed,
                count(measure)::int AS measured,
                sum((measure ->> 'render_ms')::float8) AS render_ms,
                sum((measure ->> 'cpu_ms')::float8) AS cpu_ms,
                max((measure ->> 'peak_memory_bytes')::float8) AS peak
           FROM social_video WHERE created_at >= ${since} GROUP BY 1`,
        [now.toISOString()],
      ),
      this.pool.query<{ day: string; card: number; clip: number }>(
        `SELECT ${day('created_at')} AS day,
                count(*) FILTER (WHERE video_id IS NULL)::int AS card,
                count(*) FILTER (WHERE video_id IS NOT NULL)::int AS clip
           FROM social_post WHERE created_at >= ${since} GROUP BY 1`,
        [now.toISOString()],
      ),
      this.pool.query<{ day: string; published: number; refused: number; unanswered: number }>(
        `SELECT ${day('created_at')} AS day,
                count(*) FILTER (WHERE next ->> 'state' = 'published')::int AS published,
                count(*) FILTER (WHERE next ->> 'state' = 'refused')::int AS refused,
                count(*) FILTER (WHERE next ->> 'state' = 'unknown')::int AS unanswered
           FROM console_audit
          WHERE action = 'social.finish' AND created_at >= ${since}
            AND reason <> ALL($2::text[])
          GROUP BY 1`,
        [now.toISOString(), NOT_SENT],
      ),
      this.pool.query<{ files: number; bytes: number; since: Date | null }>(
        `SELECT count(*) FILTER (WHERE state = 'rendered' AND file_deleted_at IS NULL)::int AS files,
                coalesce(sum(bytes) FILTER (WHERE state = 'rendered' AND file_deleted_at IS NULL), 0)::float8 AS bytes,
                min(finished_at) FILTER (WHERE measure IS NOT NULL) AS since
           FROM social_video`,
      ),
      this.pool.query<{
        day: string;
        purpose: string;
        model: string;
        calls: number;
        failed: number;
        input_tokens: number;
        output_tokens: number;
        since: Date;
      }>(
        `SELECT ${day('at')} AS day, purpose, model, count(*)::int AS calls,
                count(*) FILTER (WHERE outcome = 'failed')::int AS failed,
                sum(input_tokens)::float8 AS input_tokens, sum(output_tokens)::float8 AS output_tokens,
                (SELECT min(at) FROM llm_call) AS since
           FROM llm_call WHERE at >= ${since} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
        [now.toISOString()],
      ),
    ]);
    const llmOf = new Map<string, SocialLlmUse[]>();
    for (const r of llm.rows) {
      llmOf.set(r.day, [
        ...(llmOf.get(r.day) ?? []),
        {
          purpose: r.purpose,
          model: r.model,
          calls: r.calls,
          failed: r.failed,
          input_tokens: Math.round(r.input_tokens),
          output_tokens: Math.round(r.output_tokens),
        },
      ]);
    }
    const llmSince = llm.rows[0]?.since ?? (await this.firstCall());
    const clipsOf = new Map(clips.rows.map((r) => [r.day, r]));
    const postsOf = new Map(posts.rows.map((r) => [r.day, r]));
    const callsOf = new Map(calls.rows.map((r) => [r.day, r]));
    const days: SocialUsageDay[] = londonDays(now, USAGE_DAYS).map((d) => {
      const c = clipsOf.get(d);
      const measured = c?.measured ?? 0;
      return {
        day: d,
        clips: {
          rendered: c?.rendered ?? 0,
          discarded: c?.discarded ?? 0,
          failed: c?.failed ?? 0,
          measured,
        },
        render_ms: measured === 0 ? null : Math.round(c!.render_ms ?? 0),
        cpu_ms: measured === 0 || c!.cpu_ms === null ? null : Math.round(c!.cpu_ms),
        peak_memory_bytes: measured === 0 || c!.peak === null ? null : Math.round(c!.peak),
        posts: { card: postsOf.get(d)?.card ?? 0, clip: postsOf.get(d)?.clip ?? 0 },
        publish_calls: {
          published: callsOf.get(d)?.published ?? 0,
          refused: callsOf.get(d)?.refused ?? 0,
          unanswered: callsOf.get(d)?.unanswered ?? 0,
        },
      };
    });
    const kept = disk.rows[0]!;
    return {
      days,
      disk: { files: kept.files, bytes: Math.round(kept.bytes) },
      measured_since: kept.since?.toISOString() ?? null,
      llm: {
        since: llmSince?.toISOString() ?? null,
        days: days.map((d) => ({ day: d.day, purposes: llmOf.get(d.day) ?? [] })),
      },
    };
  }

  private async firstCall(): Promise<Date | null> {
    const { rows } = await this.pool.query<{ at: Date | null }>(
      `SELECT min(at) AS at FROM llm_call`,
    );
    return rows[0]?.at ?? null;
  }
}

const LONDON = new Intl.DateTimeFormat('en-CA', {
  timeZone: SOCIAL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The last `n` London days up to `now`'s, newest first, `YYYY-MM-DD`. */
export function londonDays(now: Date, n: number): string[] {
  const today = LONDON.format(now);
  const base = Date.parse(`${today}T12:00:00Z`);
  return Array.from({ length: n }, (_, i) =>
    new Date(base - i * 86_400_000).toISOString().slice(0, 10),
  );
}
