export { COVERAGE_STATES, hasData, isCoverageState } from './coverage';
export type { CoverageState, Covered } from './coverage';

// Crests, logos and photos from our own origin (T-1320, D-176).
export {
  MEDIA_EXTENSIONS,
  MEDIA_KINDS,
  MEDIA_PATH_PREFIX,
  MEDIA_PHOTO_WIDTHS,
  MEDIA_WIDTHS,
  NO_MEDIA,
  isMediaVariantWidth,
  mediaPhotoSrcSet,
  mediaSized,
  mediaUrl,
  mediaVersionOf,
  mediaWidthOf,
} from './media';
export type {
  EntityMedia,
  MediaContentType,
  MediaKind,
  MediaPhotoWidth,
  MediaWidth,
} from './media';

// The founder's analysis (blueprint 6.5, T-130). One of three prediction
// products, and deliberately sharing no type with the other two (rule 6).
export type {
  FounderAnalysesResponse,
  FounderAnalysis,
  FounderAnalysisResponse,
  FounderAnalysisSummary,
  FounderAnalysisVersion,
  FounderConfidence,
  FounderOutcome,
} from './founder-analysis';

// Community-written match analysis (blueprint 10.3, T-260). A **fourth** signed
// opinion, sharing no type with the three prediction products rule 6 names --
// the resemblance to the founder's analysis is exactly the danger.
export type {
  CommunityAnalysesResponse,
  CommunityAnalysis,
  CommunityAnalysisContent,
  CommunityAnalysisState,
  CommunityAnalysisVersion,
  CommunityAnalysisWorkspace,
  CommunityAnalyst,
  CommunityConfidence,
  CommunityOutcome,
  CommunityReview,
  CommunitySubmission,
  ReviewAnalysisRequest,
  SaveAnalysisDraftRequest,
} from './community-analysis';

// Community consensus (blueprint 6.6, T-134). The third of the three
// prediction products, sharing no type with the other two (rule 6).
export { MAX_CONSENSUS_FIXTURES, MIN_CONSENSUS_SAMPLE } from './consensus';
export type {
  CommunityConsensus,
  CommunityConsensusResponse,
  ConsensusListEntry,
  ConsensusListResponse,
  ConsensusOutcome,
  ConsensusShares,
  CrowdDistribution,
  WeightedDistribution,
} from './consensus';

