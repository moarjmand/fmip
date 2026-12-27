import type { SocialLossCause } from '@fmip/contracts';
import { SOCIAL_TIME_ZONE, isoToDay, wallTimeToInstant } from '@fmip/contracts/console';
import { QUIET_FROM_MINUTES, VALIDITY_ENDED, londonDay, slotInstants } from './social-rules';

/**
 * Why an approved post never went out, and how many of those waiting still can
 * (T-2332, D-601): pure, from the slot rules the publisher keeps
 * (`dueSlot`, `withinLimit`) and the slots that were held.
 */

/** A slot of a London day a post took, and when it took it. */
export interface HeldSlot {
  post_day: string;
  slot: number;
  taken_at: Date;
}

/** An approved post that ended unpublished. */
export interface EndedPost {
  state: 'expired' | 'superseded';
  approved_at: Date;
  expires_at: Date;
  last_error: string | null;
  /** The network was asked and refused it. */
  network_refused: boolean;
}

/** A setting's values over time, oldest first; before the first nothing is known of it. */
export type Over<T> = readonly { from: Date; value: T }[];

/** What is known of a post's network over the time it could have gone. */
export interface NetworkPast {
  held: readonly HeldSlot[];
  /** The day's limit; before the first of it the five slots were the only bound. */
  limits: Over<number>;
  /** Whether a person had stopped all publishing. */
  stopped: Over<boolean>;
  /** Since when the network could not be posted to; null while it can, or when nobody looked. */
  down_since: Date | null;
}

interface SlotWindow {
  day: string;
  slot: number;
  from: Date;
  to: Date;
}

const DAY_MS = 86_400_000;
/** The publisher looks for a free slot this often: a shorter time may pass between two looks. */
const TICK_MS = 5 * 60_000;
/** No post is good for longer than this: a bound on the days looked through, whatever a row says. */
export const LONGEST_DAYS = 31;

/**
 * The slots usable between two instants, each with the part of its time that
 * lies between them. A slot can be taken from its time until the next one's,
 * the day's last until the quiet hours, as `dueSlot` gives them out; a part
 * the publisher may never have looked in is no time to go.
 */
export function slotWindows(from: Date, to: Date): SlotWindow[] {
  const windows: SlotWindow[] = [];
  if (to <= from) return windows;
  const last = londonDay(to);
  // Noon to noon, so a clock change never skips a day or names one twice.
  const first = Date.parse(`${londonDay(from)}T12:00:00Z`);
  for (let n = 0; n < LONGEST_DAYS; n += 1) {
    const day = new Date(first + n * DAY_MS).toISOString().slice(0, 10);
    if (day > last) break;
    const starts = slotInstants(day);
    const quiet = wallTimeToInstant(isoToDay(day)!, QUIET_FROM_MINUTES, SOCIAL_TIME_ZONE);
    starts.forEach((start, i) => {
      const end = starts[i + 1] ?? quiet;
      const window = { from: start > from ? start : from, to: end < to ? end : to };
      if (window.to.getTime() - window.from.getTime() >= TICK_MS) {
        windows.push({ day, slot: i + 1, ...window });
      }
    });
  }
  return windows;
}

const valueAt = <T>(over: Over<T>, at: Date): T | null =>
  over.filter((o) => o.from <= at).at(-1)?.value ?? null;

/** Of several blocks, the one nobody chose first: a limit is meant to leave posts behind. */
const BLOCKS = ['not_connected', 'stopped', 'day_full'] as const;
type Block = (typeof BLOCKS)[number];
const foremost = (blocks: readonly Block[]): Block => BLOCKS.find((b) => blocks.includes(b))!;

/** What kept a free slot from being used through all of its time; null when some of it was open. */
function blockOf(w: SlotWindow, past: NetworkPast): Block | null {
  // A fault is noted when the publisher next looks, a tick or two after it began.
  const down =
    past.down_since === null || past.down_since >= w.to
      ? null
      : new Date(Math.max(w.from.getTime(), past.down_since.getTime() - 2 * TICK_MS));
  // The parts of its time between two changes, each long enough to be looked in.
  const changes = [...past.limits, ...past.stopped]
    .map((o) => o.from)
    .concat(down ?? [])
    .filter((at) => at > w.from && at < w.to)
    .sort((a, b) => a.getTime() - b.getTime());
  const starts = [w.from, ...changes];
  const blocks = starts
    .filter((at, i) => (starts[i + 1] ?? w.to).getTime() - at.getTime() >= TICK_MS)
    .map((at): Block | null => {
      if (down !== null && at >= down) return 'not_connected';
      if (valueAt(past.stopped, at) === true) return 'stopped';
      const limit = valueAt(past.limits, at);
      const held = past.held.filter((h) => h.post_day === w.day && h.taken_at <= at);
      return limit !== null && held.length >= limit ? 'day_full' : null;
    });
  return blocks.length === 0 || blocks.includes(null) ? null : foremost(blocks as Block[]);
}

/**
 * Why an approved post ended without going out, from what was on record while
 * it could still go: nothing that happened after its end is a reason.
 */
export function lossCause(post: EndedPost, past: NetworkPast): SocialLossCause {
  if (post.state === 'superseded') return 'forecast_changed';
  if (post.last_error !== VALIDITY_ENDED) return 'check_failed';
  if (post.network_refused) return 'network_refused';
  const windows = slotWindows(post.approved_at, post.expires_at);
  const taken = (w: SlotWindow) =>
    past.held.find((h) => h.post_day === w.day && h.slot === w.slot && h.taken_at < w.to)
      ?.taken_at ?? null;
  const free = windows.filter((w) => taken(w) === null);
  if (free.length === 0) {
    return windows.every((w) => taken(w)! <= post.approved_at) ? 'too_late' : 'crowded';
  }
  const blocks = free.map((w) => blockOf(w, past));
  return blocks.includes(null) ? 'not_recorded' : foremost(blocks as Block[]);
}

/**
 * How many of the posts waiting to go the slots still free leave room for,
 * within the day's limit: the earliest free slots of each day, each to the
 * post that ends first. (A published forecast's verdict may go past the
 * limit; it is not counted on.)
 */
export function roomFor(
  ends: readonly Date[],
  now: Date,
  held: readonly HeldSlot[],
  limit: number,
): number {
  const left = [...ends].filter((end) => end > now).sort((a, b) => a.getTime() - b.getTime());
  const last = left.at(-1);
  if (last === undefined) return 0;
  const used = new Map<string, number>();
  for (const h of held) used.set(h.post_day, (used.get(h.post_day) ?? 0) + 1);
  let room = 0;
  for (const w of slotWindows(now, last)) {
    if ((used.get(w.day) ?? 0) >= limit) continue;
    if (held.some((h) => h.post_day === w.day && h.slot === w.slot)) continue;
    // It must still be good when the publisher looks.
    while (left.length > 0 && left[0]!.getTime() < w.from.getTime() + TICK_MS) left.shift();
    if (left.length === 0) break;
    left.shift();
    used.set(w.day, (used.get(w.day) ?? 0) + 1);
    room += 1;
  }
  return room;
}
