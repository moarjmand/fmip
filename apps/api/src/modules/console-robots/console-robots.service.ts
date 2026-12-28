import { ceilingOf } from '../console-acting/ceilings';
import { Injectable } from '@nestjs/common';
import type {
  ConsoleMe,
  ConsoleRobotOutcome,
  ConsoleRobotResponse,
  ConsoleRobotsChangedResponse,
  ConsoleRobotsResponse,
} from '@fmip/contracts';
import { CONSOLE_ROBOTS_ALL } from '@fmip/contracts/console';
import type { PoolClient } from 'pg';
import { type ActOutcome, ConsoleActing } from '../console-acting/console-acting.service';
import { type RobotsChange, RobotsDeskService, type Which } from '../robots/robots-desk.service';

export type RobotsOutcome = ActOutcome<ConsoleRobotsChangedResponse> | { kind: 'missing' };

/** Undoes the act's transaction for a robot that is not there. */
class Missing extends Error {}

const ALREADY = {
  stopped: 'It is stopped already.',
  started: 'It answers already.',
  hidden: 'It is hidden already.',
};
const CHANGED_SINCE = 'It was changed since this page was read.';

/**
 * What the console shows and changes of the robots (T-2363, D-615). Stopping
 * and hiding have no ceiling, as every stop here; a start is one of the
 * site's changes of an hour, together with those of the settings page.
 */
@Injectable()
export class ConsoleRobotsService {
  constructor(
    private readonly console: ConsoleActing,
    private readonly robots: RobotsDeskService,
  ) {}

  async page(by: ConsoleMe): Promise<ConsoleRobotsResponse> {
    const now = new Date();
    return {
      generated_at: now.toISOString(),
      acting: (await this.console.right(by)).kind,
      ...(await this.robots.overview(now)),
    };
  }

  async robot(
    by: ConsoleMe,
    name: string,
    outcome: ConsoleRobotOutcome | null,
    page: number,
  ): Promise<ConsoleRobotResponse | null> {
    const found = await this.robots.robot(name, outcome, page);
    if (found === null) return null;
    return {
      generated_at: new Date().toISOString(),
      acting: (await this.console.right(by)).kind,
      ...found,
    };
  }

  stop(by: ConsoleMe, which: Which, reason: string): Promise<RobotsOutcome> {
    return this.act(by, 'stopped', which, reason, (client, actorId) =>
      this.robots.stopWithin(client, which, actorId, reason),
    );
  }

  start(by: ConsoleMe, which: Which, reason: string, seen: string): Promise<RobotsOutcome> {
    return this.act(by, 'started', which, reason, (client, actorId) =>
      this.robots.startWithin(client, which, actorId, reason, seen),
    );
  }

  hide(by: ConsoleMe, which: Which, reason: string): Promise<RobotsOutcome> {
    return this.act(by, 'hidden', which, reason, (client, actorId) =>
      this.robots.hideWithin(client, which, actorId, reason),
    );
  }

  private async act(
    by: ConsoleMe,
    change: keyof typeof ALREADY,
    which: Which,
    reason: string,
    make: (client: PoolClient, actorId: string) => Promise<RobotsChange>,
  ): Promise<RobotsOutcome> {
    const action = `robots.${change}` as const;
    try {
      return await this.console.act(
        by,
        {
          action,
          ceiling: ceilingOf(action),
          targetType: 'robot',
          targetId: which ?? CONSOLE_ROBOTS_ALL,
          reason,
          lock: 'robots',
        },
        async (client, actorId) => {
          const made = await make(client, actorId);
          switch (made.kind) {
            case 'missing':
              throw new Missing();
            case 'already':
              return { kind: 'conflict', message: ALREADY[change] };
            case 'stale':
              return { kind: 'conflict', message: CHANGED_SINCE };
            case 'done': {
              const { changed } = made;
              const [field, was] =
                change === 'hidden' ? ['shown', true] : ['acting', change === 'stopped'];
              return {
                kind: 'done',
                value: { changed },
                previous: { robots: changed, [field as string]: was },
                next: { robots: changed, [field as string]: !was },
              };
            }
          }
        },
      );
    } catch (error: unknown) {
      if (error instanceof Missing) return { kind: 'missing' };
      throw error;
    }
  }
}
