/**
 * The agents console's page of the site's competitors (T-2372, D-620). Its
 * runtime lists are on the console's entry point only (`./console`), for the
 * reason `console-requests.ts` gives; the barrel exports the types.
 */

import type { CoverageState } from './coverage';

/** Which kind of rival; the page groups them so. */
export const COMPETITOR_FIELDS = [
  'persian',
  'scores',
  'statistics',
  'predictions',
  'media',
] as const;
export type CompetitorField = (typeof COMPETITOR_FIELDS)[number];

/** A page of a site, a screen or a store page of an app, or an account of a network. */
export const COMPETITOR_PAGE_KINDS = [
  'site',
  'app',
  'instagram',
  'x',
  'telegram',
  'youtube',
  'tiktok',
  'facebook',
  'threads',
  'aparat',
] as const;
export type CompetitorPageKind = (typeof COMPETITOR_PAGE_KINDS)[number];

/** An account's pictures are kept for less time than a page's. */
export const isSocialKind = (kind: CompetitorPageKind): boolean =>
  kind !== 'site' && kind !== 'app';

/** What a page shows, so that like stands beside like. */
export const COMPETITOR_TOPICS = [
  'home',
  'today',
  'match',
  'competition',
  'team',
  'player',
  'news',
  'predictions',
  'store',
  'account',
  'other',
] as const;
export type CompetitorTopic = (typeof COMPETITOR_TOPICS)[number];

export const COMPETITOR_DEVICES = ['phone', 'desktop'] as const;
export type CompetitorDevice = (typeof COMPETITOR_DEVICES)[number];

/** `by_hand`: a person may add pictures. `link_only`: the live link alone. */
export const COMPETITOR_PAGE_MODES = ['by_hand', 'link_only'] as const;
export type CompetitorPageMode = (typeof COMPETITOR_PAGE_MODES)[number];

/** What they do well, what they do badly, an idea for us, a plain remark. */
export const COMPETITOR_NOTE_KINDS = ['strength', 'weakness', 'idea', 'remark'] as const;
export type CompetitorNoteKind = (typeof COMPETITOR_NOTE_KINDS)[number];

/** A picture older than this is shown as old (`delayed`). */
export const COMPETITOR_FRESH_DAYS = 30;
/** Days from the day a picture was seen until its files are deleted. */
export const COMPETITOR_KEEP_DAYS = 180;
export const COMPETITOR_KEEP_SOCIAL_DAYS = 90;
export const competitorKeepDays = (kind: CompetitorPageKind): number =>
  isSocialKind(kind) ? COMPETITOR_KEEP_SOCIAL_DAYS : COMPETITOR_KEEP_DAYS;
/** All the pictures together take at most this: 1 GB. */
export const COMPETITOR_STORAGE_MAX_BYTES = 1024 * 1024 * 1024;
/** An upload before it is re-encoded: 8 MiB, as a request's picture. */
export const COMPETITOR_PICTURE_MAX_BYTES = 8 * 1024 * 1024;
export const COMPETITOR_PICTURE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;

export const COMPETITOR_COMPARE_MIN = 2;
export const COMPETITOR_COMPARE_MAX = 4;

/** The longest texts, in characters. */
export const COMPETITOR_NAME_MAX = 60;
export const COMPETITOR_SUMMARY_MAX = 300;
export const COMPETITOR_LABEL_MAX = 80;
export const COMPETITOR_URL_MAX = 500;
export const COMPETITOR_TERMS_MAX = 300;
export const COMPETITOR_PICTURE_NOTE_MIN = 3;
export const COMPETITOR_PICTURE_NOTE_MAX = 500;
export const COMPETITOR_REASON_MAX = 300;
export const COMPETITOR_NOTE_MAX = 600;
/** Where an idea was seen, as the request it becomes says it. */
export const COMPETITOR_SEEN_MAX = 800;
export const COMPETITOR_COMPARISON_TITLE_MAX = 120;
export const COMPETITOR_COMPARISON_CONCLUSION_MAX = 1000;

