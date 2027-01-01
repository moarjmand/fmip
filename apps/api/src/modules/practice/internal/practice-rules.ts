import { createHash } from 'node:crypto';
import type { PracticeDials, PracticeFreezeRequest } from '@fmip/contracts';
import {
  PRACTICE_DIAL_FULL,
  PRACTICE_DIAL_MAX,
  PRACTICE_DIAL_STEP,
  PRACTICE_NAME_MAX,
  PRACTICE_NOTE_MAX,
  PRACTICE_STRENGTH,
  PRACTICE_STRENGTH_MIN,
} from '@fmip/contracts/console';
import {
  type Checked,
  fieldsOf,
  hides,
  holdsMail,
  reasonOf,
  shown,
} from '../../console-acting/console-reasons';

/**
 * What a person may ask of the practice table (T-2502, D-662): every kind of
 * data of the edition with a dial, and leagues and half-years of that edition.
 * The question is put in one order, so that the same one is known again.
 */

export interface AskedOf {
  families: readonly string[];
  competitions: readonly string[];
  periods: readonly string[];
}

/** As it is stored: keys and ids sorted, and null for all of them. */
export interface StoredQuestion {
  dials: PracticeDials;
  competitions: string[] | null;
  periods: string[] | null;
}

export interface RunInput {
  question: StoredQuestion;
  note: string | null;
}

const bad = (field: string, why: string): { ok: false; fields: Record<string, string> } => ({
  ok: false,
  fields: { [field]: why },
});

/** Some of the edition's own, each once; null when it is all of them. */
function chosenOf(given: unknown, known: readonly string[]): string[] | null | undefined {
  if (given === undefined || given === null) return null;
  if (!Array.isArray(given) || given.length === 0 || given.length > known.length) return undefined;
  const chosen = new Set<string>();
  for (const one of given) {
    if (typeof one !== 'string' || !known.includes(one)) return undefined;
    chosen.add(one);
  }
  return chosen.size === known.length ? null : [...chosen].sort();
}

export function checkRun(body: unknown, edition: AskedOf): Checked<RunInput> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return bad('dials', 'A run needs a dial for each kind of data.');
  const given = fieldsOf(body, ['dials', 'competitions', 'periods', 'note']);
  if (!given.ok) return given;
  const { dials, competitions, periods, note } = given.value;

  if (typeof dials !== 'object' || dials === null || Array.isArray(dials))
    return bad('dials', 'A run needs a dial for each kind of data.');
  const set = dials as Record<string, unknown>;
  if (
    Object.keys(set).length !== edition.families.length ||
    !edition.families.every((key) => Object.hasOwn(set, key))
  )
    return bad('dials', 'A run needs a dial for each kind of data, and no other.');
  const clean: PracticeDials = {};
  for (const key of [...edition.families].sort()) {
    const dial = set[key];
    if (
      typeof dial !== 'number' ||
      !Number.isInteger(dial) ||
      dial < 0 ||
      dial > PRACTICE_DIAL_MAX ||
      dial % PRACTICE_DIAL_STEP !== 0
    )
      return bad(
        'dials',
        `A dial is 0 to ${PRACTICE_DIAL_MAX}, in steps of ${PRACTICE_DIAL_STEP}.`,
      );
    if (key === PRACTICE_STRENGTH && dial < PRACTICE_STRENGTH_MIN)
      return bad(
        'dials',
        `Team strength is ${PRACTICE_STRENGTH_MIN} to ${PRACTICE_DIAL_MAX}: the others are learned as what they add to it.`,
      );
    clean[key] = dial;
  }

  const leagues = chosenOf(competitions, edition.competitions);
  if (leagues === undefined) return bad('competitions', 'Choose leagues of this table.');
  const halves = chosenOf(periods, edition.periods);
  if (halves === undefined) return bad('periods', 'Choose half-years of this table.');

  let said: string | null = null;
  if (note !== undefined && note !== null) {
    if (typeof note !== 'string') return bad('note', 'A note is a line of text.');
    said = note.trim().normalize('NFC');
    if (said === '') said = null;
    else if (said.length > PRACTICE_NOTE_MAX || shown(said) === 0)
      return bad('note', `A note is one line of up to ${PRACTICE_NOTE_MAX} characters.`);
    else if (hides(note, false))
      return bad('note', 'A note is one line, with no hidden or direction character.');
    // It is kept for good, in the run and in the audit.
    else if (holdsMail(said)) return bad('note', 'A note holds no e-mail address.');
  }
  return {
    ok: true,
    value: { question: { dials: clean, competitions: leagues, periods: halves }, note: said },
  };
}

/**
 * The two settings that are always on the page, and so are never a run. What
 * the page shows is of every match: on some of them the same dials are a
 * question like another.
 */
export function alwaysThere(question: StoredQuestion): 'machine' | 'strength' | null {
  if (question.competitions !== null || question.periods !== null) return null;
  const entries = Object.entries(question.dials);
  if (entries.every(([, dial]) => dial === PRACTICE_DIAL_FULL)) return 'machine';
  if (entries.every(([key, dial]) => dial === (key === PRACTICE_STRENGTH ? PRACTICE_DIAL_FULL : 0)))
    return 'strength';
  return null;
}

/** One question is one hash, whatever order it was asked in. */
export const questionHash = (question: StoredQuestion): string =>
  createHash('sha256').update(JSON.stringify(question)).digest('hex');

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * A run to freeze, what it will be called and why. All of it is kept for good,
 * beside the verdict, so a name is held to what a note is.
 */
export function checkFreeze(body: unknown): Checked<PracticeFreezeRequest> {
  const given = fieldsOf(body, ['run_id', 'name', 'reason']);
  if (!given.ok) return given;
  const { run_id, name, reason } = given.value;
  if (typeof run_id !== 'string' || !UUID.test(run_id))
    return bad('run_id', 'Say which run is to be frozen.');
  const called = typeof name === 'string' ? name.trim().normalize('NFC') : '';
  if (shown(called) === 0 || called.length > PRACTICE_NAME_MAX)
    return bad('name', `A name is one line of 1 to ${PRACTICE_NAME_MAX} characters.`);
  if (hides(name as string, false))
    return bad('name', 'A name is one line, with no hidden or direction character.');
  if (holdsMail(called)) return bad('name', 'A name holds no e-mail address.');
  const why = reasonOf(reason);
  return why.ok ? { ok: true, value: { run_id, name: called, reason: why.value } } : why;
}

/** A run's number to ask before, from a query. */
export function checkBefore(given: unknown): Checked<number | null> {
  if (given === undefined) return { ok: true, value: null };
  if (typeof given === 'string' && /^[1-9]\d{0,8}$/.test(given))
    return { ok: true, value: Number(given) };
  return bad('before', 'Ask before a run by its number.');
}
