/**
 * The agents console's page of the site's members (T-2288, D-575): who has an
 * account, how each stands, and what waits on a person.
 *
 * What is left out is left out on purpose: an address is never whole in these
 * shapes, and there is no address of a machine, no device, no message, no
 * single prediction and no list of what a member follows. A count is enough
 * to look after an account.
 */
import type { AccountStatus, SetUserStatusResponse } from './admin';
import type {
  AppealAnswerOutcome,
  ModerationDecision,
  ReportReason,
  SanctionScope,
} from './moderation';

/**
 * The page's filters, each one rule in one place (`FILTERS` in the API's
 * `members-store.ts`): a tile's number and the list it opens are counted by
 * the same words, so they cannot disagree.
 */
export const CONSOLE_MEMBER_FILTERS = [
  /** Every account that is not deleted. */
  'all',
  /** Opened in the last 7 days. */
  'new',
  /** Seen in the last 7 days. */
  'active',
  /** Submitted or changed a prediction in the last 7 days. */
  'predicted',
  /** The e-mail address was never confirmed. */
  'unverified',
  /** Confirmed, and has never predicted. */
  'no_prediction',
  /** At least 30 days old and not seen in 30. */
  'quiet',
  /** A report about them, or an appeal of theirs, with no answer. */
  'review',
  /** Suspended, or under a restriction in force. */
  'restricted',
  /** Holds a role on the site. */
  'roles',
  /** The tombstones deletion leaves (D-094). */
  'deleted',
] as const;
export type ConsoleMemberFilter = (typeof CONSOLE_MEMBER_FILTERS)[number];

export const CONSOLE_MEMBER_SORTS = ['joined', 'seen', 'predictions', 'name'] as const;
export type ConsoleMemberSort = (typeof CONSOLE_MEMBER_SORTS)[number];

export const CONSOLE_MEMBERS_PAGE_SIZE = 25;
/** The longest name a search takes. */
export const CONSOLE_MEMBER_QUERY_MAX = 60;

export interface ConsoleMemberRow {
  id: string;
  username: string;
  display_name: string;
  status: AccountStatus;
  email_verified: boolean;
  roles: string[];
  /** ISO 8601. */
  created_at: string;
  /**
   * The newest visit of a session still kept, to within five minutes; null
   * when none is kept (sessions go 30 days after they expire), which is not
   * "never".
   */
  last_seen_at: string | null;
  /** Matches predicted, not versions. */
  predictions: number;
  open_reports: number;
  open_appeals: number;
  /** Restrictions in force now. */
  restrictions: number;
}

/** `GET /console/members`: one page of the list, and every filter's count. */
export interface ConsoleMembersResponse {
  /** ISO 8601. */
  generated_at: string;
  query: string;
  filter: ConsoleMemberFilter;
  sort: ConsoleMemberSort;
  page: number;
  pages: number;
  /** How many members the filter and the search leave. */
  total: number;
  members: ConsoleMemberRow[];
  /** Over all accounts, whatever the search. */
  counts: Record<ConsoleMemberFilter, number>;
}

/** What the moderators have on a member, without who reported and what they wrote. */
export interface ConsoleMemberModeration {
  /** `day` is YYYY-MM-DD: the hour could point at who wrote the report. */
  reports: { reason: ReportReason; day: string; answered: boolean }[];
  decisions: Pick<
    ModerationDecision,
    'id' | 'moderator' | 'outcome' | 'reason' | 'created_at' | 'subject_type'
  >[];
  sanctions: {
    id: string;
    scope: SanctionScope;
    starts_at: string;
    /** Null when it has no end. */
    ends_at: string | null;
    active: boolean;
    lifted_at: string | null;
    lift_reason: string | null;
  }[];
  appeals: {
    id: string;
    /** Null once the account is deleted: their words are not shown after it. */
    body: string | null;
    created_at: string;
    /** Unanswered past the days the rules promise. */
    overdue: boolean;
    answer: { outcome: AppealAnswerOutcome; reason: string; answered_at: string } | null;
  }[];
}

