import {
  CONSOLE_MEMBER_FILTERS,
  CONSOLE_MEMBER_QUERY_MAX,
  CONSOLE_MEMBER_REASON_MAX,
  CONSOLE_MEMBER_SORTS,
  type ConsoleMemberFilter,
  type ConsoleMemberSort,
} from '@fmip/contracts/console';

/** What one page of the list asks for, checked. */
export interface MembersQuery {
  query: string;
  filter: ConsoleMemberFilter;
  sort: ConsoleMemberSort;
  page: number;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

/** The sign of an address, as it is also typed on another keyboard and pasted from a link. */
const ADDRESS_SIGN = /[@＠﹫]|%40/i;

/** The database stores no NUL, so what holds one finds nobody. */
const storable = (text: string): boolean => !text.includes('\0');

const one = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);
const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

/**
 * The list's query (T-2288). A name is looked for by any part of it; an
 * address is refused here, since a URL is written into logs: it goes by
 * `POST /console/members/lookup`.
 */
export function checkMembersQuery(raw: Record<string, unknown>): Checked<MembersQuery> {
  const fields: Record<string, string> = {};
  const typed = one(raw['q']) ?? '';
  const query = typeof typed === 'string' ? typed.trim().replace(/^@/, '') : '';
  if (typeof typed !== 'string' || query.length > CONSOLE_MEMBER_QUERY_MAX || !storable(query)) {
    fields['q'] = `A name of at most ${CONSOLE_MEMBER_QUERY_MAX} characters.`;
  } else if (ADDRESS_SIGN.test(query)) {
    fields['q'] = 'An e-mail address is looked up on its own, never in a URL.';
  }
  const filter = one(raw['filter']) ?? 'all';
  if (!isOneOf(CONSOLE_MEMBER_FILTERS, filter)) {
    fields['filter'] = `One of ${CONSOLE_MEMBER_FILTERS.join(', ')}.`;
  }
  const sort = one(raw['sort']) ?? 'joined';
  if (!isOneOf(CONSOLE_MEMBER_SORTS, sort)) {
    fields['sort'] = `One of ${CONSOLE_MEMBER_SORTS.join(', ')}.`;
  }
  const page = one(raw['page']) ?? '1';
  if (typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page)) {
    fields['page'] = 'A page number.';
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: {
      query,
      filter: filter as ConsoleMemberFilter,
      sort: sort as ConsoleMemberSort,
      page: Number(page),
    },
  };
}

/** A member's id as the route takes it; anything else is nobody's, like an unknown one. */
export const isMemberId = (id: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/**
 * `sara@example.org` as `s***@example.org`: always three stars, so the length
 * says nothing. The host stays, since a misspelt one is why a mail never came.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return `${at > 1 ? email[0] : ''}***${email.slice(at)}`;
}

/** One plain address, as registration takes it; anything else finds nobody. */
export function checkLookup(body: unknown): string | null {
  const email =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['email'] : null;
  if (typeof email !== 'string') return null;
  const typed = email.trim();
  return typed.length <= 254 && storable(typed) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typed)
    ? typed
    : null;
}

const field = (body: unknown, name: string): unknown =>
  typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[name] : undefined;

/** An address inside a longer text. */
const HOLDS_ADDRESS = /[^\s@＠﹫]+[@＠﹫][^\s@＠﹫]+\.[^\s@＠﹫]/;
/** Letters that show: neither spaces nor the marks between Persian letters. */
const shown = (text: string): number => text.replace(/[\s\p{Cf}]/gu, '').length;

/**
 * Why an action is made (rule 10): words, never blank, on one member at a
 * time. It is kept for good in two audits, so it holds nobody's address.
 */
export function checkReason(body: unknown): Checked<string> {
  const typed = field(body, 'reason');
  const reason = typeof typed === 'string' ? typed.trim() : '';
  const refused = (why: string): Checked<string> => ({ ok: false, fields: { reason: why } });
  if (shown(reason) < 3 || reason.length > CONSOLE_MEMBER_REASON_MAX || !storable(reason))
    return refused(`Why, in 3 to ${CONSOLE_MEMBER_REASON_MAX} characters.`);
  if (HOLDS_ADDRESS.test(reason)) return refused('A reason holds no e-mail address.');
  return { ok: true, value: reason };
}

/** A change of status: which, why, and the console password typed again. */
export function checkStatusChange(
  body: unknown,
): Checked<{ status: 'active' | 'suspended'; reason: string; password: string }> {
  const reason = checkReason(body);
  const fields = reason.ok ? {} : { ...reason.fields };
  const status = field(body, 'status');
  const password = field(body, 'password');
  if (status !== 'active' && status !== 'suspended') {
    fields['status'] = 'Must be active or suspended.';
  }
  if (typeof password !== 'string' || password === '' || password.length > 200) {
    fields['password'] = 'Your console password.';
  }
  if (!reason.ok || Object.keys(fields).length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: {
      status: status as 'active' | 'suspended',
      reason: reason.value,
      password: password as string,
    },
  };
}
