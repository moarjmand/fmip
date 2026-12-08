import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { NotificationKind, NotificationSubject } from '@fmip/contracts';
import {
  NOTIFICATION_CATEGORY_OF,
  NOTIFICATION_DEFAULTS,
  NOTIFICATION_HOURLY_CAP,
  QUIET_HOURS_EXEMPT,
  isNotificationKind,
  notificationLine,
  notificationPath,
} from '@fmip/contracts';
import type { OutboundEmail, OutboundPush } from '../delivery/delivery.port';
import { DeliveryService } from '../delivery/delivery.service';
import {
  type CarriedRecord,
  type DueNotification,
  type MuteRow,
  PostgresNotificationsStore,
  type NewNotification,
  type SubjectOutcomes,
} from './internal/notifications-store';
import { inPool, sendConcurrencyFromEnv } from './internal/send-pool';

export type { DueNotification, SubjectOutcomes } from './internal/notifications-store';

/** What a carrier composes for one due notification: a message per channel, or `null` for a channel it has nothing for. */
export interface OutboundMessages {
  email: OutboundEmail | null;
  push: OutboundPush | null;
}

/** One pass of `carry()`: how many were due, and how many this pass claimed and carried. */
export interface CarryReport {
  due: number;
  carried: number;
}

/** A producer's own words for its kind, richer than the sentence: the briefing sends its prose (T-432). */
export type Composer = (due: DueNotification) => Promise<OutboundMessages | null>;

/**
 * Several due notifications of one member, carried as one message (T-830):
 * a match alert burst -- a goal and a red card in the same minute, three
 * matches scoring at once -- is one push, not three. Given the member's due
 * notifications of the registered kinds, oldest first.
 */
export type BatchComposer = (due: DueNotification[]) => OutboundMessages | null;

/** The web origin an e-mail's link is built on; the same `WEB_BASE_URL` identity uses. */
export const WEB_ORIGIN = Symbol('WEB_ORIGIN');

/**
 * What `drain()` did: how many passes, how many notifications they carried,
 * and why it stopped -- nothing left due (`drained`), a pass that claimed
 * nothing because another carrier had them (`contended`), or a bound
 * (`passes`, `time`), in which case the rest leaves on the timer's next tick.
 */
export interface DrainReport {
  passes: number;
  carried: number;
  stopped: 'drained' | 'contended' | 'passes' | 'time';
}

/** How far one `drain()` may go before it yields (T-837). */
export interface DrainBounds {
  maxPasses: number;
  maxMs: number;
}

/** How often held and missed notifications are carried once they are due (T-330). */
const CARRY_EVERY_MS = 5 * 60_000;
/** The page one `carry()` pass reads. */
export const CARRY_PAGE = 100;
/**
 * One drain's bounds (T-837): 500 pages is 50,000 notifications, and four
 * minutes is under the timer's five, so a run never overlaps the next tick
 * and one carrier cannot hold the process; what is left leaves next time.
 */
export const DRAIN_BOUNDS: DrainBounds = { maxPasses: 500, maxMs: 4 * 60_000 };
/** The push's title; the sentence is its body. */
const PUSH_TITLE = 'Stadiomind';

/**
 * Emitting in-product notifications (blueprint 12.2, T-271).
 *
 * **Emitting must never fail the thing that caused it.** A friend request that
 * succeeded and then threw because a notification could not be written is a
 * friend request the member is told failed, and they will send it again. So
 * `emit` catches, logs and returns — the notification is the consequence, and a
 * consequence that breaks its cause has the relationship backwards.
 *
 * That is a deliberate asymmetry with the rest of this codebase, where a failed
 * write is an error. It is safe here only because nothing depends on a
 * notification existing: the inbox is a convenience over records that are
 * already durable elsewhere.
 *
 * **The block is not checked here.** `notification_block_guard` refuses one
 * whose source the recipient blocked (`PL003`), and this treats that refusal as
 * an ordinary outcome rather than an error. A check in this file would be a
 * second copy of the rule, and it would go stale the moment a block was created
 * between the check and the write.
 */

/** The database's word for "these two must not reach each other". */
const BLOCKED = 'PL003';
/** And Postgres's for "that already exists", which here means "already sent". */
const DUPLICATE = '23505';

