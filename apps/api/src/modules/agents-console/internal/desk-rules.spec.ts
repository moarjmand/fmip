import type { ConsoleDecision, ConsoleFinding, ConsoleSnapshot } from '@fmip/contracts';
import {
  CONSOLE_DESKS,
  CONSOLE_DESK_NOTE_MAX,
  CONSOLE_DESK_OF_TOPIC,
  CONSOLE_DESK_TOPICS,
  topicOfDecision,
  topicOfFinding,
} from '@fmip/contracts/console';
import { describe, expect, it } from 'vitest';
import {
  type DeskMoveRow,
  checkDeskMove,
  movesOf,
  needsDecision,
  placeOfDecision,
  placeOfFinding,
  withDesks,
} from './desk-rules';

const decision = (over: Partial<ConsoleDecision> = {}): ConsoleDecision => ({
  id: 'd-1',
  title: 'A question',
  status: 'open',
  summary: '',
  options: [],
  answer: null,
  decided_by: null,
  decided_at: null,
  ...over,
});
const finding = (over: Partial<ConsoleFinding> = {}): ConsoleFinding => ({
  id: 'qa-1',
  agent: 'qa-engineer',
  severity: 'major',
  status: 'open',
  title: 'A finding',
  opened_at: '2026-12-24',
  detail: '',
  related: null,
  ...over,
});
const move = (over: Partial<DeskMoveRow> = {}): DeskMoveRow => ({
  kind: 'decision',
  target: 'd-1',
  from: 'mostafa',
  to: 'mohammad',
  by: 'mostafa',
  at: '2026-12-24T10:00:00.000Z',
  note: null,
  ...over,
});
const none = movesOf([]);

describe('whose desk a topic is (T-2229, D-542)', () => {
  it("follows the maintainer's answers of 2026-12-24, topic by topic", () => {
    const of = (desk: string) =>
      CONSOLE_DESK_TOPICS.filter((topic) => CONSOLE_DESK_OF_TOPIC[topic] === desk).sort();
    expect(of('mostafa')).toEqual(['feature', 'search', 'server', 'web']);
    expect(of('mohammad')).toEqual(
      ['costs', 'legal', 'licences', 'marketing', 'matches']
        .concat(['members', 'model', 'names', 'news', 'social'])
        .sort(),
    );
    expect(CONSOLE_DESKS).toEqual(['mostafa', 'mohammad']);
  });

  it("reads a question's own topic first, then what it is about, then who asks", () => {
    expect(topicOfDecision({ topic: 'legal', subject: 'match', from: 'security' })).toBe('legal');
    expect(topicOfDecision({ subject: 'player', from: 'engineering-session' })).toBe('matches');
    expect(topicOfDecision({ subject: 'other', from: 'business-adviser' })).toBe('legal');
    expect(topicOfDecision({ from: 'engineering-session' })).toBe('web');
    expect(topicOfDecision({ from: null })).toBe('web');
  });

  it('passes over a topic it does not know, a prototype name included', () => {
    expect(topicOfDecision({ topic: 'gossip', from: 'seo-search' })).toBe('search');
    expect(topicOfFinding({ topic: 'constructor', agent: 'data-auditor' })).toBe('matches');
    expect(topicOfFinding({ agent: 'toString' })).toBe('web');
  });
});

