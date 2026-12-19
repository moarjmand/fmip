import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  Req,
} from '@nestjs/common';
import {
  type ApiError,
  BREAKING_STRIP_LIMIT,
  type BreakingNewsResponse,
  ENTITY_NEWS_LIMIT,
  type EntityNewsResponse,
  type FixtureNewsResponse,
  FIXTURE_NEWS_LIMIT,
  NEWS_COVERAGE_FLOOR,
  NEWS_COVERAGE_WINDOW_DAYS,
  NEWS_PAGE_SIZE,
  NEWS_SECTIONS,
  STORY_TYPES,
  type NewsFilters,
  type NewsSection,
  type NewsSectionReason,
  type NewsSectionResponse,
  type StoryPage,
  TRENDING_WINDOW_HOURS,
  isNewsSection,
  isStoryType,
  newsCoverageState,
  readNewsCursor,
  writeNewsCursor,
  type NewsCursor,
  type StoryType,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import { ReadCache } from '../../observability/read-cache';
import { ProfileService } from '../profile/profile.service';
import { PostgresNewsCoverageStore } from './internal/news-coverage-store';
import { NO_FILTERS, PostgresNewsReadStore, type StoryPage_ } from './internal/news-read-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NO_STORY: ApiError = { error: 'not_found', message: 'No such story.' };
const NO_FIXTURE: ApiError = { error: 'not_found', message: 'No such fixture.' };
const NO_TEAM: ApiError = { error: 'not_found', message: 'No such team.' };
const NO_COMPETITION: ApiError = { error: 'not_found', message: 'No such competition.' };
const NO_PLAYER: ApiError = { error: 'not_found', message: 'No such player.' };

/**
 * The entity news lists' read cache (T-2065, D-503): five minutes, shared by
 * every reader (the lists take no viewer); the feeds are read hourly. A 404
 * is an exception and is never kept.
 */
export const ENTITY_NEWS_TTL_MS = 5 * 60_000;
export const ENTITY_NEWS_CACHE_CAPS = { maxEntries: 1000, maxBytes: 4 * 1024 * 1024 } as const;

/**
 * The homepage's two news boxes' read cache (T-2186, D-503): the unfiltered
 * first page of `latest` (`/news?limit=6`) and the breaking strip were each
 * asked about every 21 s and rebuilt the windowed story pick in Postgres
 * every time (ops-2026-12-12-01). `latest` keeps a minute (the feeds are
 * read hourly); the breaking strip keeps 30 s, so an editor's mark or clear
 * shows within half a minute. `last_updated_at` is the stored fetch time, so
 * a kept answer still says how old its news is (rule 4).
 */
export const HOME_LATEST_TTL_MS = 60_000;
export const BREAKING_TTL_MS = 30_000;
export const HOME_NEWS_CACHE_CAPS = { maxEntries: 200, maxBytes: 2 * 1024 * 1024 } as const;

function first(value: unknown): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function bad(message: string): BadRequestException {
  const error: ApiError = { error: 'validation', message };
  return new BadRequestException(error);
}

/** A filter is an address: a malformed one is refused, not silently dropped. */
function uuidFilter(value: unknown, name: string): string | null {
  const v = first(value);
  if (v === undefined) return null;
  if (!UUID.test(v)) throw bad(`${name} must be an id.`);
  return v.toLowerCase();
}

function languageFilter(value: unknown): string | null {
  const v = first(value);
  if (v === undefined) return null;
  if (!LOCALE.test(v)) throw bad('language must be a language tag.');
  return v;
}

function typeFilter(value: unknown): StoryType | null {
  const v = first(value);
  if (v === undefined) return null;
  if (!isStoryType(v)) throw bad(`type must be one of ${STORY_TYPES.join(', ')}.`);
  return v;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A calendar day, `YYYY-MM-DD`, that exists (T-1003). */
function dayFilter(value: unknown, name: string): string | null {
  const v = first(value);
  if (v === undefined) return null;
  const at = new Date(`${v}T00:00:00Z`);
  if (!DAY.test(v) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== v) {
    throw bad(`${name} must be a date, YYYY-MM-DD.`);
  }
  return v;
}

/** The zone `from` and `to` are calendar days in; an unknown one is refused, never guessed. */
function zoneOf(value: unknown): string {
  const v = first(value);
  if (v === undefined) return 'UTC';
  try {
    return new Intl.DateTimeFormat('en', { timeZone: v }).resolvedOptions().timeZone;
  } catch {
    throw bad('tz must be an IANA time zone.');
  }
}

/** A locale is a preference, not an address: an odd one is `null`, never 400 (T-303). */
function localeOf(value: unknown): string | null {
  const v = first(value);
  return v !== undefined && LOCALE.test(v) ? v : null;
}

/**
 * How many cards a page carries (T-1457): a page that shows a few, like the
 * homepage's six, asks for a few, and the section reads only the rows those
 * need. At most, and by default, `NEWS_PAGE_SIZE`.
 */
function limitOf(value: unknown): number {
  const v = first(value);
  if (v === undefined) return NEWS_PAGE_SIZE;
  const n = Number(v);
  if (!/^[0-9]+$/.test(v) || n < 1 || n > NEWS_PAGE_SIZE) {
    throw bad(`limit must be a whole number from 1 to ${NEWS_PAGE_SIZE}.`);
  }
  return n;
}

/**
 * `?before=` as a cursor (`NewsCursor`): an instant, or a page of latest's
 * mixed list (T-1816, D-411). Following and the entity lists page by its
 * instant alone.
 */
function beforeOf(value: unknown): NewsCursor | null {
  const v = first(value);
  if (v === undefined) return null;
  const cursor = readNewsCursor(v);
  if (cursor === null) throw bad('before must be a time, or a page of latest.');
  return cursor;
}

/**
 * The news sections (blueprint 3.1, T-143): `GET /news?section=latest|
 * trending|debate|following`, with `country`, `competition`, `team` and
 * `language` filters (blueprint 3.2) and `before` to page latest and following.
 *
 * Public. A session is what makes `following` answerable; for a guest it is
 * `not_supplied` with the reason, not an empty list and not a 401 -- the page
 * is still a page, with one section that says what it needs.
 */
@Controller()
export class NewsController {
  constructor(
    private readonly store: PostgresNewsReadStore,
    private readonly identity: IdentityService,
    private readonly profiles: ProfileService,
    private readonly coverage: PostgresNewsCoverageStore,
  ) {}

  private readonly entityNewsCache = new ReadCache<EntityNewsResponse>({
    name: 'news.entity',
    ...ENTITY_NEWS_CACHE_CAPS,
    ttlMs: () => ENTITY_NEWS_TTL_MS,
  });

  private readonly homeLatestCache = new ReadCache<NewsSectionResponse>({
    name: 'news.home_latest',
    ...HOME_NEWS_CACHE_CAPS,
    ttlMs: () => HOME_LATEST_TTL_MS,
  });

  private readonly breakingCache = new ReadCache<BreakingNewsResponse>({
    name: 'news.breaking',
    ...HOME_NEWS_CACHE_CAPS,
    ttlMs: () => BREAKING_TTL_MS,
  });

  @Get('news')
  async section(
    @Query() query: Record<string, unknown>,
    @Req() request: FastifyRequest,
  ): Promise<NewsSectionResponse> {
    const wanted = first(query.section) ?? 'latest';
    if (!isNewsSection(wanted)) {
      throw bad(`section must be one of ${NEWS_SECTIONS.join(', ')}.`);
    }
    const filters: NewsFilters = {
      country: uuidFilter(query.country, 'country'),
      competition: uuidFilter(query.competition, 'competition'),
      team: uuidFilter(query.team, 'team'),
      language: languageFilter(query.language),
      type: typeFilter(query.type),
      player: uuidFilter(query.player, 'player'),
      from: dayFilter(query.from, 'from'),
      to: dayFilter(query.to, 'to'),
      time_zone: zoneOf(query.tz),
    };
    if (filters.from !== null && filters.to !== null && filters.from > filters.to) {
      throw bad('from must not be after to.');
    }
    // A merged-away player's filter reads his survivor's news (D-453).
    if (filters.player !== null) filters.player = await this.store.personNow(filters.player);
    const locale = localeOf(query.locale);
    const before = beforeOf(query.before);
    const limit = limitOf(query.limit);
    const { time_zone: _zone, ...narrowing } = filters;
    const filtered = Object.values(narrowing).some((f) => f !== null);
    // The homepage's latest box (T-2186): the unfiltered first page takes no
    // viewer, so it is shared; the key is every argument left that shapes it.
    if (wanted === 'latest' && before === null && !filtered) {
      return this.homeLatestCache.get(JSON.stringify([locale, limit, filters.time_zone]), () =>
        this.sectionRead(wanted, filters, locale, before, limit, filtered, request),
      );
    }
    return this.sectionRead(wanted, filters, locale, before, limit, filtered, request);
  }

  private async sectionRead(
    wanted: NewsSection,
    filters: NewsFilters,
    locale: string | null,
    before: NewsCursor | null,
    limit: number,
    filtered: boolean,
    request: FastifyRequest,
  ): Promise<NewsSectionResponse> {
    const [last_updated_at, untyped] = await Promise.all([
      this.store.lastFetchedAt(),
      filters.type === null ? Promise.resolve(null) : this.store.untyped(filters),
    ]);

    // D-124: before any report links a person, a player filter cannot find
    // anything, and an empty list would read as "no news about them".
    if (filters.player !== null && !(await this.store.anyPersonLinked())) {
      return {
        section: wanted,
        filters,
        stories: { coverage: 'not_supplied', last_updated_at, data: null },
        reason: 'persons_unlinked',
        next_before: null,
        untyped,
      };
    }

    const answer = (
      page: StoryPage_,
      coverage: 'available' | 'limited',
      whenEmpty: NewsSectionReason,
      whenFull: NewsSectionReason | null = null,
    ): NewsSectionResponse => ({
      section: wanted,
      filters,
      stories: { coverage, last_updated_at, data: page.cards },
      reason: page.cards.length === 0 ? (filtered ? 'no_match' : whenEmpty) : whenFull,
      next_before: page.nextBefore,
      untyped,
    });

    switch (wanted satisfies NewsSection) {
      case 'latest':
        return answer(
          await this.store.latest(
            filters,
            locale,
            before === null ? null : writeNewsCursor(before),
            limit,
          ),
          'available',
          'nothing_yet',
        );
      case 'trending':
        return answer(
          await this.store.trending(filters, locale, TRENDING_WINDOW_HOURS, limit),
          'limited',
          'nothing_trending',
          'discussion_and_saves',
        );
      case 'debate':
        return answer(
          await this.store.debate(filters, locale, limit),
          'available',
          'nothing_selected',
        );
      case 'following': {
        const viewer = await this.identity.authenticate(
          parseCookies(request.headers.cookie)[SESSION_COOKIE],
        );
        if (viewer === null) {
          return {
            section: wanted,
            filters,
            stories: { coverage: 'not_supplied', last_updated_at, data: null },
            reason: 'needs_session',
            next_before: null,
            untyped,
          };
        }
        const followed = await this.profiles.listFollowing(viewer.id);
        const ids = (type: 'team' | 'competition' | 'person'): string[] =>
          followed.filter((f) => f.entity_type === type).map((f) => f.entity_id);
        if (followed.length === 0) {
          return {
            section: wanted,
            filters,
            stories: { coverage: 'available', last_updated_at, data: [] },
            reason: 'nothing_followed',
            next_before: null,
            untyped,
          };
        }
        return answer(
          await this.store.following(
            filters,
            locale,
            { teams: ids('team'), competitions: ids('competition'), persons: ids('person') },
            before?.at ?? null,
            limit,
          ),
          'available',
          'no_match',
        );
      }
    }
  }

  /**
   * The homepage's breaking strip (blueprint 2.3, T-1004, D-125): the stories
   * an editor marked breaking whose window has not run out, newest mark first.
   * Public -- a guest sees the strip. `available` with a list that may be
   * empty; the page draws no strip then, never an empty one.
   */
  @Get('news/breaking')
  breaking(@Query('locale') locale: unknown): Promise<BreakingNewsResponse> {
    const wanted = localeOf(locale);
    return this.breakingCache.get(JSON.stringify([wanted]), async () => {
      const [page, last_updated_at] = await Promise.all([
        this.store.breaking(wanted, BREAKING_STRIP_LIMIT),
        this.store.lastFetchedAt(),
      ]);
      return { stories: { coverage: 'available', last_updated_at, data: page.cards } };
    });
  }

  /**
   * The story page (blueprint 3.3, T-144): `GET /news/stories/:id`, in
   * `?language=` when the original has a version in it. Unknown, or an
   * original whose publisher asked to be dropped, is 404: the words are gone
   * with them (D-061), and the story is not shown without its original.
   */
  @Get('news/stories/:id')
  async story(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
    @Query('language') language: unknown,
  ): Promise<StoryPage> {
    if (!UUID.test(id)) throw new NotFoundException(NO_STORY);
    const page = await this.store.story(
      id.toLowerCase(),
      localeOf(locale),
      languageFilter(language),
    );
    if (page === null) throw new NotFoundException(NO_STORY);
    return page;
  }

  /**
   * Related news on the match centre (blueprint 4.2, T-145): `GET
   * /fixtures/:id/news`, the same cards as the news page, for stories linked
   * to the match or either side inside the window around kick-off. The list
   * is `available` -- possibly empty, and then `nothing_linked` -- only once
   * the feeds have been read at all; before that it is `not_supplied` with
   * `feeds_unread`, because an empty list nobody has looked for is not a fact
   * (rule 3). Public: a story is a headline and a link (D-061).
   */
  @Get('fixtures/:id/news')
  async fixtureNews(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
  ): Promise<FixtureNewsResponse> {
    if (!UUID.test(id)) throw new NotFoundException(NO_FIXTURE);
    const fixtureId = id.toLowerCase();
    const [found, last_updated_at] = await Promise.all([
      this.store.forFixture(fixtureId, localeOf(locale), FIXTURE_NEWS_LIMIT),
      this.store.lastFetchedAt(),
    ]);
    if (found === null) throw new NotFoundException(NO_FIXTURE);
    const period = {
      since: found.window.since.toISOString(),
      until: found.window.until.toISOString(),
    };
    if (last_updated_at === null) {
      return {
        fixture_id: fixtureId,
        period,
        stories: { coverage: 'not_supplied', last_updated_at: null, data: null },
        reason: 'feeds_unread',
      };
    }
    return {
      fixture_id: fixtureId,
      period,
      stories: { coverage: 'available', last_updated_at, data: found.page.cards },
      reason: found.page.cards.length === 0 ? 'nothing_linked' : null,
    };
  }

  /**
   * Related news on the team page (blueprint 5.2, T-944, D-119): the latest
   * cards for stories any of whose reports the news boundary linked to the
   * team, under the same rights as the news page.
   */
  @Get('teams/:id/news')
  async teamNews(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
  ): Promise<EntityNewsResponse> {
    return this.entityNews('team', id, locale, NO_TEAM);
  }

  /** Related news on the competition page (blueprint 5.1, T-944): as for a team. */
  @Get('competitions/:id/news')
  async competitionNews(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
  ): Promise<EntityNewsResponse> {
    return this.entityNews('competition', id, locale, NO_COMPETITION);
  }

  /**
   * Related news on the player page (blueprint 5.3, T-1007, D-127): as for a
   * team, over the person links of D-126. While no story links any person at
   * all the list is `not_supplied` with `persons_unlinked`, never an empty
   * list that would say nobody wrote about the player.
   */
  @Get('players/:id/news')
  async playerNews(
    @Param('id') id: string,
    @Query('locale') locale: unknown,
  ): Promise<EntityNewsResponse> {
    return this.entityNews('person', id, locale, NO_PLAYER);
  }

  /**
   * An entity's news: 404 for an unknown id; `not_supplied` with
   * `feeds_unread` until the feeds have been read at all, because an empty
   * list nobody looked for is not a fact (rule 3); then `available`,
   * possibly empty with `nothing_linked`. From the read cache (D-503): the
   * key is every input, and none is the viewer's.
   */
  private async entityNews(
    type: 'team' | 'competition' | 'person',
    id: string,
    locale: unknown,
    missing: ApiError,
  ): Promise<EntityNewsResponse> {
    if (!UUID.test(id)) throw new NotFoundException(missing);
    const wanted = id.toLowerCase();
    const language = localeOf(locale);
    return this.entityNewsCache.get(JSON.stringify([type, wanted, language]), () =>
      this.entityNewsRead(type, wanted, language, missing),
    );
  }

  private async entityNewsRead(
    type: 'team' | 'competition' | 'person',
    id: string,
    locale: string | null,
    missing: ApiError,
  ): Promise<EntityNewsResponse> {
    // A merged-away player's news is his survivor's (D-453).
    const entityId = type === 'person' ? await this.store.personNow(id) : id;
    const [exists, last_updated_at] = await Promise.all([
      this.store.entityExists(type, entityId),
      this.store.lastFetchedAt(),
    ]);
    if (!exists) throw new NotFoundException(missing);
    const entity = { type, id: entityId };
    if (last_updated_at === null) {
      return {
        entity,
        stories: { coverage: 'not_supplied', last_updated_at: null, data: null },
        reason: 'feeds_unread',
      };
    }
    if (type === 'person') {
      if (!(await this.store.anyPersonLinked())) {
        return {
          entity,
          stories: { coverage: 'not_supplied', last_updated_at, data: null },
          reason: 'persons_unlinked',
        };
      }
      const page = await this.store.forPerson(entityId, locale, ENTITY_NEWS_LIMIT);
      return {
        entity,
        stories: { coverage: 'available', last_updated_at, data: page.cards },
        reason: page.cards.length === 0 ? 'nothing_linked' : null,
      };
    }
    const page = await this.store.latest(
      {
        ...NO_FILTERS,
        competition: type === 'competition' ? entityId : null,
        team: type === 'team' ? entityId : null,
      },
      locale,
      null,
      ENTITY_NEWS_LIMIT,
    );
    if (type === 'competition') {
      // T-1010 (D-129): below the floor the module says how thin it is, and a
      // competition no carried source covers never looks populated (rule 3).
      const coverage =
        (
          await this.coverage.coverage([entityId], NEWS_COVERAGE_WINDOW_DAYS, NEWS_COVERAGE_FLOOR)
        ).get(entityId) ??
        PostgresNewsCoverageStore.empty(NEWS_COVERAGE_WINDOW_DAYS, NEWS_COVERAGE_FLOOR);
      const state = newsCoverageState(coverage.stories, coverage.floor);
      return {
        entity,
        stories: {
          coverage: state === 'covered' ? 'available' : 'limited',
          last_updated_at,
          data: page.cards,
        },
        reason: state !== 'covered' ? state : page.cards.length === 0 ? 'nothing_linked' : null,
        coverage,
      };
    }
    return {
      entity,
      stories: { coverage: 'available', last_updated_at, data: page.cards },
      reason: page.cards.length === 0 ? 'nothing_linked' : null,
    };
  }
}
