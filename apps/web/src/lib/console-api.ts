// Server-side only: `next/headers` has no client build, so an import from a
// client component fails at build time, which is the guard we want.
import { cookies } from 'next/headers';
import { cache } from 'react';
import type {
  ApiError,
  ConsoleAuditBy,
  ConsoleAuditPage,
  ConsoleBoardCard,
  ConsoleCalendar,
  ConsoleCalendarPush,
  ConsoleCanvas,
  ConsoleCanvasKey,
  ConsoleChecklist,
  ConsoleCommand,
  ConsoleConversation,
  ConsoleCrewActsResponse,
  ConsoleCrewContactsResponse,
  ConsoleCrewMemberResponse,
  ConsoleCrewResponse,
  ConsoleHeartbeat,
  ConsoleInvitationView,
  ConsoleMe,
  ConsoleMemberResponse,
  ConsoleMembersResponse,
  ConsoleRequestCounts,
  ConsoleRequestList,
  ConsoleRequestStatus,
  ConsoleModelReport,
  ConsoleServerRange,
  ConsoleServerReport,
  ConsoleSiteOrderResponse,
  ConsoleRobotResponse,
  ConsoleRobotsResponse,
  ConsoleSiteResponse,
  ConsoleSnapshotResponse,
  SocialConsoleView,
  SocialConsoleWaiting,
  SocialInsightsView,
} from '@fmip/contracts';
import { consoleBase } from './console-base';
import type { ConsoleLang } from './console-lang';

/**
 * The agents console's calls to the API (D-340), made by the web server with
 * the console's own cookie, `fmip_console`, which lives on the console's
 * host only. The browser never calls the API for the console.
 */

export const CONSOLE_COOKIE = 'fmip_console';
/**
 * Its name in the browser on the console's own host (T-2418). The public site
 * is the parent domain, and a script there could plant a cookie the console's
 * host receives; a browser refuses one named `__Host-` unless this host set
 * it, over HTTPS, for every path and no domain.
 */
export const CONSOLE_HOST_COOKIE = `__Host-${CONSOLE_COOKIE}`;
const API_BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3001';

export type ConsoleResult<T> =
  | { ok: true; status: number; data: T; setCookie: string | null }
  | { ok: false; status: number; error: ApiError | null; setCookie: string | null };

/**
 * The cookie's name and path here. The plain name stays where `__Host-` cannot
 * be: over plain HTTP, and under a path of the site's own host (D-341).
 */
async function browserCookie(): Promise<{ name: string; path: string; secure: boolean }> {
  const base = await consoleBase();
  const secure = process.env.NODE_ENV === 'production';
  return {
    name: secure && base === '' ? CONSOLE_HOST_COOKIE : CONSOLE_COOKIE,
    path: base || '/',
    secure,
  };
}

async function cookieHeader(): Promise<string | undefined> {
  const { name } = await browserCookie();
  const value = (await cookies()).get(name)?.value;
  return value === undefined || value === ''
    ? undefined
    : `${CONSOLE_COOKIE}=${encodeURIComponent(value)}`;
}

export async function consoleCall<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ConsoleResult<T>> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const cookie = await cookieHeader();
  if (cookie !== undefined) headers.cookie = cookie;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/console/${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, status: 0, error: null, setCookie: null };
  }
  const setCookie = response.headers.get('set-cookie');
  const text = await response.text();
  let json: unknown = null;
  try {
    json = text === '' ? null : (JSON.parse(text) as unknown);
  } catch {
    json = null;
  }
  if (response.ok) return { ok: true, status: response.status, data: json as T, setCookie };
  const error =
    typeof json === 'object' && json !== null && 'error' in json ? (json as ApiError) : null;
  return { ok: false, status: response.status, error, setCookie };
}

/**
 * A call whose answer is passed on as the API sent it, streamed: the
 * requests' pictures (T-1731), up and down. `null` when the API did not
 * answer.
 */
