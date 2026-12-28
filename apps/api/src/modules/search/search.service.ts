import { Injectable } from '@nestjs/common';
import {
  SEARCH_ENTITY_TYPES,
  type SearchEntityType,
  type SearchResponse,
  type SearchResult,
  type SearchType,
} from '@fmip/contracts';
import { LocalisedNamesService } from '../localised-names/localised-names.service';
import { MediaService } from '../media/media.service';
import { PostgresCommunitySearchStore } from './internal/community-search-store';
import { imageRequest, withImages } from './internal/result-images';
import { hasSomethingToFind, normaliseQuery, type SearchQuery } from './internal/search-query';
import { PostgresSearchStore, type StoredSearchResult } from './internal/search-store';
import { teamIds, withTeamContexts } from './internal/team-context';

// The module's public surface. Other modules import from this file only.
export {
  hasSomethingToFind,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  QUERY_MAX_LENGTH,
  QUERY_MIN_LENGTH,
  normaliseQuery,
  parseSearchQuery,
  type SearchQuery,
} from './internal/search-query';
export { MIN_SIMILARITY } from './internal/search-store';

const isEntityType = (type: SearchType): type is SearchEntityType =>
  (SEARCH_ENTITY_TYPES as readonly string[]).includes(type);

/**
 * The search boundary (02-architecture.md): teams, competitions and people
 * by name or alias (T-038, D-039), and news stories, findable groups and
 * public members (T-642, D-087). No index of its own: Postgres trigrams over
 * the tables themselves are the index.
 *
 * `viewerId` matters to members only -- a block hides both sides from each
 * other -- and is null for a guest. A kind not in `types` is not queried and
 * comes back `null`.
 */
@Injectable()
export class SearchService {
  constructor(
    private readonly store: PostgresSearchStore,
    private readonly community: PostgresCommunitySearchStore,
    private readonly media: MediaService,
    private readonly names: LocalisedNamesService,
  ) {}

  /**
   * `locale` is the reader's: stories they are not shown are not found (D-178).
   * Signs alone find nothing, and are not looked for (T-2406). Asked here, not
   * only in the parser: the ask box and the console search without it.
   */
  async search(
    query: SearchQuery,
    viewerId: string | null = null,
    locale: string | null = null,
  ): Promise<SearchResponse> {
    const entityTypes = query.types.filter(isEntityType);
    const wants = (type: SearchType) => query.types.includes(type);
    const q = normaliseQuery(query.q);
    if (!hasSomethingToFind(q)) {
      const nothing = (type: SearchType) => (wants(type) ? [] : null);
      return {
        query: query.q,
        types: query.types,
        results: [],
        stories: nothing('story'),
        groups: nothing('group'),
        members: nothing('member'),
      };
    }
    const [results, stories, groups, members] = await Promise.all([
      entityTypes.length === 0
        ? Promise.resolve([])
        : this.store
            .search(q, entityTypes, query.limit)
            .then((found) => this.countriesIn(found, locale))
            // Each entity's crest, logo or photo, in one read (T-1617), and
            // each team's league and ground, in one more (T-1803).
            .then(async (found) => {
              if (found.length === 0) return found;
              const [media, contexts] = await Promise.all([
                this.media.index(imageRequest(found)),
                this.store.teamContexts(teamIds(found)),
              ]);
              return withTeamContexts(withImages(found, media), contexts);
            }),
      wants('story') ? this.community.stories(q, query.limit, locale) : null,
      wants('group') ? this.community.groups(q, query.limit) : null,
      wants('member') ? this.community.members(q, viewerId, query.limit) : null,
    ]);
    return { query: query.q, types: query.types, results, stories, groups, members };
  }

  /**
   * The country a result's `secondary` names, in the reader's language
   * (T-2014): «ایران» on a Persian page, not "Iran". The global interceptor
   * localises only an `{ id, name }` entity, and `secondary` is a plain
   * string, so its country is localised here by id through the same service
   * (one query for the page). A person's secondary (their club) is left to
   * the store's reading; without a name in that language the English stays.
   */
  private async countriesIn(
    found: StoredSearchResult[],
    locale: string | null,
  ): Promise<SearchResult[]> {
    const countries = found.flatMap((r) =>
      r.secondary_country_id !== null && r.secondary !== null
        ? [{ id: r.secondary_country_id, name: r.secondary }]
        : [],
    );
    const named =
      countries.length === 0 || locale === null
        ? countries
        : await this.names.localise(countries, locale);
    const byId = new Map(named.map((c) => [c.id, c.name]));
    return found.map(({ secondary_country_id: countryId, ...result }) => ({
      ...result,
      secondary: countryId === null ? result.secondary : (byId.get(countryId) ?? result.secondary),
    }));
  }
}
