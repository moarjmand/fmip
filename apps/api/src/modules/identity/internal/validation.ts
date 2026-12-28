import type {
  AcceptPlatformRulesRequest,
  ChangePasswordRequest,
  DataExportRequest,
  DeleteAccountRequest,
  ForgotPasswordRequest,
  LoginRequest,
  RegisterRequest,
  ResetPasswordRequest,
  VerifyEmailRequest,
} from '@fmip/contracts';
import { signupSource } from '@fmip/contracts';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './password';
import { isWellFormedToken } from './tokens';
import { isRobotName, NAME_IS_KEPT } from '../../../text/robot-name';
import { trimInvisible } from '../../../text/visible-text';

/**
 * Request validation, by hand and per field, producing the `fields` map the
 * `ApiError` contract promises. Normalisation happens here too (lower-cased
 * username and e-mail) so the service and the database see one spelling.
 */

export type Validated<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

export const USERNAME = /^[a-z0-9_]{3,20}$/;
/**
 * An ordinary address: one `@`, a dotted domain, and none of the characters
 * that only a quoted, commented or grouped address needs (`"` `(` `)` `,` `:`
 * `;` `<` `>` `[` `]` `\`) in the local part (T-2000). An apostrophe stays allowed.
 *
 * The domain is ASCII letters, digits and hyphens in two or more non-empty
 * labels: no trailing dot, no empty label, no non-ASCII (T-2069, D-506,
 * sec-2026-12-10-02), so `gmail.com.`, `gmail..com` and a full-width
 * `ｇｍａｉｌ.com` can never be a second spelling of one mailbox. An
 * internationalised domain is typed in its punycode (`xn--`) form.
 */
export const EMAIL = /^[^@\s"(),:;<>[\]\\]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
export const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TIMEZONES = new Set<string>(Intl.supportedValuesOf('timeZone'));
// The runtime's list omits the aliases people actually type.
TIMEZONES.add('UTC');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Password rules: length, and not trivially derived from the account's own
 * identifiers. Anything cleverer (breach lists) is a later, networked check.
 */
export function passwordProblem(
  password: string | undefined,
  identifiers: readonly string[] = [],
): string | undefined {
  if (password === undefined) return 'required';
  if (password.length < PASSWORD_MIN_LENGTH) return `at least ${PASSWORD_MIN_LENGTH} characters`;
  if (password.length > PASSWORD_MAX_LENGTH) return `at most ${PASSWORD_MAX_LENGTH} characters`;

  const lowered = password.toLowerCase();
  for (const identifier of identifiers) {
    const needle = identifier.toLowerCase();
    if (needle.length >= 3 && lowered.includes(needle))
      return 'must not contain your username or e-mail';
  }

  return undefined;
}

/**
 * The registration rule held against an existing account (T-2000, T-2003):
 * not built from its username or the local part of its address. The
 * signed-in change and the e-mailed reset both ask this.
 */
export function accountPasswordProblem(
  password: string,
  account: { username: string; email: string },
): string | undefined {
  return passwordProblem(password, [account.username, account.email.split('@')[0] ?? '']);
}

export function validateRegister(body: unknown): Validated<RegisterRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const username = str(body.username)?.trim().toLowerCase();
  if (username === undefined || !USERNAME.test(username)) {
    fields.username = '3 to 20 characters: lower-case letters, digits, underscore';
  } else if (isRobotName(username)) {
    fields.username = NAME_IS_KEPT;
  }

  // Invisible characters alone are no name (T-2079).
  const displayNameRaw = str(body.display_name);
  const displayName = displayNameRaw === undefined ? undefined : trimInvisible(displayNameRaw);
  if (displayName === undefined || displayName.length < 1 || displayName.length > 50) {
    fields.display_name = '1 to 50 characters';
  } else if (isRobotName(displayName)) {
    fields.display_name = NAME_IS_KEPT;
  }

  const email = str(body.email)?.trim().toLowerCase();
  if (email === undefined || email.length > 254 || !EMAIL.test(email)) {
    fields.email = 'must be an e-mail address';
  }

  const password = str(body.password);
  const localPart = email?.split('@')[0];
  const problem = passwordProblem(
    password,
    [username, localPart].filter((v): v is string => v !== undefined),
  );
  if (problem !== undefined) fields.password = problem;

  const countryId = str(body.country_id);
  if (countryId === undefined || !UUID.test(countryId)) fields.country_id = 'must be a country id';

  const language = str(body.preferred_language)?.trim();
  if (language === undefined || !LANGUAGE_TAG.test(language)) {
    fields.preferred_language = 'must be a language tag such as en';
  }

  const timezone = str(body.timezone)?.trim();
  if (timezone === undefined || !TIMEZONES.has(timezone)) {
    fields.timezone = 'must be an IANA time zone such as Asia/Tehran';
  }

  if (body.accept_rules !== true) fields.accept_rules = 'the platform rules must be accepted';

  if (Object.keys(fields).length > 0) return { ok: false, fields };

  return {
    ok: true,
    value: {
      username: username as string,
      display_name: displayName as string,
      email: email as string,
      password: password as string,
      country_id: countryId as string,
      preferred_language: language as string,
      timezone: timezone as string,
      accept_rules: true,
      // Never a reason to refuse a sign-up: malformed is counted as `none` (T-1821, D-415).
      source: signupSource(body.source),
    },
  };
}

