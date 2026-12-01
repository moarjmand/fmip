import type { BriefingDay, BriefingDigest, FeedItem, FollowingFeed } from '@fmip/contracts';

/**
 * The feed's span as a digest (T-430): the items the feed already ranked,
 * grouped by the day they are about, each by id. It is what a briefing is
 * written from and what the page shows under the prose -- and on a
 * deployment with no model it is the briefing, honest as it is.
 *
 * A member's post goes in as its author and match only (T-2000): its words
 * are another member's, and the briefing has no need of them to say that
 * somebody posted about a match.
 */
export function documentOf(feed: FollowingFeed): BriefingDigest {
  const byDay = new Map<string, FeedItem[]>();
  for (const fed of feed.items) {
    const item: FeedItem = fed.kind === 'panel_post' ? { ...fed, excerpt: '' } : fed;
    const date = item.at.slice(0, 10);
    const day = byDay.get(date);
    if (day === undefined) byDay.set(date, [item]);
    else day.push(item);
  }
  const days: BriefingDay[] = [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => ({ date, items }));
  return {
    since: feed.showing.since,
    until: feed.showing.until,
    followed: feed.showing.followed,
    days,
  };
}

export type Grounding = { ok: true } | { ok: false; reason: string };

/**
 * The gate (T-431): every paragraph of the prose must point at something
 * in the digest -- a team, a competition, a headline, a member who posted
 * -- and every number in it must be a number the digest holds (a score, a
 * confidence, a count, a day). A paragraph that points at nothing is the
 * one that reads more into the feed than it carries.
 */
export function checkBriefing(text: string, digest: BriefingDigest): Grounding {
  const anchors = new Set<string>();
  const numbers = new Set<string>();
  /** Names from the licensed match data only: never a headline, a publisher or a member. */
  const fixtureNames = new Set<string>();
  const addFixtureName = (value: string) => {
    if (value.trim() !== '') fixtureNames.add(value.trim().toLowerCase());
  };
  const add = (value: string | null | undefined) => {
    if (value !== null && value !== undefined && value.trim().length >= 3) {
      anchors.add(value.trim().toLowerCase());
    }
  };
  const addNumber = (value: number | null | undefined) => {
    if (value !== null && value !== undefined && Number.isFinite(value)) numbers.add(String(value));
  };
  for (let n = 0; n <= 5; n += 1) numbers.add(String(n));
  for (const day of digest.days) {
    numbers.add(String(Number(day.date.slice(8, 10))));
    numbers.add(day.date.slice(0, 4));
    for (const item of day.items) {
      switch (item.kind) {
        case 'fixture':
          add(item.home.name);
          add(item.away.name);
          add(item.competition.name);
          addFixtureName(item.home.name);
          addFixtureName(item.away.name);
          addFixtureName(item.competition.name);
          if (item.score !== null) {
            addNumber(item.score.home);
            addNumber(item.score.away);
          }
          break;
        case 'story':
          add(item.headline);
          add(item.source_name);
          break;
        case 'founder_analysis':
          add(item.home.name);
          add(item.away.name);
          addNumber(Math.round(item.confidence * 100));
          addNumber(item.confidence);
          break;
        case 'panel_post':
          add(item.home.name);
          add(item.away.name);
          add(item.author.display_name);
          add(item.author.username);
          break;
      }
      for (const signal of item.because) {
        if (signal.kind === 'discussed') addNumber(signal.participants);
      }
    }
  }

  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  if (paragraphs.length === 0) return { ok: false, reason: 'the briefing is empty' };
  // T-2000: the prose is mailed and pushed, so it never carries anything a
  // reader's client could turn into a link. A club or competition whose own
  // name is shaped like one ("1.FC Köln") is set aside first, and only where
  // it stands alone; nothing else is.
  const dotted = [...fixtureNames].filter((name) => looksLikeAddress(name));
  for (const paragraph of paragraphs) {
    if (looksLikeAddress(dotted.reduce((rest, name) => stripStandalone(rest, name), paragraph))) {
      return { ok: false, reason: 'a paragraph carries a web or e-mail address' };
    }
  }
  const names = [...anchors];
  for (const paragraph of paragraphs) {
    const lower = paragraph.toLowerCase();
    if (!names.some((name) => lower.includes(name))) {
      return {
        ok: false,
        reason: `a paragraph points at nothing in the feed: ${paragraph.slice(0, 60)}`,
      };
    }
  }
  const withoutNames = names.reduce((rest, name) => stripName(rest, name), text);
  for (const match of withoutNames.matchAll(/\d+(?:[.,]\d+)?/g)) {
    const raw = match[0].replace(',', '.');
    if (!numbers.has(raw) && !numbers.has(String(Number(raw)))) {
      return { ok: false, reason: `number not in the feed: ${match[0]}` };
    }
  }
  return { ok: true };
}

/**
 * The shapes of an address (T-2000): a scheme (`://`), `www.`, an `@` before
 * a dotted name, or a bare dotted name ending in a suffix of two or more
 * letters (`example.com`, `bit.ly`). Decimals (`2.5`) and initials (`A.C.`)
 * are not addresses.
 */
export function looksLikeAddress(text: string): boolean {
  return (
    text.includes('://') ||
    /\bwww\./iu.test(text) ||
    /@\s*[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/u.test(text) ||
    /(?<![\p{L}\p{N}_-])(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}(?![\p{L}\p{N}_-])/u.test(text)
  );
}

/** A character that joins a name to an address before it: a label's, or `.`, `@`, `/`. */
const JOINED_BEFORE = /[\p{L}\p{N}_\-.@/]/u;
/** What joins it after: a label's character, or `.`, `@`, `/` with a label's character next. */
const JOINED_AFTER = /^(?:[\p{L}\p{N}_-]|[.@/][\p{L}\p{N}_-])/u;

/**
 * Like `stripName`, but only where the name stands alone (T-2000): an
 * occurrence with a label's character, `.`, `@` or `/` before it, or a
 * label's character or `.`, `@`, `/` and a label's character after it, is
 * part of something longer and is left where it is.
 */
function stripStandalone(text: string, name: string): string {
  const lower = text.toLowerCase();
  const needle = name.toLowerCase();
  let out = '';
  let from = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at === -1) return out + text.slice(from);
    const end = at + needle.length;
    const before = at === 0 ? '' : text.slice(at - 1, at);
    const joined =
      (before !== '' && JOINED_BEFORE.test(before)) || JOINED_AFTER.test(text.slice(end, end + 2));
    out += joined ? text.slice(from, end) : `${text.slice(from, at)} `;
    from = end;
  }
}

/** Every occurrence of a name, case-insensitively, replaced by a space -- without a regular expression, so a name is never a pattern. */
function stripName(text: string, name: string): string {
  const lower = text.toLowerCase();
  const needle = name.toLowerCase();
  let out = '';
  let from = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at === -1) return out + text.slice(from);
    out += `${text.slice(from, at)} `;
    from = at + needle.length;
  }
}
