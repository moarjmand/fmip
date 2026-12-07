import {
  BadRequestException,
  Controller,
  Get,
  Inject,
  Logger,
  NotFoundException,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiError, LiveHealth, MatchCentre } from '@fmip/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { LocalisedNamesService, localeOf } from '../localised-names/localised-names.service';
import { FixturesService, parseScoresQuery } from './fixtures.service';
import { FixtureChangeFeed, type FixtureChange } from './internal/change-feed';
import { PollSnapshots } from './internal/poll-snapshots';
import { SharedSnapshots } from './internal/shared-snapshots';
import { SSE_HEADERS, SSE_PING, debounce, sseEvent } from './internal/sse';
import {
  STREAM_RETRY_AFTER_SECONDS,
  StreamGate,
  streamCeilingFromEnv,
} from './internal/stream-gate';

/** Tunables the tests shorten; production takes the defaults. */
export const STREAM_OPTIONS = Symbol('STREAM_OPTIONS');
export interface StreamOptions {
  /** How long a burst of changes is collapsed before one snapshot goes out. */
  debounceMs: number;
  /** How often a heartbeat (the current time) is sent so the client can judge staleness. */
  heartbeatMs: number;
  /**
   * The most held streams (T-2045, D-494); `null` for no ceiling. Optional so
   * a test that only shortens the timings runs without one.
   */
  maxClients?: number | null;
}
export const DEFAULT_STREAM_OPTIONS: StreamOptions = { debounceMs: 300, heartbeatMs: 15_000 };

/** The production options: the default timings and `SSE_MAX_CLIENTS` (T-2045). */
export function streamOptionsFromEnv(env: NodeJS.ProcessEnv): StreamOptions {
  return { ...DEFAULT_STREAM_OPTIONS, maxClients: streamCeilingFromEnv(env.SSE_MAX_CLIENTS) };
}

/**
 * `?poll=1`: the page's minute poll (lite mode, or a refused stream falling
 * back, D-205, D-494). Answered with the first snapshot and closed, outside
 * the ceiling, with a `retry` of a minute so a browser that misses the close
 * does not reconnect at once.
 */
function isPoll(query: unknown): boolean {
  if (!isRecord(query)) return false;
  const raw = Array.isArray(query.poll) ? (query.poll as unknown[])[0] : query.poll;
  return raw === '1' || raw === 'true';
}

/**
 * One admitted request: a held stream's slot under the ceiling, or a poll
 * that takes none (T-2045, D-494). Until `serving()` -- the moment the reply
 * is hijacked -- a throw gives the slot back (`guard`); from then on only the
 * stream's own close does (rev-2026-12-07-07), so a stream that stays open is
 * always counted.
 */
export class Slot {
  private served = false;

  constructor(
    readonly poll: boolean,
    readonly release: () => void,
  ) {}

  /** The reply is the stream's from here on: only its close gives the slot back. */
  serving(): void {
    this.served = true;
  }

