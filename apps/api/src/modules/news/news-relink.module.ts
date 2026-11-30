import { Module } from '@nestjs/common';
import { PostgresNewsStore } from './internal/news-store';
import { NewsRelinkService } from './news-relink.service';

/**
 * The re-link job's own module (T-1988, D-474), for `cli/relink-news.ts`:
 * the news store and the job, and nothing else. `NewsModule` is not imported
 * on purpose: it brings the notifications service (whose timer drains due
 * notifications and pushes), the alert services and the news scheduler, and a
 * re-link must have no path to any of them. The database pool is the global
 * `DatabaseModule`'s.
 */
@Module({
  providers: [PostgresNewsStore, NewsRelinkService],
  exports: [NewsRelinkService],
})
export class NewsRelinkModule {}
