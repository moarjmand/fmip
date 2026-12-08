import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * E-mail addresses and passwords are Latin whatever the page's language
 * (T-1737, D-358): `latin: true` makes the shared form run them left to right
 * on a Persian page (`action-form.spec.tsx` proves the attributes). Login and
 * register already asked; forgot-password and change-password did not, so the
 * Persian forgot page rendered the address with `dir=""` (T-2031,
 * des-2026-12-06-03). These read the source, as `register-defaults.spec.ts`
 * does: the pages are server code with a live API behind them.
 */
const read = (...parts: string[]) =>
  readFileSync(join(__dirname, '..', 'app', '[locale]', ...parts), 'utf8');

/** The field object a page hands the form, from its `name:` to its closing brace. */
function field(source: string, name: string): string {
  const match = new RegExp(`name: '${name}',[^}]*}`).exec(source);
  return match?.[0] ?? '';
}

describe('Latin account fields', () => {
  it('runs the forgot-password e-mail left to right', () => {
    expect(field(read('forgot-password', 'page.tsx'), 'email')).toContain('latin: true');
  });

  it('runs the three change-password fields left to right, as login does', () => {
    const settings = read('settings', 'page.tsx');
    for (const name of ['current_password', 'new_password', 'new_password_repeat']) {
      expect(field(settings, name), name).toContain('latin: true');
    }
    expect(field(read('login', 'page.tsx'), 'password')).toContain('latin: true');
  });
});
