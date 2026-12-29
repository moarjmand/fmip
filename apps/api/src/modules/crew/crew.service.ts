import { Injectable, Logger } from '@nestjs/common';
import { DOERS } from './internal/acts';
import {
  type Ask,
  type CrewAnswer,
  CrewCaller,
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
import { type CrewAct, CrewSawError, type Doer, type Moment } from './internal/moment';
import { readPersona } from './internal/persona';
import { type ActName, dice } from './internal/plan';
import { CrewWriter } from './internal/writer';

/**
 * The crew (D-658): twenty accounts without a person that use the site as its
 * members do, through its own routes, one act at a time, each act in a journal
 * with what came of it (T-2454). What they do is planned (`internal/plan.ts`),
 * how each act is done is in `internal/acts/`.
 */
@Injectable()
export class CrewService {
  private readonly log = new Logger('Crew');

  constructor(
    private readonly journal: CrewJournalStore,
    private readonly caller: CrewCaller,
    private readonly writer: CrewWriter,
  ) {}

  /**
   * Does an act that has been taken and writes how it ended. A refusal and a
   * fault of the site are ends like any other: they are what the crew is there
   * to find. Only a fault of its own is thrown, after it is written down.
   */
  async perform(taken: TakenAct, doer = DOERS[taken.act as ActName]): Promise<ActEnd> {
    if (doer === undefined) return this.end(taken, { status: 'skipped', reason: 'not_built_yet' });
    try {
      const end = await this.caller.as(taken, (ask) => this.do(taken, doer, ask));
      // It looked with a session that a stop had just ended: that says nothing of the site.
      const blind =
        end.status === 'done' && end.seen === false && !(await this.journal.acts(taken.name));
      return await this.end(taken, blind ? { ...end, seen: null } : end);
    } catch (error) {
      if (error instanceof CrewStoppedError)
        return this.end(taken, { status: 'skipped', reason: 'stopped' });
      if (error instanceof CrewSawError) {
        if (error.about !== null) await this.journal.aim(taken.id, error.about);
        return this.end(taken, ended(error.route, error.answer, [NOT_OPEN]));
      }
      const route = error instanceof CrewUnansweredError ? error.route : null;
      const nothing = { route, http_status: null, took_ms: null, refusal: null };
      if (route !== null)
        return this.end(taken, { status: 'failed', ...nothing, reason: 'no_answer' });
      await this.end(taken, { status: 'failed', ...nothing, reason: 'own_fault' });
      this.log.error('an act of the crew broke', {
        event: 'crew.act_broke',
        act: taken.act,
        id: taken.id,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  private async end(taken: TakenAct, end: ActEnd): Promise<ActEnd> {
    await this.journal.finish(taken.id, end);
    return end;
  }

  private async do(taken: TakenAct, doer: Doer, ask: Ask): Promise<ActEnd> {
    const found = await doer(this.moment(taken, ask));
    if ('skip' in found) return { status: 'skipped', reason: found.skip };
    if (Object.keys(found.target).length > 0) await this.journal.aim(taken.id, found.target);
    const { act } = found;
    const answer = await ask(act.request);
    const words: { words?: CrewWords } = act.words === undefined ? {} : { words: act.words };
    if (answer.status < 200 || answer.status > 299)
      return { ...ended(act.request.route, answer, [NOT_OPEN, ...(act.expects ?? [])]), ...words };
    if (act.shut === true) return letIn(act.request.route, answer);
    const made = this.madeOf(act, answer);
    return {
      status: 'done',
      route: act.request.route,
      http_status: answer.status,
      took_ms: answer.took_ms,
      made,
      seen: await this.look(act, made),
      ...words,
    };
  }

  private moment(taken: TakenAct, ask: Ask): Moment {
    const persona = readPersona(taken.name, taken.persona);
    return {
      name: taken.name,
      user_id: taken.user_id,
      persona,
      now: new Date(),
      roll: dice(taken.seed),
      ask,
      see: async <T>(request: Parameters<Ask>[0]): Promise<T> => {
        const answer = await ask(request);
        if (answer.status !== 200) throw new CrewSawError(request.route, answer);
        return answer.body as T;
      },
      others: () => this.journal.others(taken.name),
      know: (usernames) => this.journal.know(usernames),
      listed: () => this.journal.listed(),
      strangersIn: (groupId) => this.journal.strangersIn(groupId),
      before: (act, about) => this.journal.before(act, about),
      done: (act, when, about) => this.journal.done(act, when, about),
      say: (what) => this.writer.write({ ...what, name: taken.name, persona }),
    };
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
  private async look(act: CrewAct, made: Record<string, string> | null): Promise<boolean | null> {
    if (act.look === undefined) return null;
    try {
      return await act.look(made);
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

/** An administrator paused writing (D-488): every member meets it, and it is no fault, though it is a 503. */
const PAUSED = 'posting_paused';

/** Its partner was taken off the list between the look and the act (D-659). */
const NOT_OPEN = 'robot_not_open';

/** The end of an act the site did not do. */
function ended(route: string, answer: CrewAnswer, expects: readonly string[]): ActEnd {
  const refusal = refusalOf(answer);
  const asked = { route, http_status: answer.status, took_ms: answer.took_ms, refusal };
  if (refusal === PAUSED) return { status: 'skipped', reason: PAUSED };
  return answer.status >= 400 && answer.status < 500
    ? {
        status: 'refused',
        ...asked,
        expected: refusal !== null && expects.includes(refusal),
      }
    : { status: 'failed', ...asked, reason: 'site_fault' };
}

/** A door that had to be shut and was not. */
const letIn = (route: string, { status, took_ms }: CrewAnswer): ActEnd => ({
  status: 'failed',
  route,
  http_status: status,
  took_ms,
  refusal: null,
  reason: 'let_in',
});

/** The site's own word for why (`ApiError.error`), and nothing else of what it wrote. */
export function refusalOf({ body }: CrewAnswer): string | null {
  const word = (body as { error?: unknown } | null)?.error;
  return typeof word === 'string' && /^[a-z][a-z0-9_]{0,60}$/.test(word) ? word : null;
}
