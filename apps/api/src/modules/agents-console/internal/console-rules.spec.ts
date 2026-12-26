import {
  CONSOLE_MESSAGE_MAX,
  CONSOLE_REPLY_MAX,
  CONSOLE_SNAPSHOT_SCHEMA,
  type ConsoleCommand,
  type ConsoleSnapshot,
} from '@fmip/contracts';
import { CONSOLE_WITHHELD_FINDING_TITLE } from '@fmip/contracts/console';
import { describe, expect, it } from 'vitest';
import { accountOutcomeText, linkOutcomeText, parseConsoleArgs } from '../../../cli/agents-console';
import {
  checkBoardChanges,
  checkCard,
  checkCommand,
  checkMessage,
  checkSnapshot,
  cleanText,
  COMMAND_OUTCOME_MAX,
  COMMAND_VALUES_MAX,
  consoleCookie,
  isConsoleUsername,
  isSecurityFinding,
  outcomeText,
  REASON_MAX,
  replyText,
  TEXT_MAX,
  triageReason,
  type TriageFinding,
  withPendingTriage,
} from './console-rules';

const NOW = new Date('2026-11-01T12:00:00Z');

function snapshot(overrides: Partial<ConsoleSnapshot> = {}): ConsoleSnapshot {
  return {
    schema: CONSOLE_SNAPSHOT_SCHEMA,
    generated_at: '2026-11-01T08:30:00Z',
    agents: [
      {
        name: 'data-auditor',
        description: 'Audits the data',
        model: 'sonnet',
        tools: ['Read', 'Bash'],
        access: [{ area: 'the repository', level: 'read', tools: ['Read'] }],
        skills: ['data-audit'],
        schedule: 'daily',
        paused: false,
        workflow: { inputs: ['the server'], steps: ['check'], outputs: ['findings'] },
        memory: {
          sources: [],
          entries: [
            { path: 'MEMORY.md', updated_at: NOW.toISOString(), text: 'x'.repeat(TEXT_MAX + 50) },
          ],
        },
        runs: [],
      },
    ],
    findings: [
      {
        id: 'sec-1',
        agent: 'security',
        severity: 'major',
        status: 'open',
        title: 'A header',
        opened_at: NOW.toISOString(),
        detail: 'how to exploit it',
        related: null,
      },
      {
        id: 'sec-0',
        agent: 'security',
        severity: 'minor',
        status: 'fixed',
        title: 'Old',
        opened_at: NOW.toISOString(),
        detail: 'fixed detail',
        related: 'sec-1',
        // The computer says its detail may be shown (resolved by the security agent, or public).
        releasable: true,
      },
      {
        id: 'dat-1',
        agent: 'data-auditor',
        severity: 'minor',
        status: 'open',
        title: 'A score',
        opened_at: NOW.toISOString(),
        detail: 'the detail',
        related: null,
      },
    ],
    reports: [
      {
        agent: 'security',
        date: '2026-11-01',
        title: 'Security',
        path: 'r.md',
        text: 'secret detail',
      },
      { agent: 'data-auditor', date: '2026-11-01', title: 'Data', path: 'd.md', text: 'fine' },
    ],
    brief: null,
    decisions: [],
    ...overrides,
  };
}

describe('the console session cookie', () => {
  it('is host-only, strict, http-only, and secure in production', () => {
    const cookie = consoleCookie('abc', 3600, true);
    expect(cookie).toBe(
      'fmip_console=abc; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600; Secure',
    );
    expect(cookie).not.toContain('Domain');
    expect(consoleCookie('', 0, false)).toBe(
      'fmip_console=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0',
    );
  });
});

describe('names', () => {
  it('accepts a lower-case name of 3 to 32 characters only', () => {
    expect(isConsoleUsername('mostafa')).toBe(true);
    expect(isConsoleUsername('team.mate_2')).toBe(true);
    expect(isConsoleUsername('Mo')).toBe(false);
    expect(isConsoleUsername('Mostafa')).toBe(false);
    expect(isConsoleUsername('a'.repeat(33))).toBe(false);
    expect(isConsoleUsername(7)).toBe(false);
  });
});

