import { Injectable, Logger } from '@nestjs/common';
import type {
  ConsoleCrewActsResponse,
  ConsoleCrewChangedResponse,
  ConsoleCrewContactChangedResponse,
  ConsoleCrewContactsResponse,
  ConsoleCrewMemberResponse,
  ConsoleCrewRemovalPreview,
  ConsoleCrewRemovalPreviewRequest,
  ConsoleCrewRemovalStartedResponse,
  ConsoleCrewRemovalStartRequest,
  ConsoleCrewResponse,
  ConsoleCrewStartRequest,
  ConsoleMe,
} from '@fmip/contracts';
import {
  CONSOLE_CREW_ALL,
  CONSOLE_CREW_REMOVAL_CONFLICTS,
  CONSOLE_CREW_REMOVING,
} from '@fmip/contracts/console';
import type { PoolClient } from 'pg';
import { ceilingOf } from '../console-acting/ceilings';
import {
  type ActOutcome,
  type ActStep,
  ConsoleActing,
} from '../console-acting/console-acting.service';
import {
  type By,
  type CrewChange,
  CrewDeskService,
  type WhichCrew,
} from '../crew/crew-desk.service';

export type CrewOutcome<T> = ActOutcome<T> | { kind: 'missing' };

/** Undoes the act's transaction for somebody who is not there. */
class Missing extends Error {}

const ALREADY = { stopped: 'It is stopped already.', started: 'It acts already.' };
const CHANGED_SINCE = 'It was changed since this page was read.';
/** A queue whose server is away does not refuse, it waits: a page does not. */
const tooLong = (): Promise<never> =>
  new Promise((_, reject) => {
    setTimeout(() => reject(new Error('the queue did not answer')), QUEUE_ANSWERS_MS).unref();
  });
const QUEUE_ANSWERS_MS = 2_000;
const conflict = (message: string): { kind: 'conflict'; message: string } => ({
  kind: 'conflict',
  message,
});

/**
 * What the console shows and changes of the crew (T-2464, D-658 point 10). A
 * stop, taking a member off the list and giving a removal up have no ceiling,
 * as every stop here; the rest are among the site's changes of an hour. All of
 * them wait on the lock the server's command takes.
 */
@Injectable()
export class ConsoleCrewService {
  private readonly log = new Logger('ConsoleCrew');

  constructor(
    private readonly console: ConsoleActing,
    private readonly crew: CrewDeskService,
  ) {}

  async page(by: ConsoleMe): Promise<ConsoleCrewResponse> {
    const [read, crew] = await Promise.all([this.read(by), this.crew.overview()]);
    return { ...read, ...crew };
  }

  async member(by: ConsoleMe, name: string): Promise<ConsoleCrewMemberResponse | null> {
    const [read, found] = await Promise.all([this.read(by), this.crew.member(name)]);
    return found === null ? null : { ...read, ...found };
  }

  /** What was between a robot and one member is for a linked administrator alone. */
  async acts(
    by: ConsoleMe,
    asked: Omit<Parameters<CrewDeskService['acts']>[0], 'all'>,
  ): Promise<ConsoleCrewActsResponse> {
    const { generated_at, acting } = await this.read(by);
    return { generated_at, ...(await this.crew.acts({ ...asked, all: acting === 'ready' })) };
  }

  async contacts(by: ConsoleMe): Promise<ConsoleCrewContactsResponse> {
    const [read, contacts] = await Promise.all([this.read(by), this.crew.contacts()]);
    // Who is on the site is asked for by whoever may choose among them alone.
    const choices = read.acting === 'ready' ? await this.crew.contactChoices() : null;
    return { ...read, contacts, choices };
  }

  async stop(
    by: ConsoleMe,
    which: WhichCrew,
    reason: string,
  ): Promise<CrewOutcome<ConsoleCrewChangedResponse>> {
    const outcome = await this.act(by, 'crew.stopped', whose(which), reason, async (client, as) =>
      switched(await this.crew.stopWithin(client, which, as), 'stopped'),
    );
    if (outcome.kind !== 'done') return outcome;
    // It is stopped whatever this says.
    const under_way = await this.crew.quiet(which).catch(this.afterwards('quiet', null));
    return { kind: 'done', value: { ...outcome.value, under_way } };
  }

  start(
    by: ConsoleMe,
    which: WhichCrew,
    { reason, seen }: ConsoleCrewStartRequest,
  ): Promise<CrewOutcome<ConsoleCrewChangedResponse>> {
    return this.act(by, 'crew.started', whose(which), reason, async (client, as) =>
      switched(await this.crew.startWithin(client, which, as, seen), 'started'),
    );
  }

  /** The audits name the member by id: a username would stay in them after the account is gone. */
  async contact(
    by: ConsoleMe,
    username: string,
    listed: boolean,
    reason: string,
  ): Promise<CrewOutcome<ConsoleCrewContactChangedResponse>> {
    const action = listed ? 'crew.contact_added' : 'crew.contact_removed';
    const right = await this.console.right(by);
    if (right.kind !== 'ready') return { kind: 'refused', why: right.kind };
    const id = await this.crew.personOf(username);
    if (id === null) return { kind: 'missing' };
    return this.act(by, action, { type: 'user_account', id }, reason, async (client, as) => {
      const made = await this.crew.contactWithin(client, id, listed, as);
      if (made.kind === 'missing') throw new Missing();
      if (made.kind === 'already')
        return conflict(listed ? 'On the list already.' : 'Not on the list.');
      return {
        kind: 'done',
        value: { username: made.username, listed },
        previous: { listed: !listed },
        next: { listed },
      };
    });
  }

