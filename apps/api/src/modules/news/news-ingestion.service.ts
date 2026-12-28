import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type NormalisedNewsItem,
  type Transport,
  articleUrlKey,
  nonArticleKind,
  readFeed,
} from '@fmip/ingestion';
import { ItemFaults } from './internal/item-faults';
import { NEWS_TRANSPORT } from './internal/news-transport';
import { type NewsSourceRow, PostgresNewsStore, type VersionFields } from './internal/news-store';
import { NEWS_USER_AGENT, robotsAllows } from './internal/robots';
import { PostgresStoryLabelStore } from './internal/story-label-store';
import { type ImageRight, PostgresNewsImageStore } from './internal/news-image-store';
import { NewsClusteringService, SAME_HEADLINE } from './news-clustering.service';
import { NewsImagesService } from './news-images.service';
import { StoryTypeAlertsService } from './story-type-alerts.service';

/** Postgres' unique_violation: a run of this source is already open. */
const UNIQUE_VIOLATION = '23505';

/**
 * A story is left over once its words are this old and it still has no
 * original (T-2396): long past any run that may yet be placing it.
 */
const LEFT_OVER_AFTER = '15 minutes';
/** Left-over stories placed a run, the rest at the next. */
const LEFT_OVER_BATCH = 50;

/** What writing an item needs of its source: where it is filed, what it grants, its language. */
export type WritableSource = Pick<NewsSourceRow, 'id' | 'rights' | 'language'>;

/** A photo's context: the source's licence, and the feed's origin and robots.txt for provenance. */
export interface PhotoContext {
  right: ImageRight;
  feedOrigin: string;
  robots: string | null;
}

/** What one source's fetch did. Returned so a caller (a test, the scheduler) can assert on it. */
export interface FetchReport {
  sourceId: string;
  name: string;
  itemsSeen: number;
  itemsWritten: number;
  /** Set when the run was not clean: the reason, in the words the run record carries. */
  partial: string | null;
}

/**
 * Reads every active publisher feed and writes what it may (T-142, D-061).
 *
 * Every attempt is a `news_fetch` row, opened before the first request and
 * closed with the outcome, so a feed that stops answering is a fact in a
 * table rather than a silence. A refusal -- robots.txt, a 404, a body that is
 * not a feed -- is a `partial` run naming what happened, never a thrown
 * error: the data is missing for a reason we can state.
 *
 * What is written obeys the source's rights **before** the write: a
 * headline-only source's summary is dropped here, so the database's PL016 is
 * the guard that never fires in normal operation, not the mechanism. A
 * version is written only when the feed's words changed; running twice over
 * the same feed writes nothing the second time.
 */
@Injectable()
export class NewsIngestionService {
  private readonly log = new Logger('News');

  constructor(
    private readonly store: PostgresNewsStore,
    private readonly clustering: NewsClusteringService,
    private readonly labels: PostgresStoryLabelStore,
    private readonly alerts: StoryTypeAlertsService,
    private readonly images: NewsImagesService,
    private readonly imageRights: PostgresNewsImageStore,
    @Inject(NEWS_TRANSPORT) private readonly transport: Transport,
  ) {}

  /** Every active source, one after another; a source that fails does not stop the next. */
  async fetchAll(): Promise<FetchReport[]> {
    const reports: FetchReport[] = [];
    for (const source of await this.store.activeSources()) {
      reports.push(await this.fetchSource(source));
    }
    await this.placeLeftOver();
    return reports;
  }