describe('the snapshot', () => {
  it('keeps an open security finding to its id and severity, and a security report empty', () => {
    const checked = checkSnapshot(snapshot());
    if (!checked.ok) throw new Error(checked.reason);
    const byId = new Map(checked.snapshot.findings.map((f) => [f.id, f]));
    // T-1948: the title an old publisher still sends is replaced by the fixed phrase.
    expect(byId.get('sec-1')).toMatchObject({
      title: CONSOLE_WITHHELD_FINDING_TITLE,
      severity: 'major',
      detail: null,
    });
    expect(JSON.stringify(checked.snapshot.findings)).not.toContain('A header');
    expect(byId.get('sec-0')).toMatchObject({ detail: 'fixed detail', related: 'sec-1' });
    expect(byId.get('dat-1')?.detail).toBe('the detail');
    expect(checked.snapshot.reports.find((r) => r.agent === 'security')?.text).toBe('');
    expect(checked.snapshot.reports.find((r) => r.agent === 'data-auditor')?.text).toBe('fine');
  });

  it('cuts a long memory file', () => {
    const checked = checkSnapshot(snapshot());
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.snapshot.agents[0]!.memory.entries[0]!.text).toHaveLength(TEXT_MAX + 1);
  });

  it('refuses another schema, a missing list, or an agent without tools', () => {
    expect(checkSnapshot({ ...snapshot(), schema: 99 }).ok).toBe(false);
    expect(checkSnapshot({ ...snapshot(), generated_at: 'soon' }).ok).toBe(false);
    expect(checkSnapshot({ ...snapshot(), findings: undefined }).ok).toBe(false);
    expect(checkSnapshot({ ...snapshot(), agents: [{ name: 'x' }] }).ok).toBe(false);
    expect(checkSnapshot([]).ok).toBe(false);
  });
});

describe('commands', () => {
  const agents = ['data-auditor'];
  const decisions = ['d-2026-11-01-01'];

  it('takes a known agent or open decision, with a reason', () => {
    expect(
      checkCommand(
        { kind: 'agent.pause', target: 'data-auditor', reason: 'noisy' },
        agents,
        decisions,
      ),
    ).toMatchObject({ ok: true });
    expect(
      checkCommand(
        {
          kind: 'decision.answer',
          target: 'd-2026-11-01-01',
          payload: { answer: 'a' },
          reason: 'chosen',
        },
        agents,
        decisions,
      ),
    ).toMatchObject({ ok: true, command: { payload: { answer: 'a' } } });
  });

  it('holds what a command carries to a few short values (T-1880)', () => {
    const pause = { kind: 'agent.pause', target: 'data-auditor', reason: 'noisy' };
    const carrying = (payload: Record<string, string>) =>
      checkCommand({ ...pause, payload }, agents, decisions);
    expect(carrying({ note: 'x'.repeat(REASON_MAX) }).ok).toBe(true);
    expect(carrying({ note: 'x'.repeat(REASON_MAX + 1) })).toEqual({
      ok: false,
      reason: 'A command carries up to 8 values of 500 characters.',
    });
    const many = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, 'v']));
    expect(carrying(many(COMMAND_VALUES_MAX)).ok).toBe(true);
    expect(carrying(many(COMMAND_VALUES_MAX + 1)).ok).toBe(false);
    expect(carrying({ ['k'.repeat(41)]: 'v' }).ok).toBe(false);
  });

  it('refuses an unknown kind, agent, model, schedule, decision, or no reason', () => {
    expect(
      checkCommand({ kind: 'agent.delete', target: 'data-auditor', reason: 'r' }, agents, decisions)
        .ok,
    ).toBe(false);
    expect(
      checkCommand({ kind: 'agent.run', target: 'nobody', reason: 'r' }, agents, decisions).ok,
    ).toBe(false);
    expect(
      checkCommand(
        { kind: 'agent.model', target: 'data-auditor', payload: { model: 'gpt' }, reason: 'r' },
        agents,
        decisions,
      ).ok,
    ).toBe(false);
    expect(
      checkCommand(
        {
          kind: 'agent.schedule',
          target: 'data-auditor',
          payload: { schedule: 'hourly' },
          reason: 'r',
        },
        agents,
        decisions,
      ).ok,
    ).toBe(false);
    expect(
      checkCommand(
        { kind: 'decision.answer', target: 'd-x', payload: { answer: 'a' }, reason: 'r' },
        agents,
        decisions,
      ).ok,
    ).toBe(false);
    expect(
      checkCommand({ kind: 'agent.run', target: 'data-auditor', reason: ' ' }, agents, decisions)
        .ok,
    ).toBe(false);
  });
});