export async function consoleRaw(
  path: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: BodyInit;
    signal?: AbortSignal;
  } = {},
): Promise<Response | null> {
  const headers: Record<string, string> = { ...init.headers };
  const cookie = await cookieHeader();
  if (cookie !== undefined) headers.cookie = cookie;
  try {
    return await fetch(`${API_BASE_URL}/console/${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body,
      cache: 'no-store',
      signal: init.signal,
    });
  } catch {
    return null;
  }
}

/** The `fmip_console` value from the API's `Set-Cookie`, and its age; `null` when it set none. */
export function parseConsoleSetCookie(
  header: string | null,
): { value: string; maxAge: number } | null {
  if (header === null) return null;
  const match = new RegExp(`(?:^|,\\s*)${CONSOLE_COOKIE}=([^;]*)`).exec(header);
  if (match === null) return null;
  const maxAge = /Max-Age=(\d+)/i.exec(header.slice(match.index));
  let value = match[1] ?? '';
  try {
    value = decodeURIComponent(value);
  } catch {
    value = '';
  }
  return { value, maxAge: maxAge === null ? 0 : Number(maxAge[1]) };
}

/**
 * Mirrors the API's console cookie onto the console's host: host-only, strict,
 * and only under the console's base path when it shares a host (D-341). A
 * sign-out carries the same marks: a browser ignores a `__Host-` cookie without
 * them, its end included, so `cookies().delete` would leave it there.
 */
export async function applyConsoleCookie(header: string | null): Promise<void> {
  const parsed = parseConsoleSetCookie(header);
  if (parsed === null) return;
  const over = parsed.maxAge <= 0 || parsed.value === '';
  (await cookies()).set({
    ...(await browserCookie()),
    value: over ? '' : parsed.value,
    httpOnly: true,
    sameSite: 'strict',
    maxAge: over ? 0 : parsed.maxAge,
  });
}

export const consoleMe = () => consoleCall<ConsoleMe>('me');
export const consoleSnapshot = () => consoleCall<ConsoleSnapshotResponse>('snapshot');
/**
 * The computer's heartbeat (T-1906): the newest snapshot's arrival and the
 * queue's counts, without the snapshot. Asked once a request, whoever asks
 * (the frame, and the pages that word it themselves).
 */
export const consoleHeartbeat = cache(() => consoleCall<ConsoleHeartbeat>('heartbeat'));
export const consoleCommands = () => consoleCall<{ commands: ConsoleCommand[] }>('commands');
export const consoleBoard = () => consoleCall<{ cards: ConsoleBoardCard[] }>('board');
export const consoleAudit = (by: ConsoleAuditBy, page: number) =>
  consoleCall<ConsoleAuditPage>(`audit?by=${by}&page=${page}`);
/** The forecast model's page (T-1729): the published version, its accuracy, and shadow. */
export const consoleModel = () => consoleCall<ConsoleModelReport>('model');
export const consoleServer = (range: ConsoleServerRange) =>
  consoleCall<ConsoleServerReport>(`server?range=${range}`);
/** The site's settings (T-2303), with teams and competitions named in the console's language. */
export const consoleSite = (lang: ConsoleLang) =>
  consoleCall<ConsoleSiteResponse>(`site?locale=${lang}`);
/** The competitions' order (T-2307): the default one, or a language's own. */
export const consoleSiteOrder = (of: string | null, lang: ConsoleLang) =>
  consoleCall<ConsoleSiteOrderResponse>(
    `site/order?locale=${lang}${of === null ? '' : `&for=${encodeURIComponent(of)}`}`,
  );
/** The site's robots (T-2363): all of them, and one with a page of its answers. */
export const consoleRobots = () => consoleCall<ConsoleRobotsResponse>('robots');
export const consoleRobot = (name: string, query: string, lang: ConsoleLang) =>
  consoleCall<ConsoleRobotResponse>(
    `robots/${encodeURIComponent(name)}?locale=${lang}${query === '' ? '' : `&${query}`}`,
  );
/** The robot crew (T-2465): all of them, one of them, what they did, and whom they speak with. */
export const consoleCrew = () => consoleCall<ConsoleCrewResponse>('crew');
export const consoleCrewMember = (name: string) =>
  consoleCall<ConsoleCrewMemberResponse>(`crew/members/${encodeURIComponent(name)}`);
export const consoleCrewActs = (query: string) =>
  consoleCall<ConsoleCrewActsResponse>(`crew/acts${query === '' ? '' : `?${query}`}`);
export const consoleCrewContacts = () =>
  consoleCall<ConsoleCrewContactsResponse>('crew/contacts');
/** The site's members (T-2288): a page of the list, and one of them. */
export const consoleMembers = (query: string) =>
  consoleCall<ConsoleMembersResponse>(`members${query}`);
export const consoleMember = cache((id: string) =>
  consoleCall<ConsoleMemberResponse>(`members/${encodeURIComponent(id)}`),
);
/** An agent's conversation (T-1722): the newest page, or the one before `before`. */
export const consoleConversation = (agent: string, before?: string) =>
  consoleCall<ConsoleConversation>(
    `agents/${encodeURIComponent(agent)}/messages${
      before === undefined ? '' : `?before=${encodeURIComponent(before)}`
    }`,
  );
/** The teammate requests (T-1728): all, or one status, each with its history. */
/** The requests, one status or all, one filer's (by username, T-1831) or everyone's. */
export const consoleRequests = (status?: ConsoleRequestStatus, by?: string) => {
  const query = new URLSearchParams();
  if (status !== undefined) query.set('status', status);
  if (by !== undefined) query.set('by', by);
  const q = query.toString();
  return consoleCall<ConsoleRequestList>(`requests${q === '' ? '' : `?${q}`}`);
};
/** The counts alone, for the navigation's badge. */
export const consoleRequestCounts = () => consoleCall<ConsoleRequestCounts>('requests/counts');
export const consoleInvitation = (token: string) =>
  consoleCall<ConsoleInvitationView>(`invitations/${encodeURIComponent(token)}`);
/** The calendar (T-1788, D-391): every event, the subscriptions, the reminders sent, today by the team's clock. */
export const consoleCalendar = () => consoleCall<ConsoleCalendar>('calendar');
/** Whether reminders can reach a browser here, and how many of this person's are on. */
export const consoleCalendarPush = () => consoleCall<ConsoleCalendarPush>('calendar/push');
/** The social posts' tab (T-1836, D-427): queue, history, switch, levels, the key's record (never the key), trail. */
export const consoleSocial = () => consoleCall<SocialConsoleView>('social');
/** What waits for approval, a count and a deadline: the overview's (T-2209). */
export const consoleSocialWaiting = () => consoleCall<SocialConsoleWaiting>('social/waiting');
/** How the published posts were received (T-2334, D-601). */
export const consoleSocialInsights = () => consoleCall<SocialInsightsView>('social/insights');
/** The pre-launch checklist (T-1840, D-428): both lists, their items, notes and history, and the people. */
export const consoleChecklist = () => consoleCall<ConsoleChecklist>('checklist');
/**
 * One business model canvas (T-1856, D-441; T-1872, D-448: Claude's or the
 * teammate's): live cards in block order, the bin, the newest changes, the people.
 */
export const consoleCanvas = (canvas: ConsoleCanvasKey = 'claude') =>
  consoleCall<ConsoleCanvas>(`canvas?canvas=${encodeURIComponent(canvas)}`);