// The Power Index (blueprint 6.1, T-110).
export {
  POWER_INDEX_COMPONENTS,
  POWER_INDEX_LABELS,
  POWER_INDEX_NONE_YET_REASON,
  POWER_INDEX_WEIGHTS,
} from './power-index';
export type {
  PowerIndex,
  PowerIndexComponent,
  PowerIndexComponentValue,
  PowerIndexNote,
  PowerIndexNoteCode,
  PowerIndexPair,
  PowerIndexResponse,
  PowerIndexUnavailableCode,
} from './power-index';
export type {
  ChannelPostHealth,
  ChannelPostKind,
  ChannelPostRecordSummary,
  ChannelPostState,
  ChatBusState,
  ChatHealth,
  DatabasePoolLoad,
  DeliveryChannelState,
  DeliveryHealth,
  EventLoopDelay,
  HealthReport,
  IngestRun,
  IngestRunStatus,
  IngestionHealth,
  LiveHealth,
} from './health';
export {
  DELETED_USERNAME_PATTERN,
  ROLE_REFUSALS,
  SIGNUP_ENTRIES,
  forbidden,
  isDeletedMember,
  isCrewMember,
  isRobotMember,
  SIGNUP_APP_REFERRERS,
  signupHost,
  signupReferrerHost,
  signupSource,
} from './identity';
export type {
  AcceptPlatformRulesRequest,
  ApiError,
  AuthUser,
  ChangePasswordRequest,
  DataExport,
  DataExportRequest,
  DeleteAccountRequest,
  ForgotPasswordRequest,
  LoginRequest,
  PlatformRules,
  PlatformRulesStanding,
  RefusedRole,
  RegisterRequest,
  ResetPasswordRequest,
  SessionResponse,
  SignupEntry,
  SignupSource,
  VerifyEmailRequest,
} from './identity';
// The viewer's territory (blueprint 11, T-312): chosen, stored, never inferred.
export { TERRITORY_CODE } from './territory';
export type {
  SetViewingTerritoryRequest,
  TerritoriesResponse,
  Territory,
  ViewingTerritory,
  ViewingTerritoryResponse,
} from './territory';
// Watch and highlights (blueprint 11, T-311): per territory, under the rights
// each source grants; "not supplied" and "not available" kept apart by shape.
export {
  BROADCASTER_KINDS,
  HIGHLIGHTS_PAGE_SIZE,
  VIEWING_ACCESS,
  VIEWING_BULK_MAX,
  VIEWING_COVERAGE_STATES,
  VIEWING_MODULES,
  VIEWING_RIGHTS,
} from './viewing';
export type {
  Broadcaster,
  BroadcasterKind,
  BroadcasterRequest,
  BroadcasterResponse,
  BroadcastersResponse,
  Highlight,
  HighlightCompetition,
  HighlightListItem,
  HighlightListTeam,
  HighlightRequest,
  BoxScoreFeedHealth,
  BoxScoreFeedRun,
  HighlightsFeedHealth,
  HighlightsFeedRun,
  HighlightsResponse,
  MatchViewing,
  ViewingAccess,
  ViewingBatchResponse,
  ViewingBulkRequest,
  ViewingBulkResponse,
  ViewingCompetition,
  ViewingCompetitionsResponse,
  ViewingCoverageRecord,
  ViewingCoverageRequest,
  ViewingCoverageResponse,
  ViewingCoverageState,
  ViewingDefault,
  ViewingDefaultRequest,
  ViewingDefaultResponse,
  ViewingDefaultsResponse,
  ViewingModule,
  ViewingOption,
  ViewingOptionRequest,
  ViewingOptionResponse,
  ViewingRemovalRequest,
  ViewingRights,
  ViewingSource,
  ViewingUpcomingFixture,
  ViewingUpcomingResponse,
} from './viewing';
export {
  CONTRAST_PREFERENCES,
  MOTION_PREFERENCES,
  PRIVACY_VISIBILITIES,
  TEXT_SIZE_PREFERENCES,
  THEME_PREFERENCES,
} from './profile';
export type {
  ContrastPreference,
  MotionPreference,
  TextSizePreference,
  OwnProfile,
  PrivacySettings,
  PrivacyVisibility,
  ProfileView,
  PublicProfile,
  FirstRunResponse,
  FirstRunState,
  ThemePreference,
  UpdatePreferencesRequest,
  UpdatePrivacyRequest,
  UpdateProfileRequest,
} from './profile';
export {
  competitionOrderGroup,
  TABLE_COUNTS,
  KNOCKOUT_ROUNDS,
  LEADERS_MINUTES_MAX,
  LEADERS_MINUTES_PRESETS,
  POPULAR_TEAMS,
  POPULAR_TEAMS_DAYS,
  SUGGESTED_TEAMS_PER_COMPETITION,
  TEAM_AVERAGE_METRICS,
} from './catalog';
export type {
  CompetitionDirectoryEntry,
  CompetitionDirectoryResponse,
  CompetitionPage,
  CompetitionTable,
  TableCount,
  CompetitionSummary,
  CompetitionsResponse,
  CountriesResponse,
  CountryRef,
  CountrySummary,
  FollowSuggestionsResponse,
  FormResult,
  GroupTable,
  ConferenceTable,
  KnockoutBracket,
  KnockoutLeg,
  KnockoutRound,
  KnockoutRoundKey,
  KnockoutTeam,
  KnockoutTie,
  Leader,
  LeadersFilter,
  LeaderBoards,
  BoardPlayer,
  AssistLeader,
  CleanSheetLeader,
  CardLeader,
  PlayerMatch,
  PlayerAvailability,
  PlayerAvailabilityListing,
  PlayerAvailabilityReason,
  PlayerPage,
  PlayerSeasonMinutes,
  PlayerSeasonRecord,
  PlayerPosition,
  PlayerClub,
  PlayerNationalTeam,
  PlayerTeamRef,
  PlayerSpell,
  SeasonFixture,
  SeasonSummary,
  SquadPlayer,
  SquadPosition,
  StageSummary,
  SuggestedCompetition,
  PopularTeam,
  PopularTeamsResponse,
  SuggestedTeam,
  TableContext,
  TableRow,
  TeamAverageMetric,
  TeamCompetition,
  CompetitionKind,
  CompetitionScope,
  TeamCompetitionSplits,
  TeamFixture,
  TeamPage,
  TeamManager,
  OpponentLevel,
  OpponentLevelModule,
  OpponentLevelReason,
  TeamPageFixture,
  TeamScorer,
  TeamTopScorers,
  TeamSplitRecord,
  TeamStatAverage,
  TeamSummary,
  TeamsResponse,
} from './catalog';
// Coaches: the coach page and the team page's head coach (T-1439, D-230).
export type { CoachCareerSpell, CoachCareerTeam, CoachPage, TeamHeadCoach } from './coaches';
// Transfers as the provider lists them (T-1440, D-231).
export type {
  PlayerTransfers,
  TeamTransfers,
  TransferClub,
  TransferKind,
  TransferLine,
} from './transfers';
// A player's season totals and career as the provider counts them (T-1431, D-223).
export type {
  PlayerProviderCareerTeam,
  PlayerProviderSeasonLine,
  PlayerProviderSeasons,
} from './player-provider-seasons';
// A team's season statistics as the provider counts them (T-1437, D-228).
export type {
  TeamSeasonCount,
  TeamSeasonMinuteBand,
  TeamSeasonScore,
  TeamSeasonStats,
  TeamSeasonStatsChoice,
  TeamSeasonStatsLine,
} from './team-season-stats';
// The match centre's competition context (blueprint 4.2, T-840).
export type {
  CompetitionContext,
  CompetitionContextTable,
  CompetitionContextTie,
  ContextStanding,
} from './competition-context';
// The Following feed (blueprint 12.1, T-333): ranked from qualified signals,
// never raw volume, and saying what it is showing.
export { FEED_RANKING_VERSION, FEED_SIGNALS } from './following-feed';
export type {
  FeedFixture,
  FeedFounderAnalysis,
  FeedItem,
  FeedItemBody,
  FeedPanelPost,
  FeedSignal,
  FeedSignalKind,
  FeedStory,
  FollowingFeed,
  FollowingFeedReason,
} from './following-feed';
export { FOLLOWED_ENTITY_TYPES, OWN_ORDER_MAX } from './following';
export type {
  FavouriteIds,
  FollowRequest,
  OwnOrderRequest,
  FollowedEntity,
  FollowedEntityType,
  FollowingResponse,
} from './following';
export type {
  ModelExpectedGoals,
  ModelForecastAvailable,
  ModelForecastRequest,
  ModelXiStrength,
  ModelForecastResponse,
  ModelForecastUnavailable,
  ModelCandidate,
  ModelEloSource,
  ModelHealth,
  ModelInputs,
  ModelLeadingFactor,
  ModelLeadingFactorKind,
  ModelProbabilities,
  ModelScorelineProbability,
  ModelUnavailableReason,
} from './forecast';
export { MAX_FORECAST_FIXTURES } from './forecast';
// The agents console's calendar and reminders (T-1788, D-391); its runtime values and day arithmetic are in './console'.
export type {
  CalendarDate,
  ConsoleCalendar,
  ConsoleCalendarEvent,
  ConsoleCalendarEventInput,
  ConsoleCalendarImport,
  ConsoleCalendarPush,
  ConsoleEventBasis,
  ConsoleEventColor,
  ConsoleEventRepeat,
  ConsoleReminderSent,
  ConsoleSubscription,
  ConsoleSubscriptionInput,
  ConsoleSubscriptionStatus,
  Recurring,
} from './console-calendar';
// The computer's heartbeat on every console page (T-1906, D-456); its times, limits and arithmetic are in './console'.
export type { ConsoleHeartbeat, ConsoleHeartbeatState, ConsolePcState } from './console-heartbeat';
export type {
  ConsoleDesk,
  ConsoleDeskItemKind,
  ConsoleDeskMove,
  ConsoleDeskMoveRequest,
  ConsoleDeskTopic,
} from './console-desks';
// The agents console's pre-launch checklist (T-1840, D-428); its runtime constants are in './console'.
export type {
  ConsoleChecklist,
  ConsoleChecklistAssignee,
  ConsoleChecklistAuthorKind,
  ConsoleChecklistEvent,
  ConsoleChecklistEventKind,
  ConsoleChecklistItem,
  ConsoleChecklistItemInput,
  ConsoleChecklistItemPatch,
  ConsoleChecklistList,
  ConsoleChecklistNote,
  ConsoleChecklistPerson,
  ConsoleChecklistSection,
  ConsoleChecklistStatus,
} from './console-checklist';
// The agents console's business model canvas (T-1856, D-441); its runtime constants are in './console'.
export type {
  ConsoleCanvas,
  ConsoleCanvasBlock,
  ConsoleCanvasCard,
  ConsoleCanvasCardInput,
  ConsoleCanvasCardPatch,
  ConsoleCanvasEvent,
  ConsoleCanvasEventKind,
  ConsoleCanvasField,
  ConsoleCanvasKey,
  ConsoleCanvasLastChange,
  ConsoleCanvasPerson,
  ConsoleCanvasTag,
} from './console-canvas';
// Posts to X and Instagram (T-1834, D-427); its runtime constants are in './console'.
export type {
  SocialAutomation,
  SocialAutomationLevel,
  SocialDailyLimit,
  SocialDailyLimitChange,
  SocialNetworkHealth,
  SocialNetworkReadiness,
  SocialNotReadyReason,
  SocialPublishingHealth,
  SocialCardGoal,
  SocialCardModel,
  SocialCardPayload,
  SocialWeekPayload,
  SocialPostPayload,
  SocialCardResponse,
  SocialCardTeam,
  SocialAnyPostKind,
  SocialConsoleAuditRow,
  SocialConsolePost,
  SocialConsoleVideo,
  SocialConsoleView,
  SocialConsoleWaiting,
  SocialForecastPayload,
  SocialGate,
  SocialGateCheck,
  SocialKeyStatus,
  SocialNetwork,
  SocialOutcome,
  SocialPostKind,
  SocialPostOrigin,
  SocialPostState,
  SocialResultPayload,
  SocialSensitiveReason,
  SocialSensitiveTopic,
  SocialSwitchState,
  SocialGenerationState,
  SocialUsage,
  SocialUsageDay,
  SocialLlmUse,
  SocialGenerationPair,
  SocialGenerationMatch,
  SocialGenerationChange,
  SocialMatchChoice,
  SocialVerdictPayload,
} from './social-publishing';
// The social videos (T-1934, D-454); the runtime values are in './console'.
export type {
  SocialVideoAspect,
  SocialVideoFormat,
  SocialVideoFullTimeResultProps,
  SocialVideoGoal,
  SocialVideoKind,
  SocialVideoLocale,
  SocialVideoMatchdayPreviewProps,
  SocialVideoName,
  SocialVideoProps,
  SocialVideoRenderJob,
  SocialVideoRenderResult,
  SocialVideoMeasure,
  SocialVideoScript,
  SocialVideoShape,
  SocialVideoShapeBag,
  SocialVideoState,
  SocialVideoSubject,
  SocialVideoTeam,
  SocialVideoWeeklyModelCheckProps,
} from './social-video';
// How the posts were received (T-2330, D-600); the runtime values are in './console'.
export type {
  SocialCompareBy,
  SocialCounting,
  SocialExperiment,
  SocialExperimentEnd,
  SocialExperimentResult,
  SocialExperimentStart,
  SocialFigure,
  SocialFollowerCount,
  SocialFollowersChange,
  SocialGroupKey,
  SocialInsightAtWeek,
  SocialInsightComparison,
  SocialInsightFigure,
  SocialInsightGroup,
  SocialInsightLoss,
  SocialInsightMatch,
  SocialInsightNetwork,
  SocialInsightOutcome,
  SocialInsightPost,
  SocialInsightPostName,
  SocialInsightReading,
  SocialInsightSpread,
  SocialInsightSubject,
  SocialInsightWaiting,
  SocialInsightWeek,
  SocialInsightsView,
  SocialLossCause,
  SocialMark,
  SocialMarkAbout,
  SocialMarkChange,
  SocialMarkVerdict,
  SocialMedium,
  SocialReadRefusal,
  SocialReadingChange,
  SocialReadingState,
  SocialReadingsDelete,
  SocialReadingsDeleted,
  SocialSuggestion,
  SocialTangle,
  SocialVerdict,
} from './social-insights';
// The agents console's data providers' comparison (T-1830, D-423); its runtime constants are in './console'.
export type {
  ConsoleProvider,
  ConsoleProviderConfidence,
  ConsoleProviderCriterion,
  ConsoleProviderFact,
  ConsoleProviderPlan,
  ConsoleProviders,
  ConsoleProviderStatus,
} from './console-providers';
// The agents console's forecast-model page (T-1729, D-355); its runtime constants are in './console' (kept out of this barrel so they never reach a public page's bundle).
export type {
  ConsoleLabEntry,
  ConsoleLabGroup,
  ConsoleLabGroupKey,
  ConsoleLabGroupResult,
  ConsoleLabJudgement,
  ConsoleLabKind,
  ConsoleLabVerdict,
  ConsoleModelLab,
} from './console-model-lab';
export type {
  ConsoleModelCalibrationBand,
  ConsoleModelCandidate,
  ConsoleModelComparison,
  ConsoleModelCompetition,
  ConsoleModelDrift,
  ConsoleModelDriftWindow,
  ConsoleModelEstimate,
  ConsoleModelInputKey,
  ConsoleModelInputState,
  ConsoleModelMissing,
  ConsoleModelMissingReason,
  ConsoleModelOutcome,
  ConsoleModelPairFigures,
  ConsoleModelPairSide,
  ConsoleModelRecord,
  ConsoleModelReport,
  ConsoleModelVersion,
  ConsoleModelVersionCounts,
  ConsoleModelVersionState,
} from './console-model';
// The agents console's page of the site's members (T-2288, D-575); its runtime constants are in './console'.
export type {
  ConsoleMemberActing,
  ConsoleMemberActionRequest,
  ConsoleMemberAddressResponse,
  ConsoleMemberAuditEntry,
  ConsoleMemberFilter,
  ConsoleMemberLookupRequest,
  ConsoleMemberLookupResponse,
  ConsoleMemberModeration,
  ConsoleMemberResponse,
  ConsoleMemberRow,
  ConsoleMemberSessionsResponse,
  ConsoleMemberSort,
  ConsoleMemberStatusRequest,
  ConsoleMemberStatusResponse,
  ConsoleMemberVerificationResponse,
  ConsoleMembersResponse,
} from './console-members';
// The agents console's page of the site's settings (T-2303, D-590); its runtime constants are in './console'.
export type {
  ConsoleSiteAction,
  ConsoleSiteActing,
  ConsoleSiteChange,
  ConsoleSiteChangedResponse,
  ConsoleSiteCompetition,
  ConsoleSiteFeature,
  ConsoleSiteFeatureRequest,
  ConsoleSiteLanguage,
  ConsoleSiteMark,
  ConsoleSiteMatch,
  ConsoleSiteMatchesResponse,
  ConsoleSiteNamed,
  ConsoleSiteOnOff,
  ConsoleSiteOpenSignupsRequest,
  ConsoleSiteOrderRequest,
  ConsoleSiteOrderResponse,
  ConsoleSiteOrderSavedResponse,
  ConsoleSiteOrderSummary,
  ConsoleSiteReasonRequest,
  ConsoleSiteResponse,
  ConsoleSiteServer,
  ConsoleSiteSignups,
  ConsoleSiteStoriesResponse,
  ConsoleSiteStory,
  ConsoleSiteTakeBackRequest,
} from './console-site';
// The agents console's page of the site's robots (T-2363, D-615); its runtime constants are in './console'.
export type {
  ConsoleRobot,
  ConsoleRobotCall,
  ConsoleRobotMark,
  ConsoleRobotOutcome,
  ConsoleRobotRecord,
  ConsoleRobotResponse,
  ConsoleRobotRule,
  ConsoleRobotStartRequest,
  ConsoleRobotStopRequest,
  ConsoleRobotsChangedResponse,
  ConsoleRobotsResponse,
} from './console-robots';
// The agents console's server page (T-2274, D-566); its runtime constants are in './console'.
export type {
  ConsoleServerApi,
  ConsoleServerDatabase,
  ConsoleServerNow,
  ConsoleServerPoint,
  ConsoleServerRange,
  ConsoleServerRedis,
  ConsoleServerReport,
  ServerAmount,
  ServerLevel,
} from './console-server';
export type {
  ForecastKind,
  ForecastListEntry,
  ForecastListResponse,
  ForecastSummary,
  ForecastSummaryEntry,
  ForecastSummaryListResponse,
  ForecastUnavailableReason,
  ForecastVersion,
  ForecastVersionsResponse,
} from './forecast';
export type {
  FixtureEvaluationsResponse,
  ForecastEvaluation,
  MatchOutcome,
  ModelPerformanceResponse,
  ModelPerformanceRow,
  CandidateCompetitionRecord,
  CandidateRecord,
  CandidateRecordsResponse,
  CandidateShadowHealth,
} from './forecast';
export type {
  AccuracyCalibration,
  AccuracyMetrics,
  AccuracyPeriod,
  AccuracyPoint,
  AccuracyReference,
  AdminAccuracySeries,
  AdminModelAccuracyResponse,
  CalibrationBin,
  PublicAccuracyPoint,
  PublicAccuracySeries,
  PublicModelAccuracyResponse,
  PublicOverallSeries,
  PublicVersionSeries,
} from './forecast';
export type { ModelUpset, ModelUpsetEntity, ModelUpsetGap, ModelUpsetResponse } from './forecast';
export {
  ACCURACY_MINIMUM_MATCHES,
  ACCURACY_PERIODS,
  CALIBRATION_MINIMUM_FORECASTS,
  CALIBRATION_STEPS,
  CANDIDATE_FAILURE_LOOKBACK_DAYS,
  PROMOTION_MINIMUM,
} from './forecast';
export {
  STALE_LIVE_AFTER_MS,
  STOPPED_CLOCK_MINUTES,
  liveFreshnessFrom,
  readShootout,
  scoreConflictOf,
  stillToPlay,
} from './scores';
export { AVAILABILITY_STALE_AFTER_MS, LIVE_STATS_STALE_AFTER_MS } from './match-centre';
export type {
  FixtureStatus,
  Freshness,
  ScoreCard,
  ScoreCardIncident,
  ScoreCardIncidentKind,
  ScoreCardTeam,
  ScoreConflict,
  ScoreConflictReason,
  ScoreDispute,
  ScoreLine,
  ShootoutKick,
  ShootoutReading,
  ScoresAgeFilter,
  StageSource,
  ScoresFilters,
  ScoresGroup,
  ScoresResponse,
} from './scores';
export type {
  CoverageModule,
  ExpectedGoalsMetric,
  ExpectedGoalsSource,
  FormEntry,
  HeadToHeadEntry,
  LineupGrid,
  MatchAbsence,
  MatchAbsenceGap,
  MatchCentre,
  MatchHeader,
  MatchIncident,
  MatchIncidentDetail,
  AbsenceReasonCode,
  MatchIncidentKind,
  MatchLineupPlayer,
  MatchLineups,
  UnidentifiedLineupEntry,
  MatchPeriod,
  MatchExpectedGoals,
  MatchPlayerExpected,
  MatchPlayerStats,
  MatchStatMetric,
  MatchStatRow,
  MatchTeam,
  PlayerMatchMetric,
  VenueDetails,
  VenueSurface,
} from './match-centre';
// The match centre's key players (blueprint 4.2, T-841): a stated rule, not a judgement.
export { KEY_PLAYERS_PER_SIDE } from './key-players';
export type { KeyPlayer, KeyPlayerAvailability, KeyPlayers, KeyPlayersSide } from './key-players';
export {
  DEFAULT_PICK_CONFIDENCE,
  FRIEND_PREDICTIONS_DAYS,
  FRIEND_PREDICTIONS_LIMIT,
  MAX_EXPLANATION_LENGTH,
  MAX_REASON_TAGS,
  PREDICTION_REASON_TAGS,
  PREDICTION_SHARE_TOKEN,
} from './predictions';
export type {
  CalledItCard,
  FixtureSettlementsResponse,
  FriendPrediction,
  FriendPredictionsResponse,
  GroupPredictionCall,
  GroupPredictionComparison,
  GroupPredictionComparisonResponse,
  OwnPredictionHistoryResponse,
  OwnPredictionShareResponse,
  PendingPick,
  PendingPickResponse,
  PendingPickStatus,
  Prediction,
  PredictionHistoryFixture,
  PredictionHistoryItem,
  PredictionHistoryResponse,
  PredictionOutcome,
  PredictionReasonTag,
  PredictionResponse,
  PredictionShare,
  PredictionShareResponse,
  PredictionVersion,
  PublicPredictionShareResponse,
  SavePendingPickRequest,
  Settlement,
  SettlementRunResponse,
  SettlementVoidReason,
  SubmitPredictionRequest,
} from './predictions';
// Deciding which matches have a public discussion (blueprint 10.2, T-253).
// An operator decides, and every shape here carries a required reason.
export type { PanelDecisionRequest, PanelListResponse, PanelRecord } from './panel-admin';