describe('board cards', () => {
  it('needs a title and a column to create, and checks each field', () => {
    expect(checkCard({ title: 'Do it', column: 'next' }, true)).toMatchObject({ ok: true });
    expect(checkCard({ title: 'Do it' }, true).ok).toBe(false);
    expect(checkCard({ column: 'nowhere' }, false).ok).toBe(false);
    expect(checkCard({ due_on: '1 Nov' }, false).ok).toBe(false);
    expect(checkCard({ position: -1 }, false).ok).toBe(false);
    expect(checkCard({ assignee: null, due_on: null }, false)).toMatchObject({
      ok: true,
      card: { assignee: null, due_on: null },
    });
  });
});

describe('a correction of several cards (T-2277)', () => {
  const one = { card: 'claude-board:t-074', set: { column: 'done' }, reason: 'it is off' };

  it('takes a list, each with its card, its change and its reason', () => {
    expect(checkBoardChanges([one])).toEqual({
      ok: true,
      changes: [{ ref: 'claude-board:t-074', card: { column: 'done' }, reason: 'it is off' }],
    });
  });

  it('refuses the whole list for one wrong line, so nothing is half done', () => {
    for (const wrong of [
      { ...one, card: '' },
      { ...one, reason: ' a ' },
      { ...one, set: { column: 'nowhere' } },
      { ...one, set: {} },
      { ...one, set: { due_on: '2026-02-31' } },
      'text',
    ]) {
      expect(checkBoardChanges([one, wrong]).ok).toBe(false);
    }
    expect(checkBoardChanges([]).ok).toBe(false);
    expect(checkBoardChanges({}).ok).toBe(false);
  });
});

