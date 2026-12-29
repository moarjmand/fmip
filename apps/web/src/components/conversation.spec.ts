import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The conversation surface's guards (T-224).
 *
 * Two promises are checked here, and neither is about markup.
 *
 * **D-053's promise that a surface ships with its exits.** Mute and leave are on
 * this page on the day the page exists, and the route to block and report is on
 * it too — the same check `friend-controls.spec.ts` makes for the social graph.
 *
 * **E22's ordering promise: correct before fast.** The page is a server
 * component and the composer is a form over a server action, so the whole thing
 * works without JavaScript and without a socket. The socket of T-237 sits
 * *beside* this; if it ever replaces it, these assertions are what fail.
 */

const HERE = __dirname;

function source(...parts: string[]): string {
  return readFileSync(join(HERE, ...parts), 'utf8');
}

const CARD = source('conversation.tsx');
const CONTROLS = source('conversation-controls.tsx');
const LIVE = source('live-conversation.tsx');
const PAGE = source('..', 'app', '[locale]', 'messages', '[id]', 'page.tsx');
const LIST = source('..', 'app', '[locale]', 'messages', 'page.tsx');
// Since T-1308 the controls are server components over one client form, and
// their words live in the catalogue.
const ACTION = source('community-action.tsx');
const EN = source('..', 'i18n', 'catalogues', 'en.json');

/** Read from the contract rather than typed out here. */
function reactions(): string[] {
  const contract = readFileSync(
    join(HERE, '..', '..', '..', '..', 'packages', 'contracts', 'src', 'conversations.ts'),
    'utf8',
  );
  const list = /export const REACTIONS = \[([^\]]*)\]/.exec(contract)?.[1] ?? '';
  return [...list.matchAll(/'([a-z_]+)'/g)].map((match) => match[1] ?? '');
}

/** The card kinds, read from the contract rather than typed out here. */
function cardKinds(): string[] {
  const contract = readFileSync(
    join(HERE, '..', '..', '..', '..', 'packages', 'contracts', 'src', 'conversations.ts'),
    'utf8',
  );
  const list = /export const CARD_KINDS = \[([^\]]*)\]/.exec(contract)?.[1] ?? '';
  return [...list.matchAll(/'([a-z_]+)'/g)].map((match) => match[1] ?? '');
}

describe('a robot in the conversation (T-2482)', () => {
  it('is named with the company its words come from, before the box and not after it', () => {
    const notice = PAGE.indexOf('<RobotNotice');
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(PAGE.indexOf('<Composer'));
    // Where nothing can be written there is nothing to warn of.
    const gate = PAGE.slice(notice - 200, notice);
    for (const shut of ['conversation.left', 'closed', 'chatPaused']) expect(gate).toContain(shut);
  });
});

describe('every shared card has somewhere to be rendered', () => {
  it('handles each kind the contract allows, plus the one that no longer resolves', () => {
    for (const kind of cardKinds()) {
      expect(CARD, `no branch renders a ${kind} card`).toContain(`card.kind === '${kind}'`);
    }
    // `gone` is not a kind anybody can share; it is what a card becomes when the
    // thing it names is not there any more, and the message still has to say
    // that somebody shared something.
    expect(CARD).toContain("card.kind === 'gone'");
  });

  it('puts a shared score through the component that cannot render backwards', () => {
    // T-153: `2 – 1` inside a right-to-left paragraph is laid out `1 – 2` by the
    // bidirectional algorithm. It is invisible in review and tells every Arabic
    // reader the wrong result, which is why there is one component for it.
    expect(CARD).toContain('<Score');
    expect(CARD).not.toMatch(/\{card\.score\.home\}\s*[–-]/);
  });

  it('says when a live card last changed', () => {
    // Rule 4: a surface carrying live data carries its freshness with it.
    expect(CARD).toContain('last_updated_at');
  });
});

