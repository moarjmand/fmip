'use client';

import { CHAT_SOCKET_PATH, type ChatServerFrame } from '@fmip/contracts';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState } from 'react';

/** How long a read-out stays in the hidden region, ms. */
export const ANNOUNCE_CLEAR_MS = 8_000;

/**
 * The chat page's socket (T-237).
 *
 * **It renders no message.** When something happens it asks the page to render
 * itself again, and the server does what it already does — resolve the cards,
 * the reactions, the mentions and the pins, and lay the conversation out once.
 * A client that rendered arriving messages itself would be a second way a
 * message can look, and the two would disagree the first time either changed.
 * That is also why nothing here holds a copy of the conversation: there is no
 * client-side state to fall out of step with the store.
 *
 * **The page does not depend on it.** Everything on the conversation page works
 * over ordinary requests (T-221 to T-226). This adds immediacy and takes
 * nothing away: with no JavaScript, a broken socket or a deployment that has no
 * Redis, the page is exactly what it was — and says so, rather than looking
 * live while it is not (rule 4).
 *
 * **It says what arrived** (T-2032, des-2026-12-06-04). The refreshed list is
 * not a live region, so a screen reader heard nothing when somebody wrote. A
 * visually hidden polite region reads out another member's new message: the
 * author's username and the start of the words. Nothing is drawn, so the page
 * stays the one way a message looks; your own messages and the catch-up after
 * a reconnect are not read out.
 */

/** Collapse a burst — three messages in a second is one render, not three. */
const REFRESH_MS = 400;
const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 15_000;

type Liveness = 'connecting' | 'live' | 'offline';

/** How much of a message is read out; the rest is on the page. */
const ANNOUNCE_CHARS = 140;

/**
 * What the hidden region says for a frame: another member's new message as
 * "author: words", or nothing. `me` is the username the socket's `ready`
 * frame named; a removed message, a card alone or a card moving says nothing.
 */
export function announcement(frame: ChatServerFrame, me: string | null): string | null {
  if (frame.type !== 'event' || frame.event.kind !== 'message') return null;
  const { author, body } = frame.event.message;
  if (author === me || body === null) return null;
  const words = body.trim().replace(/\s+/g, ' ');
  if (words === '') return null;
  const short =
    words.length > ANNOUNCE_CHARS ? `${words.slice(0, ANNOUNCE_CHARS).trimEnd()}…` : words;
  return `${author}: ${short}`;
}

function socketUrl(): string {
  // Same origin in every real deployment: the edge routes this one path to the
  // API (T-234), so the session cookie is sent and no CORS exists anywhere.
  // The variable is for development, where the web app and the API are two
  // ports and nothing sits in front of them.
  const configured = process.env.NEXT_PUBLIC_CHAT_SOCKET_URL;
  if (configured !== undefined && configured !== '') return configured;
  const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${window.location.host}${CHAT_SOCKET_PATH}`;
}

export function LiveConversation({
  conversationId,
  latestSeq,
  labels,
}: {
  conversationId: string;
  /**
   * The three things the line can say, resolved on the server (T-1308): the
   * catalogues never reach a client bundle (T-1040).
   */
  labels: { live: ReactNode; connecting: ReactNode; offline: ReactNode };
  /** What the server rendered. The socket asks for everything after it. */
  latestSeq: number;
}) {
  const router = useRouter();
  const [state, setState] = useState<Liveness>('connecting');
  // The text and a count: a new node each time, so the same words twice are
  // read twice.
  const [said, setSaid] = useState<{ text: string; n: number } | null>(null);
  const seq = useRef(latestSeq);

  // Kept in a ref rather than a dependency: a refresh changes this, and a
  // dependency would tear the socket down and build it again every time one
  // message arrived.
  useEffect(() => {
    seq.current = latestSeq;
  }, [latestSeq]);

  // The read-out is emptied a few seconds after it was said, so the words of
  // a message removed later are not left in the page for a screen reader
  // (review rev-2026-12-06-08).
  useEffect(() => {
    if (said === null) return;
    const clear = setTimeout(() => setSaid(null), ANNOUNCE_CLEAR_MS);
    return () => clearTimeout(clear);
  }, [said]);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let refresh: ReturnType<typeof setTimeout> | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let wait = FIRST_RETRY_MS;
    let stopped = false;
    // Set while the tab is hidden, acted on when it comes back. Opening the
    // page is what marks it read (T-224), so refreshing a tab nobody is looking
    // at would have the product claim a message was read by an empty room.
    let deferred = false;
    let me: string | null = null;

    const refreshSoon = (): void => {
      if (document.visibilityState !== 'visible') {
        deferred = true;
        return;
      }
      if (refresh !== null) return;
      refresh = setTimeout(() => {
        refresh = null;
        router.refresh();
      }, REFRESH_MS);
    };

    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && deferred) {
        deferred = false;
        refreshSoon();
      }
    };

    const open = (): void => {
      if (stopped) return;
      const next = new WebSocket(socketUrl());
      socket = next;

      next.onopen = () => {
        wait = FIRST_RETRY_MS;
        setState('live');
        // `after_seq` is what closes the gap a disconnection opened (T-235).
        next.send(
          JSON.stringify({
            type: 'subscribe',
            conversation_id: conversationId,
            after_seq: seq.current,
          }),
        );
      };

      next.onmessage = (event: MessageEvent<string>) => {
        let frame: ChatServerFrame;
        try {
          frame = JSON.parse(event.data) as ChatServerFrame;
        } catch {
          return;
        }
        if (frame.type === 'ready') me = frame.username;
        const text = announcement(frame, me);
        if (text !== null) setSaid((last) => ({ text, n: (last?.n ?? 0) + 1 }));
        if (frame.type === 'event') refreshSoon();
        // Something happened while the socket was down. What it was does not
        // matter here; that there is something is enough to go and re-read.
        else if (frame.type === 'catch_up' && frame.messages.length > 0) refreshSoon();
        else if (frame.type === 'dropped' || frame.type === 'refused') setState('offline');
      };

      next.onerror = () => setState('offline');
      next.onclose = () => {
        socket = null;
        if (stopped) return;
        setState('offline');
        retry = setTimeout(open, wait);
        wait = Math.min(wait * 2, MAX_RETRY_MS);
      };
    };

    document.addEventListener('visibilitychange', onVisible);
    open();

    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      if (refresh !== null) clearTimeout(refresh);
      if (retry !== null) clearTimeout(retry);
      socket?.close();
    };
  }, [conversationId, router]);

  return (
    <>
      <p
        className="text-sm text-muted"
        data-testid="conversation-live"
        data-state={state}
        // Polite, because a connection changing is never more important than
        // what is being said.
        aria-live="polite"
      >
        {state === 'live'
          ? labels.live
          : state === 'connecting'
            ? labels.connecting
            : labels.offline}
      </p>
      {/* On the page from the first render, empty, so what is put in it later
          is announced. Polite: it waits for the reader to finish. */}
      <p className="sr-only" aria-live="polite" data-testid="conversation-announce">
        {said !== null && <span key={said.n}>{said.text}</span>}
      </p>
    </>
  );
}