describe('the command line', () => {
  it('reads each command and refuses a wrong one', () => {
    expect(parseConsoleArgs(['invite', '--name', 'Mostafa'])).toEqual({
      kind: 'invite',
      name: 'Mostafa',
    });
    expect(parseConsoleArgs(['load-snapshot'])).toEqual({ kind: 'load-snapshot' });
    expect(parseConsoleArgs(['take-commands'])).toEqual({ kind: 'take-commands', triage: false });
    // T-1907: a finding's triage is handed over only to a publisher that asks for it.
    expect(parseConsoleArgs(['take-commands', '--with', 'triage'])).toEqual({
      kind: 'take-commands',
      triage: true,
    });
    expect(parseConsoleArgs(['take-commands', '--with', 'everything'])).toEqual({
      kind: 'take-commands',
      triage: false,
    });
    expect(
      parseConsoleArgs([
        'finish-command',
        '--id',
        '00000000-0000-4000-8000-000000000001',
        '--status',
        'done',
      ]),
    ).toMatchObject({ kind: 'finish-command', status: 'done' });
    expect(parseConsoleArgs(['import-board', '--as', 'Mostafa'])).toEqual({
      kind: 'import-board',
      as: 'mostafa',
    });
    expect(parseConsoleArgs(['import-board']).kind).toBe('error');
    expect(parseConsoleArgs(['update-board', '--as', 'mostafa']).kind).toBe('update-board');
    expect(parseConsoleArgs(['update-board']).kind).toBe('error');
    // T-1836: the console's owner, only from the server's command line, always with a reason.
    expect(
      parseConsoleArgs(['set-owner', '--username', 'Mostafa', '--reason', 'the maintainer']),
    ).toEqual({ kind: 'set-owner', username: 'mostafa', reason: 'the maintainer' });
    expect(parseConsoleArgs(['set-owner', '--username', 'mostafa']).kind).toBe('error');
    expect(parseConsoleArgs(['set-owner', '--reason', 'why']).kind).toBe('error');
    // T-1880: closing an account, always with who runs it and why.
    const whole = ['--name', 'Mate', '--by', ' Mostafa ', '--reason', ' cookie copied '];
    for (const kind of ['disable-user', 'enable-user', 'end-sessions'] as const) {
      expect(parseConsoleArgs([kind, ...whole])).toEqual({
        kind,
        username: 'mate',
        by: 'Mostafa',
        reason: 'cookie copied',
      });
      expect(parseConsoleArgs([kind, '--name', 'mate', '--by', 'Mostafa']).kind).toBe('error');
      expect(parseConsoleArgs([kind, '--name', 'mate', '--reason', 'why']).kind).toBe('error');
      expect(parseConsoleArgs([kind, '--by', 'Mostafa', '--reason', 'why']).kind).toBe('error');
      expect(
        parseConsoleArgs([kind, '--name', 'not a name', '--by', 'Mostafa', '--reason', 'why']).kind,
      ).toBe('error');
    }
    expect(
      parseConsoleArgs(['disable-user', '--username', 'mate', '--by', 'M', '--reason', 'why']),
    ).toMatchObject({ kind: 'disable-user', username: 'mate' });
    // T-2289: the site account that acts on members, one to one, with who and why.
    expect(parseConsoleArgs(['link-member', ...whole, '--member', '@Sara'])).toEqual({
      kind: 'link-member',
      username: 'mate',
      member: 'sara',
      by: 'Mostafa',
      reason: 'cookie copied',
    });
    expect(parseConsoleArgs(['link-member', ...whole]).kind).toBe('error');
    expect(parseConsoleArgs(['unlink-member', ...whole])).toMatchObject({ member: null });
    expect(parseConsoleArgs(['invite']).kind).toBe('error');
    expect(
      parseConsoleArgs(['finish-command', '--id', 'x', '--status', 'done', '--outcome', 'y']).kind,
    ).toBe('error');
    expect(parseConsoleArgs(['drop']).kind).toBe('error');
  });

  it("reads a command's outcome from standard input, never from the arguments (T-1878)", () => {
    const id = '00000000-0000-4000-8000-000000000001';
    expect(parseConsoleArgs(['finish-command', '--id', id, '--status', 'failed'])).toEqual({
      kind: 'finish-command',
      id,
      status: 'failed',
    });
    // T-2116: the form before T-1878 is refused, with what to do instead, in any position.
    for (const argv of [
      ['finish-command', '--id', id, '--status', 'done', '--outcome', 'paused'],
      ['finish-command', '--outcome', 'paused', '--id', id, '--status', 'done'],
      ['finish-command', '--id', id, '--status', 'done', '--outcome', ' '],
    ])
      expect(parseConsoleArgs(argv)).toEqual({
        kind: 'error',
        message: '--outcome is no longer read (T-1878): give the outcome on standard input.',
      });
    expect(parseConsoleArgs(['finish-command', '--id', `${id};x`, '--status', 'done']).kind).toBe(
      'error',
    );
    // What a shell would have acted on is text here, kept as written.
    const hostile = 'The `security` agent timed out; $(touch x)\n"quoted" and \'single\' $HOME';
    expect(outcomeText(`  ${hostile}\r\n`)).toBe(hostile);
    expect(outcomeText(' \n ')).toBe('');
    const cut = outcomeText('y'.repeat(COMMAND_OUTCOME_MAX + 50));
    expect([...cut]).toHaveLength(COMMAND_OUTCOME_MAX);
    expect(cut.endsWith('…')).toBe(true);
  });

  it('reads the chat commands, the reply never from the arguments (T-1722)', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    expect(parseConsoleArgs(['take-messages'])).toEqual({ kind: 'take-messages' });
    expect(parseConsoleArgs(['post-reply', '--message', id, '--status', 'answered'])).toEqual({
      kind: 'post-reply',
      id,
      status: 'answered',
    });
    expect(parseConsoleArgs(['post-reply', '--message', id, '--status', 'failed'])).toMatchObject({
      status: 'failed',
    });
    expect(parseConsoleArgs(['post-reply', '--message', 'x', '--status', 'answered']).kind).toBe(
      'error',
    );
    expect(parseConsoleArgs(['post-reply', '--message', id, '--status', 'done']).kind).toBe(
      'error',
    );
    expect(parseConsoleArgs(['post-reply', '--message', id]).kind).toBe('error');
  });
});

