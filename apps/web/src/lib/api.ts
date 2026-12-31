import type {
  AgainstRobotsResponse,
  AdminIncidentResponse,
  IncidentSwitchesResponse,
  CoachPage,
  GroupAppealResponse,
  GroupHistoryResponse,
  GroupInviteLinksResponse,
  GroupModerationView,
  InviteLinkPreviewResponse,
  AchievementsResponse,
  FriendPredictionsResponse,
  GroupDiscussionsResponse,
  PanelLatestResponse,
  SavedArticlesResponse,
  ActivityReport,
  AdminAlertsReport,
  AdminCompetitionsResponse,
  AdminOverview,
  HeldLocalesResponse,
  LocaleHoldListResponse,
  RatingThresholdListResponse,
  FailureCountsReport,
  RateLimitsReport,
  WatchdogReport,
  AudiencesResponse,
  CampaignsResponse,
  AdminUsersResponse,
  ApiError,
  AskResponse,
  BriefingResponse,
  AuditResponse,
  CareerPointsResponse,
  ContributorStatusResponse,
  NewsSourcesResponse,
  BroadcastersResponse,
  BlocksResponse,
  DataQualityReport,
  ChatHealth,
  CommunityConsensusResponse,
  CompetitionContext,
  CompetitionPage,
  CompetitionTable,
  TableCount,
  CompetitionDirectoryResponse,
  MomentsResponse,
  HighlightsResponse,
  CompetitionsResponse,
  ConsensusListResponse,
  ConversationPage,
  ConversationSearchResponse,
  ConversationsResponse,
  CrewResponse,
  CountriesResponse,
  FirstRunResponse,
  FixtureEvaluationsResponse,
  FollowedEntity,
  FollowSuggestionsResponse,
  EntityNewsResponse,
  FixtureNewsResponse,
  FollowingFeed,
  FollowingResponse,
  ForecastSummaryListResponse,
  ForecastVersionsResponse,
  FounderAnalysesResponse,
  FounderAnalysisResponse,
  FollowedMembersResponse,
  FriendRequestsResponse,
  FriendStatusResponse,
  FriendsResponse,
  GroupInvitesResponse,
  GroupJoinRequestsResponse,
  GroupPollsResponse,
  GroupPredictionComparisonResponse,
  GroupResponse,
  GroupsResponse,
  HealthReport,
  IngestionHealth,
  KeyPlayers,
  LeaderboardResponse,
  LiveHealth,
  CommunityAnalysesResponse,
  CommunityAnalysisWorkspace,
  CommunitySubmission,
  ContributorFlagListResponse,
  ContributorListResponse,
  MatchCentre,
  MatchSummaryResponse,
  MatchViewing,
  MemberModerationHistory,
  ModerationQueueResponse,
  DebateListResponse,
  BreakingListResponse,
  BreakingNewsResponse,
  FeaturedMatchesResponse,
  HomepageFeatureListResponse,
  FixtureNoteListResponse,
  MatchPanelPage,
  NewsCoverageReport,
  CandidateRecordsResponse,
  AccuracyPeriod,
  AdminModelAccuracyResponse,
  PublicModelAccuracyResponse,
  ModelUpsetResponse,
  NewsSectionResponse,
  NotificationSettings,
  PushState,
  NotificationsResponse,
  OwnProfile,
  OwnStandingResponse,
  PanelListResponse,
  PanelPermission,
  PlatformRules,
  PlayerPage,
  PlayerProviderSeasons,
  TeamSeasonStats,
  PlayerTransfers,
  PopularTeamsResponse,
  PowerIndexResponse,
  PredictionHistoryResponse,
  OwnPredictionHistoryResponse,
  OwnPredictionShareResponse,
  PendingPick,
  PendingPickResponse,
  PublicPredictionShareResponse,
  PredictionResponse,
  ProfileView,
  RatingHistoryResponse,
  MyRatingResponse,
  RatingResponse,
  ScoresResponse,
  FollowStatus,
  MatchRobotsResponse,
  RobotResponse,
  RobotsResponse,
  SearchResponse,
  SessionResponse,
  StoryPage,
  TeamPage,
  TeamTransfers,
  TerritoriesResponse,
  ViewingTerritoryResponse,
  ViewingBatchResponse,
  ViewingCompetitionsResponse,
  ViewingUpcomingResponse,
  TeamsResponse,
  TranslationDesk,
  TranslationQueue,
} from '@fmip/contracts';
import { headers as requestHeaders } from 'next/headers';
import { unstable_rethrow } from 'next/navigation';
import { READER_LOCALE_HEADER, withLocale, withReaderLocale } from '@/lib/locale-query';

const API_BASE_URL = process.env.API_BASE_URL ?? 'http://127.0.0.1:3001';

/**
 * The API's own reachability, as seen from the web app.
 *
 * `unreachable` is a state, not an error to swallow: rule 3 says a missing
 * answer is labelled, never faked. The caller renders the difference.
 */
export type ApiHealth = { reachable: true; report: HealthReport } | { reachable: false };

/** `GET /admin/overview` (T-070): the operator's view; 401/403 come back as results. */
export function fetchAdminOverview(cookie: string | undefined): Promise<ApiResult<AdminOverview>> {
  return apiRequest<AdminOverview>('/admin/overview', cookie === undefined ? {} : { cookie });
}

