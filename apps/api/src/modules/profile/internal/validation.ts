import { TERRITORY_CODE, type SetViewingTerritoryRequest } from '@fmip/contracts';
import {
  OWN_ORDER_MAX,
  type OwnOrderRequest,
  CONTRAST_PREFERENCES,
  type FollowRequest,
  MOTION_PREFERENCES,
  PRIVACY_VISIBILITIES,
  type PrivacyVisibility,
  TEXT_SIZE_PREFERENCES,
  THEME_PREFERENCES,
  type UpdatePreferencesRequest,
  type UpdatePrivacyRequest,
  type UpdateProfileRequest,
} from '@fmip/contracts';
import { trimInvisible } from '../../../text/visible-text';

export type Validated<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

export const BIO_MAX_LENGTH = 500;
const HTTP_URL = /^https?:\/\/[^\s]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Partial update: absent fields are left alone, `null` clears, anything else must validate. */
export function validateUpdateProfile(body: unknown): Validated<UpdateProfileRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const value: UpdateProfileRequest = {};

  if ('display_name' in body) {
    // Invisible characters alone are no name (T-2079).
    const name =
      typeof body.display_name === 'string' ? trimInvisible(body.display_name) : undefined;
    if (name === undefined || name.length < 1 || name.length > 50) {
      fields.display_name = '1 to 50 characters';
    } else {
      value.display_name = name;
    }
  }

  if ('bio' in body) {
    if (body.bio === null) {
      value.bio = null;
    } else if (typeof body.bio !== 'string' || body.bio.length > BIO_MAX_LENGTH) {
      fields.bio = `at most ${BIO_MAX_LENGTH} characters`;
    } else {
      value.bio = body.bio.trim() === '' ? null : body.bio.trim();
    }
  }

  if ('avatar_url' in body) {
    if (body.avatar_url === null) {
      value.avatar_url = null;
    } else if (
      typeof body.avatar_url !== 'string' ||
      body.avatar_url.length > 2000 ||
      !HTTP_URL.test(body.avatar_url)
    ) {
      fields.avatar_url = 'must be an http(s) URL';
    } else {
      value.avatar_url = body.avatar_url;
    }
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (Object.keys(value).length === 0) return { ok: false, fields: { body: 'nothing to update' } };
  return { ok: true, value };
}

function visibility(value: unknown): PrivacyVisibility | undefined {
  return typeof value === 'string' && (PRIVACY_VISIBILITIES as readonly string[]).includes(value)
    ? (value as PrivacyVisibility)
    : undefined;
}

export function validateUpdatePrivacy(body: unknown): Validated<UpdatePrivacyRequest> {
  const fields: Record<string, string> = {};
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  const value: UpdatePrivacyRequest = {};
  const allowed = PRIVACY_VISIBILITIES.join(', ');

  for (const key of ['profile_visibility', 'prediction_history_visibility'] as const) {
    if (!(key in body)) continue;
    const v = visibility(body[key]);
    if (v === undefined) fields[key] = `must be one of ${allowed}`;
    else value[key] = v;
  }

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  if (Object.keys(value).length === 0) return { ok: false, fields: { body: 'nothing to update' } };
  return { ok: true, value };
}

/** `PUT /me/following/:type/:id` body: an optional favourite flag, nothing else. */
/**
 * A field that must be one of a fixed list (T-621): its value when it is,
 * `undefined` when the body leaves it out, and a message in `fields` when it
 * is present but not one of them.
 */
function oneOf<T extends string>(
  body: Record<string, unknown>,
  name: string,
  allowed: readonly T[],
  fields: Record<string, string>,
): T | undefined {
  if (!(name in body)) return undefined;
  const raw = body[name];
  const found = allowed.find((known) => known === raw);
  if (found === undefined) fields[name] = `must be one of ${allowed.join(', ')}`;
  return found;
}

