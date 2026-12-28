import { formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { type MessageKey, interpolate, message } from '@/i18n/messages';

/**
 * The identity API's refusals in the reader's language (T-2107). The API
 * writes its `message` and its field errors in English, and the sign-in and
 * sign-up forms used to show them as they came, so a Persian page read "at
 * least 10 characters". Each sentence the identity API writes is matched here
 * to a catalogue key; where the reader's language has a translation it is
 * used, with any number in the reader's digits. Anything not matched, or
 * matched with no translation yet, is shown exactly as the API wrote it, so an
 * English page does not change and a new API sentence is never hidden.
 */

type Rule = { pattern: RegExp; key: MessageKey; param?: string };

const RULES: readonly Rule[] = [
  { pattern: /^The request is not valid\.$/, key: 'auth.api.invalid' },
  { pattern: /^Already taken\.$/, key: 'auth.api.taken' },
  { pattern: /^The identifier or password is not right\.$/, key: 'auth.api.badCredentials' },
  {
    pattern: /^This link is invalid, has expired, or was already used\.$/,
    key: 'auth.api.badLink',
  },
  { pattern: /^The password was not changed\.$/, key: 'auth.api.passwordNotChanged' },
  { pattern: /^Sign in to continue\.$/, key: 'auth.api.signIn' },
  {
    pattern: /^Too many attempts\. Try again in (\d+) minutes?\.$/,
    key: 'auth.api.tooMany',
    param: 'minutes',
  },
  { pattern: /^required$/, key: 'auth.api.field.required' },
  { pattern: /^at least (\d+) characters$/, key: 'auth.api.field.atLeast', param: 'count' },
  { pattern: /^at most (\d+) characters$/, key: 'auth.api.field.atMost', param: 'count' },
  { pattern: /^must not contain your username or e-mail$/, key: 'auth.api.field.notIdentity' },
  { pattern: /^must be an e-mail address$/, key: 'auth.api.field.email' },
  {
    pattern: /^3 to 20 characters: lower-case letters, digits, underscore$/,
    key: 'auth.api.field.username',
  },
  { pattern: /^1 to 50 characters$/, key: 'auth.api.field.displayName' },
  {
    pattern: /^names that begin with this word are kept; choose another$/,
    key: 'auth.api.field.nameKept',
  },
  { pattern: /^the platform rules must be accepted$/, key: 'auth.api.field.rules' },
  { pattern: /^must be a country id$/, key: 'auth.api.field.country' },
  { pattern: /^unknown country$/, key: 'auth.api.field.unknownCountry' },
  {
    pattern: /^must be an IANA time zone such as Asia\/Tehran$/,
    key: 'auth.api.field.timezone',
  },
  { pattern: /^already taken$/, key: 'auth.api.field.taken' },
  { pattern: /^is not right$/, key: 'auth.api.field.notRight' },
  { pattern: /^must differ from the current password$/, key: 'auth.api.field.differ' },
];

/** One API sentence in the reader's language, or as the API wrote it. */
export function apiWords(locale: string, text: string): string {
  const reader: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  if (reader === DEFAULT_LOCALE) return text;
  for (const rule of RULES) {
    const match = rule.pattern.exec(text);
    if (match === null) continue;
    const resolved = message(reader, rule.key);
    if (resolved.status !== 'translated') return text;
    const params: Record<string, string> =
      rule.param === undefined || match[1] === undefined
        ? {}
        : { [rule.param]: formatNumber(reader, Number(match[1])) };
    return interpolate(resolved.text, params);
  }
  return text;
}

/** Every field error of a refusal, each in the reader's language where it can be. */
export function apiFieldWords(
  locale: string,
  fields: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).map(([name, text]) => [name, apiWords(locale, text)]),
  );
}