  /** Runs the handler; a throw before the stream is served gives the slot back. */
  async guard(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error: unknown) {
      if (!this.served) this.release();
      throw error;
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The SSE gateway (T-032). Two streams, one rule: the first event on every
 * connection is a full `snapshot`, so a client that reconnects never keeps
 * an old picture; changes arrive as new snapshots (debounced), and a
 * `heartbeat` every few seconds carries the server time so the page can say
 * how old what it shows is. If the change feed breaks, a `stale` event says
 * so instead of the stream going quiet.
 */
@Controller()
export class StreamController {
  /** One read per distinct snapshot at a time, across every open stream. */
  private readonly shared = new SharedSnapshots();
  /** The polls' short-lived copies (T-2045). */
  private readonly polls = new PollSnapshots();
  private readonly logger = new Logger('StreamController');
  /** The ceiling on held streams (T-2045, D-494). */
  private readonly gate: StreamGate;

  constructor(
    private readonly fixtures: FixturesService,
    private readonly identity: IdentityService,
    private readonly feed: FixtureChangeFeed,
    private readonly names: LocalisedNamesService,
    @Inject(STREAM_OPTIONS) private readonly options: StreamOptions,
  ) {
    this.gate = new StreamGate(options.maxClients ?? null, (line) => {
      this.logger.warn('stream refused at its ceiling', { event: 'stream.refused', ...line });
    });
  }

  /** `GET /health/live` (T-071): the live path's gateway in numbers. Public and read-only. */
  @Get('health/live')
  live(): LiveHealth {
    return {
      checked_at: new Date().toISOString(),
      stream_subscribers: this.feed.subscribers,
      stream_clients: this.gate.clients,
      stream_ceiling: this.gate.ceiling,
      stream_refused: this.gate.refused,
    };
  }

  @Get('scores/stream')
  async scores(
    @Query() query: unknown,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const parsed = parseScoresQuery(isRecord(query) ? query : {});
    if (!parsed.ok) {
      const error: ApiError = {
        error: 'validation',
        message: 'The request is not valid.',
        fields: parsed.fields,
      };
      throw new BadRequestException(error);
    }
    const slot = this.admit(query, reply);
    if (slot === null) return;
    await slot.guard(async () => {
      const viewer = await this.identity.authenticate(
        parseCookies(request.headers.cookie)[SESSION_COOKIE],
      );
      const viewerId = viewer?.id ?? null;
      if (parsed.filters.favourites && viewerId === null) {
        const error: ApiError = {
          error: 'unauthenticated',
          message: 'Sign in to filter by your favourites.',
        };
        throw new UnauthorizedException(error);
      }

      // The reader's names (T-1312): a snapshot replaces the server-rendered
      // page, so it must carry the same names the page did. Localised here, per
      // locale, rather than the client keeping old names: a match the stream
      // adds later has no server-rendered name to keep.
      const locale = isRecord(query) ? localeOf(query.locale) : null;
      await this.serve(request, reply, slot, {
        // The same filters for the same viewer in the same language are the same
        // snapshot: the viewer is in the key because favourites are pinned per
        // member, the locale because the names and the order are the reader’s (D-207).
        key: `scores:${viewerId ?? ''}:${locale ?? ''}:${JSON.stringify(parsed.filters)}`,
        snapshot: async () => {
          const outcome = await this.fixtures.scores(parsed.filters, viewerId, locale);
          return outcome.kind === 'ok' ? this.names.localise(outcome.response, locale) : null;
        },
        // Every change may move a fixture into or out of the day, so all count.
        concerns: () => true,
      });
    });
  }

  @Get('fixtures/:fixtureId/stream')
  async fixture(
    @Req() request: FastifyRequest<{ Params: { fixtureId: string } }>,
    @Res() reply: FastifyReply,
    @Query() query: unknown,
  ): Promise<void> {
    const locale = localeOf(isRecord(query) ? query.locale : undefined);
    const fixtureId = request.params.fixtureId.toLowerCase();
    if (!UUID.test(fixtureId)) {
      const error: ApiError = { error: 'not_found', message: 'No such fixture.' };
      throw new NotFoundException(error);
    }
    const slot = this.admit(query, reply);
    if (slot === null) return;
    await slot.guard(async () => {
      // A poll skips the 404 read (rev-2026-12-07-08): its one snapshot comes
      // from the shared read, and a match that is gone answers `stale` `gone`.
      let first: MatchCentre | undefined;
      if (!slot.poll) {
        const found = await this.fixtures.matchCentre(fixtureId);
        if (found === null) {
          const error: ApiError = { error: 'not_found', message: 'No such fixture.' };
          throw new NotFoundException(error);
        }
        first = await this.names.localise(found, locale);
      }
      await this.serve(request, reply, slot, {
        key: `fixture:${fixtureId}:${locale ?? ''}`,
        snapshot: async () => {
          const centre = await this.fixtures.matchCentre(fixtureId);
          return centre === null ? null : this.names.localise(centre, locale);
        },
        // A panel post is a change to this fixture that the match centre does not
        // show, so it must not cost every open page a snapshot; it goes out as
        // its own event below (T-254).
        concerns: (change) => change.fixtureId === fixtureId && change.table !== 'panel_post',
        panel: (change) => change.fixtureId === fixtureId && change.table === 'panel_post',
        initial: first,
      });
    });
  }

  /**
   * A slot under the ceiling, or a poll that needs none; `null` when the
   * stream was refused here, with a 503, `Retry-After` and `stream_full`.
   */
  private admit(query: unknown, reply: FastifyReply): Slot | null {
    if (isPoll(query)) return new Slot(true, () => undefined);
    const release = this.gate.enter();
    if (release !== null) return new Slot(false, release);
    const error: ApiError = {
      error: 'stream_full',
      message: 'The live stream is full; ask again for a snapshot in a minute.',
    };
    void reply
      .code(503)
      .header('retry-after', String(STREAM_RETRY_AFTER_SECONDS))
      .header('cache-control', 'no-store')
      .send(error);
    return null;
  }

  private async serve<
    T extends { generated_at?: string } | { fixture: { last_updated_at: string } },
  >(
    request: FastifyRequest,
    reply: FastifyReply,
    slot: Slot,
    source: {
      /** Streams with the same key are served the same snapshot. */
      key: string;
      snapshot: () => Promise<T | null>;
      concerns: (change: FixtureChange) => boolean;
      /** Changes that mean "the public discussion moved" rather than "the match moved". */
      panel?: (change: FixtureChange) => boolean;
      initial?: T;
    },
  ): Promise<void> {
    reply.hijack();
    slot.serving();
    const raw = reply.raw;
    raw.writeHead(200, SSE_HEADERS);
    raw.write(SSE_PING);

    let open = true;
    const write = (chunk: string): void => {
      if (open) raw.write(chunk);
    };
    const render = async (): Promise<string> => {
      const data = await source.snapshot();
      return data === null
        ? sseEvent('stale', { reason: 'gone', at: new Date().toISOString() })
        : sseEvent('snapshot', data, new Date().toISOString());
    };
    const send = async (): Promise<void> => {
      write(await this.shared.event(source.key, render));
    };

    if (slot.poll) {
      // One snapshot and the end (T-2045, D-494): no listener, no heartbeat,
      // no slot. `retry` keeps a browser that misses the close from asking at once.
      write(`retry: ${String(STREAM_RETRY_AFTER_SECONDS * 1000)}\n\n`);
      try {
        // Through the poll's short-lived copy, which joins the shared read
        // (rev-2026-12-07-08): however often a key is polled, at most one read
        // per `POLL_FRESH_MS`.
        write(await this.polls.event(source.key, () => this.shared.event(source.key, render)));
      } catch (error: unknown) {
        write(
          sseEvent('stale', {
            reason: 'snapshot_failed',
            detail: error instanceof Error ? error.message : String(error),
            at: new Date().toISOString(),
          }),
        );
      }
      open = false;
      raw.end();
      return;
    }

    const refresh = debounce(this.options.debounceMs, () => {
      void send().catch((error: unknown) => {
        write(
          sseEvent('stale', {
            reason: 'snapshot_failed',
            detail: error instanceof Error ? error.message : String(error),
            at: new Date().toISOString(),
          }),
        );
      });
    });

    const heartbeat = setInterval(() => {
      write(sseEvent('heartbeat', { at: new Date().toISOString() }));
    }, this.options.heartbeatMs);

    // Collapsed like a snapshot burst, for the same reason: a reply and the
    // reaction it draws are two writes and one change to what the reader sees.
    const panel = debounce(this.options.debounceMs, () => {
      write(sseEvent('panel', { at: new Date().toISOString() }));
    });

    let unsubscribe: () => void;
    try {
      unsubscribe = await this.feed.subscribe(
        (change) => {
          this.shared.noteChange();
          if (source.concerns(change)) refresh.trigger();
          else if (source.panel?.(change)) panel.trigger();
        },
        (error) => {
          write(
            sseEvent('stale', {
              reason: 'feed_lost',
              detail: error.message,
              at: new Date().toISOString(),
            }),
          );
        },
      );
    } catch (error: unknown) {
      // No feed, no stream: say so, end it and give the slot back (rev-2026-12-07-07).
      const detail = error instanceof Error ? error.message : String(error);
      write(sseEvent('stale', { reason: 'feed_lost', detail, at: new Date().toISOString() }));
      open = false;
      clearInterval(heartbeat);
      refresh.cancel();
      panel.cancel();
      slot.release();
      raw.end();
      this.logger.warn('stream ended: the change feed could not be joined', {
        event: 'stream.feed_failed',
        detail,
      });
      return;
    }

    const close = (): void => {
      if (!open) return;
      open = false;
      clearInterval(heartbeat);
      refresh.cancel();
      panel.cancel();
      unsubscribe();
      slot.release();
      raw.end();
    };
    // The *response*'s close, not the request's: since Node 16 a request
    // emits 'close' as soon as its (empty) body has been read, which for a
    // GET is immediately. The response closes with the connection.
    raw.on('close', close);
    raw.on('error', close);
    // Gone while the listener was being attached: give the slot back now (T-2045).
    if (raw.destroyed) close();

    if (source.initial !== undefined) {
      write(sseEvent('snapshot', source.initial, new Date().toISOString()));
    } else {
      // A failed first read is said on the stream, as a failed refresh is; the
      // stream stays open and counted, and the next change tries again.
      await send().catch((error: unknown) => {
        write(
          sseEvent('stale', {
            reason: 'snapshot_failed',
            detail: error instanceof Error ? error.message : String(error),
            at: new Date().toISOString(),
          }),
        );
      });
    }
  }
}
