import type { CoverageState, Covered } from './coverage';
import type { EntityMedia } from './media';
import type { FixtureStatus } from './scores';
import type { ViewingTerritory } from './territory';

/**
 * Watch and highlights (blueprint 11, T-311): where a match can be watched
 * in the viewer's territory, and the official highlight afterwards.
 *
 * Every shape here is per territory, because the correct answer differs
 * between countries, and every shape names its source and what that source
 * grants, because a surface shows no more than it may (D-061's rights
 * model). "Not supplied" and "not available" are different sentences: the
 * `Covered` envelope carries the first and an empty list under `available`
 * carries the second, and only a source that covers the territory can say it.
 */
export const VIEWING_RIGHTS = ['link', 'thumbnail', 'embed'] as const;
/** What a source lets us show, in ascending order: a link, a thumbnail beside it, a player on our page. */
export type ViewingRights = (typeof VIEWING_RIGHTS)[number];

export const VIEWING_ACCESS = ['free', 'registration', 'subscription', 'pay_per_view'] as const;
export type ViewingAccess = (typeof VIEWING_ACCESS)[number];

export const BROADCASTER_KINDS = ['tv', 'streaming', 'radio'] as const;
export type BroadcasterKind = (typeof BROADCASTER_KINDS)[number];

export interface ViewingSource {
  id: string;
  name: string;
  rights: ViewingRights;
}

export interface Broadcaster {
  id: string;
  name: string;
  homepage_url: string | null;
  kind: BroadcasterKind;
}

/** One listing: this service, this access, this official destination, in this territory. */
export interface ViewingOption {
  id: string;
  broadcaster: Broadcaster;
  access: ViewingAccess;
  /** The official destination. The surface sends the viewer there; nothing is hosted. */
  url: string;
  /** ISO 3166-1 alpha-2 of the territory the listing is for. */
  territory: string;
  source: ViewingSource;
  /** True when a standing default created it (T-1360, D-181); false when an editor entered it by hand. */
  from_default: boolean;
  /** When the source last confirmed it (rule 4). */
  last_updated_at: string;
}

/**
 * The official highlight for a match in a territory: an embed where the
 * source grants one, else the official page. `url` is always the page, so a
 * dead player still has somewhere to send the viewer.
 */
export interface Highlight {
  id: string;
  kind: 'embed' | 'official_page';
  url: string;
  /** Present exactly when `kind` is `embed`; never from a source that grants less. */
  embed_url: string | null;
  /** Never from a source that grants a link only. */
  thumbnail_url: string | null;
  territory: string;
  source: ViewingSource;
  /**
   * Who published the clip ("LaLiga", "Sky Sports") when a licensed feed
   * supplied it (T-1366, D-184); null for the desk's official page, whose
   * publisher is the page itself. Never a provider's own field.
   */
  publisher: string | null;
  last_updated_at: string;
}

/**
 * The viewing module for one match (T-311; rendered by T-314 in four places).
 *
 * `territory` is the viewer's chosen one (T-312); `not_chosen` means the
 * surface asks, and both modules are `not_supplied` because there is no
 * territory to answer for. Otherwise each module is `not_supplied` when no
 * source covers the match's season in that territory, and `available` with
 * an empty list when a source that does cover it listed nothing -- the one
 * case in which "not available in your territory" is a fact and not a guess.
 */
export interface MatchViewing {
  fixture_id: string;
  territory: ViewingTerritory;
  options: Covered<ViewingOption[]>;
  highlights: Covered<Highlight[]>;
  /**
   * Whether any territory at all has a broadcaster, or a highlight on offer,
   * listed for this match (T-2098): a match with neither is not worth asking
   * the reader's territory for, and the page says there is no data instead
   * (rule 3). Absent from an API built before T-2098.
   */
  anywhere?: { options: boolean; highlights: boolean };
}