  /**
   * Places the stories a failed item left with words and no original (T-2396):
   * the feed's next reading finds the same words and does not write them again,
   * so nothing else would. The story gets its original or joins the report it
   * repeats, and its type; no follower is told, since the news may be old by
   * now. It never fails the run, and one failure ends it: a statement may take
   * ten minutes to give up, and the rest wait for the next hour.
   */
  async placeLeftOver(): Promise<number> {
    let placed = 0;
    let at: string | null = null;
    try {
      for (const articleId of await this.store.leftOver(LEFT_OVER_AFTER, LEFT_OVER_BATCH)) {
        at = articleId;
        // An earlier one of this list may have joined its story and given it an original: then it
        // stays there, and only what it names is linked. Moved on, it would leave that one behind.
        const alone = await this.store.isLeftOver(articleId);
        const { storyId } = await this.clustering.place(articleId, alone);
        await this.labels.refreshPublisher(storyId);
        placed += 1;
      }
    } catch (error: unknown) {
      this.log.error('a news story left over could not be placed', {
        event: 'news.left_over_failed',
        article: at,
        placed,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (placed > 0) {
      this.log.log('news stories left over placed', { event: 'news.left_over_placed', placed });
    }
    return placed;
  }

  async fetchSource(source: NewsSourceRow): Promise<FetchReport> {
    let runId: string;
    try {
      runId = await this.store.startFetch(source.id);
    } catch (error: unknown) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        this.log.warn(`news fetch skipped, already running: ${source.name}`, {
          event: 'news.already_running',
          source: source.id,
        });
        return this.report(source, 0, 0, 'a fetch of this source was already open');
      }
      throw error;
    }

    try {
      const outcome = await this.read(source);
      await this.store.finishFetch(runId, {
        status: outcome.partial === null ? 'succeeded' : 'partial',
        itemsSeen: outcome.itemsSeen,
        itemsWritten: outcome.itemsWritten,
        error: outcome.partial,
      });
      this.log.log(
        `news fetch ${outcome.partial === null ? 'succeeded' : 'partial'}: ${source.name}`,
        {
          event: outcome.partial === null ? 'news.succeeded' : 'news.partial',
          source: source.id,
          items_seen: outcome.itemsSeen,
          items_written: outcome.itemsWritten,
          error: outcome.partial,
        },
      );
      return outcome;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      await this.store.finishFetch(runId, {
        status: 'failed',
        itemsSeen: 0,
        itemsWritten: 0,
        error: message,
      });
      this.log.error(`news fetch failed: ${source.name}`, {
        event: 'news.failed',
        source: source.id,
        error: message,
      });
      return this.report(source, 0, 0, message);
    }
  }

  private async read(source: NewsSourceRow): Promise<FetchReport> {
    const feed = new URL(source.feed_url);

    // D-061: fetching obeys robots.txt. A missing file allows everything.
    const robots = await this.transport.request(`${feed.origin}/robots.txt`, {
      headers: { accept: 'text/plain' },
    });
    const robotsTxt = robots.status === 200 && typeof robots.body === 'string' ? robots.body : null;
    if (robotsTxt !== null) {
      if (!robotsAllows(robotsTxt, `${feed.pathname}${feed.search}`, NEWS_USER_AGENT)) {
        return this.report(source, 0, 0, `robots.txt at ${feed.origin} disallows ${feed.pathname}`);
      }
    }

    // D-177: a photo's URL is read only from a source whose licence covers it.
    const right = await this.imageRights.rightOf(source.id);
    const result = await readFeed(this.transport, source.feed_url, { images: right !== null });
    if (!result.ok) {
      return this.report(source, 0, 0, `${result.error.kind}: ${result.error.message}`);
    }

    const faults = new ItemFaults({ said: (reason) => this.itemFailed(source.id, reason) });
    let written = 0;
    for (const item of result.data.items) {
      const photo =
        right !== null && item.imageUrl !== null
          ? { right, feedOrigin: feed.origin, robots: robotsTxt }
          : null;
      if (await faults.guard(() => this.writeItem(source, item, photo))) written += 1;
      if (faults.stopped) break;
    }

    const skipped =
      result.data.skipped > 0
        ? `${result.data.skipped} item(s) had no headline or no link and were not written`
        : null;
    const failed = faults.sentence();
    return this.report(
      source,
      result.data.items.length,
      written,
      [failed, skipped].filter((s) => s !== null).join('; ') || null,
    );
  }

  /** One item that could not be written: said, and the run goes on (T-2396). Shared with GNews. */
  itemFailed(sourceId: string, reason: string): void {
    this.log.error('a news item could not be written', {
      event: 'news.item_failed',
      source: sourceId,
      error: reason,
    });
  }

  /**
   * One item under its source's rights (D-061): the article, its categories,
   * its photo when the source's licence covers one, a new version only when
   * the words changed, then where it belongs and its publisher type. True
   * when a version was written. Shared with the GNews job (T-1367), whose
   * items are filed under their own publisher's row.
   */
  async writeItem(
    source: WritableSource,
    item: NormalisedNewsItem,
    photo: PhotoContext | null,
  ): Promise<boolean> {
    const language = item.language ?? source.language;
    const fields: VersionFields = {
      headline: item.headline,
      // The source's rights, applied before the write (D-061).
      summary: source.rights === 'headline' ? null : item.summary,
      byline: item.byline,
      published_at: item.publishedAt,
    };
    if (!(await this.store.knownItem(source.id, item.externalId))) {
      // T-1396 (D-211): a new item is written only when it is an article the
      // site does not already carry.
      const leftOut = await this.leftOut(source, item, fields);
      if (leftOut !== null) {
        this.log.log('news item left out', {
          event: 'news.left_out',
          source: source.id,
          reason: leftOut,
        });
        return false;
      }
    }
    const article = await this.store.upsertArticle(source.id, item.externalId, item.url);
    // T-1002: the publisher's categories as carried this time.
    const recategorised = await this.store.replaceCategories(article.id, item.categories);
    // T-1322: the photo, decided once per photo URL, under the source's right.
    if (photo !== null && item.imageUrl !== null) {
      await this.images.consider({
        sourceId: source.id,
        right: photo.right,
        articleId: article.id,
        articleUrl: item.url,
        imageUrl: item.imageUrl,
        feedOrigin: photo.feedOrigin,
        robots: photo.robots,
      });
    }
    const newest = await this.store.newestVersion(article.id, language);
    let wrote = false;
    if (newest === null || !same(newest, fields)) {
      // An article is seen for the first time until it has words: a run that
      // was cut short left its row, and its story was never placed (T-2298).
      const firstSeen = article.inserted || !(await this.store.hasWords(article.id));
      await this.store.addVersion(article.id, language, (newest?.version_number ?? 0) + 1, fields);
      wrote = true;
      // Which entities the report is about, and whether it is a story already here.
      await this.clustering.place(article.id, firstSeen);
    } else if (!recategorised) {
      return false;
    }
    // The story's publisher type follows its promoted original's categories;
    // an editor's label is never touched (D-123).
    const storyId = await this.store.storyOf(article.id);
    // A story that gains a transfer, injury or suspension type is told to
    // the followers who asked, once (T-1032, D-166).
    if ((await this.labels.refreshPublisher(storyId)) === 'labelled') {
      await this.alerts.tell(storyId);
    }
    return wrote;
  }

  /**
   * Why a new item is not written, or `null` to write it (T-1396, D-211):
   * its own headline says it is not an article (a live ticker, a guide to
   * where to watch, a betting offer -- `nonArticleKind`); its page is one the
   * site already carries under any source, by the page's identity
   * (`articleUrlKey`: no tracking parameters, no `www.`, no fragment); or the
   * same publisher already carries a report with this headline and an
   * agreeing summary within the window (`SAME_HEADLINE`). An item seen
   * before is never left out: its new words are a new version.
   */
  private async leftOut(
    source: WritableSource,
    item: NormalisedNewsItem,
    fields: VersionFields,
  ): Promise<string | null> {
    const kind = nonArticleKind(item.headline);
    if (kind !== null) return kind;
    const key = articleUrlKey(item.url);
    if (key !== null) {
      const stored = await this.store.urlsLike(key.split('?')[0]!);
      if (stored.some((url) => articleUrlKey(url) === key)) return 'page_already_carried';
    }
    const twin = await this.store.samePublisherReport(
      source.id,
      {
        headline: fields.headline,
        summary: fields.summary,
        at: item.publishedAt ?? new Date().toISOString(),
      },
      SAME_HEADLINE,
    );
    return twin === null ? null : 'same_publisher_same_headline';
  }

  private report(
    source: NewsSourceRow,
    itemsSeen: number,
    itemsWritten: number,
    partial: string | null,
  ): FetchReport {
    return { sourceId: source.id, name: source.name, itemsSeen, itemsWritten, partial };
  }
}

/** Whether the feed still says what the newest version says. */
function same(a: VersionFields, b: VersionFields): boolean {
  return (
    a.headline === b.headline &&
    a.summary === b.summary &&
    a.byline === b.byline &&
    isoOf(a.published_at) === isoOf(b.published_at)
  );
}

function isoOf(value: string | Date | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
