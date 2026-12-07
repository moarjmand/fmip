import type { ChatServerFrame, Message } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LiveConversation, announcement } from './live-conversation';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

/**
 * A new message from somebody else is read out (T-2032, des-2026-12-06-04):
 * the refreshed list is not a live region, so a hidden polite one says who
 * wrote and the start of what they wrote. Nothing is drawn.
 */
function arrived(author: string, body: string | null): ChatServerFrame {
  const message = { author, body, seq: 7 } as Message;
  return { type: 'event', conversation_id: 'c1', event: { kind: 'message', message } };
}

describe('announcement', () => {
  it('says another member’s message as author and words', () => {
    expect(announcement(arrived('sara', '  Great   goal!  '), 'reza')).toBe('sara: Great goal!');
    expect(announcement(arrived('sara', 'گل زیبایی بود'), 'reza')).toBe('sara: گل زیبایی بود');
  });

  it('cuts a long message, the rest being on the page', () => {
    const said = announcement(arrived('sara', 'a'.repeat(300)), 'reza') ?? '';
    expect(said.startsWith('sara: aaa')).toBe(true);
    expect(said.endsWith('…')).toBe(true);
    expect(said.length).toBeLessThan(160);
  });

  it('says nothing of your own message, a removed one, or anything that is not a new message', () => {
    expect(announcement(arrived('reza', 'mine'), 'reza')).toBeNull();
    expect(announcement(arrived('sara', null), 'reza')).toBeNull();
    expect(announcement(arrived('sara', '   '), 'reza')).toBeNull();
    expect(
      announcement({ type: 'catch_up', conversation_id: 'c1', messages: [], more: false }, 'reza'),
    ).toBeNull();
    expect(announcement({ type: 'ready', username: 'reza', at: '' }, null)).toBeNull();
  });
});

describe('LiveConversation', () => {
  it('keeps an empty, visually hidden, polite region on the page from the first render', () => {
    const html = renderToStaticMarkup(
      <LiveConversation
        conversationId="c1"
        latestSeq={3}
        labels={{ live: 'Live', connecting: 'Connecting', offline: 'Offline' }}
      />,
    );
    expect(html).toContain(
      '<p class="sr-only" aria-live="polite" data-testid="conversation-announce"></p>',
    );
    expect(html).toContain('data-testid="conversation-live"');
  });
});
