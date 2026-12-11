import type { MemberItem } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/moderation-actions', () => ({
  removeItemAction: async () => null,
}));

const { MemberItems } = await import('./member-items');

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

const render = (items: MemberItem[]) =>
  renderToStaticMarkup(<MemberItems locale="en" username="offender" items={items} />);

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

  it('says so when nothing is shown, and still offers removal by id', () => {
    const html = render([]);
    expect(html).toContain('data-testid="moderation-history-items-none"');
    expect(html).toContain('data-testid="moderation-remove-by-id"');
    expect(html).toContain('A direct message or another item a reporter cited');
  });
});
