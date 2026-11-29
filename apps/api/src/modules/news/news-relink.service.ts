import { Injectable } from '@nestjs/common';
import {
  type NewsItemSignals,
  type NotFootball,
  hiddenHeadline,
  nonArticleKind,
  notFootballOf,
} from '@fmip/ingestion';
import {
  type EntityLink,
  LINK_TYPES,
  type LinkProbe,
  type LinkRule,
  type LinkType,
  PostgresNewsStore,
  linkKey,
} from './internal/news-store';
import { linkRule } from './news-clustering.service';

/** A link of a plan: an article and an entity, by id (rule 1). */
export type PlanLink = EntityLink;

/**
 * Re-linking stored news with today's rule (T-1988, D-474).
 *
 * The linker files an article when it is written and never again, so a name
 * the catalogue learns later ("Man Utd", "Spurs", T-1843) reaches only the
 * items written after it. This job runs the news job's own link step
 * (`linkEntities`, with `linkRule()`) over stored articles, each inside a
 * transaction that is rolled back, and keeps the difference:
 *
 * - `plan` writes nothing and lists every link the rule makes that an
 *   article lacks, with the article's headline, for a person to read;
 * - `apply` adds only the links of a plan the rule still makes, in one
 *   transaction with one `audit_log` row `news.relink` naming each link.
 *   A row struck from the plan strikes what the rule built on it: the match
 *   and the persons it linked through a struck team are judged again
 *   without that team (`probeLinks` with `strike`).
 *
 * An item the lists leave out today for what it is -- another sport, a
 * betting page, a page that is not an article, a headline on the hidden list
 * (`leftOutAs`) -- is skipped, not linked: filing it could show it on a
 * team's page. An item left out only for want of a filing (a search's or a
 * general feed's item with no football evidence, D-468) is re-linked, which is
 * the point: the rule's names are that evidence.
 *
 * It only adds: a stored link the rule would not make now is kept and
 * counted. It touches no article, version or story -- publication times,
 * stories and the Following feed's order stay as they were -- and calls
 * nothing that notifies (`NewsRelinkModule` holds no notifications, queue or
 * scheduler). Persons follow `NEWS_PERSON_LINKS` exactly as the news job
 * does; a summary's team and competition names are not read (D-474 point 6).
 * No provider is asked anything.
 */

/** Articles probed between pauses. */
export const RELINK_BATCH = 50;
export const MAX_RELINK_BATCH = 500;
/** The pause between batches, so a long window never holds the database for long. */
export const RELINK_PAUSE_MS = 250;
/** The most links one real run adds; a larger plan is split by window. */
export const MAX_RELINK_LINKS = 5000;
/**
 * How old an item must be for the job to read it. The news job runs every
 * hour (`NEWS_SCHEDULE`) and links what it writes with today's rule already;
 * the items it may be writing or placing again right now are the newest, and
 * a probe of one would wait for -- or, in a deadlock, be chosen over -- the
 * news job's own statements on the same article.
 */
export const RELINK_SETTLE_MS = 60 * 60 * 1000;

/**
 * The reasons the lists leave an item out only for want of a filing (D-468,
 * D-429 point 5): filing it by the rule's names is the evidence they ask for.
 * Every other reason is what the item is, and such an item is not re-linked.
 */
const WANT_OF_FILING: ReadonlySet<NotFootball> = new Set<NotFootball>([
  'search_without_football',
  'general_feed_without_football',
]);

/**
 * Why the lists leave an item out today for what it is, or `null` when the
 * job may re-link it: a headline that says it is no article, one on the
 * hidden list (T-1818), or `notFootballOf`'s judgement (another sport, a
 * betting page D-469, a section that is not football) other than the want of
 * a filing. Judged with the story's links as stored. Pure.
 */
export function leftOutAs(item: NewsItemSignals): string | null {
  const nonArticle = nonArticleKind(item.headline);
  if (nonArticle !== null) return `non_article:${nonArticle}`;
  if (hiddenHeadline(item.headline) !== null) return 'hidden_headline';
  const judged = notFootballOf(item);
  return judged === null || WANT_OF_FILING.has(judged) ? null : judged;
}

export interface RelinkWindow {
  /** ISO instant, inclusive. */
  since: string;
  /** ISO instant, exclusive. */
  until: string;
}

export interface RelinkPace {
  batch: number;
  pauseMs: number;
}

