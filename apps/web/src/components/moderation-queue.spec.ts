import { readFileSync } from 'node:fs';
import { MODERATION_OUTCOMES } from '@fmip/contracts';
import { type ComponentProps, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/moderation-actions', () => ({
  decideModerationAction: async () => null,
  suggestModerationAction: async () => null,
}));

const { ModerationQueue } = await import('./moderation-queue');

/**
 * The moderation queue on the web (T-610).
 *
 * The acceptance criterion is **a moderator decides without `curl`**, and the
 * page tells "nothing waiting", "cannot be shown" and "needs the role" apart.
 * These read the source for that shape, and for what the page must not
 * contain: a decision about who may moderate, or a form pre-filled by a model.
 */
const HERE = __dirname;
const QUEUE = readFileSync(join(HERE, 'moderation-queue.tsx'), 'utf8');
const ACTIONS = readFileSync(join(HERE, '..', 'lib', 'moderation-actions.ts'), 'utf8');
const PAGE = readFileSync(
  join(HERE, '..', 'app', '[locale]', 'admin', 'moderation', 'page.tsx'),
  'utf8',
);
const ADMIN = readFileSync(join(HERE, '..', 'app', '[locale]', 'admin', 'page.tsx'), 'utf8');

describe('the moderation queue page', () => {
  it('states three different absences in three different sentences', () => {
    expect(QUEUE).toContain('data-testid="moderation-queue-unreachable"');
    expect(QUEUE).toContain('data-testid="moderation-queue-empty"');
    expect(PAGE).toContain('data-testid="moderation-queue-forbidden"');
    expect(PAGE).toContain('result.status !== 403');
  });

  it('decides once per member, answering every report shown', () => {
    expect(QUEUE).toContain(
      'subject.reports.map((report) => (\n        <input key={report.id} type="hidden" name="report_id"',
    );
    expect(ACTIONS).toContain("formData.getAll('report_id')");
    expect(ACTIONS).toContain("'/admin/moderation/decisions'");
  });

  it('offers every outcome and scope the contract has, with words for each', () => {
    expect(QUEUE).toContain(': MODERATION_OUTCOMES.map');
    expect(QUEUE).toContain('SANCTION_SCOPES.map');
    // Keyed by the contract's unions, so a value added without words does not compile.
    expect(QUEUE).toContain('Record<ModerationOutcome, string>');
    expect(QUEUE).toContain('Record<(typeof SANCTION_SCOPES)[number], string>');
  });

  it('says how many reports the robots filed, and marks each (T-2448)', () => {
    const html = renderToStaticMarkup(
      createElement(ModerationQueue, {
        locale: 'en',
        subjects: [
          {
            subject_type: 'member',
            subject_id: 's1',
            username: 'ada',
            display_name: 'Ada',
            reports: ['bo', 'agent-crew-rabona'].map((reporter) => ({
              id: reporter,
              reporter,
              subject_type: 'member',
              subject_id: 's1',
              reason: 'spam',
              detail: null,
              created_at: '2026-12-29T00:00:00.000Z',
              decision_id: null,
              suggestion: null,
            })),
            waiting_since: '2026-12-29T00:00:00.000Z',
            active_sanctions: 0,
          },
        ],
        assistant: { state: 'absent' },
        openTotal: 1,
        byRobots: 1,
        reachable: true,
      } as ComponentProps<typeof ModerationQueue>),
    );
    expect(html).toContain('1 open report by members, 1 by the site’s robots');
    expect(html.match(/one of the site’s robots/g)).toHaveLength(1);
  });

  it('names a robot as one, and offers it no warning and no restriction (D-650)', () => {
    const drawn = (username: string) =>
      renderToStaticMarkup(
        createElement(ModerationQueue, {
          locale: 'en',
          subjects: [
            {
              subject_type: 'member',
              subject_id: 's1',
              username,
              display_name: 'Form',
              reports: [],
              waiting_since: '2026-12-29T00:00:00.000Z',
              active_sanctions: 0,
            },
          ],
          assistant: { state: 'absent' },
          openTotal: 1,
          byRobots: 0,
          reachable: true,
        } as ComponentProps<typeof ModerationQueue>),
      );
    const outcomes = (html: string) =>
      [...html.matchAll(/<input [^>]*name="outcome"[^>]*>/g)].map(
        ([input]) => /value="(\w+)"/.exec(input)![1],
      );
    const robot = drawn('agent-form');
    expect(robot).toContain('Robot of the site, not a member');
    expect(outcomes(robot)).toEqual(['no_action', 'content_removed']);
    expect(robot).not.toContain('the member reads this');
    const member = drawn('agentform');
    expect(member).not.toContain('Robot of the site');
    expect(outcomes(member)).toEqual([...MODERATION_OUTCOMES]);
    expect(member).toContain('the member reads this');
  });

  it('asks for a reason, says the member reads it, and warns against naming the reporter (T-1973)', () => {
    expect(QUEUE).toContain("'Why (the member reads this)'");
    expect(QUEUE).toContain('Do not name or hint at who reported them.');
    const history = readFileSync(join(HERE, 'member-moderation-history.tsx'), 'utf8');
    expect(history).toContain('label="Why it is being lifted (the member reads this)"');
    expect(history).toContain('Do not name or hint at who reported them.');
  });

  it('shows members’ appeals beside the reports and on the member’s history (T-1973)', () => {
    expect(PAGE).toContain('data-testid="moderation-appeals-section"');
    expect(PAGE).toContain('appeals={result.data.appeals}');
    const historyPage = readFileSync(
      join(HERE, '..', 'app', '[locale]', 'admin', 'moderation', '[username]', 'page.tsx'),
      'utf8',
    );
    expect(historyPage).toContain('appeals={result.data.appeals}');
    // Named by the rule: a deleted member is never a handle (member-names.spec.ts).
    const list = readFileSync(join(HERE, 'member-appeals.tsx'), 'utf8');
    expect(list).toContain('<MemberHandle username={appeal.username} />');
    expect(list).not.toContain('@{');
    // The decision's reason and the appeal keep their own direction (T-1975: MemberWords).
    expect(list.match(/<MemberWords\s+text=\{appeal\.(?:decision_reason|body)\}/g)).toHaveLength(2);
  });

  it('asks for a reason, and leaves the rules to the API', () => {
    expect(QUEUE).toContain('name="reason"');
    expect(ACTIONS).toContain("request.reason === ''");
    for (const source of [QUEUE, ACTIONS, PAGE]) {
      expect(source).not.toMatch(/hasRole|roles\.includes|'moderator'/);
    }
  });

  it("labels the assistant's suggestion as a model's and never pre-fills the decision", () => {
    expect(QUEUE).toContain('(a model, not a finding)');
    expect(QUEUE).toContain("useState<ModerationOutcome>('no_action')");
    expect(QUEUE).not.toMatch(/suggestion\.category\)/);
    expect(ACTIONS).toContain("case 'absent':");
    expect(ACTIONS).toContain("case 'failed':");
  });

  it('is linked from the administration area', () => {
    expect(ADMIN).toContain('/admin/moderation`');
  });
});

const HISTORY = readFileSync(join(HERE, 'member-moderation-history.tsx'), 'utf8');
const HISTORY_PAGE = readFileSync(
  join(HERE, '..', 'app', '[locale]', 'admin', 'moderation', '[username]', 'page.tsx'),
  'utf8',
);

describe("one member's moderation history (T-611)", () => {
  it('shows reports, decisions and restrictions on one page', () => {
    for (const part of ['reports', 'decisions', 'sanctions']) {
      expect(HISTORY).toContain(`data-testid="moderation-history-${part}"`);
    }
    expect(QUEUE).toContain('data-testid="moderation-history-link"');
  });

  it('lifts only a restriction in force, and only with a reason', () => {
    expect(HISTORY).toContain('{sanction.active && (');
    expect(HISTORY).toContain('name="reason"');
    expect(ACTIONS).toContain('/lift`');
    expect(ACTIONS).toContain('Say why it is being lifted');
  });

  it('never shows a refusal or a missing member as a clean record', () => {
    for (const state of ['forbidden', 'missing', 'unreachable']) {
      expect(HISTORY_PAGE).toContain(`data-testid="moderation-history-${state}"`);
    }
    expect(HISTORY_PAGE).not.toMatch(/hasRole|'moderator'/);
  });
});