// Reacting to a panel post and following a contributor (blueprint 10.2, T-252).
// Both open to any member, and neither a way to post: a reaction is one of six
// named values and a follow carries nothing at all.
export { PANEL_REACTIONS, isPanelReaction } from './panel-social';
export type {
  FollowStatus,
  FollowedMember,
  FollowedMembersResponse,
  MyPostReactions,
  PanelReaction,
  PanelReactionTally,
} from './panel-social';

// In-product notifications (blueprint 12.2, T-270). The defaults live here and
// nowhere else: "a missing preference row means the documented default" is only
// true while the document and the code are the same thing.
export {
  ADMIN_ONLY_NOTIFICATION_KINDS,
  MATCH_ALERT_KINDS,
  MUTE_SCOPES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_OF,
  NOTIFICATION_DEFAULTS,
  NOTIFICATION_HOURLY_CAP,
  NOTIFICATION_KINDS,
  NOTIFICATION_TEXT,
  QUIET_HOURS_EXEMPT,
  QUIET_HOURS_RULE,
  isMatchAlertKind,
  isNotificationKind,
  notificationLine,
  notificationPath,
} from './notifications';
export type {
  MatchAlertKind,
  MuteScope,
  Notification,
  NotificationCategory,
  NotificationKind,
  NotificationMute,
  NotificationPreference,
  NotificationSettings,
  NotificationSubject,
  PushState,
  PushSubscriptionRequest,
  PushUnsubscribeRequest,
  NotificationsResponse,
  QuietHours,
  SetNotificationPreferenceRequest,
  SetQuietHoursRequest,
} from './notifications';

