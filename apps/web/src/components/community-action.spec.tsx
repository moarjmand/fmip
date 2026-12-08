import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MatchPanelPage, PanelPermission } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CommunityAction, type RefusalForm, type Refusable, markRefusal } from './community-action';

// The server actions need a request; the panel only binds them.
vi.mock('@/lib/panel-actions', () => ({ postToPanelAction: async () => null }));
vi.mock('@/lib/panel-social-actions', () => ({
  setFollowAction: async () => null,
  setPanelReactionAction: async () => null,
}));

const { MatchPanel } = await import('./match-panel');

/*
 * T-2051, the designer's accessibility re-check of 2026-12-08:
 * des-2026-12-07-03 (a composer's refusal is tied to its text box, as
 * PickForm does) and des-2026-12-07-04 (a guest is told once that nobody has
 * opened a discussion). There is no DOM in these tests: a stand-in form is
 * enough to prove the wiring, as in `pick-form.spec.tsx`.
 */

class Control implements Refusable {
  readonly attributes = new Map<string, string>();
  focused = false;
  constructor(initial: Record<string, string> = {}) {
    for (const [name, value] of Object.entries(initial)) this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  focus(): void {
    this.focused = true;
  }
}

/** A form holding one control; it answers the two queries `markRefusal` asks. */
function formOf(control: Control): RefusalForm & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    querySelector(selectors) {
      asked.push(selectors);
      return selectors === '[name="body"]:not([type="hidden"])' ? control : null;
    },
    querySelectorAll(selectors) {
      asked.push(selectors);
      const prefix = /\*="([^"]+)"/.exec(selectors)?.[1] ?? '';
      return (control.getAttribute('aria-describedby') ?? '').includes(prefix) ? [control] : [];
    },
  };
}

describe('a composer’s refusal is tied to its text box (des-2026-12-07-03)', () => {
  it('marks the text box invalid, names the refusal and moves the focus to it', () => {
    const body = new Control({ 'aria-describedby': 'body-hint' });
    markRefusal(formOf(body), 'action-error-r1-', 'body', true);
    expect(body.getAttribute('aria-invalid')).toBe('true');
    expect(body.getAttribute('aria-describedby')).toBe('body-hint action-error-r1-body');
    expect(body.focused).toBe(true);
  });

  it('clears its marks after an accepted answer, keeping what the box named before', () => {
    const body = new Control({ 'aria-describedby': 'body-hint' });
    const form = formOf(body);
    markRefusal(form, 'action-error-r1-', 'body', true);
    body.focused = false;
    markRefusal(form, 'action-error-r1-', 'body', false);
    expect(body.getAttribute('aria-invalid')).toBeNull();
    expect(body.getAttribute('aria-describedby')).toBe('body-hint');
    expect(body.focused).toBe(false);
  });

  it('does nothing without a form, and skips a hidden field of the same name', () => {
    expect(() => markRefusal(null, 'p-', 'body', true)).not.toThrow();
    const form = formOf(new Control());
    markRefusal(form, 'p-', 'body', true);
    expect(form.asked).toContain('[name="body"]:not([type="hidden"])');
  });

  it('draws no error id before an answer, and leaves a control without `field` alone', () => {
    const html = renderToStaticMarkup(
      <CommunityAction action={async () => null} submit="Send" testId="send" field="body">
        <textarea name="body" />
      </CommunityAction>,
    );
    expect(html).not.toContain('aria-invalid');
    expect(html).not.toContain('action-error');
  });

  it('is used by both composers: a conversation’s and a match panel’s', () => {
    for (const file of ['conversation-controls.tsx', 'match-panel.tsx']) {
      const source = readFileSync(join(__dirname, file), 'utf8');
      expect(source, file).toMatch(/field="body"/);
    }
  });
});

describe('a guest is told once that nobody has opened a discussion (des-2026-12-07-04)', () => {
  const NONE = 'Nobody has opened a discussion on this match.';
  const guest = (refusal: PanelPermission['refusal']) =>
    ({
      may_post: false,
      refusal,
      shortfalls: [],
      qualifies: false,
      my_reactions: [],
      linked_predictions: [],
    }) as unknown as PanelPermission;

  function panel(page: MatchPanelPage | null, permission: PanelPermission, reachable = true) {
    return renderToStaticMarkup(
      <MatchPanel
        locale="en"
        fixtureId="f1"
        page={page}
        permission={permission}
        reachable={reachable}
        me={null}
        followed={[]}
        deletedMemberLabel="A deleted member"
      />,
    );
  }

  it('says it once when there is no panel', () => {
    const html = panel({ state: 'none' } as unknown as MatchPanelPage, guest('no_panel'));
    expect(html.split(NONE)).toHaveLength(2);
    expect(html).toContain('data-testid="panel-none"');
    expect(html).not.toContain('data-testid="panel-refusal"');
  });

  it('still says it under the refusal when the list could not say it', () => {
    const html = panel(null, guest('no_panel'), false);
    expect(html).toContain('data-testid="panel-refusal"');
    expect(html.split(NONE)).toHaveLength(2);
  });

  it('keeps every other refusal', () => {
    const html = panel({ state: 'none' } as unknown as MatchPanelPage, guest('not_signed_in'));
    expect(html).toContain('data-testid="panel-refusal"');
  });
});
