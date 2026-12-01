import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n/messages';

/**
 * The e-mailed reset as the web sends it (T-2003). The API spec proves the
 * account-aware rule and that a refused password leaves the link usable;
 * these prove the refusal is said in the reader's language.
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
const redirect = vi.fn((to: string) => {
  throw new Error(`redirect ${to}`);
});
vi.mock('next/navigation', () => ({ redirect: (to: string) => redirect(to) }));

const { resetPasswordAction } = await import('./auth-actions');

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const ENTRIES = { token: 't'.repeat(43), password: 'my_name_is_mostafa' };

beforeEach(() => {
  apiRequest.mockReset();
  redirect.mockClear();
});

describe('resetting the password from the e-mailed link', () => {
  it("says a password built from the username in the reader's language", async () => {
    apiRequest.mockResolvedValue({
      ok: false,
      status: 400,
      error: {
        error: 'validation',
        message: 'The password was not changed.',
        fields: { password: 'must not contain your username or e-mail' },
      },
      setCookie: null,
    });

    for (const locale of ['en', 'fa'] as const) {
      const state = await resetPasswordAction(locale, null, form(ENTRIES));
      expect(state).toEqual({
        ok: false,
        message: t(locale, 'account.password.notChanged'),
        fields: { password: t(locale, 'auth.reset.rules') },
      });
    }
    expect(t('en', 'auth.reset.rules')).toMatch(/username or e-mail/);
    expect(t('fa', 'auth.reset.rules')).toContain('نام کاربری');
    expect(apiRequest).toHaveBeenCalledWith('/auth/password/reset', {
      method: 'POST',
      body: ENTRIES,
      clientIp: '203.0.113.9',
    });
  });

  it('passes a dead link through as the API words it', async () => {
    apiRequest.mockResolvedValue({
      ok: false,
      status: 400,
      error: {
        error: 'invalid_token',
        message: 'This link is invalid, has expired, or was already used.',
      },
      setCookie: null,
    });
    const state = await resetPasswordAction('en', null, form(ENTRIES));

    expect(state).toEqual({
      ok: false,
      message: 'This link is invalid, has expired, or was already used.',
    });
  });

  it('goes to sign-in when the password is set', async () => {
    apiRequest.mockResolvedValue({ ok: true, status: 200, data: { reset: true }, setCookie: null });
    await expect(resetPasswordAction('fa', null, form(ENTRIES))).rejects.toThrow(
      'redirect /fa/login?reset=1',
    );
  });
});