export interface ProposedLink extends EntityLink {
  /** The entity's name, for a person to read; the link is the id. */
  label: string;
  /** The article's time: first publication, else first fetch. */
  at: string;
  /** The publisher's own headline, the words the rule linked from. */
  headline: string;
  /** The newest translation's headline, when there is one. */
  translation: string | null;
}

export type LinkCounts = Record<LinkType, number>;

export interface RelinkPlan {
  window: RelinkWindow;
  /** Articles read, the skipped ones included. */
  articles: number;
  /** Whether persons were linked (`NEWS_PERSON_LINKS`), as the news job would. */
  persons: boolean;
  /** Every link the rule makes that an article lacks, by article time. */
  proposed: ProposedLink[];
  /** Stored links the rule would not make now: kept, never removed. */
  kept: LinkCounts;
  /** Articles skipped because the lists leave them out for what they are, by reason. */
  skippedHidden: Record<string, number>;
}

export interface RelinkOutcome {
  /** Rows in the plan given. */
  planned: number;
  /** The links this run added. */
  added: EntityLink[];
  /** Plan rows already stored when the run came to them. */
  alreadyLinked: number;
  /** Plan rows the rule no longer makes: not added. */
  noLongerProposed: number;
  /** Plan rows the rule makes only through a row struck from the plan: not added. */
  dependentOnStruck: number;
  /** Plan rows of an article the lists now leave out for what it is: not added. */
  skippedHidden: number;
  /** Links the rule makes now on the plan's articles that the plan does not list: not added. */
  notInPlan: number;
  persons: boolean;
  auditId: string;
}

export interface RelinkProgress {
  done: number;
  of: number;
  proposed: number;
}

export function countByType(links: Pick<EntityLink, 'entity_type'>[]): LinkCounts {
  const counts = Object.fromEntries(LINK_TYPES.map((t) => [t, 0])) as LinkCounts;
  for (const l of links) counts[l.entity_type] += 1;
  return counts;
}

/** The links nothing else of the rule rests on: the names a headline writes. */
const isRoot = (l: Pick<EntityLink, 'entity_type'>): boolean =>
  l.entity_type === 'team' || l.entity_type === 'competition';

const pause = (ms: number): Promise<void> =>
  ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();

@Injectable()
export class NewsRelinkService {
  constructor(private readonly store: PostgresNewsStore) {}

  /** The dry run: what today's rule would add over the window. Writes nothing. */
  async plan(
    window: RelinkWindow,
    pace: RelinkPace = { batch: RELINK_BATCH, pauseMs: RELINK_PAUSE_MS },
    progress?: (p: RelinkProgress) => void,
  ): Promise<RelinkPlan> {
    const rule = linkRule();
    const ids = await this.store.articlesBetween(window.since, window.until);
    const added: EntityLink[] = [];
    const dropped: EntityLink[] = [];
    const skippedHidden: Record<string, number> = {};
    for (let i = 0; i < ids.length; i += pace.batch) {
      if (i > 0) await pause(pace.pauseMs);
      const batch = ids.slice(i, i + pace.batch);
      const signals = await this.store.footballSignals(batch);
      for (const id of batch) {
        const item = signals.get(id);
        const reason = item === undefined ? null : leftOutAs(item);
        if (reason !== null) {
          skippedHidden[reason] = (skippedHidden[reason] ?? 0) + 1;
          continue;
        }
        const probe = await this.probe(id, rule);
        added.push(...probe.added);
        dropped.push(...probe.dropped);
      }
      progress?.({
        done: Math.min(i + pace.batch, ids.length),
        of: ids.length,
        proposed: added.length,
      });
    }
    return {
      window,
      articles: ids.length,
      persons: rule.persons,
      proposed: await this.describe(added),
      kept: countByType(dropped),
      skippedHidden,
    };
  }