export function validateLogin(body: unknown): Validated<LoginRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const identifier = str(body.identifier)?.trim().toLowerCase();
  if (identifier === undefined || identifier === '' || identifier.length > 254) {
    fields.identifier = 'required';
  }

  const password = str(body.password);
  if (password === undefined || password === '' || password.length > PASSWORD_MAX_LENGTH) {
    fields.password = 'required';
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { identifier: identifier as string, password: password as string } };
}

export function validateToken(body: unknown): Validated<VerifyEmailRequest> {
  if (!isRecord(body) || !isWellFormedToken(body.token)) {
    return { ok: false, fields: { token: 'required' } };
  }
  return { ok: true, value: { token: body.token } };
}

export function validateForgotPassword(body: unknown): Validated<ForgotPasswordRequest> {
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const email = str(body.email)?.trim().toLowerCase();
  if (email === undefined || email.length > 254 || !EMAIL.test(email)) {
    return { ok: false, fields: { email: 'must be an e-mail address' } };
  }
  return { ok: true, value: { email } };
}

export function validateResetPassword(body: unknown): Validated<ResetPasswordRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  if (!isWellFormedToken(body.token)) fields.token = 'required';

  const password = str(body.password);
  const problem = passwordProblem(password);
  if (problem !== undefined) fields.password = problem;

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { token: body.token as string, password: password as string } };
}

/**
 * `POST /auth/password/change` (T-2000). The new password by the rules a
 * reset uses, and not the current one again; whether the current one is right
 * is the service's question, asked under the sign-in ceilings.
 */
export function validateChangePassword(body: unknown): Validated<ChangePasswordRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const current = str(body.current_password);
  if (current === undefined || current === '' || current.length > PASSWORD_MAX_LENGTH) {
    fields.current_password = 'required';
  }
  const next = str(body.new_password);
  const problem = passwordProblem(next);
  if (problem !== undefined) fields.new_password = problem;
  else if (next === current) fields.new_password = 'must differ from the current password';

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: { current_password: current as string, new_password: next as string },
  };
}

/**
 * `POST /auth/account/delete` (T-812). Shape only: whether the password is
 * right and whether `confirm` is the member's own username are the service's
 * questions, because only the service knows who is asking.
 */
export function validateDeleteAccount(body: unknown): Validated<DeleteAccountRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const password = str(body.password);
  if (password === undefined || password === '' || password.length > PASSWORD_MAX_LENGTH) {
    fields.password = 'required';
  }
  const confirm = str(body.confirm)?.trim().toLowerCase();
  if (confirm === undefined || confirm === '' || confirm.length > 254) fields.confirm = 'required';

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { password: password as string, confirm: confirm as string } };
}

/** `POST /auth/account/export` (T-846). Shape only: whether the password is right is the service's. */
export function validateDataExport(body: unknown): Validated<DataExportRequest> {
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };
  const password = str(body.password);
  if (password === undefined || password === '' || password.length > PASSWORD_MAX_LENGTH) {
    return { ok: false, fields: { password: 'required' } };
  }
  return { ok: true, value: { password } };
}

/** `platform-rules@` and a three-part version number (T-931, D-113). */
const RULES_VERSION = /^platform-rules@\d{1,6}\.\d{1,6}\.\d{1,6}$/;

export function validateAcceptRules(body: unknown): Validated<AcceptPlatformRulesRequest> {
  if (!isRecord(body) || typeof body.version !== 'string' || !RULES_VERSION.test(body.version)) {
    return { ok: false, fields: { version: 'must be a platform-rules version' } };
  }
  return { ok: true, value: { version: body.version } };
}
