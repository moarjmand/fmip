import type { ConsoleCommand, ConsoleDecision, ConsoleFinding } from '@fmip/contracts';
import { CONSOLE_DESK_TOPICS } from '@fmip/contracts/console';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  TOPIC_WORDS,
  deskHistory,
  deskHref,
  deskOfPerson,
  deskQueryOf,
  deskView,
  deskWaiting,
  historyDesk,
  menuBadge,
  moveToSay,
  topicCounts,
  topicsOf,
} from './desks';
import { CONSOLE_T } from '@/lib/console-lang';

vi.mock('./console-link', () => ({
  ConsoleLink: ({ children, ...rest }: { children: ReactNode; href: string }) => (
    <a {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/console-actions', () => ({
  triageFinding: async () => ({ error: null, done: null }),
  moveDeskItem: async () => ({ error: null, done: null }),
}));
const { DeskFinding } = await import('./desk-parts');
const { DeskMoves } = await import('./desk-move');

const question = (id: string, over: Partial<ConsoleDecision> = {}): ConsoleDecision => ({
  id,
  title: `پرسش ${id}`,
  status: 'open',
  summary: '',
  options: [],
  answer: null,
  decided_by: null,
  decided_at: null,
  ...over,
});
const finding = (id: string, over: Partial<ConsoleFinding> = {}): ConsoleFinding => ({
  id,
  agent: 'qa-engineer',
  severity: 'major',
  status: 'open',
  title: `یافته ${id}`,
  opened_at: '2026-12-20',
  detail: 'شاهد\n\nProposal: این را درست کن',
  related: null,
  ...over,
});
const answered = (target: string, status: ConsoleCommand['status']) =>
  ({
    kind: 'decision.answer',
    target,
    status,
    payload: { answer: 'a' },
  }) as unknown as ConsoleCommand;

/** Every item is on exactly one desk, whatever the API says of it. */
const SNAPSHOT = {
  decisions: [
    question('late', { raised: '2026-12-20', topic: 'web', desk: 'mostafa' }),
    question('early', { raised: '2026-12-01', topic: 'web', desk: 'mostafa' }),
    question('sent', { topic: 'web', desk: 'mohammad' }),
    // An API from before the desks: the contract's rule stands in.
    question('match', { subject: 'match' }),
    question('answered', { topic: 'legal', desk: 'mohammad' }),
    question('done', { status: 'decided', decided_by: 'هم‌تیمی' }),
    question('D-350', { status: 'decided', decided_by: 'maintainer' }),
  ],
  findings: [
    finding('qa-major'),
    finding('qa-critical', { severity: 'critical' }),
    finding('qa-new', { opened_at: '2026-12-23' }),
    finding('qa-minor', { severity: 'minor' }),
    finding('qa-planned', { status: 'planned' }),
    finding('aud-info', { agent: 'data-auditor', severity: 'info' }),
    finding('qa-waits', {
      pending: {
        command_id: 'c',
        kind: 'finding.accept',
        requested_by: 'x',
        requested_at: '2026-12-24T00:00:00Z',
        until: null,
        taken: false,
      },
    }),
  ],
};
const COMMANDS = [answered('answered', 'queued'), answered('early', 'failed')];
const ids = (list: readonly { id: string }[]) => list.map((i) => i.id);

describe('what a desk holds (T-2230, D-542)', () => {
  it('puts the longest waiting question first and the most severe, newest finding first', () => {
    const mine = deskView(SNAPSHOT, COMMANDS, 'mostafa');
    expect(ids(mine.questions)).toEqual(['early', 'late']);
    expect(ids(mine.important)).toEqual(['qa-critical', 'qa-new', 'qa-major']);
    expect(ids(mine.minor)).toEqual(['qa-minor']);
    expect(ids(mine.answered.findings)).toEqual(['qa-waits']);
    expect(deskWaiting(mine)).toBe(5);

    const other = deskView(SNAPSHOT, COMMANDS, 'mohammad');
    expect(ids(other.questions).sort()).toEqual(['match', 'sent']);
    expect(ids(other.answered.questions)).toEqual(['answered']);
    expect(ids(other.minor)).toEqual(['aud-info']);
  });

  it('is narrowed by a topic and by words', () => {
    const topic = deskView(SNAPSHOT, COMMANDS, 'mohammad', { topic: 'matches', q: '' });
    expect(ids([...topic.questions, ...topic.minor])).toEqual(['match', 'aud-info']);
    const words = deskView(SNAPSHOT, COMMANDS, 'mostafa', { topic: 'all', q: 'QA-NEW' });
    expect(ids([...words.questions, ...words.important, ...words.minor])).toEqual(['qa-new']);
  });

  it('counts its topics, the fullest first, without what is answered', () => {
    expect(topicCounts(deskView(SNAPSHOT, COMMANDS, 'mohammad'))).toEqual([
      { topic: 'web', count: 1 },
      { topic: 'matches', count: 1 },
    ]);
    // They add up to the desk's own number: the minor findings are in neither.
    const mine = deskView(SNAPSHOT, COMMANDS, 'mostafa');
    expect(topicCounts(mine).reduce((sum, { count }) => sum + count, 0)).toBe(deskWaiting(mine));
    const minorOnly = deskView(
      { decisions: [], findings: [finding('m', { severity: 'minor' })] },
      [],
      'mostafa',
    );
    expect(topicCounts(minorOnly)).toEqual([{ topic: 'web', count: 0 }]);
  });

  it('keeps a decided question with who decided it, else with its topic', () => {
    expect(historyDesk(question('x', { decided_by: 'هم‌تیمی', topic: 'web' }))).toBe('mohammad');
    expect(historyDesk(question('x', { decided_by: 'maintainer', subject: 'team' }))).toBe(
      'mostafa',
    );
    expect(historyDesk(question('x', { decided_by: 'the decision desk', subject: 'team' }))).toBe(
      'mohammad',
    );
    const all = { topic: 'all' as const, q: '' };
    expect(ids(deskHistory(SNAPSHOT.decisions, 'mohammad', all))).toEqual(['done']);
    expect(ids(deskHistory(SNAPSHOT.decisions, 'mostafa', all))).toEqual(['D-350']);
  });

  it('names every topic, each on one desk', () => {
    expect([...topicsOf('mostafa'), ...topicsOf('mohammad')].sort()).toEqual(
      [...CONSOLE_DESK_TOPICS].sort(),
    );
    for (const topic of CONSOLE_DESK_TOPICS) {
      expect(TOPIC_WORDS[topic].fa).toMatch(/[؀-ۿ]/);
      expect(TOPIC_WORDS[topic].en).toMatch(/^[A-Z][^؀-ۿ]+$/);
    }
  });

  it("opens an account's own desk, the owner's for any other", () => {
    expect(deskOfPerson({ username: 'mohammad' })).toBe('mohammad');
    expect(deskOfPerson({ username: 'mostafa' })).toBe('mostafa');
    expect(deskOfPerson(null)).toBe('mostafa');
  });

  it('says a menu count it could not read is not known, never none (rule 3)', () => {
    expect(menuBadge(3, 'مورد', CONSOLE_T.fa)).toEqual({ badge: '۳', badgeLabel: 'مورد' });
    expect(menuBadge(0, 'مورد', CONSOLE_T.fa).badge).toBeNull();
    for (const unread of [null, undefined])
      expect(menuBadge(unread, 'مورد', CONSOLE_T.fa)).toEqual({
        badge: '؟',
        badgeLabel: 'تعداد مورد خوانده نشد',
      });
  });

  it('says a move until the item is back where its topic puts it', () => {
    const move = {
      from: 'mostafa' as const,
      to: 'mohammad' as const,
      by: 'mostafa',
      at: '',
      note: null,
    };
    expect(moveToSay(move, 'web')).toBe(move);
    expect(moveToSay(move, 'news')).toBeNull();
    const noted = { ...move, note: 'x' };
    expect(moveToSay(noted, 'news')).toBe(noted);
    expect(moveToSay(null, 'web')).toBeNull();
  });
});

describe('the address of a view', () => {
  it('says only what differs from the default, and is read back the same', () => {
    expect(deskHref('mostafa')).toBe('/desk/mostafa');
    const query = deskQueryOf({ topic: 'web', q: ' پوشش ', show: 'decided', page: '2' });
    const href = deskHref('mohammad', query);
    expect(href.startsWith('/desk/mohammad?')).toBe(true);
    const back = Object.fromEntries(new URLSearchParams(href.split('?')[1]));
    expect(deskQueryOf(back)).toEqual(query);
    // The first page of the folded list is written out: it keeps the list open.
    expect(deskHref('mostafa', { minor: '1', important: '1' })).toBe('/desk/mostafa?minor=1');
  });

  it('passes over a topic it does not know', () => {
    expect(deskQueryOf({ topic: 'constructor', show: 'x', q: ['a', 'b'] })).toMatchObject({
      topic: 'all',
      show: 'open',
      q: '',
    });
  });
});

describe('a finding on a desk', () => {
  const draw = (over: Partial<ConsoleFinding> = {}) =>
    renderToStaticMarkup(
      <DeskMoves floating>
        <DeskFinding
          finding={finding('qa-1', over)}
          context={{ heartbeat: null, me: null, now: new Date('2026-12-24T08:00:00Z') }}
        />
      </DeskMoves>,
    );

  it('shows what is proposed, its triage, its own page and the way to the other desk', () => {
    const html = draw();
    expect(html).toContain('این را درست کن');
    expect(html).toContain('data-triage="qa-1"');
    expect(html).toContain('href="/findings/qa-1"');
    expect(html).toContain('data-move="qa-1"');
    expect(html).toContain('انتقال به محمد');
    expect(draw({ desk: 'mohammad' })).toContain('انتقال به مصطفی');
  });

  it('offers no move of a security finding, nor of one already decided', () => {
    const secret = draw({
      id: 'sec-2026-12-24-01',
      agent: 'security',
      detail: null,
      title: 'Port',
    });
    expect(secret).not.toContain('data-move');
    expect(secret).not.toContain('Port');
    expect(secret).toContain('sec-2026-12-24-01');
    const waits = draw({ pending: SNAPSHOT.findings.at(-1)!.pending });
    expect(waits).not.toContain('data-move');
    expect(waits).toContain('منتظر رایانه');
  });
});
