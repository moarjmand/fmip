import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Taking one item down from the web (T-2078). The API spec proves the rules
 * (the member's own, still shown, the tombstone, the audit rows); this proves
 * what the form sends and what each answer says.
 */
const apiRequest = vi.fn();
const revalidatePath = vi.fn();
vi.mock('@/lib/api', () => ({ apiRequest: (...args: unknown[]) => apiRequest(...args) }));
vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => 'fmip_session=abc' }));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const { removeItemAction } = await import('./moderation-actions');

const ID = '00000000-0000-4000-8000-00000000b1b1';

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const decided = { ok: true, status: 201, data: { decision_id: 'd', answered: 0 }, setCookie: null };

beforeEach(() => {
  apiRequest.mockReset();
  revalidatePath.mockReset();
});

describe('removeItemAction', () => {
  it('sends a content_removed decision naming the item, and says everyone sees it removed', async () => {
    apiRequest.mockResolvedValue(decided);
    const state = await removeItemAction(
      'en',
      'offender',
      null,
      form({ item_kind: 'panel_post', item_id: ID, reason: '  Abuse.  ', confirm: 'yes' }),
    );
    expect(apiRequest).toHaveBeenCalledWith('/admin/moderation/decisions', {
      method: 'POST',
      cookie: 'fmip_session=abc',
      body: {
        subject: 'offender',
        outcome: 'content_removed',
        reason: 'Abuse.',
        item: { kind: 'panel_post', id: ID },
      },
    });
    expect(state).toEqual({
      ok: true,
      message: 'Taken down: its readers now see that a moderator removed this post.',
    });
    expect(revalidatePath).toHaveBeenCalledWith('/en/admin/moderation/offender');
  });

  it('names the report a removal from a report answers (D-512)', async () => {
    apiRequest.mockResolvedValue(decided);
    const REPORT = '00000000-0000-4000-8000-00000000a1a1';
    await removeItemAction(
      'en',
      'offender',
      null,
      form({
        item_kind: 'message',
        item_id: ID,
        report_id: REPORT,
        reason: 'Threats in a direct message.',
        confirm: 'yes',
      }),
    );
    expect(apiRequest.mock.calls[0]?.[1].body).toMatchObject({
      item: { kind: 'message', id: ID },
      report_ids: [REPORT],
    });
  });

  it('takes the id out of a pasted link or line', async () => {
    apiRequest.mockResolvedValue(decided);
    await removeItemAction(
      'en',
      'offender',
      null,
      form({
        item_kind: 'message',
        item_id: `https://example.test/x?m=${ID.toUpperCase()} `,
        reason: 'Threats.',
        confirm: 'yes',
      }),
    );
    expect(apiRequest.mock.calls[0]?.[1].body.item).toEqual({ kind: 'message', id: ID });
  });

  it('asks for a reason and an id before asking the API', async () => {
    expect(
      await removeItemAction('en', 'offender', null, form({ item_kind: 'message', item_id: ID })),
    ).toMatchObject({ ok: false });
    expect(
      await removeItemAction(
        'en',
        'offender',
        null,
        form({ item_kind: 'message', item_id: 'not an id', reason: 'Spam.', confirm: 'yes' }),
      ),
    ).toMatchObject({ ok: false, message: expect.stringContaining('id') });
    // Without the confirming tick.
    expect(
      await removeItemAction(
        'en',
        'offender',
        null,
        form({ item_kind: 'message', item_id: ID, reason: 'Spam.' }),
      ),
    ).toMatchObject({ ok: false, message: expect.stringContaining('Tick') });
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it("passes the API's refusal on, e.g. an item already removed", async () => {
    apiRequest.mockResolvedValue({
      ok: false,
      status: 409,
      error: { error: 'conflict', message: 'This item has already been removed.' },
      setCookie: null,
    });
    const state = await removeItemAction(
      'en',
      'offender',
      null,
      form({ item_kind: 'message', item_id: ID, reason: 'Spam.', confirm: 'yes' }),
    );
    expect(state).toMatchObject({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
