import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n/messages';

/**
 * A refused registration names every field to fix at once (T-2273). An
 * unchosen country used to be answered by the web alone, before the API was
 * asked, so the other mistakes came up one submit later.
 */
const apiRequest = vi.fn();
vi.mock('./api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
  savePendingPick: vi.fn(),
}));
vi.mock('./session', () => ({
  applyApiSetCookie: vi.fn(),
  readerAddress: async () => '203.0.113.9',
  sessionCookieHeader: async () => null,
}));
vi.mock('./language-hold', () => ({ offeredNow: async () => () => true }));

const { registerAction } = await import('./auth-actions');

const COUNTRY = 'must be a country id';
const refusal = (fields: Record<string, string>) => ({
  ok: false,
  status: 400,
  error: { error: 'validation', message: 'The request is not valid.', fields },
  setCookie: null,
});
function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

beforeEach(() => apiRequest.mockReset());

describe('a refused registration', () => {
  it('names the unchosen country beside every other field, in the reader’s language', async () => {
    apiRequest.mockResolvedValue(
      refusal({ email: 'must be an e-mail address', country_id: COUNTRY }),
    );
    for (const locale of ['en', 'fa'] as const) {
      const state = await registerAction(locale, null, form({ username: 'sam_91', email: 'x' }));
      expect(state).toMatchObject({
        ok: false,
        fields: {
          email: t(locale, 'auth.api.field.email'),
          country_id: t(locale, 'auth.register.countryRequired'),
        },
      });
    }
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });

  it('says only the country when it is all that is missing', async () => {
    apiRequest.mockResolvedValue(refusal({ country_id: COUNTRY }));
    const choose = t('en', 'auth.register.countryRequired');
    expect(await registerAction('en', null, form({ username: 'sam_91' }))).toEqual({
      ok: false,
      message: choose,
      fields: { country_id: choose },
    });
  });
});
