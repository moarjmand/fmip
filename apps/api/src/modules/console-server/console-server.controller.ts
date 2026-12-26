import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError, ConsoleServerRange, ConsoleServerReport } from '@fmip/contracts';
import { CONSOLE_SERVER_RANGES, CONSOLE_SERVER_WINDOWS } from '@fmip/contracts/console';
import type { FastifyRequest } from 'fastify';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { FailureCountsService } from '../failure-counts/failure-counts.service';
import { HealthService } from '../health/health.service';
import { ServerMetricsService, daysLeft } from '../server-metrics/server-metrics.service';
import { WatchdogService } from '../watchdog/watchdog.service';

/** One reading serves everybody who looks within it: the page renews itself each minute. */
export const CONSOLE_SERVER_CACHE_MS = 10_000;

const SIGNED_OUT: ApiError = { error: 'unauthenticated', message: 'Sign in to the console.' };

const isRange = (value: unknown): value is ConsoleServerRange =>
  CONSOLE_SERVER_RANGES.some((range) => range === value);

/**
 * The agents console's server page (T-2274, D-566): read-only, a console
 * session required. A part that does not answer is `null` in the report and
 * never fails it: a page about a server in trouble must open.
 */
@Controller('console')
export class ConsoleServerController {
  private readonly cached = new Map<
    ConsoleServerRange,
    { at: number; report: Promise<ConsoleServerReport> }
  >();

  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly metrics: ServerMetricsService,
    private readonly watchdog: WatchdogService,
    private readonly health: HealthService,
    private readonly answers: FailureCountsService,
  ) {}

  @Get('server')
  async server(
    @Query('range') range: unknown,
    @Req() request: FastifyRequest,
  ): Promise<ConsoleServerReport> {
    if ((await this.sessions.person(request)) === null) {
      throw new UnauthorizedException(SIGNED_OUT);
    }
    const asked = range ?? 'day';
    if (!isRange(asked)) {
      const error: ApiError = {
        error: 'validation',
        message: 'The request is not valid.',
        fields: { range: `One of ${CONSOLE_SERVER_RANGES.join(', ')}.` },
      };
      throw new BadRequestException(error);
    }
    const now = new Date();
    const held = this.cached.get(asked);
    if (held !== undefined && now.getTime() - held.at < CONSOLE_SERVER_CACHE_MS) return held.report;
    const report = this.read(asked, now);
    this.cached.set(asked, { at: now.getTime(), report });
    // A reading that failed is not kept for the next viewer.
    report.catch(() => this.cached.delete(asked));
    return report;
  }

  private async read(range: ConsoleServerRange, now: Date): Promise<ConsoleServerReport> {
    const [live, history, database, redis, watchdog] = await Promise.all([
      this.metrics.now(),
      this.metrics.history(range, now).catch(() => null),
      this.metrics.database(),
      this.metrics.redisNow(),
      this.watchdog.report(now).catch(() => null),
    ]);
    const health = this.health.report();
    const hour = this.answers.recentAnswers(60, now);
    const trend = history?.diskTrend ?? null;
    return {
      generated_at: now.toISOString(),
      range,
      bucket_seconds: CONSOLE_SERVER_WINDOWS[range].bucketSeconds,
      newest_sample_at: history?.newest?.toISOString() ?? null,
      oldest_sample_at: history?.oldest?.toISOString() ?? null,
      now: live.now,
      history_read: history !== null,
      points: history?.points ?? [],
      disk_trend:
        trend === null
          ? null
          : { ...trend, days_left: daysLeft(live.now.disk, trend.bytes_per_day) },
      database,
      redis,
      api: {
        started_at: health.started_at,
        memory: live.apiMemory,
        event_loop_p99_ms: health.event_loop?.p99_ms ?? null,
        answers_last_hour: hour.answered,
        errors_last_hour: hour.serverErrors,
      },
      watchdog:
        watchdog === null
          ? null
          : {
              freshness: watchdog.freshness,
              checked_at: watchdog.checked_at,
              conditions: watchdog.conditions,
              events: watchdog.events,
            },
    };
  }
}