  /** What would go; asked for by whoever may start it alone, since it does the work once and takes it back. */
  async removalPreview(
    by: ConsoleMe,
    { scope, names }: ConsoleCrewRemovalPreviewRequest,
  ): Promise<CrewOutcome<ConsoleCrewRemovalPreview>> {
    const right = await this.console.right(by);
    if (right.kind !== 'ready') return { kind: 'refused', why: right.kind };
    const preview = await this.crew.removalPreview(scope, names);
    if (typeof preview === 'string') return conflict(CONSOLE_CREW_REMOVAL_CONFLICTS[preview]);
    if (preview !== null) return { kind: 'done', value: preview };
    const { removal } = await this.crew.overview();
    return removal?.state === 'running'
      ? conflict(CONSOLE_CREW_REMOVAL_CONFLICTS.running)
      : { kind: 'missing' };
  }

  async removalStart(
    by: ConsoleMe,
    { scope, names, total, reason }: ConsoleCrewRemovalStartRequest,
  ): Promise<CrewOutcome<ConsoleCrewRemovalStartedResponse>> {
    const right = await this.console.right(by);
    if (right.kind !== 'ready') return { kind: 'refused', why: right.kind };
    const checked = await this.crew.removalCheck({ scope, names, total });
    if (checked.status === 'nobody') return { kind: 'missing' };
    if (checked.status === 'running') return conflict(CONSOLE_CREW_REMOVAL_CONFLICTS.running);
    if (checked.status === 'busy' || checked.status === 'too_much')
      return conflict(CONSOLE_CREW_REMOVAL_CONFLICTS[checked.status]);
    if (checked.status === 'changed') return conflict(CONSOLE_CREW_REMOVAL_CONFLICTS.changed);
    const outcome = await this.act(
      by,
      'crew.removal_started',
      // Which of them is in the change itself.
      whose(names === null ? null : 'some'),
      reason,
      async (client, as) => {
        const made = await this.crew.startRemovalWithin(client, checked.preview, as);
        if (made.status === 'nobody') throw new Missing();
        if (made.status === 'running') return conflict(CONSOLE_CREW_REMOVAL_CONFLICTS.running);
        return {
          kind: 'done',
          value: { id: made.id },
          previous: { acting: made.acted },
          next: { scope, names: checked.preview.names, total, acting: [] },
        };
      },
    );
    // Begun either way: without the queue it goes at the crew's next turn.
    if (outcome.kind === 'done')
      await Promise.race([this.crew.removeSoon(), tooLong()]).catch(
        this.afterwards('remove_soon', undefined),
      );
    return outcome;
  }

  removalGiveUp(
    by: ConsoleMe,
    reason: string,
  ): Promise<CrewOutcome<ConsoleCrewRemovalStartedResponse>> {
    return this.act(by, 'crew.removal_given_up', whose(null), reason, async (client, as) => {
      const ended = await this.crew.giveRemovalUpWithin(client, as);
      if (ended === null) return conflict('No removal runs.');
      const { id, gone } = ended;
      return { kind: 'done', value: { id }, previous: { removal: id }, next: { gone } };
    });
  }

  /** What a change is followed by may fail, and the change still stands: it is logged, and not said to have failed. */
  private afterwards<T>(step: string, or: T): (error: unknown) => T {
    return (error) => {
      this.log.error('a change of the crew was made, and what follows it failed', {
        event: 'console_crew.after_change_failed',
        step,
        error: error instanceof Error ? error.message : String(error),
      });
      return or;
    };
  }

  private async read(by: ConsoleMe): Promise<Pick<ConsoleCrewResponse, 'generated_at' | 'acting'>> {
    const generated_at = new Date().toISOString();
    return { generated_at, acting: (await this.console.right(by)).kind };
  }

  private async act<T>(
    by: ConsoleMe,
    action: Parameters<typeof ceilingOf>[0],
    target: { type: string; id: string },
    reason: string,
    make: (client: PoolClient, as: By) => Promise<ActStep<T>>,
  ): Promise<CrewOutcome<T>> {
    const what = {
      action,
      ceiling: ceilingOf(action),
      targetType: target.type,
      targetId: target.id,
      reason,
      lock: 'crew',
    };
    try {
      return await this.console.act<T>(by, what, (client, actorId) =>
        make(client, { actorId, reason }),
      );
    } catch (error: unknown) {
      if (error instanceof Missing) return { kind: 'missing' };
      throw error;
    }
  }
}

const whose = (which: string | null): { type: string; id: string } => ({
  type: 'crew',
  id: which ?? CONSOLE_CREW_ALL,
});

/** The audit's words of a switch, or why it did nothing. */
function switched(
  made: CrewChange,
  change: keyof typeof ALREADY,
): ActStep<ConsoleCrewChangedResponse> {
  switch (made.kind) {
    case 'missing':
      throw new Missing();
    case 'already':
      return conflict(ALREADY[change]);
    case 'stale':
      return conflict(CHANGED_SINCE);
    case 'removing':
      return conflict(CONSOLE_CREW_REMOVING);
    case 'done': {
      const { changed } = made;
      const acting = change === 'started';
      return {
        kind: 'done',
        value: { changed, under_way: 0 },
        previous: { crew: changed, acting: !acting },
        next: { crew: changed, acting },
      };
    }
  }
}
