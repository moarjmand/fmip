import { Injectable } from '@nestjs/common';
import type {
  ConsoleMe,
  ConsoleSiteChangedResponse,
  ConsoleSiteFeatureRequest,
  ConsoleSiteOrderRequest,
  ConsoleSiteOrderSavedResponse,
  ConsoleSiteTakeBackRequest,
  HoldableLocale,
  IncidentSwitchName,
} from '@fmip/contracts';
import type { PoolClient } from 'pg';
import { CompetitionOrderService } from '../../admin/competition-order.service';
import {
  type ActOutcome,
  type ActStep,
  ConsoleActing,
} from '../../console-acting/console-acting.service';
import { HomepageFeatureService } from '../../homepage/homepage.service';
import { IdentityService } from '../../identity/identity.service';
import { IncidentSwitchesService } from '../../incident/incident.service';
import { LocaleHoldsService } from '../../locale-holds/locale-holds.service';

/**
 * Each change's name in the console's audit, and its ceiling. The one that
 * puts new words before readers has its own; pausing and closing sign-ups have
 * none, since each needs a counted opening between, and a stop is never refused
 * for an hour somebody else used up.
 */
const ACTIONS = {
  switch_paused: null,
  switch_resumed: 'console_site_change',
  story_hidden: 'console_site_change',
  story_shown: 'console_site_change',
  match_featured: 'console_site_publish',
  feature_ended: 'console_site_change',
  language_held: 'console_site_change',
  language_released: 'console_site_change',
  order_saved: 'console_site_change',
  signups_closed: null,
  signups_opened: 'console_site_change',
} as const;
type Action = keyof typeof ACTIONS;

const nameOf = (action: string): string => `site.${action}`;
/** The names a ceiling covers, from the one table above. */
const coveredBy = (ceiling: string): string[] =>
  Object.entries(ACTIONS)
    .filter(([, own]) => own === ceiling)
    .map(([action]) => nameOf(action));

/** Languages are the console owner's to hold back and to offer again. */
export type SiteRefusal = 'owner_only';
export type SiteOutcome<T = ConsoleSiteChangedResponse> =
  | ActOutcome<T, SiteRefusal>
  /** No such story, match or competition. */
  | { kind: 'missing'; message: string };

/** What an owner's change was: made, or why it was not. */
type Made =
  | { kind: 'done'; previous: unknown; next: unknown }
  | { kind: 'conflict'; message: string }
  | { kind: 'missing'; message: string };

const CHANGED_SINCE = 'It was changed since this page was read.';
const ON_SERVER = 'Sign-ups are closed on the server, and only the server opens them.';
const SIGNUPS = ['signup_switch', 'signups'] as const;

/**
 * What the console changes of the site's settings (T-2304, D-590): each is
 * the owning module's own change, with its row in the site's audit, inside
 * one act of `ConsoleActing` (D-591).
 */
@Injectable()
export class ConsoleSiteActions {
  constructor(
    private readonly console: ConsoleActing,
    private readonly incident: IncidentSwitchesService,
    private readonly homepage: HomepageFeatureService,
    private readonly holds: LocaleHoldsService,
    private readonly order: CompetitionOrderService,
    private readonly identity: IdentityService,
  ) {}

  pause(by: ConsoleMe, name: IncidentSwitchName, reason: string): Promise<SiteOutcome> {
    return this.flip(by, name, true, reason);
  }

  resume(
    by: ConsoleMe,
    name: IncidentSwitchName,
    change: ConsoleSiteTakeBackRequest,
  ): Promise<SiteOutcome> {
    return this.flip(by, name, false, change.reason, change.seen);
  }

  hideStory(by: ConsoleMe, storyId: string, reason: string): Promise<SiteOutcome> {
    return this.act(by, 'story_hidden', ['story', storyId], reason, async (client, actorId) => {
      switch (await this.incident.hideStoryWithin(client, storyId, actorId, reason)) {
        case 'no_story':
          return { kind: 'missing', message: 'No such story.' };
        case 'already':
          return { kind: 'conflict', message: 'The story is hidden already.' };
        case 'hidden':
          return { kind: 'done', previous: { hidden: false }, next: { hidden: true } };
      }
    });
  }

