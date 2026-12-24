import type {
  ConsoleDecision,
  ConsoleDesk,
  ConsoleDeskItemKind,
  ConsoleDeskMove,
  ConsoleDeskMoveRequest,
  ConsoleDeskTopic,
  ConsoleFinding,
  ConsoleSnapshot,
} from '@fmip/contracts';
import {
  CONSOLE_DESK_ITEM_KINDS,
  CONSOLE_DESK_NOTE_MAX,
  CONSOLE_DESK_OF_TOPIC,
  isDesk,
  topicOfDecision,
  topicOfFinding,
} from '@fmip/contracts/console';
import { isSecurityFinding, triageReason } from './console-rules';

/**
 * The two decision desks (T-2229, D-542), pure: whose desk an item is on, by
 * its topic or its newest move, and what a move may say.
 */

/** The `rate_limit` row of a console person's moves between the desks. */
export const DESK_MOVE_CEILING = 'console_desk_move';

export interface DeskMoveRow extends ConsoleDeskMove {
  kind: ConsoleDeskItemKind;
  target: string;
}

/** The newest move of each item, by its kind and id. */
export type DeskMoves = ReadonlyMap<string, ConsoleDeskMove>;
export const moveKey = (kind: ConsoleDeskItemKind, target: string): string => `${kind}:${target}`;
export const movesOf = (rows: readonly DeskMoveRow[]): DeskMoves =>
  new Map(rows.map(({ kind, target, ...move }) => [moveKey(kind, target), move]));

export interface DeskPlace {
  topic: ConsoleDeskTopic;
  desk: ConsoleDesk;
  moved: ConsoleDeskMove | null;
}

export function placeOfDecision(
  decision: Pick<ConsoleDecision, 'id' | 'topic' | 'subject' | 'from'>,
  moves: DeskMoves,
): DeskPlace {
  const topic = topicOfDecision(decision);
  const moved = moves.get(moveKey('decision', decision.id)) ?? null;
  return { topic, desk: moved?.to ?? CONSOLE_DESK_OF_TOPIC[topic], moved };
}

/**
 * A finding's place. A security finding stays on the desk of the server's
 * topic whatever else is said of it: the owner alone may triage one (D-456),
 * so on the other desk nobody could answer it.
 */
export function placeOfFinding(
  finding: Pick<ConsoleFinding, 'id' | 'agent' | 'topic'>,
  moves: DeskMoves,
): DeskPlace {
  if (isSecurityFinding(finding))
    return { topic: 'server', desk: CONSOLE_DESK_OF_TOPIC.server, moved: null };
  const topic = topicOfFinding(finding);
  const moved = moves.get(moveKey('finding', finding.id)) ?? null;
  return { topic, desk: moved?.to ?? CONSOLE_DESK_OF_TOPIC[topic], moved };
}

/** The snapshot as a console person reads it: every question and finding with its desk. */
export function withDesks(snapshot: ConsoleSnapshot, moves: DeskMoves): ConsoleSnapshot {
  return {
    ...snapshot,
    decisions: snapshot.decisions.map((d) => ({ ...d, ...placeOfDecision(d, moves) })),
    findings: snapshot.findings.map((f) => ({ ...f, ...placeOfFinding(f, moves) })),
  };
}

/** The statuses in which somebody has already decided on a finding, or it is closed. */
const DECIDED: readonly string[] = [
  'planned',
  'rejected',
  'snoozed',
  'fixed',
  'wontfix',
  'duplicate',
];
/** Whether a finding still waits for a person: the web's `triageGroup` «نیاز به تصمیم». */
export const needsDecision = (finding: Pick<ConsoleFinding, 'status'>): boolean =>
  !DECIDED.includes(finding.status);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A move as a person asked it, or the reason it cannot be asked: an item the
 * newest snapshot holds that still waits for a decision, and is not already
 * on that desk by its topic. The store checks the desk again, with the moves
 * under a lock. The note is one line, as a triage's reason is.
 */
export function checkDeskMove(
  body: unknown,
  snapshot: Pick<ConsoleSnapshot, 'decisions' | 'findings'> | null,
):
  | {
      ok: true;
      move: Required<ConsoleDeskMoveRequest>;
      place: (moves: DeskMoves) => DeskPlace;
    }
  | { ok: false; reason: string } {
  if (!isObject(body)) return { ok: false, reason: 'Say what to move.' };
  const { kind, target, to, note } = body;
  if (!(CONSOLE_DESK_ITEM_KINDS as readonly unknown[]).includes(kind))
    return { ok: false, reason: 'Only a decision or a finding is moved.' };
  if (!isDesk(to)) return { ok: false, reason: 'No such desk.' };
  if (note !== undefined && typeof note !== 'string')
    return { ok: false, reason: 'A note is text.' };
  const words = triageReason(note ?? '');
  if ([...words].length > CONSOLE_DESK_NOTE_MAX)
    return { ok: false, reason: `A note is at most ${CONSOLE_DESK_NOTE_MAX} characters.` };
  if (kind === 'decision') {
    const decision = snapshot?.decisions.find((d) => d.id === target && d.status === 'open');
    if (decision === undefined) return { ok: false, reason: 'No such open decision.' };
    return {
      ok: true,
      move: { kind, target: decision.id, to, note: words },
      place: (moves) => placeOfDecision(decision, moves),
    };
  }
  const finding = snapshot?.findings.find((f) => f.id === target);
  if (finding === undefined) return { ok: false, reason: 'No such finding.' };
  if (isSecurityFinding(finding))
    return { ok: false, reason: 'A security finding stays with the owner.' };
  if (!needsDecision(finding))
    return { ok: false, reason: 'This finding no longer waits for a decision.' };
  return {
    ok: true,
    move: { kind: 'finding', target: finding.id, to, note: words },
    place: (moves) => placeOfFinding(finding, moves),
  };
}
