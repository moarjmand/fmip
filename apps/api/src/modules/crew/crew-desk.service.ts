import { Injectable } from '@nestjs/common';
import type {
  ConsoleCrewActsResponse,
  ConsoleCrewContact,
  ConsoleCrewMemberResponse,
  ConsoleCrewResponse,
} from '@fmip/contracts';
import type { PoolClient } from 'pg';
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
  ) {}

  async overview(): Promise<Omit<ConsoleCrewResponse, 'generated_at' | 'acting'>> {
    const [members, { today, written }, troubles, contacts, removal, use] = await Promise.all([
      this.store.members(null),
      this.store.today(),
      this.store.troubles(),
      this.store.contactCounts(),
      this.store.removal(),
      this.words.modelUse(),
    ]);
    // Between two calls it waits some seconds: that is no end of the day's words.
    const stopped = mayAskModel({ ...use, since: null });
    return {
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
    return member === undefined || persona === null ? null : { member, persona };
  }

  async acts(
    asked: Parameters<CrewDeskStore['acts']>[0],
  ): Promise<Omit<ConsoleCrewActsResponse, 'generated_at'>> {
    return { ...(await this.store.acts(asked)), page: asked.page };
  }

  contacts(): Promise<ConsoleCrewContact[]> {
    return this.store.contacts();
  }

  stopWithin(client: PoolClient, which: WhichCrew, by: By): Promise<CrewChange> {
    return this.store.stopWithin(client, which, by);
  }

  startWithin(client: PoolClient, which: WhichCrew, by: By, seen: string): Promise<CrewChange> {
    return this.store.startWithin(client, which, by, seen);
  }

  contactWithin(
    client: PoolClient,
    username: string,
    listed: boolean,
    by: By,
  ): Promise<ContactChange> {
    return this.store.contactWithin(client, username, listed, by);
  }

  /** After a stop is committed: how many acts are under way still; each ends by itself. */
  quiet(which: WhichCrew): Promise<number> {
    return this.crew.quiet(which, STOP_WAITS);
  }
}
