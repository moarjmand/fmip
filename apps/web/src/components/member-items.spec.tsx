import type { MemberItem, MemberModerationHistory, QueuedReport } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/moderation-actions', () => ({
  removeItemAction: async () => null,
  liftSanctionAction: async () => null,
}));

const { MemberItems } = await import('./member-items');
const { MemberModerationHistoryView } = await import('./member-moderation-history');

/**
 * A member's shown items in the moderators' history, each with its own
 * removal form (T-2078): the kind and id travel as hidden fields, the reason
 * is the moderator's, and a direct message a reporter cited is named by id.
 */
const POST: MemberItem = {
  kind: 'panel_post',
  id: '00000000-0000-4000-8000-00000000b1b1',
  body: 'Words to take down.',
  created_at: '2026-12-10T18:00:00.000Z',
  place: { kind: 'match', fixture_id: '00000000-0000-4000-8000-00000000f1f1' },
};
const MESSAGE: MemberItem = {
  kind: 'message',
  id: '00000000-0000-4000-8000-00000000c1c1',
  body: 'پیامی در گروه',
  created_at: '2026-12-10T17:00:00.000Z',
  place: { kind: 'group', slug: 'reds', name: 'The Reds' },
};

const REPORT: QueuedReport = {
  id: '00000000-0000-4000-8000-00000000a1a1',
  reporter: 'recipient',
  subject_type: 'member',
  subject_id: '00000000-0000-4000-8000-00000000a2a2',
  reason: 'abuse',
  detail: 'They sent me threats in a direct message.',
  created_at: '2026-12-10T16:00:00.000Z',
  decision_id: null,
  suggestion: null,
};

const render = (items: MemberItem[], reports: QueuedReport[] = []) =>
  renderToStaticMarkup(
    <MemberItems locale="en" username="offender" items={items} reports={reports} />,
  );

describe("the member's shown items", () => {
  it('lists each with its words, place and its own removal form', () => {
    const html = render([POST, MESSAGE]);
    expect(html.match(/data-testid="moderation-item"/g)).toHaveLength(2);
    expect(html).toContain('Words to take down.');
    expect(html).toContain(
      `href="/en/match/${POST.place.kind === 'match' ? POST.place.fixture_id : ''}"`,
    );
    expect(html).toContain('href="/en/groups/reds"');
    expect(html).toContain('<bdi>The Reds</bdi>');
    expect(html).toContain(`name="item_id" value="${POST.id}"`);
    expect(html).toContain('name="item_kind" value="panel_post"');
    expect(html).toContain(`data-testid="moderation-remove-${MESSAGE.id}"`);
    expect(html).toContain('Take this post down');
    expect(html).toContain('Take this message down');
    // A Persian body is written in its own direction.
    expect(html).toMatch(/dir="rtl"[^>]*>پیامی در گروه/);
  });

  it('asks for a confirming tick on every removal form', () => {
    const html = render([POST], [REPORT]);
    const boxes = html.match(/<input[^>]*name="confirm"[^>]*>/g) ?? [];
    expect(boxes).toHaveLength(2);
    for (const box of boxes) expect(box).toContain('required');
  });

  it('offers removal by id only from a report, naming the report (D-512)', () => {
    const none = render([]);
    expect(none).toContain('data-testid="moderation-history-items-none"');
    expect(none).not.toContain('data-testid="moderation-remove-by-id"');
    expect(none).toContain('data-testid="moderation-remove-no-report"');

    const html = render([], [REPORT]);
    expect(html).toContain('data-testid="moderation-remove-by-id"');
    expect(html).toContain('From a report: a direct message or another item it cited');
    expect(html).toContain(`value="${REPORT.id}"`);
    expect(html).toContain('@recipient · abuse · 2026-12-10');
    expect(html).toContain('only from a report its recipient filed');
  });

  it('offers no report a decision has already answered (T-2099)', () => {
    const answered = { ...REPORT, decision_id: '00000000-0000-4000-8000-00000000d1d1' };
    const html = render([], [answered]);
    expect(html).not.toContain('data-testid="moderation-remove-by-id"');
    expect(html).toContain('data-testid="moderation-remove-no-report"');
  });
});

describe('a robot of the site in the same history (D-650)', () => {
  const history = (username: string): MemberModerationHistory => ({
    username,
    reports_about_them: [REPORT],
    decisions: [
      {
        id: '00000000-0000-4000-8000-00000000d1d1',
        subject_type: 'member',
        subject_id: REPORT.subject_id,
        moderator: 'mod',
        outcome: 'content_removed',
        reason: 'It names a player.',
        created_at: '2026-12-29T00:00:00.000Z',
        item: null,
      },
    ],
    sanctions: [],
    appeals: [],
    recent_items: [],
  });
  const draw = (username: string) =>
    renderToStaticMarkup(
      <>
        <MemberModerationHistoryView locale="en" history={history(username)} />
        <MemberItems locale="en" username={username} items={[]} reports={[REPORT]} />
      </>,
    );

  it('is named as one, with nothing to take down and no raw outcome', () => {
    const html = draw('agent-form');
    expect(html).toContain('data-testid="moderation-history-robot"');
    expect(html).toContain('this robot should be hidden');
    expect(html).not.toContain('content_removed');
    expect(html).not.toContain('data-testid="moderation-history-items"');
  });

  it('leaves a member as they were', () => {
    const html = draw('agentform');
    expect(html).not.toContain('data-testid="moderation-history-robot"');
    expect(html).toContain('content_removed');
    expect(html).toContain('data-testid="moderation-history-items"');
  });
});
