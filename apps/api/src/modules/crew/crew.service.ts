import { Injectable, Logger } from '@nestjs/common';
import { setTimeout as wait } from 'node:timers/promises';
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
import { type ActName, dice, planDay } from './internal/plan';
import { CrewWriter, NotYetError } from './internal/writer';

/** What the choices of every day are drawn from: another word, and all of them fall otherwise. */
const SALT = 'crew';
/** A tick takes no new act after this long, so that the next one finds it done. */
const TICK_MS = 8 * 60_000;
/** So many faults of its own end a tick: the next act would meet the same. */
const FAULTS = 3;

export interface CrewTickReport {
  /** Acts ended that will not be done any more: cut off, or too late. */
  closed: number;
  planned: number;
  acted: number;
}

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
   * How long one with something to say waits for its turn with the model, and how
   * often it looks up meanwhile, in milliseconds; a spec makes both short.
   */
  waits = 4 * 60_000;
  looksUp = 5_000;

  private left = false;
  private cut = false;

  /** The process is going down: the act under way is the last. */
  leaving(): void {
    this.left = true;
  }

  /** And the server closes without waiting for it any longer. */
  dropped(): void {
    this.cut = true;
  }

  /**
   * One turn (T-2461): ends what will not be done any more, plans the day of
   * whoever acts and has none, and does what is due, one after another. It
   * throws after the turn, and only for faults of the crew's own.
   */
  async tick(now = new Date()): Promise<CrewTickReport> {
    const report = { closed: await this.journal.close(), planned: 0, acted: 0 };
    const day = now.toISOString().slice(0, 10);
    // One whose persona cannot be read has no day, and says so; the others have theirs.
    const unplanned: string[] = [];
    for (const who of await this.journal.unplanned(day)) {
      try {
        const acts = planDay(who.name, readPersona(who.name, who.persona), day, SALT);
        // One started at noon does not do its morning in a minute.
        const ahead = acts.filter((one) => one.planned_for > now);
        report.planned += await this.journal.plan(who, day, ahead);
      } catch (error) {
        unplanned.push(`${who.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const faults: string[] = [];
    const until = Date.now() + TICK_MS;
    while (!this.left && faults.length < FAULTS && Date.now() < until) {
      const taken = await this.journal.take();
      if (taken === null) break;
      try {
        await this.perform(taken);
        report.acted += 1;
      } catch (error) {
        faults.push(`${taken.act}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const broke = [
      ...(unplanned.length > 0 ? [`no day planned for ${unplanned.join('; ')}`] : []),
      ...(faults.length > 0 ? [`${String(faults.length)} act(s) broke: ${faults.join('; ')}`] : []),
    ];
    if (broke.length > 0) throw new Error(broke.join('; '));
    return report;
  }

  /**
   * Waits until nothing of a stopped one is under way, or of all of them, and
   * says how many acts still are when it gives up. The stop itself is the
   * caller's: it says no more is started, and this that nothing more is written.
   */
  async quiet(name: string | null, seconds: number): Promise<number> {
    const until = Date.now() + seconds * 1000;
    for (;;) {
      const left = await this.journal.underWay(name);
      if (left === 0 || Date.now() >= until) return left;
      await wait(500);
    }
  }

  /**
   * Does an act that has been taken and writes how it ended. A refusal and a
   * fault of the site are ends like any other: they are what the crew is there
   * to find. Only a fault of its own is thrown, after it is written down.
   */
  async perform(
    taken: TakenAct,
    doer: Doer | undefined = DOERS[taken.act as ActName],
  ): Promise<ActEnd> {
    // A plan of an older version may name an act that is gone.
    if (doer === undefined) return this.end(taken, { status: 'skipped', reason: 'no_such_act' });
    try {
      const end = await this.inTurn(taken, doer);
      // It looked with a session that a stop had just ended: that says nothing of the site.
      const blind =
        end.status === 'done' && end.seen === false && !(await this.journal.acts(taken.name));
      return await this.end(taken, blind ? { ...end, seen: null } : end);
    } catch (error) {
      // The server closed under it: that is no fault of the site's or the crew's.
      if (this.cut)
        return this.end(taken, {
          status: 'failed',
          route: error instanceof CrewUnansweredError ? error.route : null,
          http_status: null,
          took_ms: null,
          refusal: null,
          reason: 'cut_off',
        });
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

  /**
   * Does it, and where it has something to say in a minute the model was asked in
   * already, waits and begins again (T-2484): what it reads after the wait is
   * what it speaks about, and nothing was written before. A stop or the end of
   * this process ends the wait.
   */
  private async inTurn(taken: TakenAct, doer: Doer): Promise<ActEnd> {
    const until = Date.now() + this.waits;
    const late: ActEnd = { status: 'skipped', reason: 'too_soon' };
    for (;;) {
      try {
        return await this.caller.as(taken, (ask) => this.do(taken, doer, ask));
      } catch (error) {
        if (!(error instanceof NotYetError)) throw error;
      }
      do {
        if (this.left || Date.now() >= until) return late;
        await wait(this.looksUp);
        if (!(await this.journal.acts(taken.name))) throw new CrewStoppedError(taken.name);
      } while (!(await this.writer.itsTurn()));
      if (this.left) return late;
    }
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
      know: (usernames) => this.journal.know(usernames, taken.user_id),
      listed: () => this.journal.listed(),
      strangersIn: (groupId) => this.journal.strangersIn(groupId, taken.user_id),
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
