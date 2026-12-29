import type { GroupPredictionComparison, MatchPanelPage, Message } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// The server actions need a request; the components only bind them.
vi.mock('@/lib/panel-actions', () => ({ postToPanelAction: async () => null }));
vi.mock('@/lib/panel-social-actions', () => ({
  setFollowAction: async () => null,
  setPanelReactionAction: async () => null,
}));
vi.mock('@/lib/friend-actions', () => ({
  acceptFriendRequestAction: async () => null,
  blockAction: async () => null,
  sendFriendRequestAction: async () => null,
  unblockAction: async () => null,
  unfriendAction: async () => null,
  withdrawFriendRequestAction: async () => null,
}));
vi.mock('@/lib/group-actions', () => ({
  acceptGroupInviteAction: async () => null,
  answerJoinRequestAction: async () => null,
  appealGroupClosureAction: async () => null,
  askToJoinGroupAction: async () => null,
  declineGroupInviteAction: async () => null,
  followInviteLinkAction: async () => null,
  groupRulesSeenAction: async () => null,
  setGroupRulesAction: async () => null,
  joinGroupAction: async () => null,
  leaveGroupAction: async () => null,
  withdrawGroupRequestAction: async () => null,
}));

const { FriendControls } = await import('./friend-controls');
const { GroupControls } = await import('./group-controls');
const { GroupComparison } = await import('./group-comparison');
const { MessageRow } = await import('./conversation');
const { MatchPanel } = await import('./match-panel');

/**
 * The community surfaces in Persian (T-1308, D-175): friends, groups,
 * conversations and the match panel render their own words from the Persian
 * catalogue on `/fa`, with Persian digits, and say exactly what they said
 * before on `/en`.
 */

/** Nothing marked as an English fallback: every word here has Persian. */
function expectAllPersian(html: string) {
  expect(html).not.toContain('data-translation="untranslated"');
}

describe('the community surfaces on /fa', () => {
  it('names the viewer’s own block in Persian, with the handle kept', () => {
    const html = renderToStaticMarkup(
      <FriendControls locale="fa" username="sara" status="blocked" />,
    );
    // The handle is a left-to-right isolate, so it reads @sara (T-1975).
    expect(html).toContain('\u2066@sara\u2069 را مسدود کرده‌اید. او از این موضوع باخبر نمی‌شود.');
    expect(html).toContain('رفع مسدودیت');
    expectAllPersian(html);
  });

  it('says in English exactly what it said before on /en', () => {
    const html = renderToStaticMarkup(
      <FriendControls locale="en" username="sara" status="blocked" />,
    );
    expect(html).toContain('You blocked \u2066@sara\u2069. They are not told.');
    expect(html).toContain('Unblock');
  });

  it('tells an owner how leaving works, in Persian', () => {
    const html = renderToStaticMarkup(<GroupControls locale="fa" slug="g" standing="owner" />);
    expect(html).toContain('شما مالک این گروه هستید.');
    expectAllPersian(html);
  });

  it('asks to join with the rules box in Persian', () => {
    const html = renderToStaticMarkup(
      <GroupControls locale="fa" slug="g" standing="may_ask" rulesVersion={2} />,
    );
    expect(html).toContain('قوانین این گروه را خوانده‌ام و می‌پذیرم.');
    expect(html).toContain('درخواست عضویت');
    expectAllPersian(html);
  });

  it('writes the robots’ calls under their own heading, and says which are held back (T-2450)', () => {
    const call = (username: string) => ({
      username,
      display_name: username,
      version: { outcome: 'home', score: null, confidence: 4 },
      revisions: 1,
      settlement: null,
    });
    const draw = (over: object) =>
      renderToStaticMarkup(
        <GroupComparison
          comparison={
            {
              fixture_id: 'f',
              locked: true,
              silent: 0,
              withheld: 0,
              calls: [call('sara')],
              robot_calls: [],
              robots_withheld: 0,
              ...over,
            } as unknown as GroupPredictionComparison
          }
          locale="fa"
          groupName="یاران"
        />,
      );
    expect(draw({})).not.toContain('group-comparison-robots');
    const [people, robots] = draw({ robot_calls: [call('agent-crew-rabona')] }).split(
      'data-testid="group-comparison-robots"',
    );
    expect(people).toContain('sara');
    expect(people).not.toContain('agent-crew-rabona');
    expect(robots).toContain('پیش‌بینی ربات‌ها');
    expect(robots).toContain('agent-crew-rabona');
    const held = draw({ locked: false, robots_withheld: 2 });
    expect(held).toContain('۲ ربات این بازی را پیش‌بینی کرده‌اند');
    expectAllPersian(held.replaceAll('sara', ''));
  });

  it('writes a group’s calls with Persian digits and Persian verdicts', () => {
    const comparison = {
      fixture_id: 'f',
      locked: false,
      silent: 0,
      withheld: 0,
      robot_calls: [],
      robots_withheld: 0,
      calls: [
        {
          username: 'sara',
          display_name: 'Sara',
          version: { outcome: 'home', score: { home: 2, away: 1 }, confidence: 4 },
          revisions: 3,
          settlement: null,
        },
      ],
    } as unknown as GroupPredictionComparison;
    const html = renderToStaticMarkup(
      <GroupComparison comparison={comparison} locale="fa" groupName="یاران" />,
    );
    expect(html).toContain('پیش‌بینی‌های یاران');
    expect(html).toContain('برد میزبان');
    expect(html).toContain('اطمینان ۴ از ۵');
    expect(html).toContain('۲ بار تغییر کرده');
    expect(html).toContain('هنوز تسویه نشده');
    expect(html).toContain('۲–۱');
    expectAllPersian(html);
  });

  it('marks a removed message and who removed it, in Persian', () => {
    const message = {
      id: 'm',
      seq: 1,
      author: 'sara',
      body: null,
      card: null,
      created_at: '2026-10-01T18:30:00Z',
      removed: { by: 'moderator', reason: 'تبلیغ' },
      mentions: [],
      reactions: [],
      pinned: false,
    } as unknown as Message;
    const html = renderToStaticMarkup(
      <MessageRow message={message} locale="fa" timeZone="Asia/Tehran" isMine={false} />,
    );
    expect(html).toContain('ناظر آن را حذف کرد.');
    // The moderator's words are isolated, right to left, inside the sentence (T-1975).
    expect(html).toContain('دلیل: \u2067تبلیغ\u2069');
    // The Solar Hijri date, in Persian digits (D-175).
    expect(html).toMatch(/۱۴۰۵/);
  });

  it('says the match discussion is empty, in Persian', () => {
    const page = { state: 'open', posts: [], cursor: null, total: 0 } as unknown as MatchPanelPage;
    const html = renderToStaticMarkup(
      <MatchPanel
        locale="fa"
        fixtureId="f"
        page={page}
        permission={null}
        reachable
        deletedMemberLabel="کاربر حذف‌شده"
      />,
    );
    expect(html).toContain('میزگرد مسابقه');
    expect(html).toContain('هنوز کسی درباره‌ی این بازی مطلبی ننوشته است.');
    expectAllPersian(html);
  });
});