/** One picture, or what is left of it once its files are gone. */
export interface CompetitorPicture {
  id: string;
  page_id: string;
  device: CompetitorDevice;
  /** The day the person saw the page so (`YYYY-MM-DD`). */
  seen_on: string;
  /** Seen in the last thirty days: its page may hold a newer one of the other width. */
  fresh: boolean;
  /** What is compared. */
  note: string;
  added_by: string;
  added_at: string;
  /** The day its files go. */
  expires_on: string;
  /** `kept`: there to be seen. `expired`: past its day. `removed`: taken away by a person. */
  state: 'kept' | 'expired' | 'removed';
  removed_on: string | null;
  removed_by: string | null;
  removed_why: string | null;
  width: number;
  height: number;
  thumb_width: number;
  thumb_height: number;
  notes: CompetitorNote[];
}

export interface CompetitorNote {
  id: string;
  picture_id: string;
  kind: CompetitorNoteKind;
  body: string;
  /** The part of the picture it is about, as shares (0 to 1) of its width and height. */
  area: { x: number; y: number; w: number; h: number } | null;
  /** The teammate request it became. */
  request_id: string | null;
  written_by: string;
  written_at: string;
}

export interface CompetitorPage {
  id: string;
  competitor_id: string;
  kind: CompetitorPageKind;
  topic: CompetitorTopic;
  label: string | null;
  url: string;
  mode: CompetitorPageMode;
  terms_note: string | null;
  terms_read_on: string | null;
  terms_read_by: string | null;
  /**
   * `available`: a picture of the last thirty days. `delayed`: an older one.
   * `limited`: the link alone. `not_supplied`: none, or none left.
   */
  coverage: CoverageState;
  /** The newest picture of each width that is still there. */
  latest: Record<CompetitorDevice, CompetitorPicture | null>;
  /** Pictures still there, and those whose files are gone. */
  kept: number;
  gone: number;
  /** A new picture is wanted: somebody asked, the newest one is old, or none is left. */
  due: { why: 'asked' | 'old'; asked_by: string | null; asked_at: string | null } | null;
  archived: boolean;
}

export interface Competitor {
  id: string;
  name: string;
  name_fa: string | null;
  field: CompetitorField;
  summary: string | null;
  summary_en: string | null;
  /** Our own site, to stand beside the others. */
  is_us: boolean;
  /** Among the first to look at. */
  main: boolean;
  archived: boolean;
  pages: CompetitorPage[];
}

/** `GET /console/competitors`. */
export interface CompetitorsResponse {
  generated_at: string;
  competitors: Competitor[];
  /** What the pictures take of the room they may. */
  storage: { bytes: number; limit: number; pictures: number };
  comparisons: number;
  notes: number;
}

/** Whose page a picture is of, where it stands apart from its page. */
export interface CompetitorPictureOf extends CompetitorPicture {
  competitor: Pick<Competitor, 'id' | 'name' | 'name_fa' | 'is_us'>;
  page: Pick<CompetitorPage, 'id' | 'kind' | 'topic' | 'label' | 'url' | 'mode'>;
}

/** `GET /console/competitor-pages/:id`: the page and all its pictures, the newest first. */
export interface CompetitorPageResponse {
  generated_at: string;
  competitor: Omit<Competitor, 'pages'>;
  page: CompetitorPage;
  pictures: CompetitorPicture[];
}

/** `GET /console/competitor-pictures?ids=`: in the order asked, an unknown id left out. */
export interface CompetitorPicturesResponse {
  generated_at: string;
  pictures: CompetitorPictureOf[];
}

/** `GET /console/competitor-notes`: what was noted, the newest first, 300 at most. */
export interface CompetitorNotesResponse {
  generated_at: string;
  notes: (CompetitorNote & { picture: CompetitorPictureOf })[];
}

export interface CompetitorComparison {
  id: string;
  title: string;
  conclusion: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  pictures: CompetitorPictureOf[];
}

/** `GET /console/competitor-comparisons`: the newest first, 200 at most. */
export interface CompetitorComparisonsResponse {
  generated_at: string;
  comparisons: CompetitorComparison[];
}

/** What a write answers when it made something. */
export interface CompetitorMade {
  id: string;
}