// The public match discussion (blueprint 10.2, T-251). Reading is open and
// posting is granted, so the panel and the viewer's permission are separate
// shapes: a guest gets the first and the second does not apply to them.
export { PANEL_LATEST_BATCH, PANEL_LATEST_POSTS } from './match-panel';
export type {
  MatchPanelPage,
  PanelAuthor,
  PanelLatest,
  PanelLatestResponse,
  PanelLink,
  PanelLinkedIncident,
  PanelLinkedPrediction,
  PanelLinkKind,
  PanelLinkRequest,
  PanelPermission,
  PanelPost,
  PanelRefusal,
  PanelState,
  SubmitPanelPostRequest,
} from './match-panel';

// Approval to post on a public panel (blueprint 9.4 and 10.2, T-250). Computed
// eligibility and a granted privilege are separate types on purpose: nothing
// here lets one become the other.
export type {
  ContributorCandidate,
  ContributorEligibility,
  ContributorFlag,
  ContributorFlagClosure,
  ContributorFlagListResponse,
  ContributorGrant,
  ContributorListResponse,
  ContributorStatusResponse,
  EligibilityShortfall,
  DismissContributorFlagRequest,
  GrantContributorRequest,
  GrantEvent,
  GrantEventRequest,
  GrantStanding,
} from './contributor';
export type {
  Achievement,
  AchievementKind,
  AchievementRound,
  Achievements,
  AchievementsResponse,
  CareerPoints,
  CareerPointsResponse,
  CompetitionRating,
  EligibilityResponse,
  LeaderboardEntry,
  LeaderboardPeriod,
  LeaderboardPeriodKind,
  LeaderboardResponse,
  LeaderboardScope,
  MyRatingResponse,
  PointsReason,
  PointsTransaction,
  PrivilegeEligibility,
  Rating,
  RatingComponents,
  RatingHistory,
  RatingHistoryPoint,
  RatingHistoryResponse,
  RatingResponse,
  RatingTier,
} from './reputation';
export { ACHIEVEMENT_KINDS, LEADERBOARD_PERIOD_KINDS, LEADERBOARD_SCOPES } from './reputation';
export type {
  AccountStatus,
  AdminOverview,
  AdminUser,
  AdminUsersResponse,
  AuditRecord,
  AuditResponse,
  CoverageStatusRow,
  FreshnessRow,
  RatingConfig,
  SetCoverageRequest,
  SetUserStatusRequest,
  SetUserStatusResponse,
} from './admin';
export type {
  AgainstRobotsResponse,
  MatchRobotsResponse,
  RobotCall,
  RobotPick,
  RobotRecord,
  RobotResponse,
  RobotRule,
  RobotView,
  RobotsResponse,
} from './robots';
export { ROBOT_PICKS_LAST_PAGE, ROBOT_PICKS_PAGE } from './robots';
export { SEARCH_COMMUNITY_TYPES, SEARCH_ENTITY_TYPES, SEARCH_TYPES } from './search';
export type {
  GroupSearchResult,
  MemberSearchResult,
  SearchCommunityType,
  SearchEntityType,
  SearchResponse,
  SearchResult,
  SearchTeamContext,
  SearchType,
  StorySearchResult,
} from './search';