/** The same rules registration applies (identity's validation), kept here for this boundary. */
export const LANGUAGE_TAG = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const TIMEZONES = new Set<string>([...Intl.supportedValuesOf('timeZone'), 'UTC']);

/**
 * `PATCH /me/preferences` (T-620): language and time zone, each optional, and
 * the colour theme (T-602), one of `THEME_PREFERENCES`, and text size,
 * contrast and motion (T-621), each one of its own list. Nothing else.
 */
export function validateUpdatePreferences(body: unknown): Validated<UpdatePreferencesRequest> {
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };
  const fields: Record<string, string> = {};
  const value: UpdatePreferencesRequest = {};

  if ('preferred_language' in body) {
    const raw = body.preferred_language;
    if (typeof raw !== 'string' || !LANGUAGE_TAG.test(raw.trim())) {
      fields.preferred_language = 'must be a language tag such as en';
    } else value.preferred_language = raw.trim();
  }
  if ('timezone' in body) {
    const raw = body.timezone;
    if (typeof raw !== 'string' || !TIMEZONES.has(raw.trim())) {
      fields.timezone = 'must be an IANA time zone such as Asia/Tehran';
    } else value.timezone = raw.trim();
  }
  if ('theme' in body) {
    const raw = body.theme;
    const theme = THEME_PREFERENCES.find((known) => known === raw);
    if (theme === undefined) fields.theme = `must be one of ${THEME_PREFERENCES.join(', ')}`;
    else value.theme = theme;
  }
  const textSize = oneOf(body, 'text_size', TEXT_SIZE_PREFERENCES, fields);
  if (textSize !== undefined) value.text_size = textSize;
  const contrast = oneOf(body, 'contrast', CONTRAST_PREFERENCES, fields);
  if (contrast !== undefined) value.contrast = contrast;
  const motion = oneOf(body, 'motion', MOTION_PREFERENCES, fields);
  if (motion !== undefined) value.motion = motion;
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value };
}

/** `PUT /me/territory`: a two-letter code (any case) or `null` to clear. Nothing else. */
export function validateSetTerritory(body: unknown): Validated<SetViewingTerritoryRequest> {
  if (!isRecord(body) || !('code' in body)) {
    return { ok: false, fields: { code: 'is required (a territory code, or null to clear)' } };
  }
  const raw = body.code;
  if (raw === null) return { ok: true, value: { code: null } };
  if (typeof raw !== 'string' || !TERRITORY_CODE.test(raw.trim().toUpperCase())) {
    return { ok: false, fields: { code: 'must be an ISO 3166-1 alpha-2 code' } };
  }
  return { ok: true, value: { code: raw.trim().toUpperCase() } };
}

export function validateFollow(body: unknown): Validated<FollowRequest> {
  if (body === undefined || body === null || body === '') return { ok: true, value: {} };
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };

  if ('favourite' in body && typeof body.favourite !== 'boolean') {
    return { ok: false, fields: { favourite: 'must be true or false' } };
  }

  return {
    ok: true,
    value: typeof body.favourite === 'boolean' ? { favourite: body.favourite } : {},
  };
}

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** `PUT /me/competition-order` (T-2423): the whole order, each competition once. */
export function validateCompetitionOrder(body: unknown): Validated<OwnOrderRequest> {
  if (!isRecord(body)) return { ok: false, fields: { body: 'must be a JSON object' } };
  const raw = body.competition_ids;
  if (
    !Array.isArray(raw) ||
    !raw.every((id): id is string => typeof id === 'string' && ID.test(id))
  ) {
    return { ok: false, fields: { competition_ids: 'must be a list of competition ids' } };
  }
  const ids = raw.map((id) => id.toLowerCase());
  if (ids.length > OWN_ORDER_MAX) {
    return { ok: false, fields: { competition_ids: `must be at most ${OWN_ORDER_MAX}` } };
  }
  if (new Set(ids).size !== ids.length) {
    return { ok: false, fields: { competition_ids: 'must name each competition once' } };
  }
  return { ok: true, value: { competition_ids: ids } };
}