export interface EmitRequest {
  /** Who is being told. */
  userId: string;
  kind: NotificationKind;
  subjectType: NotificationSubject;
  subjectId: string;
  /** Who caused it. Omit for an event with no member behind it, like a settlement. */
  sourceId?: string | null;
  /**
   * What counts as the same notification. Omit when there is nothing to say:
   * two messages an hour apart are two notifications.
   */
  dedupeKey?: string | null;
}

/**
 * The instant whose hour the frequency cap counts in (T-2055). Unset, and in
 * production, the database's own `now()` decides, as it does for the row's
 * `created_at`, so the two cannot drift apart. A test pins it, so a burst
 * that happens to straddle the top of the hour is not counted in two windows.
 */
export const NOTIFICATIONS_CAP_CLOCK = Symbol('NOTIFICATIONS_CAP_CLOCK');
export type CapClock = () => Date | null;

/** What happened, for a caller that wants to know and a test that must. */
export type EmitOutcome =
  | 'sent'
  /** Written, but waiting for the member's quiet hours to end (T-273). */
  | 'delayed'
  /** Not written: they had already been told enough times this hour. */
  | 'capped'
  | 'muted'
  | 'duplicate'
  | 'blocked'
  | 'failed';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(NotificationsService.name);
  private readonly composers = new Map<NotificationKind, Composer>();
  private readonly batchComposers = new Map<NotificationKind, BatchComposer>();
  /** How many messages `carry` sends at once (T-836, `NOTIFICATION_SEND_CONCURRENCY`). */
  private readonly sendConcurrency = sendConcurrencyFromEnv();
  private timer: NodeJS.Timeout | null = null;
  /** The timer's drain in progress, so a tick that finds one running does not start a second. */
  private ticking = false;

  constructor(
    private readonly store: PostgresNotificationsStore,
    private readonly delivery: DeliveryService,
    @Inject(WEB_ORIGIN) private readonly webOrigin: string,
    // Optional so a service built by hand in a unit spec needs no clock.
    @Optional()
    @Inject(NOTIFICATIONS_CAP_CLOCK)
    private readonly capClock: CapClock = () => null,
  ) {}

  /**
   * A held notification leaves when its hold ends; a missed one on the next
   * tick. Each tick drains everything due, bounded (T-837): one page a tick
   * was a hundred notifications per five minutes, hours for a large send.
   * Nothing waits on this.
   */
  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      void this.tick();
    }, CARRY_EVERY_MS);
    this.timer.unref();
  }

  /** One timer tick: a bounded drain of everyone's due notifications, never two at once. */
  async tick(): Promise<DrainReport | null> {
    if (this.ticking) return null;
    this.ticking = true;
    try {
      return await this.drain();
    } catch (error) {
      this.log.error(
        `notification.carry_failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    } finally {
      this.ticking = false;
    }
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
  }

  /** A producer with more to say than the sentence registers its own words for its kind (T-432). */
  registerComposer(kind: NotificationKind, compose: Composer): void {
    this.composers.set(kind, compose);
  }

  /**
   * Kinds carried together per member (T-830): every due notification of
   * these kinds for one member in one pass leaves as one message, composed
   * by `compose`. Each is still its own row, claimed and recorded on its own.
   */
  registerBatch(kinds: readonly NotificationKind[], compose: BatchComposer): void {
    for (const kind of kinds) this.batchComposers.set(kind, compose);
  }

  /**
   * Whether this member would receive this kind.
   *
   * The defaults are overlaid here rather than stored per member, so changing
   * one reaches everybody who never chose (T-270). A kind with no stored row is
   * the documented default; a stored row is their own decision and wins.
   */
  async wants(userId: string, kind: NotificationKind): Promise<boolean> {
    const [chosen, categories] = await Promise.all([
      this.store.preference(userId, kind),
      this.store.mutedCategories(userId),
    ]);
    if (categories.has(NOTIFICATION_CATEGORY_OF[kind])) return false;
    // Their own choice either way, then the default. Until T-830 only an
    // "off" was read here, so a kind that is off by default (a panel
    // reaction, a red card) could be switched on in Settings and still never
    // arrive.
    return chosen ?? NOTIFICATION_DEFAULTS[kind];
  }

  /**
   * Tell one member about one thing.
   *
   * Never throws. The outcome says what happened, and every outcome but `failed`
   * is an ordinary day: a member turned this kind off, the same event was
   * already reported, or the two of them cannot reach each other.
   */
  async emit(request: EmitRequest): Promise<EmitOutcome> {
    try {
      if (!(await this.wants(request.userId, request.kind))) return 'muted';
      // A team or competition the member silenced (T-331): what this is about,
      // not what kind it is, so one team goes quiet and football does not.
      if (
        (await this.store.mutedFor(request.userId, request.subjectType, request.subjectId)) !== null
      ) {
        return 'muted';
      }

      // **Dropped, and the inbox still says so.** Over the ceiling nothing new
      // is written -- the tenth message notification in an hour tells a member
      // nothing the ninth did not -- but the newest one of that kind is marked
      // with how many were held behind it. A row per suppressed event would be
      // the flood again with a note attached, and silence would be a lie
      // (rule 3, T-270).
      const cap = NOTIFICATION_HOURLY_CAP[request.kind];
      if (cap !== undefined) {
        const { count, newest } = await this.store.sentThisHour(
          request.userId,
          request.kind,
          this.capClock(),
        );
        if (count >= cap && newest !== null) {
          await this.store.noteHeldBehind(newest);
          return 'capped';
        }
      }

      // **Delayed, never thrown away.** Quiet hours are about *when* somebody is
      // disturbed, not whether they are told: dropping a moderation decision
      // because it landed at two in the morning would be the product deciding a
      // member did not need to know. The row exists now and surfaces when their
      // window ends. The one exception is an administrator's system alert,
      // which is the pager for an outage (T-802, D-096).
      const quietUntil = QUIET_HOURS_EXEMPT.includes(request.kind)
        ? null
        : await this.store.quietUntil(request.userId);

      const entry: NewNotification = {
        userId: request.userId,
        kind: request.kind,
        subjectType: request.subjectType,
        subjectId: request.subjectId,
        sourceId: request.sourceId ?? null,
        dedupeKey: request.dedupeKey ?? null,
        deliverAfter: quietUntil?.toISOString() ?? null,
        heldReason: quietUntil === null ? null : 'your quiet hours',
      };
      const written = await this.store.write(entry);
      if (!written) return 'duplicate';
      return quietUntil === null ? 'sent' : 'delayed';
    } catch (error) {
      const code = (error as { code?: string }).code ?? '';
      // Not a failure: the recipient blocked the source, or the other way
      // round, and the database said so before the row existed (T-270).
      if (code === BLOCKED) return 'blocked';
      if (code === DUPLICATE) return 'duplicate';
      // Anything else is a real fault, logged with what it was about and
      // swallowed, because the event that caused it already happened and must
      // not be undone by its own footnote.
      this.log.error(
        `notification.emit_failed kind=${request.kind} user=${request.userId}`,
        error instanceof Error ? error.stack : String(error),
      );
      return 'failed';
    }
  }

  /**
   * Carry every due notification out of the building, through the delivery
   * port (T-330, T-432).
   *
   * Everything upstream has already decided the member should be told: the
   * row exists, its hold has ended (quiet hours delay, and `due` honours the
   * delay), and it is not muted or capped, or it would not be a row. What is
   * decided here is only that it leaves once. **The claim is written before
   * the send**, unique per notification, so a second carrier -- a retry, a
   * second process, the timer racing a request -- finds it taken and does
   * nothing; deduplicating afterwards from logs is how one retry becomes two
   * e-mails. The outcome on each channel is then recorded once, and an
   * absent channel is an outcome too.
   *
   * **With no channel at all nothing is claimed.** The inbox already says it
   * is the only place a notification exists, and a claim that could only
   * ever say `absent` would be a row per notification for nothing; when a
   * channel arrives, `due` carries the last day and not the month before.
   *
   * The words are the contract's sentence and route, the same the inbox
   * shows, so an e-mail and a push open exactly what the inbox opens; a
   * producer with more to say registers a composer for its kind.
   */
  async carry(scope?: { userIds: string[] }, page = CARRY_PAGE): Promise<CarryReport> {
    if (this.delivery.describe().in_product_only) return { due: 0, carried: 0 };
    // A producer carries its own members at once (a briefing, a campaign);
    // the timer carries everyone's. The scope is who, never what.
    //
    // The page is claimed in one statement and its outcomes recorded in one
    // (T-901, D-106): three round trips a page, where it was about three a
    // notification. The cost is the window: a process that stops mid-page
    // leaves the page's unsent claims unsent (at most once, never twice), a
    // page rather than the sixteen in flight.
    const { due, claimed } = await this.store.claimDue(page, scope?.userIds ?? null);
    return { due, carried: await this.send(claimed) };
  }

  /** A claimed page, sent and recorded; how many were carried. Never throws. */
  private async send(claimed: DueNotification[]): Promise<number> {
    if (claimed.length === 0) return 0;
    // A member's batched kinds leave as one message (T-830); everything else
    // one by one. Each message is a task, and the tasks are sent concurrently,
    // at most `sendConcurrency` at a time (T-836): a push is an HTTPS request
    // to the browser's push service, and one after another a Saturday's
    // kick-off was minutes of waiting on the network.
    const tasks: (() => Promise<CarriedRecord[]>)[] = [];
    const batches = new Map<string, { compose: BatchComposer; items: DueNotification[] }>();
    for (const item of claimed) {
      const batch = isNotificationKind(item.kind) ? this.batchComposers.get(item.kind) : undefined;
      if (batch === undefined) {
        tasks.push(() => this.carryOne(item));
        continue;
      }
      const group = batches.get(item.user_id) ?? { compose: batch, items: [] };
      group.items.push(item);
      batches.set(item.user_id, group);
    }
    for (const { compose, items } of batches.values()) {
      tasks.push(() => this.carryBatch(compose, items));
    }
    const records = (await inPool(tasks, this.sendConcurrency)).flat();
    return this.record(records);
  }

  /**
   * A page's outcomes, in one statement; how many were recorded. If the
   * statement is refused, each is recorded on its own, so one bad row does
   * not lose the page's outcomes. A claim that could not be recorded stays a
   * claim -- at most once, never twice.
   */
  private async record(records: CarriedRecord[]): Promise<number> {
    try {
      await this.store.recordOutcomes(records);
      return records.length;
    } catch (error) {
      this.log.error(
        `notification.record_failed page=${String(records.length)}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    let recorded = 0;
    for (const record of records) {
      try {
        await this.store.recordOutcomes([record]);
        recorded += 1;
      } catch (error) {
        this.log.error(
          `notification.carry_failed notification=${record.id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return recorded;
  }

  /**
   * One claimed notification: composed and sent on every channel; the
   * outcome is returned for the page's record. Never throws: a fault is
   * logged and the rest of the pass goes on.
   */
  private async carryOne(item: DueNotification): Promise<CarriedRecord[]> {
    try {
      let messages: OutboundMessages | null = null;
      try {
        const compose = isNotificationKind(item.kind) ? this.composers.get(item.kind) : undefined;
        messages = compose === undefined ? this.composeLine(item) : await compose(item);
      } catch (error) {
        this.log.error(
          `notification.compose_failed kind=${item.kind} notification=${item.id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
      const outcome = await this.delivery.deliver(messages?.email ?? null, messages?.push ?? null);
      return [{ id: item.id, outcome }];
    } catch (error) {
      this.log.error(
        `notification.carry_failed notification=${item.id}`,
        error instanceof Error ? error.stack : String(error),
      );
      return [];
    }
  }

  /**
   * One member's batched notifications, each already its own claim: sent as
   * one message, and the one outcome returned for every row it carried.
   * Never throws, like `carryOne`.
   */
  private async carryBatch(
    compose: BatchComposer,
    claimed: DueNotification[],
  ): Promise<CarriedRecord[]> {
    try {
      let messages: OutboundMessages | null = null;
      try {
        messages = compose(claimed);
      } catch (error) {
        this.log.error(
          `notification.compose_failed kind=${claimed[0]?.kind ?? ''} batch=${String(claimed.length)}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
      const outcome = await this.delivery.deliver(messages?.email ?? null, messages?.push ?? null);
      // One message, so one outcome, recorded on every notification it carried.
      return claimed.map((item) => ({ id: item.id, outcome }));
    } catch (error) {
      this.log.error(
        `notification.carry_failed member=${claimed[0]?.user_id ?? ''} batch=${String(claimed.length)}`,
        error instanceof Error ? error.stack : String(error),
      );
      return [];
    }
  }

  /**
   * Carry until nothing in scope is due, a page at a time (T-837).
   *
   * `carry()` is one page: a hundred notifications. A carrier that stopped
   * there left a campaign's ten-thousandth member for the timer, which
   * carried a hundred every five minutes -- about eight hours. So pass again
   * while a pass found a full page; each pass claims what it sends before
   * sending it (the claim is `notification_delivery`'s key), so nothing is
   * sent twice however many carriers race, and each pass finds less. A pass
   * that claimed nothing means another carrier holds the rest, and this one
   * stops rather than spin.
   *
   * **Bounded**, so one run cannot hold the process: at most
   * `bounds.maxPasses` pages and `bounds.maxMs` of wall time, checked between
   * pages. What is left is still due, and the timer's next tick carries it.
   *
   * **The next page is claimed while this one sends** (T-901): the claim is
   * one statement, but a burst's claims were still a fifth of a kick-off's
   * minute when each waited for the page before it to finish sending. The
   * next page is claimed only when this one was full and the bounds allow
   * another, and a page once claimed is always sent -- a claim that is never
   * sent would be a notification lost.
   */
  async drain(
    scope?: { userIds: string[] },
    bounds: DrainBounds = DRAIN_BOUNDS,
    clock: () => number = Date.now,
    page = CARRY_PAGE,
  ): Promise<DrainReport> {
    if (this.delivery.describe().in_product_only) {
      return { passes: 1, carried: 0, stopped: 'drained' };
    }
    const started = clock();
    const userIds = scope?.userIds ?? null;
    let passes = 0;
    let carried = 0;
    let stopped: DrainReport['stopped'] | null;
    let current = await this.store.claimDue(page, userIds);
    for (;;) {
      passes += 1;
      if (current.due < page) stopped = 'drained';
      else if (current.claimed.length === 0) stopped = 'contended';
      else if (passes >= bounds.maxPasses) stopped = 'passes';
      else if (clock() - started >= bounds.maxMs) stopped = 'time';
      else stopped = null;
      // Settled either way, so a failed claim is not an unhandled rejection
      // while this page sends; it is thrown after the page is carried.
      const next =
        stopped === null
          ? this.store.claimDue(page, userIds).then(
              (value) => ({ value, error: null }),
              (error: unknown) => ({ value: null, error }),
            )
          : null;
      carried += await this.send(current.claimed);
      if (next === null) break;
      const claimed = await next;
      if (claimed.value === null) {
        throw claimed.error instanceof Error ? claimed.error : new Error(String(claimed.error));
      }
      current = claimed.value;
    }
    if (stopped === 'passes' || stopped === 'time') {
      this.log.warn(
        `notification.drain_bounded stopped=${stopped} passes=${String(passes)} carried=${String(carried)}`,
      );
    }
    return { passes, carried, stopped: stopped ?? 'drained' };
  }

  /** The sentence and the route, as the inbox shows them; a route that cannot be opened is left out of the e-mail and sends the push to the inbox. */
  private composeLine(due: DueNotification): OutboundMessages | null {
    if (!isNotificationKind(due.kind)) return null;
    const line = notificationLine({ kind: due.kind, source: due.source, headline: due.headline });
    const path = notificationPath(due.locale, {
      subject_type: due.subject_type as NotificationSubject,
      subject_id: due.subject_id,
      subject_label: due.subject_label,
      kind: due.kind,
    });
    return {
      // A correct pick's share invitation (T-1723, D-351) goes to the inbox and
      // push only: the maintainer chose not to e-mail it (2026-11-03).
      email:
        due.kind === 'prediction_settled'
          ? null
          : {
              to: due.email,
              subject: line,
              text: path === null ? line : `${line}\n\n${this.webOrigin}${path}`,
            },
      push: {
        userId: due.user_id,
        title: PUSH_TITLE,
        body: line,
        url: path ?? `/${due.locale}/notifications`,
      },
    };
  }

  /** Where the notifications of one kind about each subject went, per channel (T-802). */
  outcomesFor(kind: NotificationKind, subjectIds: string[]): Promise<Map<string, SubjectOutcomes>> {
    return this.store.outcomesFor(kind, subjectIds);
  }

  /** The inbox itself (T-272). Only what is deliverable now; held ones wait. */
  inbox(userId: string, limit: number) {
    return this.store.inbox(userId, limit);
  }

  unread(userId: string): Promise<number> {
    return this.store.unreadCount(userId);
  }

  readAll(userId: string): Promise<number> {
    return this.store.readAll(userId);
  }

  read(notificationId: string, userId: string): Promise<boolean> {
    return this.store.read(notificationId, userId);
  }

  mutedKinds(userId: string): Promise<Set<string>> {
    return this.store.mutedKinds(userId);
  }

  chosenKinds(userId: string): Promise<Set<string>> {
    return this.store.chosenKinds(userId);
  }

  // --- mutes (T-331) ----------------------------------------------------

  mutes(userId: string): Promise<MuteRow[]> {
    return this.store.mutes(userId);
  }

  mute(userId: string, scope: string, target: string): Promise<'muted' | 'unknown'> {
    return this.store.mute(userId, scope, target);
  }

  unmute(userId: string, scope: string, target: string): Promise<boolean> {
    return this.store.unmute(userId, scope, target);
  }

  setPreference(userId: string, kind: NotificationKind, inProduct: boolean): Promise<void> {
    return this.store.setPreference(userId, kind, inProduct);
  }

  quietHours(userId: string): Promise<{ starts_at: string; ends_at: string } | null> {
    return this.store.quietHours(userId);
  }

  setQuietHours(userId: string, starts: string, ends: string): Promise<void> {
    return this.store.setQuietHours(userId, starts, ends);
  }

  clearQuietHours(userId: string): Promise<void> {
    return this.store.clearQuietHours(userId);
  }

  /**
   * Tell several members about one thing.
   *
   * Sequential rather than `Promise.all`, and the reason is the blast radius: a
   * group of two hundred would otherwise open two hundred connections at once
   * for the least important write in the product. The cause has already
   * committed, so nothing is waiting on this.
   */
  async emitMany(requests: EmitRequest[]): Promise<EmitOutcome[]> {
    const outcomes: EmitOutcome[] = [];
    for (const request of requests) outcomes.push(await this.emit(request));
    return outcomes;
  }

  /**
   * Tell a whole audience about one thing, in one statement (T-835).
   *
   * The same rules as `emit` -- the switch, the category, team and
   * competition mutes, quiet hours delaying and never dropping, the dedupe
   * key -- applied by the database to every member at once
   * (`writeForAudience`), instead of five queries a member. A match alert to
   * ten thousand followers is one insert, not fifty thousand round trips.
   *
   * Sourceless only: a notification with a source can be refused by a block,
   * and one refusal would abort the statement, so those go through `emit`.
   * A kind with an hourly cap also goes one by one, because the cap is a
   * per-member count and a note on the newest row. Like `emit`, it never
   * throws; unlike `emit`, a failure is `null`, because the caller -- a
   * queued job -- can try the whole audience again and must know to.
   *
   * Returns the members written, split into those who may be carried now and
   * those whose quiet hours hold theirs.
   */
  async emitToAudience(
    request: Omit<EmitRequest, 'userId' | 'sourceId'>,
    userIds: string[],
  ): Promise<{ now: string[]; delayed: string[] } | null> {
    const told = { now: [] as string[], delayed: [] as string[] };
    if (userIds.length === 0) return told;
    if (NOTIFICATION_HOURLY_CAP[request.kind] !== undefined) {
      const outcomes = await this.emitMany(userIds.map((userId) => ({ ...request, userId })));
      outcomes.forEach((outcome, index) => {
        const userId = userIds[index];
        if (userId === undefined) return;
        if (outcome === 'sent') told.now.push(userId);
        if (outcome === 'delayed') told.delayed.push(userId);
      });
      return told;
    }
    try {
      const written = await this.store.writeForAudience({
        userIds,
        kind: request.kind,
        category: NOTIFICATION_CATEGORY_OF[request.kind],
        wantedByDefault: NOTIFICATION_DEFAULTS[request.kind],
        subjectType: request.subjectType,
        subjectId: request.subjectId,
        dedupeKey: request.dedupeKey ?? null,
        quietHoursHold: !QUIET_HOURS_EXEMPT.includes(request.kind),
      });
      for (const row of written) (row.now ? told.now : told.delayed).push(row.userId);
    } catch (error) {
      this.log.error(
        `notification.emit_failed kind=${request.kind} audience=${String(userIds.length)}`,
        error instanceof Error ? error.stack : String(error),
      );
      return null;
    }
    return told;
  }
}