// The social graph (blueprint 8.1, T-200). Contact only: nothing here imports a
// prediction, a forecast or an analysis.
export { ROBOT_NOT_OPEN_MESSAGE } from './social';
export type {
  BlockedMember,
  BlocksResponse,
  Friend,
  FriendRequest,
  FriendRequestsResponse,
  FriendStatus,
  FriendStatusResponse,
  FriendsResponse,
  SocialMember,
} from './social';

// Moderation (blueprint 10.4 and 16, T-210, D-053). Every list is short on
// purpose and grows only when something enforces the next entry.
export {
  APPEALABLE_DECISION_OUTCOMES,
  APPEAL_ANSWER_OUTCOMES,
  APPEAL_RESPONSE_DAYS,
  GROUP_DECISION_OUTCOMES,
  MAX_APPEAL,
  MAX_APPEAL_ANSWER_REASON,
  MAX_GROUP_DECISION_REASON,
  MAX_REPORT_DETAIL,
  MEMBER_ITEMS_SHOWN,
  MODERATION_OUTCOMES,
  ROBOT_OUTCOMES,
  REPORT_REASONS,
  REMOVABLE_ITEM_KINDS,
  REPORT_SUBJECTS,
  SANCTION_SCOPES,
} from './moderation';
export type {
  AnswerAppealRequest,
  AnswerAppealResponse,
  AppealAnswer,
  AppealAnswerOutcome,
  AppealNote,
  AppealableDecisionOutcome,
  QueuedAppealAnswer,
  GroupAppealNote,
  GroupAppealRequest,
  GroupAppealResponse,
  GroupClosure,
  GroupDecisionOutcome,
  GroupDecisionRequest,
  GroupDecisionResponse,
  GroupModerationView,
  GroupQueueSubject,
  RemoveGroupContentRequest,
  RemovableItem,
  RemovableItemKind,
  DecideRequest,
  LiftSanctionRequest,
  MemberItem,
  MemberModerationHistory,
  ModerationDecision,
  ModerationQueueResponse,
  ModerationOutcome,
  OwnDecision,
  OwnSanction,
  OwnStandingResponse,
  Report,
  ReportReason,
  ReportSubject,
  QueueSubject,
  QueuedAppeal,
  QueuedReport,
  Sanction,
  SubmitReportResponse,
  SanctionRequest,
  SanctionScope,
  SubmitReportRequest,
} from './moderation';

