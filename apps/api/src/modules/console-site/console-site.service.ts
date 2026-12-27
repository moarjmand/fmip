import { Injectable, Logger } from '@nestjs/common';
import {
  type ConsoleMe,
  type ConsoleSiteLanguage,
  type ConsoleSiteMark,
  type ConsoleSiteMatch,
  type ConsoleSiteResponse,
  type ConsoleSiteServer,
  type ConsoleSiteSignups,
  type ConsoleSiteStory,
  HOLDABLE_LOCALES,
  type LocaleHoldRecord,
} from '@fmip/contracts';
import { CONSOLE_SITE_HISTORY, CONSOLE_SITE_MATCH_DAYS } from '@fmip/contracts/console';
import { CompetitionOrderService } from '../admin/competition-order.service';
import { ChannelPostService } from '../channel-post/channel-post.service';
import { ConsoleActing } from '../console-acting/console-acting.service';
import { DeliveryService } from '../delivery/delivery.service';
import { HomepageFeatureService } from '../homepage/homepage.service';
import { IdentityService } from '../identity/identity.service';
import { IncidentSwitchesService } from '../incident/incident.service';
import { IntelligenceService } from '../intelligence/intelligence.service';
import { LocaleHoldsService } from '../locale-holds/locale-holds.service';
import { SearchService } from '../search/search.service';
import { ConsoleSiteStore } from './internal/site-store';

/** The most matches and stories a search offers. */
const FOUND_MAX = 10;

/**
 * What the page of the site's settings shows (T-2303, D-590): every part is
 * read from the module that owns it, each time, so a change made on the
 * site's own pages or on the server is there at the next load.
 */
@Injectable()
export class ConsoleSiteService {
  private readonly logger = new Logger(ConsoleSiteService.name);

  constructor(
    private readonly console: ConsoleActing,
    private readonly store: ConsoleSiteStore,
    private readonly incident: IncidentSwitchesService,
    private readonly homepage: HomepageFeatureService,
    private readonly holds: LocaleHoldsService,
    private readonly order: CompetitionOrderService,
    private readonly identity: IdentityService,
    private readonly delivery: DeliveryService,
    private readonly channelPost: ChannelPostService,
    private readonly intelligence: IntelligenceService,
    private readonly search: SearchService,
  ) {}

  /**
   * One part after another: read together they would take every connection the
   * site's visitors share, for a page two people open.
   */
  async page(by: ConsoleMe): Promise<ConsoleSiteResponse> {
    return {
      generated_at: new Date().toISOString(),
      acting: await this.part('acting', async () => (await this.console.right(by)).kind),
      owner: by.owner === true,
      switches: await this.part('switches', () => this.incident.records()),
      signups: await this.part('signups', () => this.signups()),
      hidden_stories: await this.part('hidden_stories', () => this.incident.hiddenStories()),
      features: await this.part('features', () => this.homepage.featuredMatches()),
      languages: await this.part('languages', async () => languagesOf(await this.holds.records())),
      orders: await this.part('orders', async () => [
        await this.order.summary(null),
        await this.order.summary('en'),
      ]),
      server: await this.part('server', () => this.server()),
      changes: await this.part('changes', () => this.store.changes(CONSOLE_SITE_HISTORY)),
    };
  }

  /** Matches that can be put on the home page, by a team's name. */
  async matches(words: string): Promise<ConsoleSiteMatch[]> {
    const found = await this.search.search({ q: words, types: ['team'], limit: FOUND_MAX });
    const teams = found.results.map((team) => team.id);
    return this.homepage.openMatches(teams, CONSOLE_SITE_MATCH_DAYS, FOUND_MAX);
  }

  /**
   * One story by its id, hidden or not, or the shown ones whose headline has
   * these words: as Persian readers are shown them, then as the others are,
   * because a story may have another report's headline for each (D-178).
   */
  async stories(by: { id: string } | { words: string }): Promise<ConsoleSiteStory[]> {
    if ('id' in by) return this.incident.stories([by.id]);
    const query = { q: by.words, types: ['story' as const], limit: FOUND_MAX };
    const persian = await this.search.search(query, null, 'fa');
    const others = await this.search.search(query);
    const ids = [...(persian.stories ?? []), ...(others.stories ?? [])].map((one) => one.story_id);
    return this.incident.stories([...new Set(ids)].slice(0, FOUND_MAX));
  }

  /** Closed by the server first: the page can neither close nor open under it (D-592). */
  private async signups(): Promise<ConsoleSiteSignups> {
    const { closedOnServer, last } = await this.identity.signups();
    return {
      state: closedOnServer ? 'closed_on_server' : last?.closed === true ? 'closed' : 'open',
      last: last === null ? null : { by: last.by, at: last.at, reason: last.reason },
    };
  }

  /**
   * What only the server sets, one word each and each written out here: the
   * answer never follows from which variables there are, so none can slip in.
   */
  private async server(): Promise<ConsoleSiteServer> {
    const delivery = this.delivery.describe();
    const post = await this.channelPost.health();
    const text = this.intelligence.describe();
    return {
      email: onOff(delivery.email.state === 'configured'),
      push: onOff(delivery.push.state === 'configured'),
      channel_post: onOff(post.channel.state === 'configured' && post.scheduled),
      written_text: onOff(!text.absent),
    };
  }

  /** A part that fails leaves the page standing and is said as unread, not as off (rule 3). */
  private async part<T>(name: string, read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error: unknown) {
      this.logger.error(
        `site settings: ${name} could not be read: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}

const onOff = (on: boolean): 'on' | 'off' => (on ? 'on' : 'off');

/** Every language that can be held, with the hold in force and the last release. */
function languagesOf(records: readonly LocaleHoldRecord[]): ConsoleSiteLanguage[] {
  return HOLDABLE_LOCALES.map((locale) => {
    const own = records.filter((record) => record.locale === locale);
    const held = own.find((record) => record.released_at === null);
    const released = own
      .filter((record) => record.released_at !== null)
      .sort((a, b) => (a.released_at! < b.released_at! ? 1 : -1))[0];
    return {
      locale,
      held: held === undefined ? null : { by: held.held_by, at: held.held_at, reason: held.reason },
      released: released === undefined ? null : releaseOf(released),
    };
  });
}

const releaseOf = (record: LocaleHoldRecord): ConsoleSiteMark => ({
  by: record.released_by ?? '',
  at: record.released_at!,
  reason: record.release_reason ?? '',
});