describe('the desk an item is on', () => {
  it("is its topic's until a person moves it, and then the newest move's", () => {
    expect(placeOfDecision(decision(), none)).toEqual({
      topic: 'web',
      desk: 'mostafa',
      moved: null,
    });
    const moves = movesOf([move({ note: 'yours' })]);
    expect(placeOfDecision(decision(), moves)).toMatchObject({
      topic: 'web',
      desk: 'mohammad',
      moved: { from: 'mostafa', to: 'mohammad', by: 'mostafa', note: 'yours' },
    });
    // A finding with the same id is another item.
    expect(placeOfFinding(finding({ id: 'd-1' }), moves).desk).toBe('mostafa');
  });

  it("is never another than the owner's for a security finding", () => {
    const moves = movesOf([move({ kind: 'finding', target: 'sec-2026-12-24-01' })]);
    expect(
      placeOfFinding(finding({ id: 'sec-2026-12-24-01', agent: 'code-reviewer' }), moves),
    ).toEqual({ topic: 'server', desk: 'mostafa', moved: null });
    expect(placeOfFinding(finding({ agent: 'security', topic: 'legal' }), none).desk).toBe(
      'mostafa',
    );
  });

  it('is written over whatever the computer sent in its place', () => {
    const snapshot = {
      decisions: [decision({ desk: 'mohammad', moved: move(), topic: 'web' })],
      findings: [finding({ desk: 'mohammad' })],
    } as unknown as ConsoleSnapshot;
    const read = withDesks(snapshot, none);
    expect(read.decisions[0]).toMatchObject({ desk: 'mostafa', moved: null });
    expect(read.findings[0]).toMatchObject({ desk: 'mostafa', topic: 'web', moved: null });
  });
});

describe('what a move may say', () => {
  const snapshot = {
    decisions: [decision(), decision({ id: 'd-2', status: 'decided' })],
    findings: [
      finding(),
      finding({ id: 'qa-2', status: 'planned' }),
      finding({ id: 'sec-2026-12-24-01', agent: 'security' }),
    ],
  };
  const reason = (body: unknown) => {
    const checked = checkDeskMove(body, snapshot);
    return checked.ok ? null : checked.reason;
  };

  it('takes an open question or an undecided finding, with a note made one line', () => {
    const checked = checkDeskMove(
      { kind: 'decision', target: 'd-1', to: 'mohammad', note: ' yours,\nI think\u202E ' },
      snapshot,
    );
    expect(checked).toMatchObject({
      ok: true,
      move: { kind: 'decision', target: 'd-1', to: 'mohammad', note: 'yours, I think' },
    });
    expect(reason({ kind: 'finding', target: 'qa-1', to: 'mohammad' })).toBeNull();
  });

  it('refuses anything else, with why', () => {
    expect(reason(null)).toBe('Say what to move.');
    expect(reason({ kind: 'agent', target: 'd-1', to: 'mohammad' })).toBe(
      'Only a decision or a finding is moved.',
    );
    expect(reason({ kind: 'decision', target: 'd-1', to: 'toString' })).toBe('No such desk.');
    expect(reason({ kind: 'decision', target: 'd-2', to: 'mohammad' })).toBe(
      'No such open decision.',
    );
    expect(reason({ kind: 'decision', target: 7, to: 'mohammad' })).toBe('No such open decision.');
    expect(reason({ kind: 'finding', target: 'nothing', to: 'mohammad' })).toBe('No such finding.');
    expect(reason({ kind: 'finding', target: 'qa-2', to: 'mohammad' })).toBe(
      'This finding no longer waits for a decision.',
    );
    expect(reason({ kind: 'finding', target: 'sec-2026-12-24-01', to: 'mohammad' })).toBe(
      'A security finding stays with the owner.',
    );
    expect(reason({ kind: 'decision', target: 'd-1', to: 'mohammad', note: 4 })).toBe(
      'A note is text.',
    );
    const long = 'x'.repeat(CONSOLE_DESK_NOTE_MAX + 1);
    expect(reason({ kind: 'decision', target: 'd-1', to: 'mohammad', note: long })).toBe(
      `A note is at most ${CONSOLE_DESK_NOTE_MAX} characters.`,
    );
    expect(checkDeskMove({ kind: 'decision', target: 'd-1', to: 'mohammad' }, null).ok).toBe(false);
  });

  it('counts a finding of a status it does not know as still waiting', () => {
    expect(needsDecision({ status: 'open' })).toBe(true);
    expect(needsDecision({ status: 'something-new' as ConsoleFinding['status'] })).toBe(true);
    for (const status of ['planned', 'rejected', 'snoozed', 'fixed', 'wontfix', 'duplicate'])
      expect(needsDecision({ status: status as ConsoleFinding['status'] })).toBe(false);
  });
});
