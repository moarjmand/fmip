import { Injectable, Logger } from '@nestjs/common';
import {
  type Ask,
  type CrewAnswer,
  CrewCaller,
  type CrewRequest,
  CrewStoppedError,
  CrewUnansweredError,
} from './internal/caller';
import {
  type ActEnd,
  CrewJournalStore,
  type CrewWords,
  ids,
  type TakenAct,
} from './internal/journal-store';

/** One thing a member does: what it asks, and what it makes of the answer. */
export interface CrewAct {
  request: CrewRequest;
  /** The refusals it may meet and knows of, by the site's own word for each. */
  expects: readonly string[];
  /** The ids of what it made, from the answer. */
  made?: (body: unknown) => Record<string, string>;
  /** Looks for it again as any member would; whether it is there. */
  look?: (ask: Ask, made: Record<string, string> | null) => Promise<boolean>;
  words?: CrewWords;
}

/**
 * The crew (D-658): twenty accounts without a person that use the site as its
 * members do, through its own routes, one act at a time, each act in a journal
 * with what came of it (T-2454). What they do and say is not decided here.
 */
@Injectable()
export class CrewService {
  private readonly log = new Logger('Crew');

  constructor(
    private readonly journal: CrewJournalStore,
    private readonly caller: CrewCaller,
  ) {}

  /**
   * Does an act that has been taken and writes how it ended. A refusal and a
   * fault of the site are ends like any other: they are what the crew is there
   * to find. Only a fault of its own is thrown, after it is written down.
   */
  async perform(taken: TakenAct, act: CrewAct): Promise<ActEnd> {
    let end: ActEnd;
    let broken: unknown;
    try {
      end = await this.caller.as(taken, (ask) => this.do(ask, act));
      // It looked with a session that a stop had just ended: that says nothing of the site.
      if (end.status === 'done' && end.seen === false && !(await this.journal.acts(taken.name)))
        end = { ...end, seen: null };
    } catch (error) {
      if (error instanceof CrewStoppedError) end = { status: 'skipped', reason: 'stopped' };
      else {
        const late = error instanceof CrewUnansweredError;
        end = {
          status: 'failed',
          route: act.request.route,
          http_status: null,
          took_ms: null,
          refusal: null,
          reason: late ? 'no_answer' : 'own_fault',
        };
        if (!late) broken = error;
      }
    }
    await this.journal.finish(taken.id, {
      ...end,
      ...(act.words === undefined ? {} : { words: act.words }),
    });
    if (broken !== undefined) {
      this.log.error('an act of the crew broke', {
        event: 'crew.act_broke',
        act: taken.act,
        id: taken.id,
        error: broken instanceof Error ? broken.message : String(broken),
      });
      throw broken;
    }
    return end;
  }

  private async do(ask: Ask, act: CrewAct): Promise<ActEnd> {
    const answer = await ask(act.request);
    const asked = {
      route: act.request.route,
      http_status: answer.status,
      took_ms: answer.took_ms,
    };
    if (answer.status >= 200 && answer.status < 300) {
      const made = this.madeOf(act, answer);
      return { status: 'done', ...asked, made, seen: await this.look(ask, act, made) };
    }
    const refusal = refusalOf(answer);
    if (answer.status >= 400 && answer.status < 500)
      return {
        status: 'refused',
        ...asked,
        refusal,
        expected: refusal !== null && act.expects.includes(refusal),
      };
    return { status: 'failed', ...asked, refusal, reason: 'site_fault' };
  }

  /** What it made; an answer in another shape than it knew does not undo what was done. */
  private madeOf(act: CrewAct, answer: CrewAnswer): Record<string, string> | null {
    try {
      const made = act.made?.(answer.body) ?? null;
      if (made !== null) ids(made);
      return made;
    } catch (error) {
      this.log.error('what an act of the crew made could not be read', {
        event: 'crew.made_unread',
        route: act.request.route,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /** The second look; null when there is none, or when it could not be made. */
  private async look(
    ask: Ask,
    act: CrewAct,
    made: Record<string, string> | null,
  ): Promise<boolean | null> {
    if (act.look === undefined) return null;
    try {
      return await act.look(ask, made);
    } catch (error) {
      // What it did stands either way: stopped in between, not answered, or a fault of ours.
      if (!(error instanceof CrewStoppedError || error instanceof CrewUnansweredError))
        this.log.error('a second look of the crew broke', {
          event: 'crew.look_broke',
          route: act.request.route,
          error: error instanceof Error ? error.message : String(error),
        });
      return null;
    }
  }
}

/** The site's own word for why (`ApiError.error`), and nothing else of what it wrote. */
export function refusalOf({ body }: CrewAnswer): string | null {
  const word = (body as { error?: unknown } | null)?.error;
  return typeof word === 'string' && /^[a-z][a-z0-9_]{0,60}$/.test(word) ? word : null;
}