/** `GET /admin/competitions` (T-1162): every competition in the order readers meet them. Administrators only. */
export function fetchAdminCompetitions(
  cookie: string | undefined,
  /** A language's own order (T-1391, D-207); `null`: the default one. */
  orderLocale: string | null = null,
): Promise<ApiResult<AdminCompetitionsResponse>> {
  return apiRequest<AdminCompetitionsResponse>(
    withLocale('/admin/competitions', orderLocale ?? undefined),
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /incident-switches` (T-2016, D-488): whether the chat and the match
 * panels take posts now. Public; a composer says "posting is paused" before
 * Submit rather than after.
 */
export function fetchIncidentSwitches(): Promise<ApiResult<IncidentSwitchesResponse>> {
  return apiRequest<IncidentSwitchesResponse>('/incident-switches');
}

/** `GET /admin/incident` (T-2016): the switches and the hidden stories. Administrators only. */
export function fetchAdminIncident(
  cookie: string | undefined,
): Promise<ApiResult<AdminIncidentResponse>> {
  return apiRequest<AdminIncidentResponse>(
    '/admin/incident',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /locale-holds` (T-1163, D-155): the languages held back now. Public. */
export function fetchHeldLocales(): Promise<ApiResult<HeldLocalesResponse>> {
  return apiRequest<HeldLocalesResponse>('/locale-holds');
}

/** `GET /admin/locale-holds` (T-1163): every hold, newest first. Administrators only. */
export function fetchLocaleHolds(
  cookie: string | undefined,
): Promise<ApiResult<LocaleHoldListResponse>> {
  return apiRequest<LocaleHoldListResponse>(
    '/admin/locale-holds',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/rating-thresholds` (T-1160, D-152): every threshold version, newest first. Administrators only. */
export function fetchRatingThresholds(
  cookie: string | undefined,
): Promise<ApiResult<RatingThresholdListResponse>> {
  return apiRequest<RatingThresholdListResponse>(
    '/admin/rating-thresholds',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/health/watchdog` (T-801): every condition, its threshold and state, and the newest transitions. */
export function fetchWatchdog(cookie: string | undefined): Promise<ApiResult<WatchdogReport>> {
  return apiRequest<WatchdogReport>(
    '/admin/health/watchdog',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/health/failures?hours=` (T-803): 5xx per route and failed jobs per queue, per hour. */
export function fetchFailureCounts(
  hours: number,
  cookie: string | undefined,
): Promise<ApiResult<FailureCountsReport>> {
  return apiRequest<FailureCountsReport>(
    `/admin/health/failures?hours=${String(hours)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/health/alerts` (T-802): the channels the alerts leave by, and where each went. */
/** Every write's ceiling or its reason for none, with refusals per day (T-811), admin only. */
export function fetchRateLimits(cookie: string | undefined): Promise<ApiResult<RateLimitsReport>> {
  return apiRequest<RateLimitsReport>('/admin/rate-limits', cookie === undefined ? {} : { cookie });
}

export function fetchAdminAlerts(
  cookie: string | undefined,
): Promise<ApiResult<AdminAlertsReport>> {
  return apiRequest<AdminAlertsReport>(
    '/admin/health/alerts',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/activity?days=` (T-807): counts per UTC day, aggregates only. */
export function fetchActivity(
  days: number,
  cookie: string | undefined,
): Promise<ApiResult<ActivityReport>> {
  return apiRequest<ActivityReport>(
    `/admin/activity?days=${String(days)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/audiences` (T-332): saved filters with their live sizes. */
export function fetchAudiences(cookie: string | undefined): Promise<ApiResult<AudiencesResponse>> {
  return apiRequest<AudiencesResponse>('/admin/audiences', cookie === undefined ? {} : { cookie });
}

/** `GET /admin/campaigns` (T-332): every campaign with its send, if it was sent. */
export function fetchCampaigns(cookie: string | undefined): Promise<ApiResult<CampaignsResponse>> {
  return apiRequest<CampaignsResponse>('/admin/campaigns', cookie === undefined ? {} : { cookie });
}

/** `GET /admin/users?q=` (T-070). */
export function fetchAdminUsers(
  query: string,
  cookie: string | undefined,
): Promise<ApiResult<AdminUsersResponse>> {
  return apiRequest<AdminUsersResponse>(
    `/admin/users?q=${encodeURIComponent(query)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/audit` (T-070), newest first. */
export function fetchAudit(
  cookie: string | undefined,
  memberId?: string,
): Promise<ApiResult<AuditResponse>> {
  // T-1164: `member` narrows the log to the rows about one account.
  const query = memberId === undefined ? '' : `?member=${encodeURIComponent(memberId)}&limit=200`;
  return apiRequest<AuditResponse>(`/admin/audit${query}`, cookie === undefined ? {} : { cookie });
}

/** `GET /admin/contributors/:username` (T-250): eligibility and the grant. Moderators and administrators. */
export function fetchContributorStatus(
  username: string,
  cookie: string | undefined,
): Promise<ApiResult<ContributorStatusResponse>> {
  return apiRequest<ContributorStatusResponse>(
    `/admin/contributors/${encodeURIComponent(username)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /users/:username/points` (T-054): a member's Career Points ledger summary. */
export function fetchCareerPoints(username: string): Promise<ApiResult<CareerPointsResponse>> {
  return apiRequest<CareerPointsResponse>(`/users/${encodeURIComponent(username)}/points`);
}

/** `GET /admin/news-sources` (T-1015): every news source, carried first; administrators only. */
export function fetchNewsSources(
  cookie: string | undefined,
): Promise<ApiResult<NewsSourcesResponse>> {
  return apiRequest<NewsSourcesResponse>('/admin/news-sources', { cookie });
}

/** The group directory: public and discoverable only (blueprint 8.2, T-242). */
export function fetchGroups(
  term: string,
  cookie: string | undefined,
  filters: { language?: string; team?: string; competition?: string } = {},
): Promise<ApiResult<GroupsResponse>> {
  // The directory's filters (T-1022) pass through; the API reads what it can.
  const params = new URLSearchParams();
  if (term !== '') params.set('q', term);
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  const query = params.size === 0 ? '' : `?${params.toString()}`;
  return apiRequest<GroupsResponse>(`/groups${query}`, cookie === undefined ? {} : { cookie });
}

/**
 * What following an invite link would do (T-1021, D-132). 404 covers "no such
 * link" and "a dead link to a group nobody may find"; a dead link to a group
 * that can be found answers 200 with its `state`.
 */
export function fetchInviteLinkPreview(
  token: string,
  cookie: string | undefined,
): Promise<ApiResult<InviteLinkPreviewResponse>> {
  return apiRequest<InviteLinkPreviewResponse>(
    `/group-invite-links/${encodeURIComponent(token)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** One group. 404 covers "no such group" and "you may not know it is there". */
export function fetchGroup(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupResponse>> {
  return apiRequest<GroupResponse>(
    `/groups/${encodeURIComponent(slug)}`,
    cookie === undefined ? {} : { cookie },
  );
}

export function fetchMyGroups(cookie: string | undefined): Promise<ApiResult<GroupsResponse>> {
  return apiRequest<GroupsResponse>('/me/groups', cookie === undefined ? {} : { cookie });
}

/**
 * The public match discussion (T-251).
 *
 * **No cookie.** Reading is open to everybody, and sending a session here would
 * make the response viewer-specific for no reason — the panel is the same
 * document for a guest and for a contributor, and only `fetchPanelPermission`
 * differs between them.
 */
export function fetchMatchPanel(
  fixtureId: string,
  cursor?: string,
): Promise<ApiResult<MatchPanelPage>> {
  const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  return apiRequest<MatchPanelPage>(`/fixtures/${fixtureId}/panel${query}`);
}

/**
 * Whom the viewer follows (T-252), fetched once for a whole page.
 *
 * One request and a set of usernames, rather than a follow-status call per
 * author: a panel with a dozen contributors on it would otherwise cost a dozen
 * round trips to draw a dozen buttons.
 */
export function fetchFollowedMembers(
  cookie: string | undefined,
): Promise<ApiResult<FollowedMembersResponse>> {
  return apiRequest<FollowedMembersResponse>(
    '/me/followed-members',
    cookie === undefined ? {} : { cookie },
  );
}

/** The viewer's inbox (T-272). Needs a session; there is no reading anybody else's. */
export function fetchNotifications(
  cookie: string | undefined,
  limit?: number,
): Promise<ApiResult<NotificationsResponse>> {
  const query = limit === undefined ? '' : `?limit=${String(limit)}`;
  return apiRequest<NotificationsResponse>(
    `/me/notifications${query}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** Every kind with the value in force, plus the quiet window. */
export function fetchNotificationSettings(
  cookie: string | undefined,
): Promise<ApiResult<NotificationSettings>> {
  return apiRequest<NotificationSettings>(
    '/me/notification-settings',
    cookie === undefined ? {} : { cookie },
  );
}

/** Push on this deployment and this member's devices (T-330, D-074). */
export function fetchPushState(cookie: string | undefined): Promise<ApiResult<PushState>> {
  return apiRequest<PushState>('/me/push', cookie === undefined ? {} : { cookie });
}

/** Whether *this* viewer may post, and if not, why not. The half that needs the session. */
export function fetchPanelPermission(
  fixtureId: string,
  cookie: string | undefined,
): Promise<ApiResult<PanelPermission>> {
  return apiRequest<PanelPermission>(
    `/fixtures/${fixtureId}/panel/permission`,
    cookie === undefined ? {} : { cookie },
  );
}

export function fetchGroupInvites(
  cookie: string | undefined,
): Promise<ApiResult<GroupInvitesResponse>> {
  return apiRequest<GroupInvitesResponse>(
    '/me/group-invites',
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * A group's polls (T-643, D-091). Members only: the API answers 403 to anybody
 * else, and the page asks only when the viewer is in the group.
 */
export function fetchGroupPolls(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupPollsResponse>> {
  return apiRequest<GroupPollsResponse>(
    `/groups/${encodeURIComponent(slug)}/polls`,
    cookie === undefined ? {} : { cookie },
  );
}

/** The queue of people asking to join; only whoever runs the group may read it. */
export function fetchGroupRequests(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupJoinRequestsResponse>> {
  return apiRequest<GroupJoinRequestsResponse>(
    `/groups/${encodeURIComponent(slug)}/requests`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * A group's invite links (T-1021): every link for its owner and moderators,
 * a member's own for anybody else the policy lets invite. Never a token.
 */
export function fetchGroupInviteLinks(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupInviteLinksResponse>> {
  return apiRequest<GroupInviteLinksResponse>(
    `/groups/${encodeURIComponent(slug)}/invite-links`,
    cookie === undefined ? {} : { cookie },
  );
}

/** A group's audited changes (T-1020), for its owner and moderators. */
export function fetchGroupHistory(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupHistoryResponse>> {
  return apiRequest<GroupHistoryResponse>(
    `/groups/${encodeURIComponent(slug)}/history`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * The group's board (T-243). The same endpoint shape as `/leaderboard` and the
 * same response, because it is the same board with the population narrowed:
 * 403 when the viewer is outside a group that shows its membership to members,
 * 404 when they may not know the group is there at all.
 */
export function fetchGroupLeaderboard(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<LeaderboardResponse>> {
  return apiRequest<LeaderboardResponse>(
    `/groups/${encodeURIComponent(slug)}/leaderboard`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * What a group called one fixture (T-246). 403 when the viewer is outside a
 * group that shows its membership to members, 404 when the group or the fixture
 * is not there.
 */
export function fetchGroupComparison(
  slug: string,
  fixtureId: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupPredictionComparisonResponse>> {
  return apiRequest<GroupPredictionComparisonResponse>(
    `/groups/${encodeURIComponent(slug)}/fixtures/${encodeURIComponent(fixtureId)}/predictions`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /health/ingestion` (T-071): the feed's recent runs; null when unreachable. */
export async function fetchIngestionHealth(): Promise<IngestionHealth | null> {
  const result = await apiRequest<IngestionHealth>('/health/ingestion');
  return result.ok ? result.data : null;
}

/**
 * `GET /health/live` and `GET /health/chat` (T-071, T-233), for the operator's
 * page. `null` when the API cannot be reached, which the panel states rather
 * than rendering as zeros.
 */
export async function fetchLiveHealth(): Promise<LiveHealth | null> {
  const result = await apiRequest<LiveHealth>('/health/live');
  return result.ok ? result.data : null;
}

export async function fetchChatHealth(): Promise<ChatHealth | null> {
  const result = await apiRequest<ChatHealth>('/health/chat');
  return result.ok ? result.data : null;
}

export async function fetchApiHealth(): Promise<ApiHealth> {
  const result = await apiRequest<HealthReport>('/health');
  return result.ok ? { reachable: true, report: result.data } : { reachable: false };
}

/**
 * Every call to `apps/api` goes through here, server-side only (D-027). The
 * browser never talks to the API: the web app forwards the member's session
 * cookie on their behalf and mirrors the API's `Set-Cookie` onto its own
 * origin, so the cookie stays first-party.
 *
 * Failure is a value. `status` 0 means the API could not be reached at all.
 */
export type ApiResult<T> =
  | { ok: true; status: number; data: T; setCookie: string | null }
  | { ok: false; status: number; error: ApiError | null; setCookie: string | null };

export interface ApiRequestInit {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** The `Cookie` header to forward, e.g. from `sessionCookieHeader()`. */
  cookie?: string;
  /**
   * The reader's address, from `readerAddress()`, on the account forms and
   * on `/ask`: the API keys its per-address rate limits on it (T-810, D-093,
   * T-838).
   */
  clientIp?: string;
}

/** How long the web waits for one API read (T-2064, D-502): a crawler burst is reads. */
export const API_TIMEOUT_MS = 10_000;
/**
 * How long a write may take (rev-2026-12-09-02): sign-up and password reset
 * wait for the mail server (up to 40 s of SMTP timeouts), a news source's
 * preview reads its feed (15 s). Cutting them would report a failure for
 * work the API has done.
 */
export const API_WRITE_TIMEOUT_MS = 60_000;

export async function apiRequest<T>(
  path: string,
  init: ApiRequestInit = {},
): Promise<ApiResult<T>> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    // Tracing (T-071): the API echoes the id and puts it in every log line
    // about this call, so a page's failure can be found in the API's log.
    'x-request-id': `web-${crypto.randomUUID()}`,
  };
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (init.cookie !== undefined) headers.cookie = init.cookie;
  if (init.clientIp !== undefined) headers['x-fmip-client-ip'] = init.clientIp;

  // The reader's names (T-1312): every read that may name a team, a
  // competition or a country asks for the reader's language.
  const method = init.method ?? 'GET';
  const url = withReaderLocale(path, method, method === 'GET' ? await readerLocale() : null);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${url}`, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
      // A read that has not come in API_TIMEOUT_MS is no answer (T-2064,
      // D-502): the page says the data cannot be shown instead of holding the
      // request, and its memory, while the API is busy. Longer than the API's
      // own wait for a database connection (5 s, D-501). A write has a minute.
      signal: AbortSignal.timeout(method === 'GET' ? API_TIMEOUT_MS : API_WRITE_TIMEOUT_MS),
    });
  } catch {
    // The API being down is an expected state during development, not an
    // exception a page should crash on.
    return { ok: false, status: 0, error: null, setCookie: null };
  }

  const setCookie = response.headers.get('set-cookie');
  // The body is read under the same deadline: a timeout mid-body is no answer too.
  let text: string;
  try {
    text = await response.text();
  } catch {
    return { ok: false, status: 0, error: null, setCookie: null };
  }
  let json: unknown = null;
  try {
    json = text === '' ? null : (JSON.parse(text) as unknown);
  } catch {
    json = null;
  }

  if (response.ok) {
    return { ok: true, status: response.status, data: json as T, setCookie };
  }

  const error =
    typeof json === 'object' && json !== null && 'error' in json ? (json as ApiError) : null;
  return { ok: false, status: response.status, error, setCookie };
}

/**
 * The language of the page being rendered, from the header the locale proxy
 * sets (T-1312); `null` outside a page request (the proxy itself, a test).
 * Next's own signals (a dynamic render bailing out) are passed on, never
 * swallowed.
 */
async function readerLocale(): Promise<string | null> {
  try {
    return (await requestHeaders()).get(READER_LOCALE_HEADER);
  } catch (error) {
    unstable_rethrow(error);
    return null;
  }
}

// Typed readers for the pages. Each returns `null` where "not there" is a
// normal outcome the page renders, and lets everything else through as the
// result so the page can say "unreachable" rather than guess.

export async function fetchMe(cookie: string | undefined): Promise<SessionResponse['user'] | null> {
  return (await fetchSession(cookie))?.user ?? null;
}

/**
 * `GET /auth/me` whole: the member and where they stand with the platform
 * rules (T-931), for the header's prompt and the rules page.
 */
export async function fetchSession(cookie: string | undefined): Promise<SessionResponse | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<SessionResponse>('/auth/me', { cookie });
  return result.ok ? result.data : null;
}

/** `GET /rules/platform` (T-931, D-113): the platform rules in force, for anybody. */
export function fetchPlatformRules(): Promise<ApiResult<PlatformRules>> {
  return apiRequest<PlatformRules>('/rules/platform');
}

export function fetchProfile(
  username: string,
  cookie: string | undefined,
): Promise<ApiResult<ProfileView>> {
  return apiRequest<ProfileView>(`/profiles/${encodeURIComponent(username)}`, { cookie });
}

export function fetchOwnProfile(cookie: string | undefined): Promise<ApiResult<OwnProfile>> {
  return apiRequest<OwnProfile>('/me/profile', { cookie });
}

export async function fetchCountries(): Promise<CountriesResponse['countries'] | null> {
  const result = await apiRequest<CountriesResponse>('/countries');
  return result.ok ? result.data.countries : null;
}

/** `GET /me/feed` (T-333): the member's Following feed, in the API's order. */
export function fetchFeed(cookie: string | undefined): Promise<ApiResult<FollowingFeed>> {
  return apiRequest<FollowingFeed>('/me/feed', { cookie });
}

/** `GET /me/first-run` (T-620): `null` for a guest or when the API cannot be reached. */
export async function fetchFirstRun(
  cookie: string | undefined,
): Promise<FirstRunResponse['first_run'] | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<FirstRunResponse>('/me/first-run', { cookie });
  return result.ok ? result.data.first_run : null;
}

/** `GET /follow-suggestions` (T-622): what a member who follows nothing can follow next. */
export function fetchFollowSuggestions(): Promise<ApiResult<FollowSuggestionsResponse>> {
  return apiRequest<FollowSuggestionsResponse>('/follow-suggestions');
}

export async function fetchFollowing(cookie: string | undefined): Promise<FollowedEntity[] | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<FollowingResponse>('/me/following', { cookie });
  return result.ok ? result.data.items : null;
}

/** `GET /territories` (T-312): what a member may choose; `null` when the API cannot be reached. */
export async function fetchTerritories(): Promise<TerritoriesResponse['territories'] | null> {
  const result = await apiRequest<TerritoriesResponse>('/territories');
  return result.ok ? result.data.territories : null;
}

/** `GET /teams/popular` (T-2271): the clubs the news is most about, in the reader's language first. */
export async function fetchPopularTeams(
  locale: string,
): Promise<PopularTeamsResponse['teams'] | null> {
  const result = await apiRequest<PopularTeamsResponse>(withLocale('/teams/popular', locale));
  return result.ok ? result.data.teams : null;
}

/** `GET /teams`; `crests` asks for each team's crest too (T-2271). */
export async function fetchTeams(
  options: { crests?: boolean } = {},
): Promise<TeamsResponse['teams'] | null> {
  const result = await apiRequest<TeamsResponse>(
    options.crests === true ? '/teams?crests=1' : '/teams',
  );
  return result.ok ? result.data.teams : null;
}

/**
 * `GET /highlights${query}` (T-1434, D-226): the highlight links offered to
 * this reader, newest match first, one page. The session, when there is one,
 * is what lets the API answer for the member's stored territory.
 */
export function fetchHighlights(
  query: string,
  cookie: string | undefined,
): Promise<ApiResult<HighlightsResponse>> {
  return apiRequest<HighlightsResponse>(`/highlights${query}`, { cookie });
}

/**
 * `GET /competitions/directory` (T-1433): every competition we follow with
 * its country, in the product's order, names in the reader's language.
 * Public; the header's competitions bar and the All competitions page.
 */
export function fetchCompetitionDirectory(): Promise<ApiResult<CompetitionDirectoryResponse>> {
  return apiRequest<CompetitionDirectoryResponse>('/competitions/directory');
}

export async function fetchCompetitions(): Promise<CompetitionsResponse['competitions'] | null> {
  const result = await apiRequest<CompetitionsResponse>('/competitions');
  return result.ok ? result.data.competitions : null;
}

/**
 * `GET /me/saved-articles` (T-842): the member's own saved list. Only asked
 * with a session; `null` for a guest, so a page need not ask at all.
 */
export async function fetchSavedArticles(
  cookie: string | undefined,
): Promise<ApiResult<SavedArticlesResponse> | null> {
  if (cookie === undefined) return null;
  return apiRequest<SavedArticlesResponse>('/me/saved-articles', { cookie });
}

/** `GET /news${query}` (T-143); the session (if any) is what makes `following` answerable. */
export function fetchNewsSection(
  query: string,
  locale: string | undefined,
  cookie: string | undefined,
): Promise<ApiResult<NewsSectionResponse>> {
  return apiRequest<NewsSectionResponse>(withLocale(`/news${query}`, locale), { cookie });
}

/**
 * `GET /admin/debates` (T-143): the editor's list. A success is also the only
 * way the web app knows the viewer is an editor -- the session carries no
 * roles -- so the news page asks this once to decide whether to draw the
 * editor's controls.
 */
export function fetchDebates(cookie: string | undefined): Promise<ApiResult<DebateListResponse>> {
  return apiRequest<DebateListResponse>('/admin/debates?state=open', { cookie });
}

/**
 * The news desk (T-1009): every debate selection and every breaking mark,
 * open and closed, newest first, as far back as the API lists (200). The
 * desk reads each story's record of decisions from these two lists.
 */
export function fetchDebateRecords(
  cookie: string | undefined,
): Promise<ApiResult<DebateListResponse>> {
  return apiRequest<DebateListResponse>('/admin/debates?state=all&limit=200', { cookie });
}

export function fetchBreakingMarks(
  cookie: string | undefined,
): Promise<ApiResult<BreakingListResponse>> {
  return apiRequest<BreakingListResponse>('/admin/breaking?limit=200', { cookie });
}

/** `GET /admin/audit?limit=200`: the newest audit rows; administrators only (T-070). */
export function fetchRecentAudit(cookie: string | undefined): Promise<ApiResult<AuditResponse>> {
  return apiRequest<AuditResponse>('/admin/audit?limit=200', { cookie });
}

/** `GET /news/breaking` (T-1004): the stories marked breaking now, for the homepage strip. Public. */
export function fetchBreakingNews(locale?: string): Promise<ApiResult<BreakingNewsResponse>> {
  return apiRequest<BreakingNewsResponse>(withLocale('/news/breaking', locale));
}

/** `GET /featured-matches` (T-1161, D-153): the matches an editor features now. Public. */
export function fetchFeaturedMatches(): Promise<ApiResult<FeaturedMatchesResponse>> {
  return apiRequest<FeaturedMatchesResponse>('/featured-matches');
}

/** `GET /admin/homepage-features` (T-1161): every feature, newest first. Editors and administrators. */
export function fetchHomepageFeatures(
  cookie: string | undefined,
): Promise<ApiResult<HomepageFeatureListResponse>> {
  return apiRequest<HomepageFeatureListResponse>(
    '/admin/homepage-features',
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /admin/fixture-notes` (T-1987, D-473): the editors' notes on matches in
 * force, or the withdrawn ones, newest first, each list apart so withdrawn
 * notes never push a shown one out. Editors and administrators.
 */
export function fetchFixtureNotes(
  cookie: string | undefined,
  state: 'shown' | 'withdrawn' = 'shown',
): Promise<ApiResult<FixtureNoteListResponse>> {
  return apiRequest<FixtureNoteListResponse>(
    `/admin/fixture-notes?state=${state}&limit=200`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /news/stories/:id` (T-144), in `language` when the original has a version in it. */
export function fetchStory(
  id: string,
  language: string | null,
  locale?: string,
): Promise<ApiResult<StoryPage>> {
  const query = language === null ? '' : `?language=${encodeURIComponent(language)}`;
  return apiRequest<StoryPage>(
    withLocale(`/news/stories/${encodeURIComponent(id)}${query}`, locale),
  );
}

/** How long `storyShownTo` keeps an answer, and how many it keeps (T-2010). */
export const STORY_SHOWN_HOLD_MS = 10 * 60 * 1000;
export const STORY_SHOWN_MAX = 2000;
const storyShown = new Map<string, { shown: boolean; until: number }>();

/**
 * Whether a reader of `locale` is shown the story (T-2010): its page answers
 * rather than 404s (English sources only to English readers, D-207; Persian
 * to Persian, D-348). For the story page's language alternates, so held in
 * this process for `STORY_SHOWN_HOLD_MS` (the oldest dropped past
 * `STORY_SHOWN_MAX`): a page render costs the API no second read of the same
 * story. Only a definite answer is held -- the story read, or a 404; any
 * other failure is `false` this once and asked again next time.
 */
export async function storyShownTo(id: string, locale: string, now = Date.now()): Promise<boolean> {
  const key = `${id}:${locale}`;
  const held = storyShown.get(key);
  if (held !== undefined && held.until > now) return held.shown;
  const result = await fetchStory(id, null, locale);
  if (!result.ok && result.status !== 404) return false;
  storyShown.delete(key);
  storyShown.set(key, { shown: result.ok, until: now + STORY_SHOWN_HOLD_MS });
  while (storyShown.size > STORY_SHOWN_MAX) {
    const oldest = storyShown.keys().next().value;
    if (oldest === undefined) break;
    storyShown.delete(oldest);
  }
  return result.ok;
}

/** Forget every held `storyShownTo` answer (tests). */
export function forgetStoryShown(): void {
  storyShown.clear();
}

/** `GET /scores?${query}`; the session (if any) pins favourites and enables the filter. */
export function fetchScores(
  query: string,
  cookie: string | undefined,
): Promise<ApiResult<ScoresResponse>> {
  return apiRequest<ScoresResponse>(`/scores?${query}`, cookie === undefined ? {} : { cookie });
}

/**
 * `GET /moments?timezone=&locale=&big_one=live` (T-1641, D-299; T-1644, D-302): today's moments that
 * matter, for the rail under the header (T-1642). Public; a session only
 * marks the member's followed matches, so a guest's answer is shared.
 */
export function fetchMoments(
  query: string,
  cookie: string | undefined,
): Promise<ApiResult<MomentsResponse>> {
  return apiRequest<MomentsResponse>(`/moments?${query}`, cookie === undefined ? {} : { cookie });
}

/**
 * `GET /search?${query}` (T-038, T-642): teams, competitions and people by
 * name or alias, and stories, findable groups and public members. Public; the
 * session (if any) only hides members on either side of a block.
 */
export function fetchSearch(query: string, cookie?: string): Promise<ApiResult<SearchResponse>> {
  return apiRequest<SearchResponse>(`/search?${query}`, cookie === undefined ? {} : { cookie });
}

/**
 * `GET /players/:id?locale=` (T-037, T-303): the player page, with the name in
 * the reader's language beside the canonical one when somebody has written it.
 * Public.
 */
export function fetchPlayer(id: string, locale?: string): Promise<ApiResult<PlayerPage>> {
  return apiRequest<PlayerPage>(withLocale(`/players/${encodeURIComponent(id)}`, locale));
}

/**
 * `GET /players/:id/provider-seasons` (T-1431, D-223): the player's season
 * in every competition and his career, as the provider counts them. Public.
 */
export function fetchPlayerProviderSeasons(id: string): Promise<ApiResult<PlayerProviderSeasons>> {
  return apiRequest<PlayerProviderSeasons>(`/players/${encodeURIComponent(id)}/provider-seasons`);
}

/**
 * `GET /teams/:id/season-stats?season=` (T-1437, D-228): one competition's
 * season for the team as the provider counts it, and the seasons it has. Public.
 */
export function fetchTeamSeasonStats(
  id: string,
  season: string | null,
): Promise<ApiResult<TeamSeasonStats>> {
  const query = season === null ? '' : `?season=${encodeURIComponent(season)}`;
  return apiRequest<TeamSeasonStats>(`/teams/${encodeURIComponent(id)}/season-stats${query}`);
}

/** `GET /coaches/:id?locale=` (T-1439, D-230): the coach page. Public. */
export function fetchCoach(id: string, locale?: string): Promise<ApiResult<CoachPage>> {
  return apiRequest<CoachPage>(withLocale(`/coaches/${encodeURIComponent(id)}`, locale));
}

/** `GET /teams/:id?locale=` (T-036, T-303): the team page. Public. */
export function fetchTeam(id: string, locale?: string): Promise<ApiResult<TeamPage>> {
  return apiRequest<TeamPage>(withLocale(`/teams/${encodeURIComponent(id)}`, locale));
}

/** `GET /teams/:id/transfers` (T-1440, D-231): the club's arrivals and departures as the provider lists them. Public. */
export function fetchTeamTransfers(id: string, locale?: string): Promise<ApiResult<TeamTransfers>> {
  return apiRequest<TeamTransfers>(
    withLocale(`/teams/${encodeURIComponent(id)}/transfers`, locale),
  );
}

/** `GET /players/:id/transfers` (T-1440, D-231): the player's moves as the provider lists them. Public. */
export function fetchPlayerTransfers(
  id: string,
  locale?: string,
): Promise<ApiResult<PlayerTransfers>> {
  return apiRequest<PlayerTransfers>(
    withLocale(`/players/${encodeURIComponent(id)}/transfers`, locale),
  );
}

/** `GET /competitions/:id${query}&locale=` (T-035, T-303): the competition page for one season. Public. */
export function fetchCompetition(
  id: string,
  query: string,
  locale?: string,
): Promise<ApiResult<CompetitionPage>> {
  return apiRequest<CompetitionPage>(
    withLocale(`/competitions/${encodeURIComponent(id)}${query}`, locale),
  );
}

/** `GET /competitions/:id/table` (T-1460): the league table alone, for the homepage. */
export function fetchCompetitionTable(
  id: string,
  locale?: string,
  /** The Table tab's part tables (T-2421): a season, and the matches that count. */
  part?: { season: string | null; counts: TableCount },
): Promise<ApiResult<CompetitionTable>> {
  const query = new URLSearchParams();
  if (part !== undefined) query.set('counts', part.counts);
  if (part?.season) query.set('season', part.season);
  const asked = query.size === 0 ? '' : `?${query}`;
  return apiRequest<CompetitionTable>(
    withLocale(`/competitions/${encodeURIComponent(id)}/table${asked}`, locale),
  );
}

/** `GET /users/:username/predictions?${query}` (T-056): the history as this viewer may see it. */
export function fetchPredictionHistory(
  username: string,
  query: string,
  cookie: string | undefined,
): Promise<ApiResult<PredictionHistoryResponse>> {
  return apiRequest<PredictionHistoryResponse>(
    `/users/${encodeURIComponent(username)}/predictions?${query}`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /me/predictions?limit=` (T-056): the member's own predictions, newest
 * kick-off first. The Predictions page reads one page of it for its inline
 * picks (T-1383) rather than asking once per match; and whether a pick of
 * theirs waits for the e-mail confirmation (T-1976), which is never in it.
 */
export function fetchMyPredictions(
  cookie: string,
  limit: number,
): Promise<ApiResult<OwnPredictionHistoryResponse>> {
  return apiRequest<OwnPredictionHistoryResponse>(`/me/predictions?limit=${limit}`, { cookie });
}

/**
 * `GET /me/predictions/:id/share` (T-1723, D-351): the owner's card and its
 * live public link, or why there is no card. 404 for a prediction that is not
 * theirs, exactly as for one that does not exist.
 */
export function fetchOwnPredictionShare(
  predictionId: string,
  cookie: string | undefined,
): Promise<ApiResult<OwnPredictionShareResponse>> {
  return apiRequest<OwnPredictionShareResponse>(
    `/me/predictions/${encodeURIComponent(predictionId)}/share`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /prediction-shares/:token` (T-1723, D-351): the card a live public link
 * shows. **No cookie**: the link is the whole permission, the same for every
 * reader; 404 when it is unknown, revoked or no longer a correct pick.
 */
export function fetchPredictionShare(
  token: string,
): Promise<ApiResult<PublicPredictionShareResponse>> {
  return apiRequest<PublicPredictionShareResponse>(
    `/prediction-shares/${encodeURIComponent(token)}`,
  );
}

/** `GET /users/:username/rating` (T-053): the current rating, null before the first settlement. Public. */
export function fetchRating(username: string): Promise<ApiResult<RatingResponse>> {
  return apiRequest<RatingResponse>(`/users/${encodeURIComponent(username)}/rating`);
}

/**
 * `GET /me/rating` (T-053): the signed-in member's own current rating, null
 * before the first settlement; the leaderboard's card reads its count from it
 * (T-1784, D-388). 401 without a session.
 */
export function fetchMyRating(cookie: string): Promise<ApiResult<MyRatingResponse>> {
  return apiRequest<MyRatingResponse>('/me/rating', { cookie });
}

/**
 * `GET /users/:username/rating/history` (T-640): the rating over time, by
 * competition, and the highest. Follows prediction-history visibility, so the
 * viewer's session goes with it.
 */
export function fetchRatingHistory(
  username: string,
  cookie: string | undefined,
): Promise<ApiResult<RatingHistoryResponse>> {
  return apiRequest<RatingHistoryResponse>(
    `/users/${encodeURIComponent(username)}/rating/history`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /users/:username/achievements` (T-643): milestones derived from the
 * member's stored predictions and settlements. Follows prediction-history
 * visibility, so the viewer's session goes with it.
 */
export function fetchAchievements(
  username: string,
  cookie: string | undefined,
): Promise<ApiResult<AchievementsResponse>> {
  return apiRequest<AchievementsResponse>(
    `/users/${encodeURIComponent(username)}/achievements`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /leaderboard?${query}` (T-055): ranked ratings behind the minimum-sample
 * filter. Public; T-641: the friends board needs the session (401 without
 * one), and a month or season board is drawn from the members whose
 * prediction history this viewer may read, so the cookie goes along when
 * there is one.
 */
export function fetchLeaderboard(
  query: string,
  cookie?: string,
): Promise<ApiResult<LeaderboardResponse>> {
  return apiRequest<LeaderboardResponse>(
    `/leaderboard?${query}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /robots`: the site's robots that are shown, with their rules and records (T-2366). Public. */
export function fetchRobots(): Promise<ApiResult<RobotsResponse>> {
  return apiRequest<RobotsResponse>('/robots');
}

/** `GET /crew`: the robots that use the site as members do, those that are shown (T-2469). Public. */
export function fetchCrew(): Promise<ApiResult<CrewResponse>> {
  return apiRequest<CrewResponse>('/crew');
}

/**
 * One of them by its username (`agent-form`), with a page of its picks as this
 * reader may see them (T-2367): one on a match still open only after their own.
 */
export function fetchRobot(
  username: string,
  page: number,
  cookie: string | undefined,
): Promise<ApiResult<RobotResponse>> {
  return apiRequest<RobotResponse>(
    `/robots/${encodeURIComponent(username.replace(/^agent-/, ''))}?page=${page}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** The reader beside each robot, on the matches both picked (T-2369). */
export function fetchAgainstRobots(
  cookie: string | undefined,
): Promise<ApiResult<AgainstRobotsResponse>> {
  return apiRequest<AgainstRobotsResponse>('/me/robots', cookie === undefined ? {} : { cookie });
}

/** The robots' picks on a match, as this reader may see them (T-2368). */
export function fetchMatchRobots(
  fixtureId: string,
  cookie: string | undefined,
): Promise<ApiResult<MatchRobotsResponse>> {
  return apiRequest<MatchRobotsResponse>(
    `/fixtures/${fixtureId}/robots`,
    cookie === undefined ? {} : { cookie },
  );
}

/** How the reader stands to a member they may follow (T-252). */
export function fetchFollowStatus(
  username: string,
  cookie: string | undefined,
): Promise<ApiResult<FollowStatus>> {
  return apiRequest<FollowStatus>(
    `/members/${encodeURIComponent(username)}/follow`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /fixtures/:id`: the match centre payload (T-033). Public. Names come in
 * the reader's language unless `locale` chooses one (the share card, T-1506).
 */
export function fetchMatchCentre(
  fixtureId: string,
  locale?: string,
): Promise<ApiResult<MatchCentre>> {
  return apiRequest<MatchCentre>(withLocale(`/fixtures/${encodeURIComponent(fixtureId)}`, locale));
}

/** `GET /fixtures/:id/forecasts` (T-064): every version, oldest first, with coverage. Public. */
export function fetchForecasts(fixtureId: string): Promise<ApiResult<ForecastVersionsResponse>> {
  return apiRequest<ForecastVersionsResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/forecasts`,
  );
}

/** `GET /fixtures/:id/founder-analysis` (T-131): the analysis and its versions. Public. */
/**
 * Everything published on this match (T-262). **No cookie**: a published
 * analysis is meant to be read, so sending a session would make a public
 * document viewer-specific for nothing.
 */
export function fetchCommunityAnalyses(
  fixtureId: string,
): Promise<ApiResult<CommunityAnalysesResponse>> {
  return apiRequest<CommunityAnalysesResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/community-analyses`,
  );
}

/** The analyst's own workspace for one match: draft, attempts, decisions, versions. */
export function fetchMyAnalysis(
  fixtureId: string,
  cookie: string | undefined,
): Promise<ApiResult<CommunityAnalysisWorkspace>> {
  return apiRequest<CommunityAnalysisWorkspace>(
    `/me/analyses/${encodeURIComponent(fixtureId)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/moderation/queue` (T-212): open reports grouped by member. Needs the moderator or admin role. */
export function fetchModerationQueue(
  cookie: string | undefined,
): Promise<ApiResult<ModerationQueueResponse>> {
  return apiRequest<ModerationQueueResponse>(
    '/admin/moderation/queue',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/moderation/groups/:slug` (T-1025): everything about one group before deciding. */
export function fetchGroupModeration(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupModerationView>> {
  return apiRequest<GroupModerationView>(
    `/admin/moderation/groups/${encodeURIComponent(slug)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /groups/:slug/closure/appeal` (T-1025): the owner's appeal of a closure. */
export function fetchGroupClosureAppeal(
  slug: string,
  cookie: string | undefined,
): Promise<ApiResult<GroupAppealResponse>> {
  return apiRequest<GroupAppealResponse>(
    `/groups/${encodeURIComponent(slug)}/closure/appeal`,
    cookie === undefined ? {} : { cookie },
  );
}

/**
 * `GET /me/standing` (T-211, T-1973): the sanctions on the signed-in member,
 * each with its decision's reason and when they appealed it. Their own only.
 */
export function fetchOwnStanding(
  cookie: string | undefined,
): Promise<ApiResult<OwnStandingResponse>> {
  return apiRequest<OwnStandingResponse>('/me/standing', cookie === undefined ? {} : { cookie });
}

/** `GET /admin/moderation/members/:username` (T-212): everything about one member before deciding. */
export function fetchMemberModerationHistory(
  username: string,
  cookie: string | undefined,
): Promise<ApiResult<MemberModerationHistory>> {
  return apiRequest<MemberModerationHistory>(
    `/admin/moderation/members/${encodeURIComponent(username)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/contributor-flags` (T-1031, D-137): the open flags. Needs the moderator or admin role. */
export function fetchContributorFlags(
  cookie: string | undefined,
): Promise<ApiResult<ContributorFlagListResponse>> {
  return apiRequest<ContributorFlagListResponse>(
    '/admin/contributor-flags',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/contributors` (T-250): candidates and grant holders. Needs the moderator or admin role. */
export function fetchContributors(
  cookie: string | undefined,
): Promise<ApiResult<ContributorListResponse>> {
  return apiRequest<ContributorListResponse>(
    '/admin/contributors',
    cookie === undefined ? {} : { cookie },
  );
}

/** `GET /admin/panels` (T-253): featured-match discussions, open and closed. Needs the moderator or admin role. */
export function fetchPanels(cookie: string | undefined): Promise<ApiResult<PanelListResponse>> {
  return apiRequest<PanelListResponse>('/admin/panels', cookie === undefined ? {} : { cookie });
}

/** Data-quality findings over the stored feed (T-821). Needs the admin role. */
export function fetchDataQuality(
  cookie: string | undefined,
): Promise<ApiResult<DataQualityReport>> {
  return apiRequest<DataQualityReport>(
    '/admin/data-quality',
    cookie === undefined ? {} : { cookie },
  );
}

/** What is waiting to be read, oldest first. Needs the editor or admin role. */
export function fetchAnalysisQueue(
  cookie: string | undefined,
): Promise<
  ApiResult<{ submissions: CommunitySubmission[]; authors: string[]; generated_at: string }>
> {
  return apiRequest<{
    submissions: CommunitySubmission[];
    authors: string[];
    generated_at: string;
  }>('/admin/analysis-reviews', cookie === undefined ? {} : { cookie });
}

export function fetchFounderAnalysis(
  fixtureId: string,
): Promise<ApiResult<FounderAnalysisResponse>> {
  return apiRequest<FounderAnalysisResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/founder-analysis`,
  );
}

/**
 * `GET /fixtures/:id/founder-analysis/desk` (T-1791, D-393): whether this
 * session may write the founder's analysis -- the publish's own gate, so the
 * desk draws its form for exactly whom the API would let publish. The
 * session carries no roles. A guest is not asked; any answer but 204 (a
 * refusal, an unreachable API) is "no", so the form is never drawn on doubt.
 */
export async function fetchFounderDesk(
  fixtureId: string,
  cookie: string | undefined,
): Promise<boolean> {
  if (cookie === undefined) return false;
  const result = await apiRequest<null>(
    `/fixtures/${encodeURIComponent(fixtureId)}/founder-analysis/desk`,
    { cookie },
  );
  return result.ok;
}

/** `GET /founder-analyses` (T-132): the feed for the homepage, team and competition pages. */
export function fetchFounderFeed(
  query: { limit?: number; team?: string; competition?: string } = {},
): Promise<ApiResult<FounderAnalysesResponse>> {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.team !== undefined) params.set('team', query.team);
  if (query.competition !== undefined) params.set('competition', query.competition);
  const suffix = params.toString();
  return apiRequest<FounderAnalysesResponse>(
    `/founder-analyses${suffix === '' ? '' : `?${suffix}`}`,
  );
}

/**
 * The member's homepage (blueprint 2.3, T-942, D-115): one request per
 * section for the whole page, never one per item. Friends' calls and group
 * discussions need a session; the panels are public like the panel itself.
 */
export function fetchFriendPredictions(
  cookie: string | undefined,
): Promise<ApiResult<FriendPredictionsResponse>> {
  return apiRequest<FriendPredictionsResponse>('/me/friends/predictions', { cookie });
}

export function fetchGroupDiscussions(
  cookie: string | undefined,
): Promise<ApiResult<GroupDiscussionsResponse>> {
  return apiRequest<GroupDiscussionsResponse>('/me/group-discussions', { cookie });
}

/** At most `PANEL_LATEST_BATCH` fixture ids; the caller batches. */
export function fetchPanelLatest(fixtureIds: string[]): Promise<ApiResult<PanelLatestResponse>> {
  const p = new URLSearchParams();
  for (const id of fixtureIds) p.append('fixture', id);
  return apiRequest<PanelLatestResponse>(`/panels/latest?${p.toString()}`);
}

/**
 * `GET /forecasts/pre-kickoff?fixtures=` (T-940, D-114): the model's latest
 * version computed before each kick-off, as a summary, for the scores card.
 */
export function fetchForecastSummaries(
  fixtureIds: string[],
): Promise<ApiResult<ForecastSummaryListResponse>> {
  return apiRequest<ForecastSummaryListResponse>(
    `/forecasts/pre-kickoff?fixtures=${fixtureIds.join(',')}`,
  );
}

/**
 * `GET /consensus?fixtures=` (T-136): the community's product for a set of
 * fixtures. The model's comes from its own batch, never a combined endpoint:
 * nothing should make it easy to hand one product where another was promised
 * (rule 6).
 */
export function fetchConsensusList(
  fixtureIds: string[],
): Promise<ApiResult<ConsensusListResponse>> {
  return apiRequest<ConsensusListResponse>(`/consensus?fixtures=${fixtureIds.join(',')}`);
}

/** `GET /fixtures/:id/power-index` (T-114): the latest index for both sides. Public. */
/**
 * `GET /fixtures/:id/consensus` (T-134): what the community predicted, as the
 * crowd distribution and the rating-weighted one. Public.
 */
export function fetchConsensus(fixtureId: string): Promise<ApiResult<CommunityConsensusResponse>> {
  return apiRequest<CommunityConsensusResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/consensus`,
  );
}

/** `GET /fixtures/:id/competition-context` (T-840): the table or the tie before kick-off. Public. */
export function fetchCompetitionContext(fixtureId: string): Promise<ApiResult<CompetitionContext>> {
  return apiRequest<CompetitionContext>(
    `/fixtures/${encodeURIComponent(fixtureId)}/competition-context`,
  );
}

export function fetchPowerIndex(fixtureId: string): Promise<ApiResult<PowerIndexResponse>> {
  return apiRequest<PowerIndexResponse>(`/fixtures/${encodeURIComponent(fixtureId)}/power-index`);
}

/** `GET /fixtures/:id/evaluations` (T-066): how each version did after the match. Public. */
export function fetchEvaluations(
  fixtureId: string,
): Promise<ApiResult<FixtureEvaluationsResponse>> {
  return apiRequest<FixtureEvaluationsResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/evaluations`,
  );
}

/** `GET /fixtures/:id/prediction`: the member's own prediction, or null when there is none. */
export async function fetchOwnPrediction(
  fixtureId: string,
  cookie: string | undefined,
): Promise<PredictionResponse['prediction'] | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<PredictionResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/prediction`,
    { cookie },
  );
  return result.ok ? result.data.prediction : null;
}

/**
 * `GET /fixtures/:id/pending-pick` (T-1740, D-361): the pick the member saved
 * on the match before their email address was confirmed, as it stands now
 * (waiting, expired at kick-off, converted, replaced or withdrawn), or null
 * when they made none. Theirs alone: not a prediction, and in no community
 * figure. A read; it writes nothing.
 */
export async function fetchPendingPick(
  fixtureId: string,
  cookie: string | undefined,
): Promise<PendingPick | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<PendingPickResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/pending-pick`,
    { cookie },
  );
  return result.ok ? result.data.pending_pick : null;
}

/**
 * `PUT /fixtures/:id/pending-pick`: leaves the outcome waiting for a member
 * whose email address is not confirmed yet, in place of one already waiting.
 * Called from a POST action only (`registerAction`, `savePendingPickAction`).
 */
export function savePendingPick(
  fixtureId: string,
  outcome: string,
  cookie: string,
): Promise<ApiResult<PendingPickResponse>> {
  return apiRequest<PendingPickResponse>(
    `/fixtures/${encodeURIComponent(fixtureId)}/pending-pick`,
    { method: 'PUT', body: { outcome }, cookie },
  );
}

// The social graph (blueprint 8.1, T-202). Each of these needs the session: the
// answer is about the viewer's own relationships and there is no public form of
// one.

export function fetchFriends(cookie: string | undefined): Promise<ApiResult<FriendsResponse>> {
  return apiRequest<FriendsResponse>('/me/friends', { cookie });
}

export function fetchFriendRequests(
  cookie: string | undefined,
): Promise<ApiResult<FriendRequestsResponse>> {
  return apiRequest<FriendRequestsResponse>('/me/friend-requests', { cookie });
}

export function fetchBlocks(cookie: string | undefined): Promise<ApiResult<BlocksResponse>> {
  return apiRequest<BlocksResponse>('/me/blocks', { cookie });
}

/**
 * Where the viewer stands with one member, or `null` when nobody is signed in.
 *
 * A guest has no standing with anybody, and asking would be a 401 the profile
 * page would then have to explain away.
 */
export async function fetchFriendStatus(
  username: string,
  cookie: string | undefined,
): Promise<FriendStatusResponse['status'] | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<FriendStatusResponse>(
    `/me/friend-status/${encodeURIComponent(username)}`,
    { cookie },
  );
  return result.ok ? result.data.status : null;
}

// Conversations (blueprint 8.3, T-224). Every one of these needs the session:
// a conversation is only ever answered to a participant.

export function fetchConversations(
  cookie: string | undefined,
): Promise<ApiResult<ConversationsResponse>> {
  return apiRequest<ConversationsResponse>('/me/conversations', { cookie });
}

export function fetchConversation(
  id: string,
  query: string,
  cookie: string | undefined,
): Promise<ApiResult<ConversationPage>> {
  return apiRequest<ConversationPage>(
    `/me/conversations/${encodeURIComponent(id)}${query === '' ? '' : `?${query}`}`,
    { cookie },
  );
}

export function fetchConversationSearch(
  id: string,
  term: string,
  cookie: string | undefined,
): Promise<ApiResult<ConversationSearchResponse>> {
  return apiRequest<ConversationSearchResponse>(
    `/me/conversations/${encodeURIComponent(id)}/search?q=${encodeURIComponent(term)}`,
    { cookie },
  );
}

/**
 * Where a match can be watched (T-314): the viewer's stored territory, or the
 * one a guest chose on the page (`territory`). A code that is not a territory
 * comes back as a 400 result, never as a neighbour's answer.
 */
export function fetchMatchViewing(
  fixtureId: string,
  territory: string | undefined,
  cookie: string | undefined,
): Promise<ApiResult<MatchViewing>> {
  const query = territory === undefined ? '' : `?territory=${encodeURIComponent(territory)}`;
  return apiRequest<MatchViewing>(`/fixtures/${fixtureId}/viewing${query}`, { cookie });
}

/** The same module for a list of matches, one request (T-314). */
export function fetchViewingBatch(
  fixtureIds: string[],
  territory: string | undefined,
  cookie: string | undefined,
): Promise<ApiResult<ViewingBatchResponse>> {
  const p = new URLSearchParams();
  for (const id of fixtureIds) p.append('fixture', id);
  if (territory !== undefined) p.set('territory', territory);
  return apiRequest<ViewingBatchResponse>(`/viewing?${p.toString()}`, { cookie });
}

/**
 * The editorial desk's broadcaster list (T-313). Editors and administrators
 * only, so a 401 or 403 result is also how a page learns the viewer is not
 * one: the session carries no roles, and the desk answers whoever it is for.
 */
export function fetchBroadcasters(
  cookie: string | undefined,
): Promise<ApiResult<BroadcastersResponse>> {
  return apiRequest<BroadcastersResponse>('/admin/viewing/broadcasters', { cookie });
}

/**
 * The Watch listings console's competitions (T-1361): each active one with its
 * current season, that season's viewing coverage in the territory and its
 * standing defaults. Editors and administrators only; a 403 is how the
 * console learns the viewer is neither.
 */
export function fetchViewingCompetitions(
  territory: string,
  cookie: string | undefined,
): Promise<ApiResult<ViewingCompetitionsResponse>> {
  return apiRequest<ViewingCompetitionsResponse>(
    `/admin/viewing/competitions?territory=${encodeURIComponent(territory)}`,
    { cookie },
  );
}

/** One competition's next `days` days in a territory, with its defaults and every listing (T-1361). */
export function fetchViewingUpcoming(
  competitionId: string,
  territory: string,
  days: number,
  cookie: string | undefined,
): Promise<ApiResult<ViewingUpcomingResponse>> {
  const p = new URLSearchParams({ competition: competitionId, territory, days: String(days) });
  return apiRequest<ViewingUpcomingResponse>(`/admin/viewing/upcoming?${p.toString()}`, {
    cookie,
  });
}

/** The member's stored viewing territory (T-312), for a surface with no match to ask about. */
export async function fetchViewingTerritory(
  cookie: string | undefined,
): Promise<ViewingTerritoryResponse['viewing_territory'] | null> {
  if (cookie === undefined) return null;
  const result = await apiRequest<ViewingTerritoryResponse>('/me/territory', { cookie });
  return result.ok ? result.data.viewing_territory : null;
}

/** Related news for a match (T-145): the same cards the news page shows, linked to the match or either side. */
export function fetchFixtureNews(
  fixtureId: string,
  locale: string,
): Promise<ApiResult<FixtureNewsResponse>> {
  return apiRequest<FixtureNewsResponse>(
    `/fixtures/${fixtureId}/news?locale=${encodeURIComponent(locale)}`,
  );
}

/** `GET /teams/:id/news`, `/competitions/:id/news` (T-944) or `/players/:id/news` (T-1007): stories linked to the entity. Public. */
export function fetchEntityNews(
  type: 'team' | 'competition' | 'person',
  id: string,
  locale: string,
): Promise<ApiResult<EntityNewsResponse>> {
  const path = type === 'team' ? 'teams' : type === 'competition' ? 'competitions' : 'players';
  return apiRequest<EntityNewsResponse>(
    `/${path}/${encodeURIComponent(id)}/news?locale=${encodeURIComponent(locale)}`,
  );
}

/** `GET /admin/news/coverage` (T-1010, D-129): every active competition's news coverage, gaps first. */
export function fetchNewsCoverage(
  cookie: string | undefined,
): Promise<ApiResult<NewsCoverageReport>> {
  return apiRequest<NewsCoverageReport>('/admin/news/coverage', { cookie });
}

/** `GET /admin/model/candidates` (T-1103): each candidate's shadow record. Administrators only. */
export function fetchCandidateRecords(
  cookie: string | undefined,
): Promise<ApiResult<CandidateRecordsResponse>> {
  return apiRequest<CandidateRecordsResponse>('/admin/model/candidates', { cookie });
}

/**
 * `GET /admin/model/accuracy?period=` (T-1369): every model version's
 * pre-kick-off accuracy by ISO week or month. Administrators only.
 */
export function fetchAdminModelAccuracy(
  cookie: string | undefined,
  period: AccuracyPeriod,
): Promise<ApiResult<AdminModelAccuracyResponse>> {
  return apiRequest<AdminModelAccuracyResponse>(`/admin/model/accuracy?period=${period}`, {
    cookie,
  });
}

/**
 * `GET /model/accuracy?period=` (T-1369): the published model's accuracy by
 * month, or by ISO week (T-1413, T-1414). Public. `calibration: false`
 * asks the API to leave the calibration out (T-1751): the accuracy page's
 * second request, for the weekly chart, so it is computed once a view.
 */
export function fetchModelAccuracy(
  period: AccuracyPeriod = 'month',
  { calibration = true }: { calibration?: boolean } = {},
): Promise<ApiResult<PublicModelAccuracyResponse>> {
  return apiRequest<PublicModelAccuracyResponse>(
    `/model/accuracy?period=${period}${calibration ? '' : '&calibration=omit'}`,
  );
}

/**
 * `GET /model/upset` (T-1507, D-265): the day's finished match whose result the
 * published model's last pre-kick-off forecast rated least likely, or an explicit
 * `not_supplied` with why. `date` (YYYY-MM-DD) and `tz` (IANA) default to today
 * in UTC; pass the reader's zone so the day is the one their scores list shows.
 * Names come in the reader's language like every read (T-1312). Public.
 */
export function fetchModelUpset(
  options: { date?: string; tz?: string } = {},
): Promise<ApiResult<ModelUpsetResponse>> {
  const query = new URLSearchParams();
  if (options.date !== undefined) query.set('date', options.date);
  if (options.tz !== undefined) query.set('tz', options.tz);
  const search = query.toString();
  return apiRequest<ModelUpsetResponse>(`/model/upset${search === '' ? '' : `?${search}`}`);
}

/** `GET /fixtures/:id/key-players` (T-841): each side's most-used players by the stated rule. Public. */
export function fetchKeyPlayers(fixtureId: string): Promise<ApiResult<KeyPlayers>> {
  return apiRequest<KeyPlayers>(`/fixtures/${encodeURIComponent(fixtureId)}/key-players`);
}

/** The match summary (E41, T-413): what a model wrote from the record, or the reason there is none. */
export function fetchMatchSummary(fixtureId: string): Promise<ApiResult<MatchSummaryResponse>> {
  return apiRequest<MatchSummaryResponse>(`/fixtures/${fixtureId}/summary`);
}

/**
 * Search as a question (E42, T-421): read by the model when there is one,
 * answered by the search either way. The session and the reader's address
 * are forwarded because the API limits the model's questions per member and,
 * for a guest, per address (T-838); past either it answers 429.
 */
export function fetchAsk(
  question: string,
  reader: { cookie?: string; clientIp?: string } = {},
): Promise<ApiResult<AskResponse>> {
  return apiRequest<AskResponse>(`/ask?q=${encodeURIComponent(question)}`, {
    ...(reader.cookie === undefined ? {} : { cookie: reader.cookie }),
    ...(reader.clientIp === undefined ? {} : { clientIp: reader.clientIp }),
  });
}

/** The member's briefing (E43): the feed's window as a document, and the prose over it or the reason there is none. */
export function fetchBriefing(cookie: string | undefined): Promise<ApiResult<BriefingResponse>> {
  return apiRequest<BriefingResponse>('/me/briefing', { cookie });
}

/** The translator's desk queue for one language (T-1013). Needs the editor or admin role. */
export function fetchTranslationQueue(
  language: string,
  cookie: string | undefined,
): Promise<ApiResult<TranslationQueue>> {
  return apiRequest<TranslationQueue>(
    `/admin/translations?language=${encodeURIComponent(language)}`,
    cookie === undefined ? {} : { cookie },
  );
}

/** One article at the translator's desk (T-1013): source, translation, checks, glossary terms. */
export function fetchTranslationDesk(
  articleId: string,
  language: string,
  cookie: string | undefined,
): Promise<ApiResult<TranslationDesk>> {
  return apiRequest<TranslationDesk>(
    `/admin/articles/${encodeURIComponent(articleId)}/translations/${encodeURIComponent(language)}`,
    cookie === undefined ? {} : { cookie },
  );
}