/** What one run of the highlights feed did (T-1366, D-184). */
export interface HighlightsFeedRun {
  started_at: string;
  finished_at: string;
  /** Finished matches inside the window with no clip yet. */
  waiting: number;
  /** Competitions of waiting matches that nobody mapped to the feed: never asked about. */
  unmapped_competitions: number;
  /** League-and-day questions asked. */
  questions: number;
  stored: number;
  /** Verified clips kept out, by reason: a team not mapped, no match of ours, more than one. */
  unmatched: { team_unmapped: number; no_fixture: number; ambiguous: number };
  /** Matched clips passed over because the feed could not say where they may be watched. */
  no_territory_rule: number;
  requests: number;
  /** Why the run stopped early (`quota`), or null. */
  stopped: 'quota' | null;
}

/**
 * `GET /health/highlights` (T-1366): whether the feed is on (`HIGHLIGHTLY_KEY`
 * set), whether this process runs it (`INGESTION_SCHEDULE=on`), today's
 * requests against the ceiling it shares with the box scores (T-1432), and
 * the newest run since this process started. `absent` is the normal state of a deployment without the key.
 */
export interface HighlightsFeedHealth {
  feed: 'absent' | 'configured';
  scheduled: boolean;
  daily_budget: number | null;
  requests_today: number | null;
  last_run: HighlightsFeedRun | null;
}

/** One run of the box-score job (T-1432, D-224). */
export interface BoxScoreFeedRun {
  started_at: string;
  finished_at: string;
  /** Finished matches inside the window still owed a box score. */
  waiting: number;
  /** Competitions of waiting matches that nobody mapped to the source: never asked about. */
  unmapped_competitions: number;
  /** League-and-day match lists asked for. */
  questions: number;
  /** Box scores asked for. */
  asked: number;
  /** Box scores stored (with or without a figure in them). */
  stored: number;
  /** Asked and answered with no players yet: asked again on a later run. */
  not_ready: number;
  /** Waiting matches the source's list did not place, by reason. */
  unmatched: { team_unmapped: number; no_fixture: number; ambiguous: number };
  /** Players the stored box scores listed that are not yet mapped to ours: queued for review. */
  players_unresolved: number;
  /**
   * Players mapped this run by the line-up rule (T-1436, D-227): same match,
   * same side, our line-up's shirt, and the name agrees.
   */
  players_linked: number;
  requests: number;
  /** Why the run stopped early: the shared daily ceiling (`quota`) or this run's batch, or null. */
  stopped: 'quota' | 'batch' | null;
}

/**
 * `GET /health/box-scores` (T-1432): whether the job is on (`HIGHLIGHTLY_KEY`
 * set), whether this process runs it, its batch, the ceiling it shares with
 * the highlights feed and today's requests against it, and the newest run.
 */
export interface BoxScoreFeedHealth {
  feed: 'absent' | 'configured';
  scheduled: boolean;
  batch: number | null;
  /** Shared with the highlights feed: the same count as `GET /health/highlights`. */
  daily_budget: number | null;
  requests_today: number | null;
  last_run: BoxScoreFeedRun | null;
}

/** `GET /viewing?fixture=<id>&fixture=<id>`: the same module for several matches, in the order asked, minus any id that is not a match. */
export interface ViewingBatchResponse {
  generated_at: string;
  territory: ViewingTerritory;
  fixtures: MatchViewing[];
}

/** How many clips one page of `GET /highlights` holds. */
export const HIGHLIGHTS_PAGE_SIZE = 20;

/**
 * A side of a listed clip's match: the team by id, named in the reader's
 * language, with its crest from our own origin (T-1614, D-285; D-176), absent
 * from an answer written before it was carried.
 */
export interface HighlightListTeam {
  id: string;
  name: string;
  short_name: string | null;
  crest?: EntityMedia;
}

/**
 * One clip on the Highlights page (T-1434): a licensed feed's link to the
 * original (D-184, link only, never embedded) with its match. `score` is the
 * latest stored score (after extra time where played), `null` when none is
 * stored; `penalties` only after a shoot-out.
 */
export interface HighlightListItem {
  id: string;
  url: string;
  publisher: string | null;
  source: ViewingSource;
  fixture: {
    id: string;
    kickoff_at: string;
    status: FixtureStatus;
    competition: { id: string; name: string; short_name: string | null; logo?: EntityMedia };
    home: HighlightListTeam;
    away: HighlightListTeam;
    score: { home: number; away: number } | null;
    penalties: { home: number; away: number } | null;
  };
  /**
   * True when the clip's territory rule limits it to some countries and the
   * reader has chosen no territory (T-1488, D-260): it is listed, and may not
   * play where they are. Always false with a territory chosen, where only
   * clips offered there are listed.
   */
  restricted: boolean;
  last_updated_at: string;
}