  showStory(
    by: ConsoleMe,
    storyId: string,
    { reason, seen }: ConsoleSiteTakeBackRequest,
  ): Promise<SiteOutcome> {
    return this.act(by, 'story_shown', ['story', storyId], reason, async (client, actorId) => {
      switch (await this.incident.showStoryWithin(client, storyId, actorId, reason, seen)) {
        case 'not_hidden':
          return { kind: 'conflict', message: 'The story is not hidden.' };
        case 'stale':
          return { kind: 'conflict', message: CHANGED_SINCE };
        case 'shown':
          return {
            kind: 'done',
            previous: { hidden: true, hidden_at: seen },
            next: { hidden: false },
          };
      }
    });
  }

  feature(
    by: ConsoleMe,
    fixtureId: string,
    { reason, note, hours }: ConsoleSiteFeatureRequest,
  ): Promise<SiteOutcome> {
    const target = ['fixture', fixtureId] as const;
    return this.act(by, 'match_featured', target, reason, async (client, actorId) => {
      const given = { fixtureId, actorId, note, hours, reason };
      const made = await this.homepage.featureWithin(client, given);
      switch (made.kind) {
        case 'no_fixture':
          return { kind: 'missing', message: 'No such match.' };
        case 'not_open':
          return { kind: 'conflict', message: 'The match is neither to be played nor in play.' };
        case 'already':
          return { kind: 'conflict', message: 'The match is on the home page already.' };
        case 'featured':
          return {
            kind: 'done',
            previous: { featured: false },
            next: { featured: true, note, hours, ends_at: made.endsAt.toISOString() },
          };
      }
    });
  }

  endFeature(
    by: ConsoleMe,
    fixtureId: string,
    { reason, seen }: ConsoleSiteTakeBackRequest,
  ): Promise<SiteOutcome> {
    const target = ['fixture', fixtureId] as const;
    return this.act(by, 'feature_ended', target, reason, async (client, actorId) => {
      const given = { fixtureId, actorId, reason, seen };
      switch (await this.homepage.clearWithin(client, given)) {
        case 'not_featured':
          return { kind: 'conflict', message: 'The match is not on the home page.' };
        case 'stale':
          return { kind: 'conflict', message: CHANGED_SINCE };
        case 'cleared':
          return {
            kind: 'done',
            previous: { featured: true, featured_at: seen },
            next: { featured: false },
          };
      }
    });
  }

  holdLanguage(by: ConsoleMe, locale: HoldableLocale, reason: string): Promise<SiteOutcome> {
    const target = ['locale', locale] as const;
    return this.act(by, 'language_held', target, reason, async (client, actorId) =>
      (await this.holds.holdWithin(client, locale, actorId, reason)) === 'already'
        ? { kind: 'conflict', message: 'The language is held back already.' }
        : { kind: 'done', previous: { held: false }, next: { held: true } },
    );
  }

  releaseLanguage(
    by: ConsoleMe,
    locale: HoldableLocale,
    { reason, seen }: ConsoleSiteTakeBackRequest,
  ): Promise<SiteOutcome> {
    const target = ['locale', locale] as const;
    return this.act(by, 'language_released', target, reason, async (client, actorId) => {
      switch (await this.holds.releaseWithin(client, locale, actorId, reason, seen)) {
        case 'not_held':
          return { kind: 'conflict', message: 'The language is not held back.' };
        case 'stale':
          return { kind: 'conflict', message: CHANGED_SINCE };
        case 'released':
          return { kind: 'done', previous: { held: true, held_at: seen }, next: { held: false } };
      }
    });
  }

  closeSignups(by: ConsoleMe, reason: string): Promise<SiteOutcome> {
    return this.act(by, 'signups_closed', SIGNUPS, reason, async (client, actorId) => {
      switch (await this.identity.closeSignupsWithin(client, actorId, reason)) {
        case 'on_server':
          return { kind: 'conflict', message: ON_SERVER };
        case 'already':
          return { kind: 'conflict', message: 'Sign-ups are closed already.' };
        case 'closed':
          return { kind: 'done', previous: { closed: false }, next: { closed: true } };
      }
    });
  }

