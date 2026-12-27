/**
 * The agents console's page of the site's settings (T-2303 to T-2305, D-590):
 * what the page changes, the states only the server sets, and the last
 * changes whoever made them.
 *
 * Nothing here is a value of the server's environment: `ConsoleSiteServer`
 * has one word for each of its fields, and no other field is ever added by
 * walking the environment. Rates, keys, addresses and errors are left out on
 * purpose; `docs/20-site-settings.md` lists what no page may show.
 */
import type { IncidentSwitchRecord } from './incident';

/** Why a change is made: kept for good in two audits. */
export const CONSOLE_SITE_REASON_MIN = 3;
export const CONSOLE_SITE_REASON_MAX = 300;
/** The note readers see beside the match put first on the home page. */
export const CONSOLE_SITE_NOTE_MIN = 3;
export const CONSOLE_SITE_NOTE_MAX = 160;
/** The longest a search for a match or a story takes; a pasted link is longer than a name. */
export const CONSOLE_SITE_QUERY_MAX = 300;
/** The changes the page lists. */
export const CONSOLE_SITE_HISTORY = 10;
/** How far ahead a match is offered for the home page, in days: its feature can last no longer. */
export const CONSOLE_SITE_MATCH_DAYS = 14;

/** Whether this person may change the site (D-575), or why they only read. */
export type ConsoleSiteActing = 'ready' | 'not_linked' | 'link_closed';

/** Who did it last, when and why; `by` is the site account's name. */
export interface ConsoleSiteMark {
  by: string;
  /** ISO 8601. */
  at: string;
  reason: string;
}

export interface ConsoleSiteStory {
  id: string;
  /** As its publisher wrote it, in whatever language; null when the report is gone. */
  headline: string | null;
  source: string | null;
  published_at: string | null;
  hidden: ConsoleSiteMark | null;
}

/** An entity by its id; `name` is in the language the request asked for, when we hold one. */
export interface ConsoleSiteNamed {
  id: string;
  name: string;
}

/** A match that can be put first on the home page: still to be played, or in play. */
export interface ConsoleSiteMatch {
  id: string;
  home: ConsoleSiteNamed | null;
  away: ConsoleSiteNamed | null;
  competition: ConsoleSiteNamed;
  kickoff_at: string;
}

/** A match on the home page now. */
export interface ConsoleSiteFeature {
  match: ConsoleSiteMatch;
  /** What readers see beside it. */
  note: string;
  by: string;
  featured_at: string;
  ends_at: string;
}

/** A language that can be held back; whether its words are ready is the web's to know. */
export interface ConsoleSiteLanguage {
  locale: string;
  held: ConsoleSiteMark | null;
  /** The last time it was offered again, if it ever was held. */
  released: ConsoleSiteMark | null;
}

/** The competitions' order in one line; the list is `ConsoleSiteOrderResponse`. */
export interface ConsoleSiteOrderSummary {
  /** `null`: the order of every language without one of its own. */
  locale: string | null;
  /** False for a language that follows the default order. */
  own: boolean;
  placed: number;
  total: number;
  first: ConsoleSiteNamed[];
  changed: ConsoleSiteMark | null;
}

export type ConsoleSiteOnOff = 'on' | 'off';

/**
 * Whether anybody can make an account. `closed_on_server` is the server's own
 * switch, which the console neither opens nor closes (D-592); `last` is the
 * console's last change, whichever way, and null when it never made one.
 */
export interface ConsoleSiteSignups {
  state: 'open' | 'closed' | 'closed_on_server';
  last: ConsoleSiteMark | null;
}

/** What only the server sets, one word each. */
export interface ConsoleSiteServer {
  email: ConsoleSiteOnOff;
  push: ConsoleSiteOnOff;
  /** The Telegram channel's daily post. */
  channel_post: ConsoleSiteOnOff;
  /** Summaries and answers a language model writes. */
  written_text: ConsoleSiteOnOff;
}