/**
 * A competition the filter offers: one with at least one clip offered to this
 * reader, with its logo from our own origin (T-1614, D-285).
 */
export interface HighlightCompetition {
  id: string;
  name: string;
  short_name: string | null;
  count: number;
  logo?: EntityMedia;
}

/**
 * `GET /highlights?territory=&competition=&page=` (T-1434, D-226): every
 * highlight link offered to the reader, newest match first, by page.
 *
 * `territory` is answered as on a match page (T-312). With one chosen, a clip
 * is listed where its rule offers it there (`offeredIn`); with none
 * (`offered: 'all'`, T-1488, D-260), every clip is listed and one limited to
 * some countries carries `restricted: true`. `total` counts the clips under the filter; an empty
 * `items` on page 1 is the empty state, never a missing one (rule 3).
 * `last_updated_at` is when the newest listed clip was read, `null` with none.
 */
export interface HighlightsResponse {
  generated_at: string;
  territory: ViewingTerritory;
  offered: 'territory' | 'all';
  competition: string | null;
  competitions: HighlightCompetition[];
  page: number;
  page_size: number;
  total: number;
  items: HighlightListItem[];
  last_updated_at: string | null;
}

// ---------------------------------------------------------------------------
// The editorial desk (T-313, D-069). Until a licence says otherwise, every
// listing and every highlight is a row an editor entered from a public
// schedule, under a source that grants a link and nothing more. Coverage is
// declared first, per season and territory, because a listing without a
// coverage row would be a fact nobody stood behind; and every write is an
// audit row with the editor, the reason and what was there before (rule 10).
// ---------------------------------------------------------------------------
export const VIEWING_MODULES = ['viewing', 'highlights'] as const;
export type ViewingModule = (typeof VIEWING_MODULES)[number];

/** What an editor may declare: covered (what is listed is what there is), partly, or not covered. `delayed` belongs to a feed. */
export const VIEWING_COVERAGE_STATES = ['available', 'limited', 'not_supplied'] as const;
export type ViewingCoverageState = (typeof VIEWING_COVERAGE_STATES)[number];

export interface BroadcasterRequest {
  name: string;
  homepage_url: string | null;
  kind: BroadcasterKind;
}

export interface BroadcasterResponse {
  broadcaster: Broadcaster;
}

/** `GET /admin/viewing/broadcasters`, by name. */
export interface BroadcastersResponse {
  broadcasters: Broadcaster[];
}

export interface ViewingCoverageRecord {
  season_id: string;
  territory: string;
  module: ViewingModule;
  state: CoverageState;
  /** Null exactly when the state is `not_supplied`. */
  source: ViewingSource | null;
  note: string | null;
  updated_at: string;
}

/** `PUT /admin/viewing/coverage`: one declaration, replacing the last for the same season, territory and module. */
export interface ViewingCoverageRequest {
  season_id: string;
  territory: string;
  module: ViewingModule;
  state: ViewingCoverageState;
  /** Why: which schedule, which desk. Required. */
  note: string;
}

/** `GET /admin/viewing/coverage?season=<id>`. */
export interface ViewingCoverageResponse {
  coverage: ViewingCoverageRecord[];
}

/** `POST /admin/fixtures/:id/viewing-options`. */
export interface ViewingOptionRequest {
  territory: string;
  broadcaster_id: string;
  access: ViewingAccess;
  /** The official destination; `http(s)` only. */
  url: string;
}

export interface ViewingOptionResponse {
  option: ViewingOption;
}

/** `PUT /admin/fixtures/:id/highlight`: the official highlight page for a territory; never a player, because the desk holds no rights to one. */
export interface HighlightRequest {
  territory: string;
  url: string;
}

/** `POST .../remove`: taking a listing or a highlight down needs a reason, which the audit row keeps. */
export interface ViewingRemovalRequest {
  reason: string;
}

