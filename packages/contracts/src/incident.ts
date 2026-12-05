/**
 * Incident switches an administrator flips without a deploy (T-2016, D-488).
 *
 * Two posting switches -- the chat (messages and new group threads) and the
 * public match panels -- and a list of news stories hidden from every reader.
 * Each is a row in the database, set and cleared by an audited command on the
 * server or the console, never by `.env`. A paused surface stays readable:
 * posting answers 503 `posting_paused`, and nothing already written is touched.
 */
export const INCIDENT_SWITCHES = ['chat', 'panel'] as const;
export type IncidentSwitchName = (typeof INCIDENT_SWITCHES)[number];

/** `GET /incident-switches`: public, what a composer needs to say before Submit. */
export interface IncidentSwitchesResponse {
  generated_at: string;
  chat_paused: boolean;
  panel_paused: boolean;
}

export interface IncidentSwitchRecord {
  name: IncidentSwitchName;
  paused: boolean;
  reason: string | null;
  changed_by: string | null;
  changed_at: string | null;
}

export interface HiddenStoryRecord {
  story_id: string;
  reason: string;
  hidden_by: string;
  hidden_at: string;
}

/** `GET /admin/incident`: administrators only. */
export interface AdminIncidentResponse {
  switches: IncidentSwitchRecord[];
  hidden_stories: HiddenStoryRecord[];
}

export interface IncidentChangeRequest {
  reason: string;
}

/** The English of a 503 `posting_paused`; the web shows its own catalogue's words. */
export const POSTING_PAUSED_MESSAGE =
  'Posting is paused for now. Everything already written can still be read.';