/** The changes the page lists, by the site's own names for them in `audit_log`. */
export const CONSOLE_SITE_ACTIONS = [
  'incident.pause',
  'incident.resume',
  'story.hide',
  'story.unhide',
  'homepage_feature.feature',
  'homepage_feature.clear',
  'locale.hold',
  'locale.release',
  'signups.close',
  'signups.open',
  'catalog.competition_order_set',
] as const;
export type ConsoleSiteAction = (typeof CONSOLE_SITE_ACTIONS)[number];

/** One change, from this page, from the site's own pages or from the server's command. */
export interface ConsoleSiteChange extends ConsoleSiteMark {
  action: ConsoleSiteAction;
  /** The switch's or the language's name, or a story's headline; null for the rest, or when it is gone. */
  about: string | null;
  /** The two teams of a match, home first, or the competition. */
  entities: ConsoleSiteNamed[];
  /** The language an order is for; null for the default one and for every other change. */
  locale: string | null;
  /**
   * Competitions moved in one go: by one save, or one after another within an
   * hour by the same person for the same reason. 1 for every other change.
   */
  count: number;
}

/** `GET /console/site`. A part that could not be read is `null`, which is not "off". */
export interface ConsoleSiteResponse {
  generated_at: string;
  acting: ConsoleSiteActing | null;
  /** Whether this person may hold a language back: the console's owner alone. */
  owner: boolean;
  switches: IncidentSwitchRecord[] | null;
  signups: ConsoleSiteSignups | null;
  hidden_stories: ConsoleSiteStory[] | null;
  features: ConsoleSiteFeature[] | null;
  languages: ConsoleSiteLanguage[] | null;
  /** The default order first, then English. */
  orders: ConsoleSiteOrderSummary[] | null;
  server: ConsoleSiteServer | null;
  changes: ConsoleSiteChange[] | null;
}

/** `GET /console/site/matches?q=`: by a team's name, soonest first. */
export interface ConsoleSiteMatchesResponse {
  matches: ConsoleSiteMatch[];
}

/** `GET /console/site/stories?q=`: the link of its page on the site, its id, or words of its headline. */
export interface ConsoleSiteStoriesResponse {
  stories: ConsoleSiteStory[];
}

/**
 * Every change says why. One that takes back somebody's change says which one
 * it saw (`seen`: that change's own instant, as this API gave it) and is
 * refused with 409 when it is no longer the one in force.
 */
export interface ConsoleSiteReasonRequest {
  reason: string;
}
export interface ConsoleSiteTakeBackRequest extends ConsoleSiteReasonRequest {
  seen: string;
}
/** `POST /console/site/signups/open`: the one change that asks for the console password. */
export interface ConsoleSiteOpenSignupsRequest extends ConsoleSiteTakeBackRequest {
  password: string;
}
/** `POST /console/site/matches/:id/feature`. */
export interface ConsoleSiteFeatureRequest extends ConsoleSiteReasonRequest {
  note: string;
  hours: number;
}
/** What a change answers: when it was made. */
export interface ConsoleSiteChangedResponse {
  changed_at: string;
}

export interface ConsoleSiteCompetition extends ConsoleSiteNamed {
  /** Null for an international one. */
  country: ConsoleSiteNamed | null;
  /** No match of it is offered to readers now. */
  inactive: boolean;
}

/** `GET /console/site/order[?for=en]`. */
export interface ConsoleSiteOrderResponse {
  generated_at: string;
  locale: string | null;
  own: boolean;
  /** Those with a place, first to last. */
  placed: ConsoleSiteCompetition[];
  /** The rest, as readers meet them after those: by country and name. */
  unplaced: ConsoleSiteCompetition[];
  /**
   * The last change of this order, and the list as it was before it; `before`
   * is null when that was not recorded (the server's script keeps no earlier
   * place of the default order).
   */
  last: (ConsoleSiteMark & { count: number; before: string[] | null }) | null;
}

/**
 * `PUT /console/site/order[?for=en]`: every competition with a place, first
 * to last, and the list the page showed. Saved whole or not at all.
 */
export interface ConsoleSiteOrderRequest extends ConsoleSiteReasonRequest {
  order: string[];
  seen: string[];
}
export interface ConsoleSiteOrderSavedResponse extends ConsoleSiteChangedResponse {
  /** Competitions whose place changed. */
  moved: number;
}
