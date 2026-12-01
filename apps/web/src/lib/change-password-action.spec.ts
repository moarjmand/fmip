import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n/messages';

/**
 * Settings -> Change password as the web sends it (T-2000). The API spec
 * (`password-change.http.spec.ts`) proves the rules and the sessions; these
 * prove the two new entries are compared before anything is sent, and that
 * each answer is said in the reader's language.
 */
const apiRequest = vi.fn();
vi.mock('./api', () => ({
  apiRequest: (...args: unknown[]) => apiRequest(...args),
  savePendingPick: vi.fn(),
}));
vi.mock('./session', () => ({
  applyApiSetCookie: vi.fn(),
  readerAddress: async () => '203.0.113.9',
  sessionCookieHeader: async () => 'fmip_session=abc',
}));

const { changePasswordAction } = await import('./auth-actions');

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const ENTRIES = {
  current_password: 'the old passphrase',
  new_password: 'a brand new passphrase',
  new_password_repeat: 'a brand new passphrase',
};

beforeEach(() => {
  apiRequest.mockReset();
});

describe('changing the password', () => {
  it('sends the current and the new password with the session and the address', async () => {
    apiRequest.mockResolvedValue({ ok: true, status: 204, data: null, setCookie: null });
    const state = await changePasswordAction('fa', null, form(ENTRIES));

    expect(apiRequest).toHaveBeenCalledWith('/auth/password/change', {
      method: 'POST',
      body: { current_password: 'the old passphrase', new_password: 'a brand new passphrase' },
      cookie: 'fmip_session=abc',
      clientIp: '203.0.113.9',
    });
    expect(state).toEqual({ ok: true, message: t('fa', 'account.password.changed') });
  });

  it('sends nothing when the two new entries differ', async () => {
    const state = await changePasswordAction(
      'en',
      null,
      form({ ...ENTRIES, new_password_repeat: 'a brand new passphrasE' }),
    );

    expect(apiRequest).not.toHaveBeenCalled();
    expect(state).toEqual({
      ok: false,
      message: t('en', 'account.password.mismatch'),
      fields: { new_password_repeat: t('en', 'account.password.mismatch') },
    });
  });

  it("says a wrong current password and a refused new one in the reader's language", async () => {
    apiRequest.mockResolvedValue({
      ok: false,
      status: 400,
      error: {
        error: 'validation',
        message: 'The password was not changed.',
        fields: { current_password: 'is not right', new_password: 'at least 10 characters' },
      },
      setCookie: null,
    });
    const state = await changePasswordAction('fa', null, form(ENTRIES));

    expect(state).toEqual({
      ok: false,
      message: t('fa', 'account.password.notChanged'),
      fields: {
        current_password: t('fa', 'account.password.wrong'),
        new_password: t('fa', 'account.password.rules'),
      },
    });
  });

  it('names every rule the API holds a new password to, in en and fa', async () => {
    // Length, not the current one, and not the username or the address (the
    // registration rule, which the API now applies to a change too).
    apiRequest.mockResolvedValue({
      ok: false,
      status: 400,
      error: {
        error: 'validation',
        message: 'The password was not changed.',
        fields: { new_password: 'must not contain your username or e-mail' },
      },
      setCookie: null,
    });
    const en = await changePasswordAction('en', null, form(ENTRIES));
    expect(en).toMatchObject({ fields: { new_password: t('en', 'account.password.rules') } });
    expect(t('en', 'account.password.rules')).toMatch(/10 characters/);
    expect(t('en', 'account.password.rules')).toMatch(/current password/);
    expect(t('en', 'account.password.rules')).toMatch(/username or e-mail/);
    expect(t('fa', 'account.password.rules')).toContain('۱۰');
    expect(t('fa', 'account.password.rules')).toContain('نام کاربری');
    expect(t('fa', 'account.password.rules')).toContain('ایمیل');
  });

  it('passes a rate-limit refusal through as the sign-in form does', async () => {
    apiRequest.mockResolvedValue({
      ok: false,
      status: 429,
      error: { error: 'rate_limited', message: 'Too many attempts. Try again in 12 minutes.' },
      setCookie: null,
    });
    const state = await changePasswordAction('en', null, form(ENTRIES));

    expect(state).toEqual({ ok: false, message: 'Too many attempts. Try again in 12 minutes.' });
  });
});
