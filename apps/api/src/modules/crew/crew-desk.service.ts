import { Injectable } from '@nestjs/common';
import type {
  ConsoleCrewActsResponse,
  ConsoleCrewChoice,
  ConsoleCrewContact,
  ConsoleCrewMemberResponse,
  ConsoleCrewRemovalPreview,
  ConsoleCrewResponse,
  CrewFace,
} from '@fmip/contracts';
import type { PoolClient } from 'pg';
import {
  CrewRemovalService,
  RemovalBusyError,
  type RemovalCheck,
  type RemovalPreview,
  type RemovalStart,
} from './crew-removal.service';
import { CrewSchedulerService } from './crew-scheduler.service';
import { CrewService } from './crew.service';
import {
  type By,
  type ContactChange,
  type CrewChange,
  CrewDeskStore,
  type WhichCrew,
} from './internal/desk-store';
import { CALLS_A_DAY, mayAskModel, TOKENS_A_DAY } from './internal/rules';
import { CrewWordsStore } from './internal/words-store';

export type { RemovalPreview } from './crew-removal.service';
export type { By, ContactChange, CrewChange, WhichCrew } from './internal/desk-store';

/** How long a stop waits for an act under way before it answers: a second or two, as a page may. */
const STOP_WAITS = 5;

/**
 * The crew for whoever runs it (T-2464, D-658 point 10): what each does and
 * did, the switches, and the list of members it may speak with. Making an
 * account and changing a persona are the command's (`crew.mjs`).
 */
@Injectable()
export class CrewDeskService {
  constructor(
    private readonly store: CrewDeskStore,
    private readonly words: CrewWordsStore,
    private readonly crew: CrewService,
    private readonly removal: CrewRemovalService,
    private readonly schedule: CrewSchedulerService,
  ) {}

  /** Those a visitor can see, and nothing the team alone may know (T-2469). */
  shown(): Promise<CrewFace[]> {
    return this.store.faces();
  }

  async overview(): Promise<Omit<ConsoleCrewResponse, 'generated_at' | 'acting'>> {
    const [members, { today, written, made_at }, troubles, contacts, removal, use] =
      await Promise.all([
        this.store.members(null),
        this.store.today(),
        this.store.troubles(),
        this.store.contactCounts(),
        this.store.removal(),
        this.words.modelUse(),
      ]);
    // Between two texts it waits its turn: that is no end of the day's words.
    const stopped = mayAskModel({ ...use, minute: 0 });
    return {
      made_at,
      members,
      today,
      troubles,
      contacts,
      removal,
      words: {
        written,
        calls: { used: use.calls, of: CALLS_A_DAY },
        tokens: { used: use.tokens, of: TOKENS_A_DAY },
        stopped: stopped === 'too_soon' ? null : stopped,
      },
    };
  }

  async member(
    name: string,
  ): Promise<Pick<ConsoleCrewMemberResponse, 'member' | 'persona'> | null> {
    const [[member], persona] = await Promise.all([
      this.store.members(name),
      this.store.persona(name),
    ]);
    return member === undefined ? null : { member, persona };
  }

  async acts(
    asked: Parameters<CrewDeskStore['acts']>[0],
  ): Promise<Omit<ConsoleCrewActsResponse, 'generated_at'>> {
    return { ...(await this.store.acts(asked)), page: asked.page };
  }

  contacts(): Promise<ConsoleCrewContact[]> {
    return this.store.contacts();
  }

  contactChoices(): Promise<{ members: ConsoleCrewChoice[]; total: number }> {
    return this.store.contactChoices();
  }

  stopWithin(client: PoolClient, which: WhichCrew, by: By): Promise<CrewChange> {
    return this.store.stopWithin(client, which, by);
  }

  startWithin(client: PoolClient, which: WhichCrew, by: By, seen: string): Promise<CrewChange> {
    return this.store.startWithin(client, which, by, seen);
  }

  personOf(username: string): Promise<string | null> {
    return this.store.personOf(username);
  }

  contactWithin(
    client: PoolClient,
    member: string,
    listed: boolean,
    by: By,
  ): Promise<ContactChange> {
    return this.store.contactWithin(client, member, listed, by);
  }

  /** What a removal would take, for a page: with the names of whom a group is handed to. Null when there is nobody, or one runs. */
  async removalPreview(
    scope: RemovalPreview['scope'],
    names: readonly string[] | null,
  ): Promise<ConsoleCrewRemovalPreview | RemovalBusyError['why'] | null> {
    const preview = await this.removal.preview(scope, names).catch((error: unknown) => {
      if (error instanceof RemovalBusyError) return error.why;
      throw error;
    });
    if (preview === null || typeof preview === 'string') return preview;
    const heirs = await this.store.usernames(
      preview.groups.flatMap(({ heir }) => (heir === null ? [] : [heir])),
    );
    return {
      ...preview,
      groups: preview.groups.map(({ heir, ...group }) => ({
        ...group,
        to: heir === null ? null : (heirs.get(heir) ?? null),
      })),
    };
  }

  removalCheck(asked: Parameters<CrewRemovalService['check']>[0]): Promise<RemovalCheck> {
    return this.removal.check(asked);
  }

  startRemovalWithin(client: PoolClient, preview: RemovalPreview, by: By): Promise<RemovalStart> {
    return this.removal.startWithin(client, preview, { reason: by.reason, by: by.actorId });
  }

  giveRemovalUpWithin(client: PoolClient, by: By): ReturnType<CrewRemovalService['giveUpWithin']> {
    return this.removal.giveUpWithin(client, { reason: by.reason, by: by.actorId });
  }

  /** After a removal is committed: it begins now and not at the crew's next turn. */
  removeSoon(): Promise<void> {
    return this.schedule.soon();
  }

  /** After a stop is committed: how many acts are under way still; each ends by itself. */
  quiet(which: WhichCrew): Promise<number> {
    return this.crew.quiet(which, STOP_WAITS);
  }
}