  /** The console password was asked for before this (D-592). */
  openSignups(by: ConsoleMe, { reason, seen }: ConsoleSiteTakeBackRequest): Promise<SiteOutcome> {
    return this.act(by, 'signups_opened', SIGNUPS, reason, async (client, actorId) => {
      switch (await this.identity.openSignupsWithin(client, actorId, reason, seen)) {
        case 'on_server':
          return { kind: 'conflict', message: ON_SERVER };
        case 'not_closed':
          return { kind: 'conflict', message: 'Sign-ups are open already.' };
        case 'stale':
          return { kind: 'conflict', message: CHANGED_SINCE };
        case 'opened':
          return {
            kind: 'done',
            previous: { closed: true, closed_at: seen },
            next: { closed: false },
          };
      }
    });
  }

  private async flip(
    by: ConsoleMe,
    name: IncidentSwitchName,
    paused: boolean,
    reason: string,
    seen?: string,
  ): Promise<SiteOutcome> {
    const action = paused ? 'switch_paused' : 'switch_resumed';
    const target = ['incident_switch', name] as const;
    const outcome = await this.act(by, action, target, reason, async (client, actorId) => {
      const change = { name, paused, actorId, reason, ...(seen === undefined ? {} : { seen }) };
      switch (await this.incident.setSwitchWithin(client, change)) {
        case 'unchanged':
          return { kind: 'conflict', message: `It is ${paused ? 'paused' : 'open'} already.` };
        case 'stale':
          return { kind: 'conflict', message: CHANGED_SINCE };
        case 'changed':
          return { kind: 'done', previous: { paused: !paused }, next: { paused } };
      }
    });
    // This process stops at once; the others read the table again within their few seconds.
    if (outcome.kind === 'done') this.incident.forget();
    return outcome;
  }

  /** The whole list at once; what it replaced is in the audit, so it can be put back. */
  async saveOrder(
    by: ConsoleMe,
    locale: string | null,
    { reason, order, seen }: ConsoleSiteOrderRequest,
  ): Promise<SiteOutcome<ConsoleSiteOrderSavedResponse>> {
    let moved = 0;
    const target = ['competition_order', locale ?? 'default'] as const;
    const outcome = await this.act(by, 'order_saved', target, reason, async (client, actorId) => {
      const saved = await this.order.saveWithin(client, { locale, order, seen, actorId, reason });
      switch (saved.kind) {
        case 'unknown':
          return { kind: 'missing', message: 'A competition that is not there.' };
        case 'unchanged':
          return { kind: 'conflict', message: 'The order is this one already.' };
        case 'stale':
          return { kind: 'conflict', message: CHANGED_SINCE };
        case 'saved':
          moved = saved.moved;
          return { kind: 'done', previous: { order: saved.previous }, next: { order } };
      }
    });
    return outcome.kind === 'done' ? { kind: 'done', value: { ...outcome.value, moved } } : outcome;
  }

  private async act(
    by: ConsoleMe,
    action: Action,
    [targetType, targetId]: readonly [string, string],
    reason: string,
    change: (client: PoolClient, actorId: string) => Promise<Made>,
  ): Promise<SiteOutcome> {
    const ceiling = ACTIONS[action];
    const ownerOnly = action === 'language_held' || action === 'language_released';
    const target: { missing: string | null } = { missing: null };
    const outcome = await this.console.act<ConsoleSiteChangedResponse, SiteRefusal>(
      by,
      {
        action: nameOf(action),
        ceiling: ceiling === null ? null : { name: ceiling, covers: coveredBy(ceiling) },
        targetType,
        targetId,
        reason,
        guard: async (_client, right) =>
          ownerOnly && right.kind === 'ready' && by.owner !== true ? 'owner_only' : null,
      },
      async (client, actorId): Promise<ActStep<ConsoleSiteChangedResponse>> => {
        const made = await change(client, actorId);
        if (made.kind === 'done') return { ...made, value: { changed_at: await instant(client) } };
        if (made.kind === 'missing') target.missing = made.message;
        return { kind: 'conflict', message: made.message };
      },
    );
    return target.missing === null ? outcome : { kind: 'missing', message: target.missing };
  }
}

/** The transaction's own instant, which is what every row it wrote says. */
async function instant(client: PoolClient): Promise<string> {
  const { rows } = await client.query<{ at: Date }>(`SELECT now() AS at`);
  return rows[0]!.at.toISOString();
}