// ---------------------------------------------------------------------------
// Defaults and bulk listing (T-1360, D-181): two labour savers for the desk.
// A default says once that every match of a competition in a territory is on
// one service, at one page; it is the audited act, and the listings it
// creates carry `from_default`. Coverage still rules: a default lists only
// the fixtures of a season the desk declared covered for the territory, and
// removing one of its listings is an exception it never re-creates.
// ---------------------------------------------------------------------------

/** A standing default: this competition, in this territory, on this service, at this page. */
export interface ViewingDefault {
  id: string;
  competition: { id: string; name: string };
  territory: string;
  broadcaster: Broadcaster;
  access: ViewingAccess;
  url: string;
  /** Which public schedule it is based on. */
  note: string;
  /** How many listings it created that still stand. */
  listings: number;
  created_at: string;
  updated_at: string;
}

/** `POST /admin/viewing/defaults`: refused unless the competition's current season is covered in the territory. */
export interface ViewingDefaultRequest {
  competition_id: string;
  territory: string;
  broadcaster_id: string;
  access: ViewingAccess;
  /** The official destination; `http(s)` only. */
  url: string;
  /** Which public schedule this is based on. Required; recorded. */
  note: string;
}

/** The default as created, and how many listings applying it created at once. */
export interface ViewingDefaultResponse {
  default: ViewingDefault;
  applied: number;
}

/** `GET /admin/viewing/defaults?competition=<id>&territory=<code>`: the standing ones, both filters optional. */
export interface ViewingDefaultsResponse {
  defaults: ViewingDefault[];
}

// `POST /admin/viewing/defaults/:id/remove` takes a `ViewingRemovalRequest`.
// It deletes the default's listings for matches not yet kicked off; those of
// matches already played stay, because they were true.

/** One competition as the desk picks it: its current season and that season's viewing coverage in the territory. */
export interface ViewingCompetition {
  id: string;
  name: string;
  short_name: string | null;
  /** The current season; `null` when the competition has none. */
  season: { id: string; label: string } | null;
  /** The declared viewing coverage of that season in the territory; `null` when nothing was declared. */
  coverage: CoverageState | null;
  /** Standing defaults for the competition in the territory. */
  defaults: number;
}

/** `GET /admin/viewing/competitions?territory=<code>`: the active competitions, by name. */
export interface ViewingCompetitionsResponse {
  territory: string;
  competitions: ViewingCompetition[];
}

/** One upcoming match in the desk's bulk view, with what is listed for it in the territory. */
export interface ViewingUpcomingFixture {
  id: string;
  kickoff_at: string;
  status: FixtureStatus;
  season_id: string;
  stage: { id: string; name: string; kind: string } | null;
  round: string | null;
  leg: 1 | 2 | null;
  /** `null` while a side is not yet known. */
  home: { id: string; name: string } | null;
  away: { id: string; name: string } | null;
  /** Whether this match's own season is covered (viewing, available or limited) in the territory: what bulk listing requires. */
  covered: boolean;
  /** Every listing for it in the territory, whatever the coverage says. */
  options: ViewingOption[];
}

/** `GET /admin/viewing/upcoming?competition=<id>&territory=<code>&days=<1..21, default 7>`. */
export interface ViewingUpcomingResponse {
  competition: { id: string; name: string };
  territory: string;
  /** The window: from three hours ago to `days` from now. */
  from: string;
  to: string;
  days: number;
  /** The current season and its declared viewing coverage in the territory (`null`: nothing declared). */
  season: { id: string; label: string } | null;
  coverage: CoverageState | null;
  /** The standing defaults for the competition in the territory. */
  defaults: ViewingDefault[];
  /** By kickoff. */
  fixtures: ViewingUpcomingFixture[];
}

/** The most fixtures one bulk request may list. */
export const VIEWING_BULK_MAX = 100;

/** `POST /admin/viewing/bulk-options`: one service on many matches; refused whole if any match's season is not covered. */
export interface ViewingBulkRequest {
  territory: string;
  broadcaster_id: string;
  access: ViewingAccess;
  url: string;
  /** 1 to `VIEWING_BULK_MAX` fixture ids. */
  fixture_ids: string[];
}

export interface ViewingBulkResponse {
  /** Listings created; each is its own audit row, as a single listing is. */
  created: number;
  /** The fixtures already listed on that service in that territory, left as they were. */
  skipped: string[];
}