// Conversations (blueprint 8.3, T-220). Ordered by sequence, never by clock.
export {
  CARD_KINDS,
  CONVERSATION_KINDS,
  GROUP_DISCUSSIONS_HOURS,
  GROUP_DISCUSSIONS_LIMIT,
  MAX_MESSAGE_LENGTH,
  MAX_MESSAGE_REMOVAL_REASON,
  MESSAGE_PAGE_SIZE,
  MIN_SEARCH_TERM,
  REACTIONS,
  SEARCH_RESULT_LIMIT,
} from './conversations';
export type {
  CardKind,
  ConversationKind,
  ConversationSearchResponse,
  ConversationMember,
  ConversationPage,
  ConversationSummary,
  ConversationsResponse,
  FixtureCard,
  GroupDiscussionsResponse,
  GroupThreadsResponse,
  Message,
  MessageRemoval,
  RemoveMessageRequest,
  Reaction,
  ReactionCount,
  OpenThreadRequest,
  SendMessageRequest,
  SendMessageResponse,
  SharedCard,
} from './conversations';

// Groups (blueprint 8.2 and the exclusive groups of 10.1, T-240). Three
// visibilities, because "found but not read" is the case a boolean would lose.
export {
  MAX_GROUP_RULES,
  GROUP_FAVOURITE_TYPES,
  GROUP_INVITE_POLICIES,
  INVITE_LINK_DEFAULT_HOURS,
  INVITE_LINK_DEFAULT_USES,
  INVITE_LINK_MAX_HOURS,
  INVITE_LINK_MAX_USES,
  INVITE_LINK_MIN_HOURS,
  INVITE_LINK_STATES,
  GROUP_ROLES,
  GROUP_SLUG_PATTERN,
  GROUP_STANDINGS,
  GROUP_VISIBILITIES,
  MAX_GROUP_DESCRIPTION,
  MAX_GROUP_NAME,
  MAX_JOIN_NOTE,
  MAX_OPEN_POLLS,
  MAX_POLL_OPTION,
  MAX_POLL_OPTIONS,
  MAX_POLL_QUESTION,
  MAX_POLL_REMOVAL_REASON,
  MIN_GROUP_NAME,
  MIN_POLL_OPTIONS,
  POLL_DEFAULT_HOURS,
  POLL_MAX_HOURS,
  POLL_MIN_HOURS,
} from './groups';
export type {
  AcceptGroupRulesRequest,
  GroupRules,
  SetGroupRulesRequest,
  GroupDirectoryFilters,
  GroupFavourite,
  GroupFavouriteRef,
  GroupFavouriteType,
  CreatedGroupInviteLink,
  CreateGroupInviteLinkRequest,
  FollowInviteLinkResponse,
  GroupInviteLink,
  GroupInviteLinkResponse,
  GroupInviteLinksResponse,
  InviteLinkPreview,
  InviteLinkPreviewResponse,
  InviteLinkState,
  CreateGroupPollRequest,
  CreateGroupRequest,
  Group,
  GroupPoll,
  GroupPollOption,
  GroupPollResponse,
  GroupPollsResponse,
  GroupPollVoteRequest,
  GroupHistoryEntry,
  GroupHistoryResponse,
  GroupInvite,
  GroupInvitePolicy,
  GroupInvitesResponse,
  GroupJoinRequest,
  GroupJoinRequestsResponse,
  GroupMember,
  GroupResponse,
  GroupRole,
  GroupStanding,
  GroupSummary,
  GroupVisibility,
  GroupsResponse,
  JoinGroupRequest,
  RemoveGroupPollRequest,
  SetGroupInvitePolicyRequest,
  SetGroupRoleRequest,
  UpdateGroupRequest,
} from './groups';

// The chat socket (blueprint 8.3, T-230). Delivery only: everything a member
// can change stays on the HTTP surface above.
export { CHAT_CLOSE, CHAT_SOCKET_PATH } from './chat-socket';
export type {
  ChatClientFrame,
  ChatCloseCode,
  ChatDropReason,
  ChatEvent,
  ChatRefusal,
  ChatServerFrame,
} from './chat-socket';

