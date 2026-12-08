import { type QueuedAppeal } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/moderation-actions', () => ({
  answerAppealAction: async () => null,
}));

const { MemberAppeals } = await import('./member-appeals');

/**
 * Members' appeals as moderators read them, with the answer (T-2060, D-499):
 * an unanswered appeal carries the one answer form, an answered one the
 * answer and who gave it, and one unanswered past 7 days is flagged.
 */

const DAY = 86_400_000;

const APPEAL: QueuedAppeal = {
  id: '00000000-0000-4000-8000-00000000a1a1',
  username: 'offender',
  sanction_id: null,
  scope: null,
  active: null,
  decision_id: '00000000-0000-4000-8000-00000000d1d1',
  outcome: 'warned',
  decision_reason: 'Spam links.',
  body: 'Those links were replies.',
  created_at: new Date(Date.now() - 2 * DAY).toISOString(),
  answer: null,
  overdue: false,
};

const render = (appeals: QueuedAppeal[]) =>
  renderToStaticMarkup(<MemberAppeals locale="en" appeals={appeals} showMember />);

describe('an appeal in the queue', () => {
  it('unanswered: says how old it is and offers the answer form, upheld or overturned with a reason', () => {
    const html = render([APPEAL]);
    expect(html).toContain('(2 days ago)');
    expect(html).toContain('data-testid="appeal-answer-form"');
    expect(html).toMatch(/<input[^>]*name="outcome"[^>]*value="upheld"/);
    expect(html).toMatch(/<input[^>]*name="outcome"[^>]*value="overturned"/);
    // No outcome chosen in advance: the moderator picks one (review of T-2060).
    expect(html).not.toMatch(/<input[^>]*name="outcome"[^>]*checked/);
    expect(html).toMatch(/<textarea[^>]*name="reason"[^>]*maxLength="2000"[^>]*required/i);
    expect(html).toContain('your name is not');
    expect(html).not.toContain('moderation-appeal-overdue');
    expect(html).not.toContain('moderation-appeal-answer"');
  });

  it('flags one unanswered for over 7 days', () => {
    const html = render([
      { ...APPEAL, created_at: new Date(Date.now() - 9 * DAY).toISOString(), overdue: true },
    ]);
    expect(html).toContain('data-testid="moderation-appeal-overdue"');
    expect(html).toContain('Unanswered for over 7 days');
    expect(html).toContain('(9 days ago)');
  });

  it('answered: shows the outcome, who answered, when and why, and no second form', () => {
    const html = render([
      {
        ...APPEAL,
        answer: {
          outcome: 'overturned',
          reason: 'The links were replies to questions.',
          answered_at: '2026-12-08T10:00:00.000Z',
          moderator: 'mod_one',
          own_decision: false,
        },
      },
    ]);
    expect(html).toContain('data-testid="moderation-appeal-answer"');
    expect(html).toContain('Overturned');
    expect(html).toContain('mod_one');
    expect(html).toContain('The links were replies to questions.');
    expect(html).not.toContain('appeal-answer-form');
    expect(html).not.toContain('moderation-appeal-own-decision');
  });

  it('flags an answer by the moderator who made the decision (D-499)', () => {
    const html = render([
      {
        ...APPEAL,
        answer: {
          outcome: 'upheld',
          reason: 'The record holds.',
          answered_at: '2026-12-08T10:00:00.000Z',
          moderator: 'mod_one',
          own_decision: true,
        },
      },
    ]);
    expect(html).toContain('data-testid="moderation-appeal-own-decision"');
    expect(html).toContain('Answered the appeal of their own decision');
  });
});