describe('the way out is on the surface it belongs to', () => {
  it('offers mute and leave', () => {
    expect(CONTROLS).toContain('testId="conversation-mute"');
    expect(CONTROLS).toContain('testId="conversation-leave"');
    expect(PAGE).toContain('<ConversationExits');
  });

  it('points at the profile, where blocking and reporting already live', () => {
    // Re-implementing them here would give one member two block buttons that
    // could disagree.
    expect(CARD).toContain('message="messagesPage.blockingNote"');
    expect(EN).toMatch(/"messagesPage.blockingNote": "Blocking and reporting/);
    // Through `MemberName` (T-908), which links a live member's profile and
    // no deleted one's.
    expect(CARD).toContain('member={{ username: member.username }}');
    expect(CARD).toMatch(/member=\{\{ username: member\.username \}\}\s+link/);
  });
});

describe('correct before fast', () => {
  it('renders the conversation on the server', () => {
    // A page that only works once a script has loaded and a socket has opened
    // has made the socket the source of truth by accident.
    expect(PAGE.startsWith("'use client'")).toBe(false);
    expect(LIST.startsWith("'use client'")).toBe(false);
  });

  it('sends through a form over a server action', () => {
    expect(ACTION).toContain('<form ref={formRef} action={formAction}');
    expect(CONTROLS).toContain('<CommunityAction');
    expect(CONTROLS).toContain('sendMessageAction');
  });
});

describe('the socket adds, and takes nothing away (T-237)', () => {
  it('renders no message of its own', () => {
    // The server resolves cards, reactions, mentions and pins and lays a
    // message out once. A client that rendered arriving messages itself would
    // be a second way a message can look, and the two would disagree the first
    // time either changed.
    expect(LIVE).toContain('router.refresh()');
    expect(LIVE).not.toContain('MessageRow');
    expect(LIVE).not.toMatch(/message\.body|message\.card|message\.reactions/);
    // The one use of the words is a visually hidden read-out for a screen
    // reader (T-2032): speech, not a second way a message looks.
    expect(LIVE).toContain('const { author, body } = frame.event.message;');
    expect(LIVE).toContain('className="sr-only" aria-live="polite"');
    // Emptied a few seconds after it is read, so a message removed later is
    // not left readable there (review rev-2026-12-06-08).
    expect(LIVE).toMatch(/setTimeout\(\(\) => setSaid\(null\), ANNOUNCE_CLEAR_MS\)/);
  });

  it('keeps the page a server component that renders the conversation itself', () => {
    // The socket is mounted by a page that already rendered everything. If this
    // ever inverts -- the page waiting for the socket -- the transport has
    // become the source of truth by accident.
    expect(LIVE.startsWith("'use client'")).toBe(true);
    expect(PAGE.startsWith("'use client'")).toBe(false);
    expect(PAGE).toContain('<LiveConversation');
    expect(PAGE).toContain('data-testid="conversation-messages"');
  });

  it('says when it is not live instead of looking live', () => {
    // Rule 4 on a surface with no timestamp of its own: what it must not do is
    // sit there silently while nothing is arriving.
    expect(LIVE).toContain('data-testid="conversation-live"');
    expect(LIVE).toContain('labels.offline');
    expect(PAGE).toContain('messagesPage.live.offline');
    expect(EN).toMatch(/"messagesPage.live.offline": "Not live right now/);
    expect(LIVE).toContain("setState('offline')");
  });

  it('asks for what it missed rather than assuming it missed nothing', () => {
    // A reconnect that subscribed without a sequence would silently lose every
    // message sent while the socket was down (T-235).
    expect(LIVE).toContain('after_seq');
    expect(LIVE).toContain("frame.type === 'catch_up'");
  });
});

describe('reactions, mentions and pins (T-226)', () => {
  it('gives every reaction in the contract a label a reader can see', () => {
    // Adding one to the union and forgetting the label would render an empty
    // button; reading the list from the contract makes that a failing test.
    for (const reaction of reactions()) {
      expect(CONTROLS, `no label for ${reaction}`).toContain(`${reaction}:`);
    }
    expect(reactions().length).toBeGreaterThan(0);
  });

  it('reacts without JavaScript: a form each, and `details` for the rest', () => {
    // The acceptance criterion. A popover would have needed a script and would
    // have made this the first control on the surface that did -- on a page
    // whose whole point is being correct before the socket of T-230 exists.
    expect(ACTION).toMatch(/<form action=\{formAction\} className="inline">/);
    expect(CONTROLS).toContain('<CommunityChip');
    expect(CONTROLS).toContain('<details');
    expect(CONTROLS).not.toMatch(/onClick|useEffect|addEventListener/);
    expect(ACTION).not.toMatch(/onClick|addEventListener/);
    // Its one effect only ties a refusal to its field (T-2051); it posts nothing.
    expect(ACTION.match(/useEffect\(/g)).toHaveLength(1);
  });

  it('shows the pinned messages whatever page is being read', () => {
    expect(PAGE).toContain('data-testid="conversation-pinned"');
    expect(PAGE).toContain('page.pinned');
  });

  it('says who was mentioned beside the message, not inside it', () => {
    // Highlighting `@name` inside the body would mean parsing text the API has
    // already parsed once, and the two could disagree about who was named.
    expect(CARD).toContain('data-testid="message-mentions"');
    expect(CARD).toContain('message.mentions');
    expect(CARD).not.toMatch(/body.*replace\(.*@/);
  });
});

describe('what a conversation says when it has nothing to show', () => {
  it('states each absence rather than rendering nothing', () => {
    for (const testId of ['messages-none', 'conversation-empty']) {
      expect(`${PAGE}${LIST}`).toContain(testId);
    }
  });

  it('renders a removed message as a tombstone, saying who removed it', () => {
    // A message that silently vanished would make the conversation around it
    // unreadable and the moderation record unverifiable.
    expect(CARD).toContain('data-testid="message-removed"');
    expect(CARD).toContain('messagesPage.removedByModerator');
    expect(CARD).toContain('messagesPage.removedByAuthor');
    expect(EN).toMatch(/"messagesPage.removedByModerator": "Removed by a moderator/);
    expect(EN).toMatch(/"messagesPage.removedByAuthor": "The author removed this/);
  });
});