  /**
   * The real run: adds the plan's links that today's rule still makes and
   * the article still lacks, nothing else, and records the run (rule 10).
   * Where a team or competition the rule makes now is not in the plan (a
   * person struck it), the article is probed again with that row taken out,
   * so a match or a person that rested on it is not added either.
   */
  async apply(
    actorId: string,
    reason: string,
    plan: EntityLink[],
    pace: RelinkPace = { batch: RELINK_BATCH, pauseMs: RELINK_PAUSE_MS },
    progress?: (p: RelinkProgress) => void,
  ): Promise<RelinkOutcome> {
    if (plan.length > MAX_RELINK_LINKS) {
      throw new Error(`a plan holds at most ${MAX_RELINK_LINKS} links; split the window`);
    }
    const rule = linkRule();
    const byArticle = new Map<string, EntityLink[]>();
    for (const row of plan) {
      const rows = byArticle.get(row.article_id) ?? [];
      if (!rows.some((r) => linkKey(r) === linkKey(row))) rows.push(row);
      byArticle.set(row.article_id, rows);
    }
    const articles = [...byArticle.keys()].sort();
    const confirmed: EntityLink[] = [];
    let alreadyLinked = 0;
    let noLongerProposed = 0;
    let dependentOnStruck = 0;
    let skippedHidden = 0;
    let notInPlan = 0;
    for (let i = 0; i < articles.length; i += pace.batch) {
      if (i > 0) await pause(pace.pauseMs);
      const batch = articles.slice(i, i + pace.batch);
      const signals = await this.store.footballSignals(batch);
      for (const id of batch) {
        const rows = byArticle.get(id)!;
        const item = signals.get(id);
        if (item !== undefined && leftOutAs(item) !== null) {
          skippedHidden += rows.length;
          continue;
        }
        const wanted = new Set(rows.map(linkKey));
        const full = await this.probe(id, rule);
        const struck = full.added.filter((l) => isRoot(l) && !wanted.has(linkKey(l)));
        const kept = struck.length === 0 ? full : await this.probe(id, rule, struck);
        const fresh = new Set(kept.added.map(linkKey));
        const unstruck = new Set(full.added.map(linkKey));
        const stored = new Set(full.before.map(linkKey));
        for (const row of rows) {
          const key = linkKey(row);
          if (fresh.has(key)) confirmed.push(row);
          else if (stored.has(key)) alreadyLinked += 1;
          else if (unstruck.has(key)) dependentOnStruck += 1;
          else noLongerProposed += 1;
        }
        notInPlan += full.added.filter((l) => !wanted.has(linkKey(l))).length;
      }
      progress?.({
        done: Math.min(i + pace.batch, articles.length),
        of: articles.length,
        proposed: confirmed.length,
      });
    }
    const { added, auditId } = await this.store.addLinksAudited(actorId, reason, confirmed, {
      task: 'T-1988',
      planned: plan.length,
      confirmed: confirmed.length,
      already_linked: alreadyLinked,
      no_longer_proposed: noLongerProposed,
      dependent_on_struck: dependentOnStruck,
      skipped_hidden: skippedHidden,
      not_in_plan: notInPlan,
      persons: rule.persons,
      by_type: countByType(confirmed),
    });
    return {
      planned: plan.length,
      added,
      alreadyLinked: alreadyLinked + (confirmed.length - added.length),
      noLongerProposed,
      dependentOnStruck,
      skippedHidden,
      notInPlan,
      persons: rule.persons,
      auditId,
    };
  }

  /**
   * One article's probe, tried once more when it met the news job writing the
   * same article (a deadlock, or a lock it waited for too long): the trial is
   * rolled back either way, so trying again changes nothing.
   */
  private async probe(
    articleId: string,
    rule: LinkRule,
    strike: EntityLink[] = [],
  ): Promise<LinkProbe> {
    try {
      return await this.store.probeLinks(articleId, rule, strike);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code !== '40P01' && code !== '55P03') throw error;
      await pause(1000);
      return this.store.probeLinks(articleId, rule, strike);
    }
  }

  /** Each proposed link with the entity's name and the article's headlines and time. */
  private async describe(links: EntityLink[]): Promise<ProposedLink[]> {
    if (links.length === 0) return [];
    const labels = await this.store.entityLabels(links);
    const heads = new Map(
      (await this.store.articleHeads([...new Set(links.map((l) => l.article_id))])).map((h) => [
        h.id,
        h,
      ]),
    );
    return links
      .map((l) => {
        const head = heads.get(l.article_id);
        return {
          ...l,
          label: labels.get(`${l.entity_type}/${l.entity_id}`) ?? '',
          at: head?.at ?? '',
          headline: head?.headline ?? '',
          translation: head?.translation ?? null,
        };
      })
      .sort(
        (a, b) =>
          a.at.localeCompare(b.at) ||
          a.article_id.localeCompare(b.article_id) ||
          a.entity_type.localeCompare(b.entity_type) ||
          a.entity_id.localeCompare(b.entity_id),
      );
  }
}