// News (blueprint 3.1 and 3.3, T-143). A story is its promoted original and a
// link back to the publisher; each section says what it is computed from.
export {
  BREAKING_STRIP_LIMIT,
  BREAKING_WINDOW_HOURS,
  FIXTURE_NEWS_LIMIT,
  ENTITY_NEWS_LIMIT,
  NEWS_COVERAGE_FLOOR,
  NEWS_COVERAGE_WINDOW_DAYS,
  NEWS_CURSOR_MAX_WAITING,
  NEWS_PAGE_SIZE,
  NEWS_SECTIONS,
  SAVED_ARTICLES_LIMIT,
  STORY_LABEL_ORIGINS,
  STORY_TYPES,
  TRENDING_WEIGHTS,
  TRENDING_WINDOW_HOURS,
  isNewsFeedKind,
  isNewsSection,
  newsCoverageState,
  isStoryType,
  newsSourcesMixed,
  packId,
  readNewsCursor,
  unpackId,
  writeNewsCursor,
} from './news';
export type {
  BreakingClearRequest,
  BreakingListResponse,
  BreakingMark,
  BreakingMarkRequest,
  BreakingNewsResponse,
  BreakingRecord,
  DebateClearRequest,
  DebateListResponse,
  DebateRecord,
  DebateSelectionRequest,
  FixtureNewsReason,
  FixtureNewsResponse,
  EntityNewsReason,
  EntityNewsResponse,
  CompetitionNewsCoverage,
  NewsCoverageReport,
  NewsCoverageSource,
  NewsCoverageState,
  NewsCursor,
  NewsEntity,
  NewsFilters,
  NewsRights,
  NewsSection,
  NewsSectionReason,
  NewsReport,
  NewsSectionResponse,
  NewsStoryCard,
  SavedArticle,
  SavedArticleState,
  SavedArticlesResponse,
  ReviewState,
  StoryLabelOrigin,
  StoryPage,
  StoryType,
  StoryTypeLabel,
  StoryTypeRequest,
  StoryVersion,
  TranslationRequest,
  VersionOrigin,
} from './news';
// News sources in the console (T-1015).
export {
  NEWS_FEED_PREVIEW_ITEMS,
  NEWS_IMAGE_LICENCES,
  NEWS_SOURCE_KINDS,
  NEWS_SOURCE_OTHER_KINDS,
  NEWS_SOURCE_RIGHTS,
} from './news';
export type { ArticleImageOverrideRequest, NewsImage, NewsImageLicence } from './news';
export type {
  NewsFeedPreview,
  NewsFeedPreviewItem,
  NewsFeedPreviewRequest,
  NewsFeedYield,
  NewsSourceDropRequest,
  NewsSourceEditRequest,
  NewsSourceFetch,
  NewsSourceKind,
  NewsSourceOtherKind,
  NewsSourceRecord,
  NewsSourceRequest,
  NewsSourceRights,
  NewsSourcesResponse,
  NewsSourceVisibilityRequest,
  NewsSourceWriteResponse,
  RobotsVerdict,
} from './news';
// The intelligence layer (Phase 5, D-070): a language model behind one port,
// its honest absence, and the labelled shape of anything a machine wrote.
export type {
  AskReason,
  AskResponse,
  Briefing,
  BriefingDay,
  BriefingDigest,
  BriefingNotice,
  BriefingOutcome,
  BriefingReason,
  BriefingResponse,
  IntelligenceHealth,
  LanguageModelState,
  MachineText,
  MatchSummary,
  MatchSummaryOutcome,
  MatchSummaryReason,
  MatchSummaryRequest,
  MatchSummaryResponse,
  SearchIntent,
  ModerationSuggestion,
  SuggestedCategory,
  SuggestionOutcome,
  SummaryGrounding,
} from './intelligence';
export type {
  Audience,
  AudienceFilter,
  AudienceFollowType,
  AudiencesResponse,
  Campaign,
  CampaignDispatch,
  CampaignsResponse,
  CreateAudienceRequest,
  CreateCampaignRequest,
  SendCampaignRequest,
} from './campaigns';
export { AUDIENCE_FOLLOW_TYPES } from './campaigns';
// The watchdog over the health views (T-801): conditions, thresholds, transitions.
export { WATCHDOG_LEVELS } from './watchdog';
export type {
  AdminAlertsReport,
  AlertChannelOutcomes,
  AlertDelivery,
  WatchdogCondition,
  WatchdogEvent,
  WatchdogEventKind,
  WatchdogFreshness,
  WatchdogLevel,
  WatchdogReport,
  WatchdogThreshold,
  WatchdogUnit,
} from './watchdog';
// Data-quality checks over the stored feed (T-820) and their admin page (T-821).
export { DATA_QUALITY_CHECKS } from './data-quality';
export type {
  DataQualityCheck,
  DataQualityCheckState,
  DataQualityCount,
  DataQualityCoverageProposal,
  DataQualityFinding,
  DataQualityFixtureRef,
  DataQualityReport,
  RefetchDataQualityRequest,
  RefetchDataQualityResponse,
  ReviewDataQualityBatchRequest,
  ReviewDataQualityBatchResponse,
  ReviewDataQualityFindingRequest,
} from './data-quality';
// API errors and job failures counted per hour (T-803).
export { FAILURE_RETENTION_DAYS } from './failure-counts';
export type {
  FailureBucket,
  FailureCountsReport,
  JobFailureKind,
  QueueFailures,
  RouteErrors,
} from './failure-counts';
// Activity counts per UTC day for the admin console (T-807).
export { ACTIVITY_DEFAULT_DAYS, ACTIVITY_MAX_DAYS, ACTIVITY_METRICS } from './activity';
export type { ActivityGroup, ActivityMetric, ActivityReport, ActivitySeries } from './activity';
// The rate-limit inventory and refusals per day (T-811).
export { RATE_REFUSAL_DAYS, RATE_REFUSAL_RETENTION_DAYS } from './rate-limits';
export type {
  RateLimitCeiling,
  RateLimitEnforcement,
  RateLimitExemption,
  RateLimitSubject,
  RateLimitsReport,
  RateRefusalDay,
  RateRefusalOther,
} from './rate-limits';

// The translators' glossary (T-1011, D-130). The files are in `glossary/`,
// read as `@fmip/contracts/glossary/<locale>.json`.
// Types only: no browser page needs the glossary at run time, and every
// module the index loads is in every page's first-load JavaScript (T-808).
export type {
  Glossary,
  GlossaryEntry,
  GlossaryKind,
  GlossarySourceEntry,
  GlossaryStatus,
} from './glossary';

// The automatic translation checks (T-1012, D-131): the types only. The
// functions are `@fmip/contracts/translation-checks`, a subpath of their
// own, so a browser page that imports a constant from this index does not
// carry the checks in its first-load JavaScript (T-808's budgets).
export type {
  TranslationCheck,
  TranslationCheckContext,
  TranslationCheckOutcome,
  TranslationCheckOverride,
  TranslationCheckResult,
  TranslationField,
  TranslationName,
  TranslationReviewRefusal,
  TranslationReviewRequest,
  TranslationTexts,
} from './translation-checks';

// The translator's desk (T-1013): the queue per language and one article's
// source, translation, checks and glossary terms.
export type {
  TranslationDesk,
  TranslationDeskVersion,
  TranslationGlossaryHit,
  TranslationMemoryEntry,
  TranslationPerson,
  TranslationQueue,
  TranslationQueueItem,
  TranslationVersionSummary,
} from './translation-desk';