describe('chat messages (T-1722)', () => {
  const agents = ['data-auditor', 'security'];

  it('takes a known agent and one to 4,000 characters, trimmed, line ends made \\n', () => {
    expect(checkMessage('data-auditor', { body: '  Why?\r\nTell me.  ' }, agents)).toEqual({
      ok: true,
      body: 'Why?\nTell me.',
    });
    expect(checkMessage('security', { body: 'x'.repeat(CONSOLE_MESSAGE_MAX) }, agents).ok).toBe(
      true,
    );
    // Characters, not UTF-16 units: a Persian or emoji message is counted as Postgres counts it.
    expect(checkMessage('security', { body: '😀'.repeat(CONSOLE_MESSAGE_MAX) }, agents).ok).toBe(
      true,
    );
  });

  it('refuses an unknown or malformed agent, no text, blank text, or too much', () => {
    expect(checkMessage('nobody', { body: 'hi' }, agents)).toEqual({
      ok: false,
      reason: 'No such agent.',
    });
    expect(checkMessage('../security', { body: 'hi' }, [...agents, '../security']).ok).toBe(false);
    expect(checkMessage('security', {}, agents).ok).toBe(false);
    expect(checkMessage('security', 'hi', agents).ok).toBe(false);
    expect(checkMessage('security', { body: 42 }, agents).ok).toBe(false);
    expect(checkMessage('security', { body: ' \n\t ' }, agents).ok).toBe(false);
    expect(checkMessage('security', { body: '\u0000\u0007' }, agents).ok).toBe(false);
    const long = checkMessage('security', { body: 'x'.repeat(CONSOLE_MESSAGE_MAX + 1) }, agents);
    expect(long).toEqual({ ok: false, reason: 'A message is at most 4000 characters.' });
  });

  it('removes the control characters Postgres cannot hold or that hide text, keeping tabs', () => {
    expect(cleanText('a\u0000b\tc\u001bd\u007fe\rf')).toBe('ab\tcde\nf');
  });

  it('cuts a reply to the longest the console keeps', () => {
    expect(replyText('  fine \r\n')).toBe('fine');
    const cut = replyText('y'.repeat(CONSOLE_REPLY_MAX + 50));
    expect([...cut]).toHaveLength(CONSOLE_REPLY_MAX);
    expect(cut.endsWith('…')).toBe(true);
    expect(replyText('z'.repeat(CONSOLE_REPLY_MAX))).toHaveLength(CONSOLE_REPLY_MAX);
  });
});

