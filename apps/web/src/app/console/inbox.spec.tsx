import type { ConsoleDecision, ConsoleFinding, ConsoleSnapshot } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CONSOLE_T } from '@/lib/console-lang';

vi.mock('./console-link', () => ({
  ConsoleLink: ({ children, ...rest }: { children: React.ReactNode; href: string }) => (
    <a {...rest}>{children}</a>
  ),
}));

const { Inbox, inboxRows } = await import('./inbox');

const NOW = new Date('2026-12-23T12:00:00Z');
const decision = (id: string, over: Partial<ConsoleDecision> = {}): ConsoleDecision => ({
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
const finding = (over: Partial<ConsoleFinding>): ConsoleFinding =>
  ({
    id: 'qa-1',
    agent: 'qa-engineer',
    severity: 'critical',
    status: 'open',
    title: 'T',
    detail: 'D',
    ...over,
  }) as ConsoleFinding;
const snapshot = (over: Partial<ConsoleSnapshot> = {}): ConsoleSnapshot =>
  ({
    decisions: [],
    findings: [],
    agents: [],
    reports: [],
    brief: null,
    ...over,
  }) as unknown as ConsoleSnapshot;
type Sources = Parameters<typeof inboxRows>[0];
const NONE = {
  snapshot: snapshot(),
  commands: [],
  counts: { open: 0 },
  social: { posts: 0, deadline: null },
  desk: 'mostafa',
} as unknown as Sources;

describe('«منتظر شما» (T-2209)', () => {
  it('has a row for each kind that waits, the one with a deadline first', () => {
    const rows = inboxRows(
      {
        ...NONE,
        snapshot: snapshot({
          decisions: [
            decision('new', { raised: '2026-12-20' }),
            decision('old', { raised: '2026-12-01' }),
            decision('data', { subject: 'match' }),
            decision('done', { status: 'decided' }),
          ],
        }),
        social: { posts: 2, deadline: '2026-12-23T16:30:00Z' },
      },
      CONSOLE_T.fa,
    );
    expect(rows.map((r) => [r.key, r.count])).toEqual([
      ['social', 2],
      ['mostafa', 2],
      ['mohammad', 1],
    ]);
    expect(rows[0]?.deadline).toBe('2026-12-23T16:30:00Z');
    expect(rows[1]?.first).toBe('پرسش old');
  });

  it("puts the reader's own desk before the other's (T-2230)", () => {
    const decisions = [decision('a'), decision('b', { subject: 'team' })];
    const rows = inboxRows(
      { ...NONE, snapshot: snapshot({ decisions }), desk: 'mohammad' },
      CONSOLE_T.fa,
    );
    expect(rows.map((r) => [r.key, r.label, r.href])).toEqual([
      ['mohammad', 'منتظر تصمیم محمد', '/desk/mohammad'],
      ['mostafa', 'منتظر تصمیم مصطفی', '/desk/mostafa'],
    ]);
  });

  it('leaves out what a person has answered already', () => {
    const commands = [{ kind: 'decision.answer', target: 'a', status: 'queued' }];
    const rows = inboxRows(
      {
        ...NONE,
        snapshot: snapshot({
          decisions: [decision('a')],
          findings: [finding({ status: 'planned' }), finding({ id: 'qa-2', severity: 'minor' })],
        }),
        commands: commands as unknown as Sources['commands'],
      },
      CONSOLE_T.fa,
    );
    expect(rows).toEqual([]);
    expect(renderToStaticMarkup(<Inbox rows={rows} now={NOW} />)).toContain('چیزی منتظر شما نیست.');
  });

  it('says a count it could not read is not known, never none (rule 3)', () => {
    const rows = inboxRows({ ...NONE, social: null, counts: null }, CONSOLE_T.fa);
    expect(rows.map((r) => [r.key, r.count])).toEqual([
      ['social', null],
      ['requests', null],
    ]);
    expect(renderToStaticMarkup(<Inbox rows={rows} now={NOW} />)).toContain('یعنی نمی‌دانیم');
  });

  it('never shows the title of a withheld security finding', () => {
    const secret = finding({
      id: 'sec-2026-12-23-01',
      agent: 'security',
      detail: null,
      title: 'Open port',
    });
    const rows = inboxRows({ ...NONE, snapshot: snapshot({ findings: [secret] }) }, CONSOLE_T.fa);
    expect(rows).toMatchObject([{ key: 'mostafa', count: 1, critical: 1 }]);
    const html = renderToStaticMarkup(<Inbox rows={rows} now={NOW} />);
    expect(html).not.toContain('Open port');
    expect(html).toContain('۱ یافته‌ی بحرانی');
  });
});