// Featured matches on the homepage (T-1161, D-153).
export {
  HOMEPAGE_FEATURE_LIMIT,
  HOMEPAGE_FEATURE_MAX_HOURS,
  HOMEPAGE_FEATURE_MIN_HOURS,
} from './homepage';
export type {
  FeaturedMatch,
  FeaturedMatchesResponse,
  HomepageFeatureClearRequest,
  HomepageFeatureListResponse,
  HomepageFeatureRecord,
  HomepageFeatureRequest,
} from './homepage';
// An editor's sourced note on a match page (T-1987, D-473).
export {
  FIXTURE_NOTE_CAUSES,
  FIXTURE_NOTE_DURATION_MAX,
  FIXTURE_NOTE_KINDS,
  FIXTURE_NOTE_LIMIT,
  FIXTURE_NOTE_MINUTE_MAX,
  FIXTURE_NOTE_SOURCE_NAME_MAX,
  FIXTURE_NOTE_SOURCE_URL_MAX,
  isNoteSourceUrl,
} from './fixture-note';
export type {
  FixtureNote,
  FixtureNoteCause,
  FixtureNoteCreated,
  FixtureNoteKind,
  FixtureNoteListResponse,
  FixtureNoteRecord,
  FixtureNoteRequest,
  FixtureNoteWithdrawRequest,
} from './fixture-note';
// The competitions' order in the console (T-1162, D-154).
export { COMPETITION_ORDER_MAX } from './competition-order';
export type {
  AdminCompetition,
  AdminCompetitionsResponse,
  SetCompetitionOrderRequest,
  SetCompetitionOrderResponse,
} from './competition-order';
// Incident switches without a deploy (T-2016, D-488).
export { INCIDENT_SWITCHES, POSTING_PAUSED_MESSAGE } from './incident';
export type {
  AdminIncidentResponse,
  HiddenStoryRecord,
  IncidentChangeRequest,
  IncidentSwitchName,
  IncidentSwitchRecord,
  IncidentSwitchesResponse,
} from './incident';
// Holding back a language that is ready (T-1163, D-155).
export { HOLDABLE_LOCALES } from './locale-hold';
export type {
  HeldLocalesResponse,
  HoldableLocale,
  LocaleHoldListResponse,
  LocaleHoldRecord,
  LocaleHoldRequest,
} from './locale-hold';
// Rating thresholds as versioned rows (T-1160, D-152, D-164).
export {
  RATING_THRESHOLD_BOUNDS,
  RATING_THRESHOLD_FIELDS,
  RATING_THRESHOLD_MAX_LEAD_DAYS,
} from './rating-threshold';
export type {
  RatingThresholdListResponse,
  RatingThresholdValues,
  RatingThresholdVersion,
  SetRatingThresholdsRequest,
} from './rating-threshold';
// League zones from a committed list (T-1167, D-171). The list is
// `zones/league-zones.json`, read as `@fmip/contracts/zones/league-zones.json`.
// T-1674 (D-323): zones of a conference's table, and a league's own ranking.
export {
  DEFAULT_RANKING,
  LEAGUE_ZONE_KINDS,
  TABLE_CRITERIA,
  leagueRankingFor,
  leagueZonesFor,
  zoneOfPlace,
  zonesOfTable,
} from './league-zones';
export type {
  LeagueZone,
  LeagueZoneEntry,
  LeagueZoneKind,
  LeagueZones,
  TableCriterion,
  ZoneCompetition,
} from './league-zones';
// Today's moments that matter (T-1641, D-299): the top bar's matches.
export { MOMENT_KINDS, MOMENTS_LIMIT } from './moments';
export type { Moment, MomentForecast, MomentKind, MomentsResponse } from './moments';
// Football's confederations (T-1643, D-301): the competitions menu's regions.
export {
  CONFEDERATIONS,
  CONFEDERATION_BY_COUNTRY,
  continentalConfederation,
  countryConfederation,
} from './confederation';
export type { Confederation } from './confederation';
export {
  CONSOLE_AGENT_MODELS,
  CONSOLE_AGENT_SCHEDULES,
  CONSOLE_BOARD_COLUMNS,
  CONSOLE_CHAT_EVERY_MINUTES,
  CONSOLE_COMMAND_KINDS,
  CONSOLE_DECISION_ENTITY_KINDS,
  CONSOLE_FINDING_COMMAND_KINDS,
  CONSOLE_FLOW_INPUTS,
  CONSOLE_FLOW_LIMITS,
  CONSOLE_FLOW_OUTPUTS,
  CONSOLE_FLOW_READERS,
  CONSOLE_FLOW_TRIGGERS,
  CONSOLE_MESSAGE_MAX,
  CONSOLE_REJECT_REASON_MIN,
  CONSOLE_REPLY_MAX,
  CONSOLE_SNAPSHOT_SCHEMA,
  CONSOLE_SNOOZE_MAX_DAYS,
  CONSOLE_SNOOZE_MAX_DAYS_SEVERE,
  CONSOLE_USERNAME_PATTERN,
} from './agents-console';
export type {
  ConsoleAcceptInvitationRequest,
  ConsoleAgent,
  ConsoleAgentFlow,
  ConsoleAgentRun,
  ConsoleAuditBy,
  ConsoleAuditEntry,
  ConsoleAuditPage,
  ConsoleBoardCard,
  ConsoleBoardCardInput,
  ConsoleBoardColumn,
  ConsoleChatItem,
  ConsoleCommand,
  ConsoleCommandKind,
  ConsoleCommandRequest,
  ConsoleCommandStatus,
  ConsoleConversation,
  ConsoleDecision,
  ConsoleDecisionCategory,
  ConsoleDecisionChoice,
  ConsoleDecisionEntity,
  ConsoleDecisionEntityKind,
  ConsoleDecisionEvidence,
  ConsoleDecisionOption,
  ConsoleFinding,
  ConsoleFindingCommandKind,
  ConsoleFindingPending,
  ConsoleFindingStatus,
  ConsoleFlowInput,
  ConsoleFlowLimit,
  ConsoleFlowNode,
  ConsoleFlowOutput,
  ConsoleFlowReader,
  ConsoleFlowStep,
  ConsoleFlowTrigger,
  ConsoleInvitationView,
  ConsoleMe,
  ConsoleMemoryEntry,
  ConsoleMemorySource,
  ConsoleMessage,
  ConsoleMessageStatus,
  ConsolePostMessageRequest,
  ConsoleReport,
  ConsoleRequest,
  ConsoleRequestCounts,
  ConsoleRequestCreate,
  ConsoleRequestDecide,
  ConsoleRequestDetail,
  ConsoleRequestEdit,
  ConsoleRequestEvent,
  ConsoleRequestFiler,
  ConsoleRequestEventKind,
  ConsoleRequestImage,
  ConsoleRequestImageCaption,
  ConsoleRequestList,
  ConsoleRequestPriority,
  ConsoleRequestStatus,
  ConsoleRequestStatusChange,
  ConsoleSeverity,
  ConsoleSignInRequest,
  ConsoleSnapshot,
  ConsoleSnapshotResponse,
} from './agents-console';
export type {
  Competitor,
  CompetitorComparison,
  CompetitorComparisonsResponse,
  CompetitorDevice,
  CompetitorField,
  CompetitorMade,
  CompetitorNote,
  CompetitorNoteKind,
  CompetitorNotesResponse,
  CompetitorPage,
  CompetitorPageKind,
  CompetitorPageMode,
  CompetitorPageResponse,
  CompetitorPicture,
  CompetitorPictureOf,
  CompetitorPicturesResponse,
  CompetitorTopic,
  CompetitorsResponse,
} from './console-competitors';