describe('what the account commands tell the operator (T-1880)', () => {
  const closed = {
    kind: 'ok' as const,
    sessions: 2,
    commands: 1,
    messages: 3,
    runMarks: 4,
    member: null,
  };

  it('counts what disable-user ended and called off', () => {
    expect(accountOutcomeText('disable-user', 'mate', { ...closed, owner: false })).toEqual({
      code: 0,
      out:
        'mate is disabled: it cannot sign in, 2 session(s) ended, 1 queued command(s), ' +
        '3 unanswered message(s) and 4 run mark(s) on teammate requests called off.\n',
    });
  });

  it('says that the site account behind it stays, and how to take it away (T-2289)', () => {
    const linked = { ...closed, owner: false, member: 'site_mate' };
    const { out } = accountOutcomeText('disable-user', 'mate', linked);
    expect(out).toContain('site_mate, the site account behind it, stays behind it');
    expect(out).toContain('unlink-member --name mate --by <operator> --reason "why"');
  });

  it('warns, without refusing, when the account closed is the owner', () => {
    const { code, out } = accountOutcomeText('disable-user', 'mostafa', { ...closed, owner: true });
    expect(code).toBe(0);
    const [done, warning, ...rest] = out.trimEnd().split('\n');
    expect(done).toMatch(/^mostafa is disabled: /);
    expect(warning).toMatch(/^Warning: mostafa is the console's owner/);
    expect(warning).toContain('no usable owner');
    expect(warning).toContain('enable-user --name mostafa --by <operator> --reason "why"');
    expect(warning).toContain('set-owner --username <name> --reason "why"');
    expect(rest).toEqual([]);
    // Opening it again, or ending its sessions, leaves the owner as it was: nothing to warn of.
    for (const command of ['enable-user', 'end-sessions'] as const) {
      expect(accountOutcomeText(command, 'mostafa', { ...closed, owner: true }).out).not.toContain(
        'Warning',
      );
    }
  });

  it('says so when nothing changed, and when there is no such account', () => {
    expect(accountOutcomeText('disable-user', 'mate', { kind: 'already' })).toEqual({
      code: 0,
      out: 'mate is disabled already. Nothing was changed.\n',
    });
    expect(accountOutcomeText('end-sessions', 'mate', { kind: 'missing' })).toEqual({
      code: 1,
      out: 'No console account mate.\n',
    });
  });
});

describe('the outcome of linking a site account (T-2289)', () => {
  it('says who acts as whom, and refuses with a reason', () => {
    expect(linkOutcomeText('mate', 'sara', { kind: 'ok', previous: null })).toEqual({
      code: 0,
      out: "mate acts on the site's members as sara.\n",
    });
    expect(linkOutcomeText('mate', null, { kind: 'ok', previous: 'sara' }).out).toContain(
      'for reading (was sara)',
    );
    for (const kind of ['missing', 'not_admin', 'taken'] as const)
      expect(linkOutcomeText('mate', 'sara', { kind }).code, kind).toBe(1);
  });
});

describe("a finding's triage (T-1907, D-456 point 2)", () => {
  const findings = ['ops-2026-11-01-01', 'sec-2026-11-01-01'];
  const listed: TriageFinding[] = [
    { id: findings[0]!, agent: 'ops-release', severity: 'minor', status: 'open' },
    { id: findings[1]!, agent: 'security', severity: 'major', status: 'snoozed' },
  ];
  const check = (body: Record<string, unknown>, now = NOW, among = listed) =>
    checkCommand(body, ['data-auditor'], [], among, now);

  it('takes an accept, a reject with its reason and a snooze to a later day', () => {
    expect(check({ kind: 'finding.accept', target: findings[0], reason: 'worth doing' })).toEqual({
      ok: true,
      command: {
        kind: 'finding.accept',
        target: findings[0],
        payload: {},
        reason: 'worth doing',
      },
    });
    // The reason travels in the payload: the queue keeps no other copy for the computer.
    expect(
      check({ kind: 'finding.reject', target: findings[0], reason: ' not\r\nours ' }),
    ).toMatchObject({
      ok: true,
      command: { payload: { reason: 'not ours' }, reason: 'not ours' },
    });
    // One line, and nothing that reorders or hides text: it is quoted on the finding's line.
    expect(triageReason('a\n\nb\u202Ec\u202C \u2066d\u2069\u200B\te')).toBe('a bc d e');
    expect(triageReason('a\u061Cb\u{E0001}\u{E0041}\u{E007F}\u{E0080}\u{E00FF}c')).toBe('abc');
    expect(triageReason('a\u00ADb\uFE0Fc\u{E0100}d')).toBe('abcd');
    // Persian's half-space is spelling between two of its letters, and nowhere else.
    expect(triageReason('می\u200Cشود')).toBe('می\u200Cشود');
    expect(triageReason('\u200Cمی\u200C \u200Cشود\u200C\u200Cا a\u200Cb')).toBe('می شودا ab');
    expect(check({ kind: 'finding.accept', target: findings[0], reason: '\u202E\u200B' })).toEqual({
      ok: false,
      reason: 'Give a reason, up to 500 characters.',
    });
    const snoozed = check({
      kind: 'finding.snooze',
      target: findings[1],
      payload: { until: '2026-11-02', reason: 'smuggled', note: 'x' },
      reason: 'after the release',
    });
    // Only what the kind takes travels to the computer.
    expect(snoozed).toMatchObject({ ok: true, command: { payload: { until: '2026-11-02' } } });
    expect(snoozed.ok && Object.keys(snoozed.command.payload)).toEqual(['until']);
  });

  it('refuses a reject without a reason of three characters', () => {
    for (const reason of ['ok', ' a ', 'نه']) {
      expect(check({ kind: 'finding.reject', target: findings[0], reason })).toEqual({
        ok: false,
        reason: 'Say why it is rejected, in 3 characters or more.',
      });
    }
    expect(check({ kind: 'finding.reject', target: findings[0], reason: '' }).ok).toBe(false);
    expect(check({ kind: 'finding.reject', target: findings[0] }).ok).toBe(false);
    expect(check({ kind: 'finding.reject', target: findings[0], reason: 'خیر' }).ok).toBe(true);
    // The value keeps D-455's cap of 500 characters.
    expect(
      check({ kind: 'finding.reject', target: findings[0], reason: 'x'.repeat(REASON_MAX + 1) }).ok,
    ).toBe(false);
  });

  it('refuses a snooze to today, into the past, or to a day that does not exist', () => {
    const snooze = (until: unknown, now = NOW) =>
      check(
        { kind: 'finding.snooze', target: findings[0], payload: { until }, reason: 'later' },
        now,
      );
    for (const until of ['2026-11-01', '2026-10-31', '2026-02-30', '2026-13-01', 'tomorrow', '']) {
      expect(snooze(until)).toEqual({
        ok: false,
        reason: 'Snooze until a day after today, YYYY-MM-DD.',
      });
    }
    expect(check({ kind: 'finding.snooze', target: findings[0], reason: 'later' }).ok).toBe(false);
    expect(snooze('2026-11-02').ok).toBe(true);
    // The day is the server's UTC day: a minute before midnight, tomorrow is still tomorrow.
    expect(snooze('2026-11-02', new Date('2026-11-01T23:59:00Z')).ok).toBe(true);
    expect(snooze('2026-11-02', new Date('2026-11-02T00:00:00Z')).ok).toBe(false);
  });

  it('refuses a snooze past 90 days, and past 14 for a critical or major finding', () => {
    const snooze = (severity: TriageFinding['severity'], until: string) =>
      check({ kind: 'finding.snooze', target: 'f', payload: { until }, reason: 'later' }, NOW, [
        { id: 'f', agent: 'ops-release', severity, status: 'open' },
      ]);
    // NOW is 2026-11-01: 90 days is 2027-01-30, 14 days is 2026-11-15.
    for (const severity of ['minor', 'info'] as const) {
      expect(snooze(severity, '2027-01-30').ok).toBe(true);
      expect(snooze(severity, '2027-01-31')).toEqual({
        ok: false,
        reason: 'A finding is snoozed for 90 days at most: until 2027-01-30 or sooner.',
      });
    }
    for (const severity of ['critical', 'major'] as const) {
      expect(snooze(severity, '2026-11-15').ok).toBe(true);
      expect(snooze(severity, '2026-11-16')).toEqual({
        ok: false,
        reason: `A ${severity} finding is snoozed for 14 days at most: until 2026-11-15 or sooner.`,
      });
    }
    expect(snooze('minor', '9999-12-31').ok).toBe(false);
  });

  it('refuses the triage of a closed finding', () => {
    for (const status of ['fixed', 'wontfix', 'duplicate', 'rejected'] as const) {
      for (const kind of ['finding.accept', 'finding.reject', 'finding.snooze']) {
        expect(
          check({ kind, target: 'f', payload: { until: '2026-11-05' }, reason: 'why not' }, NOW, [
            { id: 'f', agent: 'ops-release', severity: 'minor', status },
          ]),
        ).toEqual({ ok: false, reason: `This finding is closed (${status}).` });
      }
    }
    // What still wants someone can be triaged, and triaged again.
    for (const status of ['open', 'planned', 'snoozed'] as const) {
      expect(
        check({ kind: 'finding.reject', target: 'f', reason: 'why not' }, NOW, [
          { id: 'f', agent: 'ops-release', severity: 'minor', status },
        ]).ok,
      ).toBe(true);
    }
  });

  it('refuses a finding the loaded snapshot does not hold', () => {
    for (const kind of ['finding.accept', 'finding.reject', 'finding.snooze']) {
      expect(
        check({
          kind,
          target: 'ops-2026-11-01-99',
          payload: { until: '2026-12-01' },
          reason: 'why',
        }),
      ).toEqual({ ok: false, reason: 'No such finding.' });
    }
    // An agent's name is not a finding, and with no snapshot there is none.
    expect(check({ kind: 'finding.accept', target: 'data-auditor', reason: 'why' }).ok).toBe(false);
    expect(
      checkCommand({ kind: 'finding.accept', target: findings[0], reason: 'why' }, [], []).ok,
    ).toBe(false);
  });

  const queued = (over: Partial<ConsoleCommand>): ConsoleCommand => ({
    id: 'c-1',
    kind: 'finding.snooze',
    target: 'sec-1',
    payload: { until: '2026-12-01' },
    status: 'queued',
    requested_by: 'Mostafa',
    requested_at: '2026-11-01T10:00:00.000Z',
    finished_at: null,
    outcome: null,
    ...over,
  });

  it('shows each finding with the command not yet applied, and no other', () => {
    const shown = withPendingTriage(snapshot(), [
      queued({}),
      // A newer one wins; a finished one, another kind and another finding are passed over.
      queued({
        id: 'c-2',
        kind: 'finding.accept',
        payload: {},
        status: 'taken',
        requested_at: '2026-11-01T11:00:00.000Z',
      }),
      queued({ id: 'c-3', status: 'done', requested_at: '2026-11-01T12:00:00.000Z' }),
      queued({ id: 'c-4', kind: 'agent.run', requested_at: '2026-11-01T12:00:00.000Z' }),
      queued({ id: 'c-5', target: 'gone' }),
    ]);
    expect(shown.findings.map((f) => [f.id, f.pending?.command_id ?? null])).toEqual([
      ['sec-1', 'c-2'],
      ['sec-0', null],
      ['dat-1', null],
    ]);
    expect(shown.findings[0]?.pending).toEqual({
      command_id: 'c-2',
      kind: 'finding.accept',
      requested_by: 'Mostafa',
      requested_at: '2026-11-01T11:00:00.000Z',
      until: null,
      // T-1908: the computer has it, so it can no longer be withdrawn.
      taken: true,
    });
    expect(withPendingTriage(snapshot(), [queued({})]).findings[0]?.pending?.until).toBe(
      '2026-12-01',
    );
  });

  it('takes a security id for one however it is typed, as the publisher does (T-1948)', () => {
    const base = snapshot();
    const one = { ...base.findings[0]!, agent: 'code-reviewer', title: 'Quokka', detail: 'how' };
    const ids = [
      'sec-۲۰۲۶-۱۱-۰۱-۰۷',
      'SEC\u20132026\u201111\u221201\u201408',
      'se\u200Bc-2026-11-01-09',
    ];
    const checked = checkSnapshot({
      ...base,
      findings: [...ids.map((id) => ({ ...one, id })), { ...one, id: 'rev-2026-11-01-01' }],
    });
    if (!checked.ok) throw new Error(checked.reason);
    expect(checked.snapshot.findings.map((f) => [f.title, f.detail])).toEqual([
      [CONSOLE_WITHHELD_FINDING_TITLE, null],
      [CONSOLE_WITHHELD_FINDING_TITLE, null],
      [CONSOLE_WITHHELD_FINDING_TITLE, null],
      ['Quokka', 'how'],
    ]);
    for (const id of ids) expect(isSecurityFinding({ id, agent: 'code-reviewer' })).toBe(true);
  });

  it("keeps a security finding's title, detail and related ids back in every status, and drops a `pending` the computer sent", () => {
    const statuses = ['open', 'planned', 'rejected', 'snoozed', 'fixed', 'wontfix', 'duplicate'];
    for (const status of statuses as ConsoleSnapshot['findings'][number]['status'][]) {
      const base = snapshot();
      const one = {
        ...base.findings[0]!,
        status,
        title: 'Quokka login bypass',
        detail: 'how to use it',
        related: 'sec-0, dat-1',
        pending: { command_id: 'x' },
        topic: 'members' as const,
      };
      const checked = checkSnapshot({
        ...base,
        findings: [
          one,
          // Named like a security finding though another agent wrote it: withheld too.
          { ...one, id: 'sec-2026-11-01-07', agent: 'code-reviewer' },
          // Only the computer's own word releases one.
          { ...one, id: 'sec-2026-11-01-08', releasable: true },
          { ...one, id: 'sec-2026-11-01-09', releasable: 'yes' },
          { ...one, id: 'ops-1', agent: 'ops-release' },
        ],
      });
      if (!checked.ok) throw new Error(checked.reason);
      expect(checked.snapshot.findings.map((f) => [f.id, f.detail, f.related])).toEqual([
        ['sec-1', null, null],
        ['sec-2026-11-01-07', null, null],
        ['sec-2026-11-01-08', 'how to use it', 'sec-0, dat-1'],
        ['sec-2026-11-01-09', null, null],
        ['ops-1', 'how to use it', 'sec-0, dat-1'],
      ]);
      // T-1948: an old publisher's title goes too, to the fixed phrase; a released one stays.
      expect(checked.snapshot.findings.map((f) => f.title)).toEqual([
        CONSOLE_WITHHELD_FINDING_TITLE,
        CONSOLE_WITHHELD_FINDING_TITLE,
        'Quokka login bypass',
        CONSOLE_WITHHELD_FINDING_TITLE,
        'Quokka login bypass',
      ]);
      const withheld = checked.snapshot.findings.filter((f) => f.detail === null);
      expect(JSON.stringify(withheld).toLowerCase()).not.toMatch(/quokka|login|bypass/);
      expect(checked.snapshot.findings.some((f) => 'pending' in f)).toBe(false);
      // T-2229: nor which area a withheld one is about.
      expect(checked.snapshot.findings.map((f) => f.topic ?? null)).toEqual([
        null,
        null,
        'members',
        null,
        'members',
      ]);
    }
  });
});

describe('edit-event arguments (T-2226)', () => {
  const id = '8ec1e357-e896-4f6a-b663-395e21bd687c';

  it('needs the event and the account it is filed under', () => {
    expect(parseConsoleArgs(['edit-event', '--id', id, '--as', 'Mostafa'])).toEqual({
      kind: 'edit-event',
      id,
      as: 'mostafa',
    });
    expect(parseConsoleArgs(['edit-event', '--id', 'x', '--as', 'mostafa']).kind).toBe('error');
    expect(parseConsoleArgs(['edit-event', '--id', id]).kind).toBe('error');
  });
});
