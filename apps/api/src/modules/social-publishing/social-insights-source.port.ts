import type { SocialFigure, SocialReadRefusal } from '@fmip/contracts';

/**
 * Where the counts of our posts come from (T-2330, D-600), behind one port
 * beside `SocialPublisher`: that one sends, this one reads how what was sent
 * was received. Separate, so nothing a reading meets -- a key without the
 * permission, an answer that makes no sense -- can ever hold a post back. The
 * provider is `internal/buffer-insights.ts`.
 *
 * It reads the posts it is given by the reference publishing recorded, and no
 * other: a post a person made by hand in the provider is not ours to keep.
 */

/** What the provider holds for one of our posts. */
export type SocialPostReading =
  | {
      state: 'read';
      /** When the provider last took the counts from the network. */
      asOf: Date;
      /** Only the counts the network offers for the post; a 0 is the provider's 0. */
      figures: Partial<Record<SocialFigure, number>>;
    }
  /** The provider has the post and no counts for it yet. */
  | { state: 'none_yet' }
  /** Counts with no time, or a time that cannot be: not kept. */
  | { state: 'undated' };

export type SocialReadings =
  | {
      ok: true;
      /** By the reference asked for; one the provider did not list is absent. */
      posts: ReadonlyMap<string, SocialPostReading>;
      /** Whether every page was read, so an absent post is known to be absent. */
      complete: boolean;
      /** Counts left out: a name we do not know, or a value that cannot be. */
      dropped: number;
      requests: number;
    }
  | {
      ok: false;
      reason: SocialReadRefusal;
      /** The provider's HTTP status when it answered; never its words. */
      status: number | null;
      requests: number;
    };

export interface SocialReadingsQuery {
  /** The references publishing recorded. */
  refs: readonly string[];
  /** Posts made in the provider from this time on. */
  since: Date;
}

export interface SocialInsightsSource {
  /** Names the source, kept with each reading. */
  readonly source: string;
  /** The most requests one reading sends. */
  readonly mostRequests: number;
  /** Reads the posts' counts. Throws only when our own database cannot give the key. */
  read(query: SocialReadingsQuery): Promise<SocialReadings>;
}

export const SOCIAL_INSIGHTS_SOURCE = Symbol('SOCIAL_INSIGHTS_SOURCE');
