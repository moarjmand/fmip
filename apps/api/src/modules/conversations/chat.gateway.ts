import type { Duplex } from 'node:stream';
import type { IncomingMessage, Server } from 'node:http';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { randomBytes } from 'node:crypto';
import {
  CHAT_CLOSE,
  CHAT_SOCKET_PATH,
  type ChatEvent,
  type ChatHealth,
  type ChatRefusal,
  type ChatServerFrame,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { WebSocket, WebSocketServer, type ServerOptions } from 'ws';
import { PG_POOL } from '../../database/database.module';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { runAsRequest } from '../../database/request-scope';
import { ConversationsService } from './conversations.service';
import { CHAT_BUS, type ChatBus } from './internal/chat-bus';
import { ConversationsStore } from './internal/conversations-store';

/**
 * "A fixture moved" (T-232), as the gateway needs it.
 *
 * A port of its own rather than an import of the fixtures boundary's feed: this
 * module needs one sentence from over there, and a port is how it takes that
 * sentence without taking the rest. `conversations.module.ts` is the single
 * line that knows which feed answers it.
 */
export const FIXTURE_CHANGES = Symbol('FIXTURE_CHANGES');

export interface FixtureChanges {
  /** Returns the function that stops listening. */
  subscribe(listener: (fixtureId: string) => void): Promise<() => void>;
}

/** Tunables the tests shorten; production takes the defaults. */
export const CHAT_GATEWAY_OPTIONS = Symbol('CHAT_GATEWAY_OPTIONS');

export interface ChatGatewayOptions {
  /**
   * Origins whose browsers may open a socket.
   *
   * A WebSocket handshake is not subject to CORS: any page on any site can open
   * one to us and the browser will attach the session cookie to it. The `Origin`
   * header is the only thing that distinguishes our own page from somebody
   * else's, which makes this list the whole defence against cross-site socket
   * hijacking — not a convenience setting.
   */
  allowedOrigins: string[];
  /** How often liveness and the session behind each socket are re-checked. */
  heartbeatMs: number;
  /** How long the look-up of one session may take at a heartbeat; later counts as no answer (T-2494). */
  sessionCheckMs: number;
  /** How many conversations one socket may hold at once. */
  maxSubscriptions: number;
  /**
   * How many sockets one member may hold at once on this instance (T-2491): one for each open
   * conversation page. The next handshake is answered with 429; the page tries again by itself.
   */
  maxSocketsPerMember: number;
  /** How much one socket may leave unread before it is hung up on (T-2493): the page comes back and catches up. */
  maxUnreadBytes: number;
  /**
   * How long a burst of writes about one fixture is collapsed before the card
   * goes out. A goal is three writes -- score, incident, minute -- inside a few
   * milliseconds, and a reader wants one updated card, not three.
   */
  cardDebounceMs: number;
}

export const DEFAULT_CHAT_GATEWAY_OPTIONS: Omit<ChatGatewayOptions, 'allowedOrigins'> = {
  heartbeatMs: 30_000,
  sessionCheckMs: 5_000,
  maxSubscriptions: 100,
  maxSocketsPerMember: 10,
  maxUnreadBytes: 1024 * 1024,
  cardDebounceMs: 300,
};

/**
 * The largest frame a client may send (T-2406). What it sends names a conversation and a sequence,
 * a hundred bytes or so; the library's own limit is 100 MiB, held and parsed for each socket. A
 * larger one closes the socket with 1009.
 */
export const MAX_CLIENT_FRAME_BYTES = 16 * 1024;

/**
 * In how many pieces one message may come (T-2491). A browser sends its hundred bytes whole; the
 * library's own limits (16384 fragments, 262144 chunks) let one unfinished message hold megabytes.
 * More of either closes the socket with 1008. The types of `ws` do not name the two options yet.
 */
export const MAX_CLIENT_FRAGMENTS = 16;
/** How many frames of one client may wait for their answer (T-2493): the page sends one when it opens. */
export const MAX_WAITING_FRAMES = 20;

/** After how many heartbeats in a row without an answer about its session a socket is let go (T-2493). */
const MAX_UNKNOWN_CHECKS = 3;

const PIECES: ServerOptions & { maxFragments: number; maxBufferedChunks: number } = {
  maxFragments: MAX_CLIENT_FRAGMENTS,
  maxBufferedChunks: 64,
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * How many delivery latencies to keep (T-233).
 *
 * A fixed window rather than a running average: an average over a whole uptime
 * hides the ten minutes it was slow, which is the only part anybody asks about.
 */
const LATENCY_SAMPLES = 100;

interface Connection {
  socket: WebSocket;
  userId: string;
  username: string;
  /**
   * The session token the handshake arrived with, so the socket can be
   * re-authenticated while it is open.
   *
   * Held in memory for the life of the connection, which is longer than a
   * request holds it. That is the cost of the alternative being worse: without
   * it, logging out closes no socket, and a connection opened before the
   * session ended keeps delivering messages to a browser that has no session
   * any more.
   */
  sessionToken: string;
  subscriptions: Set<string>;
  /** The frames taken and not yet answered: one is answered at a time, in the order they came. */
  answering: Promise<void>;
  waiting: number;
  /** Heartbeats in a row at which its session could not be looked up. */
  unknown: number;
  /** Cleared before each ping, set by the pong; a socket that misses one goes. */
  alive: boolean;
}

/**
 * The chat socket gateway (blueprint 8.3, T-230, D-010).
 *
 * **It delivers; it never decides.** Nothing a member can change happens here:
 * sending, removing, reacting, pinning, muting and leaving all stay on the HTTP
 * surface of T-221, where the database guards already refuse what must be
 * refused. A socket that could also write would be a second place to get those
 * guards right, and two places drift.
 *
 * **Authorisation happens twice: at subscribe, and again at delivery.** A socket
 * is long-lived and membership is not. Someone removed from a group mid-
 * conversation (T-241) must stop receiving it without waiting for a reconnect,
 * so every delivery re-asks the store rather than trusting the subscription —
 * which is the acceptance criterion of this task: *a socket can only ever carry
 * conversations its member participates in*.
 *
 * **A card can change without anybody saying anything (T-232).** When a shared
 * fixture moves, the card is sent again naming the message it hangs on, so the
 * client replaces it in place. The conversation does not move: nobody said a new
 * thing, and a chat that scrolled because a goal was scored would be reporting
 * the goal as if somebody had.
 *
 * **A client that comes back asks for what it missed (T-235).** `subscribe`
 * carries the last sequence it holds, and the answer is a `catch_up` frame sent
 * after the subscription is already live -- so the seam between history and
 * live delivery can overlap but never open.
 *
 * **What arrives comes from Redis, not from this process (T-231).** A message
 * sent through any instance is published once and delivered by whichever
 * instances hold a socket for it. In-process fan-out was never an option: it
 * would work here, work in a one-instance preview, and then silently deliver
 * half the messages the day there are two instances.
 */
@Injectable()
export class ChatGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Chat');
  private readonly server = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_CLIENT_FRAME_BYTES,
    ...PIECES,
  });
  private readonly connections = new Set<Connection>();
  /**
   * Sockets not yet closed, by member. Not read from `connections`: a socket leaves that set when we
   * begin to hang up on it, and its memory goes only when it has closed.
   */
  private readonly held = new Map<string, number>();
  private readonly store: ConversationsStore;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private attachedTo: Server | null = null;
  private unsubscribe: (() => void) | null = null;
  private unwatchFixtures: (() => void) | null = null;
  private readonly pendingCards = new Map<string, ReturnType<typeof setTimeout>>();
  private closing = false;
  /** Whether a round of session look-ups is still under way: the next one waits for a later heartbeat. */
  private checking = false;
  /** Counters since boot, for `GET /health/chat` (T-233). */
  private readonly counts = { delivered: 0, dropped: 0, unauthenticated: 0, origin: 0 };
  private readonly latencies: number[] = [];
  /** Two different values are two processes; that is all it has to be. */
  private readonly instance = randomBytes(4).toString('hex');

  constructor(
    @Inject(PG_POOL) pool: Pool,
    private readonly identity: IdentityService,
    private readonly conversations: ConversationsService,
    private readonly adapters: HttpAdapterHost,
    @Inject(CHAT_BUS) private readonly bus: ChatBus,
    @Inject(FIXTURE_CHANGES) private readonly fixtures: FixtureChanges,
    @Inject(CHAT_GATEWAY_OPTIONS) private readonly options: ChatGatewayOptions,
  ) {
    this.store = new ConversationsStore(pool);
  }

  // -------------------------------------------------------------------------
  // What the rest of the API sees
  // -------------------------------------------------------------------------

  /** Open sockets. The health of the gateway in one number (T-233 reports it). */
  get connectionCount(): number {
    return this.connections.size;
  }

  /** How many subscriptions are held across every open socket. */
  get subscriptionCount(): number {
    let total = 0;
    for (const connection of this.connections) total += connection.subscriptions.size;
    return total;
  }

  /**
   * This instance's socket layer in numbers (T-233).
   *
   * Everything here is *this process*: sockets live on the instance that
   * accepted them, so a fleet has as many of these answers as it has instances
   * and `instance` is how they are told apart. Summing them is the job of
   * whatever scrapes this, not of an endpoint that can only see one.
   */
  health(): ChatHealth {
    return {
      checked_at: new Date().toISOString(),
      instance: this.instance,
      bus: this.bus.state,
      connections: this.connectionCount,
      subscriptions: this.subscriptionCount,
      delivered: this.counts.delivered,
      dropped: this.counts.dropped,
      refused: {
        unauthenticated: this.counts.unauthenticated,
        origin: this.counts.origin,
      },
      latency_ms: percentiles(this.latencies),
    };
  }

  /**
   * Send an event to every socket on this instance that is subscribed to the
   * conversation *and still a participant in it*, and return how many got it.
   *
   * The membership re-check is the point. A subscription is a claim made when it
   * was true; this asks whether it is true now, and ends the subscription with a
   * `dropped` frame when it is not.
   *
   * One lookup per subscribed socket, which for a direct conversation is at most
   * two. T-231, which will call this for every message, is where batching earns
   * its complexity — not here, where the cost is hypothetical.
   */
  async deliver(conversationId: string, event: ChatEvent, publishedAt?: number): Promise<number> {
    const interested = [...this.connections].filter((connection) =>
      connection.subscriptions.has(conversationId),
    );
    if (publishedAt !== undefined && interested.length > 0) {
      // Against the publisher's clock, which is honest about skew rather than
      // hiding it: two instances that disagree show the disagreement here.
      this.latencies.push(Math.max(0, Date.now() - publishedAt));
      if (this.latencies.length > LATENCY_SAMPLES) this.latencies.shift();
    }
    let delivered = 0;
    for (const connection of interested) {
      const row = await this.store.participation(conversationId, connection.userId);
      // `participation` deliberately survives leaving, so that history stays
      // readable afterwards (T-223). Live delivery is the other question, and
      // this is where it has to be asked separately.
      if (row === null || row.left) {
        connection.subscriptions.delete(conversationId);
        this.counts.dropped += 1;
        this.send(connection, {
          type: 'dropped',
          conversation_id: conversationId,
          reason: 'not_a_participant',
        });
        continue;
      }
      this.send(connection, { type: 'event', conversation_id: conversationId, event });
      this.counts.delivered += 1;
      delivered += 1;
    }
    return delivered;
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  async onApplicationBootstrap(): Promise<void> {
    const instance = this.adapters.httpAdapter?.getInstance<{ server?: Server }>();
    const http = instance?.server;
    if (http === undefined) {
      // A testing module with no HTTP server. There is nothing to upgrade, and
      // nothing to deliver to, so this instance does not take from the bus.
      return;
    }
    http.on('upgrade', this.upgrade);
    this.attachedTo = http;
    this.heartbeat = setInterval(() => {
      // Nobody waits for a sweep, so a failure that got out of it would end the process.
      void this.sweep().catch((error: unknown) => {
        this.log.error('chat sweep failed', {
          detail: error instanceof Error ? error.message : String(error),
        });
      });
    }, this.options.heartbeatMs);

    // Every instance hears every broadcast and delivers the ones its own
    // sockets asked for (T-231). The message may have been sent through a
    // different instance entirely; that is the whole point.
    //
    // The bus's subscriber is opened here, outside any request, and its
    // messages arrive in this context: delivery (one participation read per
    // socket) is a member waiting on an answer, so it runs in the request
    // scope and takes the request pool, not the jobs pool `live` needs
    // (T-2077, D-508, rev-2026-12-11-03).
    this.unsubscribe = await this.bus.subscribe(({ conversation_id, event, at }) => {
      void runAsRequest(() => this.deliver(conversation_id, event, at)).catch((error: unknown) => {
        this.log.error('chat delivery failed', {
          conversation: conversation_id,
          detail: error instanceof Error ? error.message : String(error),
        });
      });
    });

    // **Not through Redis.** A fixture change is announced to every instance by
    // Postgres already (T-032, D-034); publishing it on the chat bus as well
    // would deliver every card update once per instance.
    this.unwatchFixtures = await this.fixtures.subscribe((fixtureId) => {
      this.refreshCardsSoon(fixtureId);
    });
  }

  /**
   * Collapse a burst about one fixture into one refresh (T-232).
   *
   * Per fixture rather than globally: two matches kicking off together should
   * not wait for each other.
   */
  private refreshCardsSoon(fixtureId: string): void {
    const pending = this.pendingCards.get(fixtureId);
    if (pending !== undefined) clearTimeout(pending);
    this.pendingCards.set(
      fixtureId,
      setTimeout(() => {
        this.pendingCards.delete(fixtureId);
        void this.refreshCards(fixtureId).catch((error: unknown) => {
          this.log.error('card refresh failed', {
            fixture: fixtureId,
            detail: error instanceof Error ? error.message : String(error),
          });
        });
      }, this.options.cardDebounceMs),
    );
  }

  /**
   * Send the fixture's card again to the conversations watching it.
   *
   * Only conversations some socket on this instance is subscribed to: a
   * fixture change with nobody listening costs one `Set` walk and no query.
   */
  private async refreshCards(fixtureId: string): Promise<void> {
    const watched = new Set<string>();
    for (const connection of this.connections) {
      for (const id of connection.subscriptions) watched.add(id);
    }
    if (watched.size === 0) return;

    const updates = await this.conversations.sharedCardUpdates([...watched], 'fixture', fixtureId);
    for (const update of updates) {
      await this.deliver(update.conversation_id, {
        kind: 'card',
        message_id: update.message_id,
        card: update.card,
      });
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.attachedTo?.off('upgrade', this.upgrade);
    this.attachedTo = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.unwatchFixtures?.();
    this.unwatchFixtures = null;
    for (const timer of this.pendingCards.values()) clearTimeout(timer);
    this.pendingCards.clear();
    for (const connection of [...this.connections]) {
      connection.socket.close(CHAT_CLOSE.GOING_AWAY, 'server shutting down');
    }
    this.connections.clear();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  // -------------------------------------------------------------------------
  // The handshake
  // -------------------------------------------------------------------------

  private readonly upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    // The server hands the socket over without a listener of its own, and a line that breaks while
    // the session is looked up would be an error nobody hears: it ends the process.
    socket.on('error', () => socket.destroy());

    // This gateway is the only upgrade listener on the server, so an upgrade it
    // does not answer would hang until the socket timed out. Say no instead.
    const path = (request.url ?? '').split('?')[0];
    if (path !== CHAT_SOCKET_PATH) {
      refuse(socket, 404, 'Not Found');
      return;
    }
    // The handshake and every frame are a member waiting on an answer: the
    // request pool, as an HTTP request (T-2077, D-508).
    void runAsRequest(() => this.accept(request, socket, head)).catch((error: unknown) => {
      this.log.error('chat socket handshake failed', {
        detail: error instanceof Error ? error.message : String(error),
      });
      refuse(socket, 500, 'Internal Server Error');
    });
  };

  private async accept(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    if (this.closing) {
      refuse(socket, 503, 'Service Unavailable');
      return;
    }

    // A browser always sends `Origin`; a handshake without one cannot be a page
    // acting with somebody else's ambient cookie, which is the attack this
    // check exists for. Present and wrong is refused; absent is allowed, and a
    // client in that position had to obtain the session token by other means.
    const origin = request.headers.origin;
    if (typeof origin === 'string' && !this.options.allowedOrigins.includes(origin)) {
      this.counts.origin += 1;
      this.log.warn('chat socket refused: origin', { origin });
      refuse(socket, 403, 'Forbidden');
      return;
    }

    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    const user = await this.identity.authenticate(token);
    if (user === null || token === undefined) {
      // Refused as HTTP rather than accepted and closed: a connection that was
      // never authenticated should not become a WebSocket in the first place.
      this.counts.unauthenticated += 1;
      refuse(socket, 401, 'Unauthorized');
      return;
    }

    // Counted here and opened below with nothing awaited between, so handshakes that arrive together
    // cannot all pass.
    if ((this.held.get(user.id) ?? 0) >= this.options.maxSocketsPerMember) {
      this.log.warn('chat socket refused: too many for one member');
      refuse(socket, 429, 'Too Many Requests');
      return;
    }

    this.server.handleUpgrade(request, socket, head, (ws) => {
      this.open(ws, { id: user.id, username: user.username }, token);
    });
  }

  private open(socket: WebSocket, user: { id: string; username: string }, token: string): void {
    const connection: Connection = {
      socket,
      userId: user.id,
      username: user.username,
      sessionToken: token,
      subscriptions: new Set(),
      answering: Promise.resolve(),
      waiting: 0,
      unknown: 0,
      alive: true,
    };
    this.connections.add(connection);
    this.held.set(user.id, (this.held.get(user.id) ?? 0) + 1);
    socket.once('close', () => {
      const left = (this.held.get(user.id) ?? 1) - 1;
      if (left > 0) this.held.set(user.id, left);
      else this.held.delete(user.id);
    });

    socket.on('pong', () => {
      connection.alive = true;
    });
    socket.on('message', (data: unknown, isBinary: boolean) => {
      // The library still reads what a socket we are closing had sent.
      if (socket.readyState !== WebSocket.OPEN) return;
      if (isBinary) {
        this.close(connection, CHAT_CLOSE.BAD_PROTOCOL, 'this protocol is text');
        return;
      }
      if (connection.waiting >= MAX_WAITING_FRAMES) {
        this.log.warn('chat socket closed: too many frames at once');
        this.close(connection, CHAT_CLOSE.BAD_PROTOCOL, 'too many frames at once');
        return;
      }
      connection.waiting += 1;
      connection.answering = connection.answering
        .then(() =>
          socket.readyState === WebSocket.OPEN
            ? runAsRequest(() => this.handle(connection, String(data)))
            : undefined,
        )
        .catch((error: unknown) => {
          this.log.error('chat socket frame failed', {
            detail: error instanceof Error ? error.message : String(error),
          });
          this.send(connection, { type: 'error', message: 'That could not be handled.' });
        })
        .finally(() => {
          connection.waiting -= 1;
        });
    });
    const forget = (): void => {
      this.connections.delete(connection);
    };
    socket.on('close', forget);
    socket.on('error', forget);

    this.send(connection, {
      type: 'ready',
      username: user.username,
      at: new Date().toISOString(),
    });
  }

  // -------------------------------------------------------------------------
  // Frames
  // -------------------------------------------------------------------------

  private async handle(connection: Connection, raw: string): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.send(connection, { type: 'error', message: 'That is not a frame.' });
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.send(connection, { type: 'error', message: 'That is not a frame.' });
      return;
    }

    const frame = parsed as { type?: unknown; conversation_id?: unknown; after_seq?: unknown };
    const conversationId =
      typeof frame.conversation_id === 'string' ? frame.conversation_id.toLowerCase() : '';

    if (frame.type === 'unsubscribe') {
      connection.subscriptions.delete(conversationId);
      this.send(connection, { type: 'unsubscribed', conversation_id: conversationId });
      return;
    }
    if (frame.type !== 'subscribe') {
      this.send(connection, { type: 'error', message: 'Unknown frame type.' });
      return;
    }

    const refused = (reason: ChatRefusal): void => {
      this.send(connection, { type: 'refused', conversation_id: conversationId, reason });
    };
    if (!UUID.test(conversationId)) {
      refused('invalid');
      return;
    }

    const after = frame.after_seq;
    if (
      after !== undefined &&
      (typeof after !== 'number' || !Number.isInteger(after) || after < 0)
    ) {
      refused('invalid');
      return;
    }
    if (
      connection.subscriptions.size >= this.options.maxSubscriptions &&
      !connection.subscriptions.has(conversationId)
    ) {
      refused('invalid');
      return;
    }

    const row = await this.store.participation(conversationId, connection.userId);
    if (row === null) {
      // Not "you are not in it": telling somebody a conversation exists is
      // already telling them something about the people in it.
      refused('not_found');
      return;
    }
    if (row.left) {
      // They can still read it (T-223); there is just nothing live to follow.
      refused('not_a_participant');
      return;
    }

    // The subscription goes in **before** the catch-up is read, and that order
    // is the guarantee (T-235). Live first, history second, means a message
    // written in between arrives twice; history first, live second, would mean
    // it arrives never -- and a duplicate the client drops by `seq` is cheap
    // where a missing message is invisible.
    connection.subscriptions.add(conversationId);
    this.send(connection, {
      type: 'subscribed',
      conversation_id: conversationId,
      latest_seq: Number(row.latest_seq),
    });

    if (after === undefined) return;
    const missed = await this.conversations.since(connection.userId, conversationId, after);
    if (missed === null) return;
    this.send(connection, {
      type: 'catch_up',
      conversation_id: conversationId,
      messages: missed.messages,
      more: missed.more,
    });
  }

  private send(connection: Connection, frame: ChatServerFrame): void {
    if (connection.socket.readyState !== WebSocket.OPEN) return;
    // What it does not read is held here, in our memory.
    if (connection.socket.bufferedAmount > this.options.maxUnreadBytes) {
      this.log.warn('chat socket closed: too much left unread');
      this.connections.delete(connection);
      connection.socket.terminate();
      return;
    }
    connection.socket.send(JSON.stringify(frame));
  }

  private close(connection: Connection, code: number, reason: string): void {
    this.connections.delete(connection);
    // One that began to close and never finished would not be asked again.
    if (connection.socket.readyState === WebSocket.OPEN) connection.socket.close(code, reason);
    else connection.socket.terminate();
  }

  /**
   * Every heartbeat: hang up on sockets that stopped answering, and on sockets
   * whose session has since ended. The second is why this does database work at
   * all — a member who logs out should not keep a delivery channel open.
   */
  private async sweep(): Promise<void> {
    // Everybody is asked for a sign of life first: a slow look-up must not eat into the time a
    // socket has for its pong.
    for (const connection of [...this.connections]) {
      if (!connection.alive) {
        this.connections.delete(connection);
        connection.socket.terminate();
        continue;
      }
      connection.alive = false;
      connection.socket.ping();
    }
    if (this.checking) return;
    this.checking = true;
    try {
      for (const connection of [...this.connections]) await this.checkSession(connection);
    } finally {
      this.checking = false;
    }
  }

  private async checkSession(connection: Connection): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('no answer in time')), this.options.sessionCheckMs);
    });
    try {
      const user = await Promise.race([this.identity.authenticate(connection.sessionToken), late]);
      connection.unknown = 0;
      if (user === null) this.close(connection, CHAT_CLOSE.UNAUTHENTICATED, 'session ended');
    } catch (error) {
      // Not known is not ended, so it is asked again at the next heartbeat; but not for ever: the
      // member may have logged out meanwhile. The page comes back when we can say who it is.
      connection.unknown += 1;
      if (connection.unknown >= MAX_UNKNOWN_CHECKS)
        this.close(connection, CHAT_CLOSE.GOING_AWAY, 'session could not be checked');
      this.log.error('chat session check failed', {
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * The middle and the slow end of a sample window, or `null` when nothing has
 * been delivered yet -- which is not the same as zero latency and must not be
 * reported as it.
 */
function percentiles(samples: number[]): ChatHealth['latency_ms'] {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (fraction: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))] ?? 0;
  return { p50: at(0.5), p95: at(0.95), samples: sorted.length };
}

/** Answer an upgrade with a plain HTTP response and hang up. */
function refuse(socket: Duplex, status: number, message: string): void {
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}