/** How many of a member's audited actions their page has. */
export const CONSOLE_MEMBER_HISTORY_SHOWN = 50;

/** One audited action on the account: a site administrator's, or the member's own. */
export interface ConsoleMemberAuditEntry {
  at: string;
  /** The administrator's handle; null for the member's own act, on whose page this is. */
  actor: string | null;
  action: string;
  reason: string;
  /** What a change of status made it; null for any other action. */
  status: AccountStatus | null;
}

/**
 * Whether a console person may act on a member (T-2289): an action is made by
 * the site account of the same person, linked on the server's command line.
 *
 * `ready`; `not_linked`, no site account is behind the console account;
 * `link_closed`, it is not an active administrator any more; `own_account`,
 * it is the member itself; `owner_only`, the member holds a role, which is
 * for the console's owner; `deleted`, nothing is left to act on.
 */
export type ConsoleMemberActing =
  'ready' | 'not_linked' | 'link_closed' | 'own_account' | 'owner_only' | 'deleted';

/** `GET /console/members/:id`: one member's page. */
export interface ConsoleMemberResponse {
  /** ISO 8601. */
  generated_at: string;
  member: ConsoleMemberRow;
  /** `s***@example.org`; null once the account is deleted. */
  email_masked: string | null;
  email_verified_at: string | null;
  /**
   * The newest confirmation mail and what became of it; null when no record is
   * kept, which is also so about a week after its link ran out (T-1967).
   */
  verification_mail: {
    outcome: 'sent' | 'failed' | 'absent' | 'skipped';
    at: string;
  } | null;
  /** BCP 47, as the member chose it; null once the account is deleted. */
  language: string | null;
  /** Sessions still open. */
  sessions: number;
  /** Devices that take notifications. */
  push_devices: number;
  role_grants: { role: string; granted_at: string; reason: string }[];
  activity: {
    /** Matches predicted in the last 28 days. */
    predictions_28d: number;
    last_predicted_at: string | null;
    /** Teams, players, competitions and matches followed. */
    follows: number;
    friends: number;
    groups: number;
  };
  /** Whether the person reading may act on this member, or why not (T-2289). */
  acting: ConsoleMemberActing;
  /** Null when it could not be read, which is not "nothing". */
  moderation: ConsoleMemberModeration | null;
  /** Newest first; null when it could not be read. */
  history: ConsoleMemberAuditEntry[] | null;
}

/**
 * `POST /console/members/lookup`: the member behind a whole e-mail address.
 * A POST, so the address is in no URL and no access log; whole, so an address
 * cannot be read out of the search letter by letter.
 */
export interface ConsoleMemberLookupRequest {
  email: string;
}
export interface ConsoleMemberLookupResponse {
  /** The member's id, or null when no account has that address. */
  id: string | null;
}

/** The longest reason an action takes (T-2289). */
export const CONSOLE_MEMBER_REASON_MAX = 300;

/** `POST /console/members/:id/sessions/end`, `…/verification`, `…/address`. */
export interface ConsoleMemberActionRequest {
  /** Why; kept in both audits. */
  reason: string;
}

/**
 * `POST /console/members/:id/status`. The console password is asked again: a
 * suspension locks a person out, and an open console is not enough for that.
 */
export interface ConsoleMemberStatusRequest {
  status: 'active' | 'suspended';
  /** Why; kept in both audits, and sent to the member by e-mail (D-574). */
  reason: string;
  password: string;
}
export type ConsoleMemberStatusResponse = Pick<
  SetUserStatusResponse,
  'previous' | 'next' | 'sessions_ended' | 'member_told'
>;

export interface ConsoleMemberSessionsResponse {
  sessions_ended: number;
}

/** Whether the confirmation mail left; a failed one leaves its trace on the member's page. */
export interface ConsoleMemberVerificationResponse {
  sent: boolean;
}

/** The whole address, for the one person who asked with a reason. Never stored by the console's web. */
export interface ConsoleMemberAddressResponse {
  email: string;
}
