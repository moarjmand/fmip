'use server';

import { apiFieldWords, apiWords } from '@/lib/api-words';
import type {
  ChangePasswordRequest,
  DeleteAccountRequest,
  FollowRequest,
  FollowingResponse,
  LoginRequest,
  OwnOrderRequest,
  OwnProfile,
  RegisterRequest,
  SessionResponse,
  SetViewingTerritoryRequest,
  UpdatePrivacyRequest,
  ViewingTerritoryResponse,
  UpdateProfileRequest,
} from '@fmip/contracts';
import { signupSource } from '@fmip/contracts';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  type ApiResult,
  apiRequest,
  fetchCompetitionDirectory,
  fetchFollowing,
  savePendingPick,
} from './api';
import { stepHref } from './first-run';
import { applyGuestChoices } from './first-run-actions';
import { afterRegistration, readInviter } from './invite';
import { offeredNow } from './language-hold';
import { moved, orderedLeagues } from './league-order';
import { pickFromReturnPath } from './pick';
import { registrationDisplayName, registrationLanguage, registrationRefusal } from './register';
import { RETURN_PARAM, safeReturnPath } from './return-to';
import { applyApiSetCookie, readerAddress, sessionCookieHeader } from './session';
import { SESSION_COOKIE, parseSessionSetCookie } from './set-cookie';
import { SIGNUP_ENTRY_FIELD, SIGNUP_REFERRER_FIELD } from './signup-source';
import { reconcileThemeAtSignIn } from './theme-cookie';
import { territoryName } from './territory';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { type MessageKey, interpolate, t } from '@/i18n/messages';

/**
 * What a form gets back. `null` before the first submit; `ok: true` for an
 * action that stays on the page; field errors come straight from the API's
 * `ApiError.fields`, so the web app never re-implements a validation rule.
 */
export type ActionState =
  | null
  | { ok: true; message?: string }
  | {
      ok: false;
      message: string;
      fields?: Record<string, string>;
      /** T-907 (D-108): the API answered `forbidden` -- not a form to fix. */
      refused?: true;
    };

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value : '';
}

/** A sentence in the reader's language (T-1306); an unknown locale reads English. */
function say(locale: string, key: MessageKey, params: Record<string, string> = {}): string {
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return interpolate(t(resolved, key), params);
}

/**
 * A refusal, in the reader's language where the words are ours. The API's own
 * `error.message` and field errors are shown in the reader's language where
 * the catalogue has them (T-2107, `apiWords`), otherwise as the API wrote them.
 */
function failure<T>(locale: string, result: Extract<ApiResult<T>, { ok: false }>): ActionState {
  if (result.status === 0) {
    return { ok: false, message: say(locale, 'auth.unreachable') };
  }
  const message = result.error?.message;
  return {
    ok: false,
    message:
      message === undefined
        ? say(locale, 'auth.failed', { status: String(result.status) })
        : apiWords(locale, message),
    ...(result.error?.fields ? { fields: apiFieldWords(locale, result.error.fields) } : {}),
  };
}

/**
 * Saves the outcome a guest chose before creating the account, as the new
 * member's pending pick (T-1740, D-361). `next` is the return address
 * `safeReturnPath` already accepted; only the exact address the pick control
 * writes names a match and an outcome (`pickFromReturnPath`), and anything
 * else saves nothing. The session is the one the registration just made.
 *
 * Best effort, like the guest's first-run choices: a pick the API refuses (the
 * match kicked off while the form was open, the API is unreachable) is not
 * worth failing a registration over. The member then lands on the match with
 * the outcome still marked from the address and not saved, and the control
 * says so.
 */
async function keepChosenOutcome(
  locale: string,
  next: string | null,
  setCookie: string | null,
): Promise<void> {
  const chosen = pickFromReturnPath(locale, next);
  const session = parseSessionSetCookie(setCookie);
  if (chosen === null || session === null || session.value === '') return;
  await savePendingPick(
    chosen.fixtureId,
    chosen.outcome,
    `${SESSION_COOKIE}=${encodeURIComponent(session.value)}`,
  );
}

export async function registerAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const username = text(formData, 'username');
  const body: RegisterRequest = {
    username,
    // The form asks for neither (T-1737, D-358): the display name is the
    // username until the member changes it in Settings, and the language is
    // the page's own when the product offers it.
    display_name: registrationDisplayName(text(formData, 'display_name'), username),
    email: text(formData, 'email'),
    password: text(formData, 'password'),
    country_id: text(formData, 'country_id'),
    preferred_language: registrationLanguage(locale, await offeredNow()),
    timezone: text(formData, 'timezone'),
    accept_rules: formData.get('accept_rules') === 'on',
    // Where the sign-up started (T-1821, D-415), as the register page read it;
    // the API normalises it again and only adds it to a monthly count.
    source: signupSource({
      entry: text(formData, SIGNUP_ENTRY_FIELD),
      referrer_host: text(formData, SIGNUP_REFERRER_FIELD) || null,
    }),
  };
  const result = await apiRequest<SessionResponse>('/auth/register', {
    method: 'POST',
    body,
    clientIp: await readerAddress(),
  });
  if (!result.ok) {
    // Sign-ups closed by the switch (T-1970): said in the reader's language,
    // above the form, with no field marked as wrong.
    const refusal = registrationRefusal(result.error);
    if (refusal !== null) return { ok: false, message: say(locale, refusal) };
    const refused = failure(locale, result);
    // The list has no preselected country (T-1480): an unchosen one is said in
    // our words, not the API's. The API is asked all the same, so every field
    // to fix is named at once and not one a time (T-2273).
    if (body.country_id === '' && refused?.ok === false && refused.fields !== undefined) {
      const choose = say(locale, 'auth.register.countryRequired');
      const only = Object.keys(refused.fields).every((name) => name === 'country_id');
      return {
        ...refused,
        ...(only ? { message: choose } : {}),
        fields: { ...refused.fields, country_id: choose },
      };
    }
    return refused;
  }

  await applyApiSetCookie(result.setCookie);
  // A guest's first-run choices become the account's (T-620).
  const firstRunDone = await applyGuestChoices(result.setCookie, 'sign_up');
  // So is the theme this browser chose (T-602).
  await reconcileThemeAtSignIn(result.setCookie);
  // Through a member's invite link, the new member lands on the inviter's
  // profile and its friend-request control; nothing is sent for them (T-522).
  const inviter = readInviter(text(formData, 'invited_by') || undefined);
  // The page the guest was on its way to wins (T-1736, D-358): it is what they
  // asked for. The field is read by the same rule as the query it came from.
  const next = safeReturnPath(locale, text(formData, RETURN_PARAM));
  // When that page is a match with an outcome chosen, the outcome is saved
  // with the new account as a pending pick (T-1740, D-361): the first thing
  // the guest did is not thrown away, and it counts once they confirm their
  // email address before kick-off.
  await keepChosenOutcome(locale, next, result.setCookie);
  const destination = next ?? afterRegistration(locale, result.data.user.username, inviter);
  // A new member is offered the first run once, and then goes where they were going.
  redirect(firstRunDone ? destination : stepHref(locale, 'language', destination));
}

export async function loginAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const body: LoginRequest = {
    identifier: text(formData, 'identifier'),
    password: text(formData, 'password'),
  };

  const result = await apiRequest<SessionResponse>('/auth/login', {
    method: 'POST',
    body,
    clientIp: await readerAddress(),
  });
  if (!result.ok) return failure(locale, result);

  await applyApiSetCookie(result.setCookie);
  // Choices made as a guest reach an account that never did the first run (T-620).
  await applyGuestChoices(result.setCookie, 'sign_in');
  // The account's theme reaches this browser, or this browser's an account that never chose (T-602).
  await reconcileThemeAtSignIn(result.setCookie);
  // Back to the page that asked for the sign-in (T-1736, D-358), else the profile.
  redirect(
    safeReturnPath(locale, text(formData, RETURN_PARAM)) ??
      `/${locale}/u/${encodeURIComponent(result.data.user.username)}`,
  );
}

export async function logoutAction(locale: string): Promise<void> {
  const result = await apiRequest<null>('/auth/logout', {
    method: 'POST',
    cookie: await sessionCookieHeader(),
  });
  // Clear our copy whatever the API said: a cookie for a dead session is
  // only a way to look signed in without being so.
  await applyApiSetCookie(result.setCookie ?? 'fmip_session=; Max-Age=0');
  redirect(`/${locale}`);
}

/**
 * Settings -> Delete my account (T-812, D-094). The password and the username
 * typed again go to the API, which decides both; a wrong one comes back as a
 * field error on that field. On success every session is already gone, so our
 * copy of the cookie is cleared and the member lands on the page that says so.
 */
export async function deleteAccountAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const body: DeleteAccountRequest = {
    password: text(formData, 'password'),
    confirm: text(formData, 'confirm'),
  };
  const result = await apiRequest<null>('/auth/account/delete', {
    method: 'POST',
    body,
    cookie: await sessionCookieHeader(),
    // The password check is held to the sign-in ceilings, per address too (T-811).
    clientIp: await readerAddress(),
  });
  if (!result.ok) return failure(locale, result);

  await applyApiSetCookie(result.setCookie ?? 'fmip_session=; Max-Age=0');
  redirect(`/${locale}/account-deleted`);
}

/**
 * Settings -> Change password (T-2000). The two new entries must match here,
 * before anything is sent; the current password and the new one's rules are
 * the API's, which signs every other session out and keeps this one. A wrong
 * current password or a refused new one is said in the reader's language.
 */
export async function changePasswordAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const body: ChangePasswordRequest = {
    current_password: text(formData, 'current_password'),
    new_password: text(formData, 'new_password'),
  };
  if (body.new_password !== text(formData, 'new_password_repeat')) {
    const mismatch = say(locale, 'account.password.mismatch');
    return { ok: false, message: mismatch, fields: { new_password_repeat: mismatch } };
  }
  const result = await apiRequest<null>('/auth/password/change', {
    method: 'POST',
    body,
    cookie: await sessionCookieHeader(),
    // The current password is held to the sign-in ceilings, per address too.
    clientIp: await readerAddress(),
  });
  if (!result.ok && result.status === 400 && result.error?.fields !== undefined) {
    const fields: Record<string, string> = {};
    if ('current_password' in result.error.fields) {
      fields.current_password = say(locale, 'account.password.wrong');
    }
    if ('new_password' in result.error.fields) {
      fields.new_password = say(locale, 'account.password.rules');
    }
    return { ok: false, message: say(locale, 'account.password.notChanged'), fields };
  }
  if (!result.ok) return failure(locale, result);

  return { ok: true, message: say(locale, 'account.password.changed') };
}

export async function forgotPasswordAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const result = await apiRequest<{ accepted: true }>('/auth/password/forgot', {
    method: 'POST',
    body: { email: text(formData, 'email') },
    clientIp: await readerAddress(),
  });
  if (!result.ok) return failure(locale, result);

  return {
    ok: true,
    message: say(locale, 'auth.forgot.sent'),
  };
}

export async function resetPasswordAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const result = await apiRequest<{ reset: true }>('/auth/password/reset', {
    method: 'POST',
    body: { token: text(formData, 'token'), password: text(formData, 'password') },
    clientIp: await readerAddress(),
  });
  // A refused new password, in the reader's language (T-2003): the API holds
  // it to the registration rule for the account behind the link, and the
  // link stays usable for a better one.
  if (!result.ok && result.error?.error === 'validation' && result.error.fields?.password) {
    return {
      ok: false,
      message: say(locale, 'account.password.notChanged'),
      fields: { password: say(locale, 'auth.reset.rules') },
    };
  }
  if (!result.ok) return failure(locale, result);

  redirect(`/${locale}/login?reset=1`);
}

export async function updateProfileAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const bio = text(formData, 'bio');
  const avatar = text(formData, 'avatar_url');
  const body: UpdateProfileRequest = {
    display_name: text(formData, 'display_name'),
    bio: bio.trim() === '' ? null : bio,
    avatar_url: avatar.trim() === '' ? null : avatar,
  };

  const result = await apiRequest<OwnProfile>('/me/profile', {
    method: 'PATCH',
    body,
    cookie: await sessionCookieHeader(),
  });
  if (!result.ok) return failure(locale, result);

  revalidatePath(`/${locale}/settings`);
  revalidatePath(`/${locale}/u/${result.data.profile.username}`);
  return { ok: true, message: say(locale, 'settingsPage.profileSaved') };
}

export async function updatePrivacyAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const body: UpdatePrivacyRequest = {
    profile_visibility: text(
      formData,
      'profile_visibility',
    ) as UpdatePrivacyRequest['profile_visibility'],
    prediction_history_visibility: text(
      formData,
      'prediction_history_visibility',
    ) as UpdatePrivacyRequest['prediction_history_visibility'],
  };

  const result = await apiRequest<OwnProfile>('/me/privacy', {
    method: 'PATCH',
    body,
    cookie: await sessionCookieHeader(),
  });
  if (!result.ok) return failure(locale, result);

  revalidatePath(`/${locale}/settings`);
  return { ok: true, message: say(locale, 'settingsPage.privacySaved') };
}

// --- the viewing territory (T-312) --------------------------------------------

/**
 * Chosen by the member on the settings page. An empty choice clears it, after
 * which the surfaces ask again; nothing here guesses from the browser.
 */
export async function setTerritoryAction(
  locale: string,
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const code = text(formData, 'code');
  const result = await apiRequest<ViewingTerritoryResponse>('/me/territory', {
    method: 'PUT',
    body: { code: code === '' ? null : code } satisfies SetViewingTerritoryRequest,
    cookie: await sessionCookieHeader(),
  });
  if (!result.ok) return failure(locale, result);

  revalidatePath(`/${locale}/settings`);
  const chosen = result.data.viewing_territory;
  return {
    ok: true,
    message:
      chosen.state === 'chosen'
        ? say(locale, 'settingsPage.territory.set', {
            territory: territoryName(locale, chosen.territory),
          })
        : say(locale, 'settingsPage.territory.cleared'),
  };
}

// --- following (T-042) -------------------------------------------------------

/** Follow (or set the favourite flag on) one entity, from a button or a picker form. */
export async function followAction(locale: string, formData: FormData): Promise<void> {
  const type = text(formData, 'entity_type');
  const id = text(formData, 'entity_id');
  const favouriteField = formData.get('favourite');
  const body: FollowRequest =
    favouriteField === null ? {} : { favourite: favouriteField === 'true' };

  if (id !== '') {
    await apiRequest<FollowingResponse>(
      `/me/following/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
      { method: 'PUT', body, cookie: await sessionCookieHeader() },
    );
  }
  revalidatePath(`/${locale}/settings`);
  // The Following page offers these buttons too when nothing is followed (T-622).
  revalidatePath(`/${locale}/following`);
  // The match centre offers one for the match itself (T-945).
  if (type === 'fixture') revalidatePath(`/${locale}/match/${id}`);
  // The competition page's band offers one for the competition (T-1385).
  if (type === 'competition') revalidatePath(`/${locale}/competition/${id}`);
  // The club and player pages' bands offer one too (T-1386).
  if (type === 'team') revalidatePath(`/${locale}/team/${id}`);
  if (type === 'person') revalidatePath(`/${locale}/player/${id}`);
}

export async function unfollowAction(locale: string, formData: FormData): Promise<void> {
  const type = text(formData, 'entity_type');
  const id = text(formData, 'entity_id');

  await apiRequest<FollowingResponse>(
    `/me/following/${encodeURIComponent(type)}/${encodeURIComponent(id)}`,
    { method: 'DELETE', cookie: await sessionCookieHeader() },
  );
  revalidatePath(`/${locale}/settings`);
  if (type === 'fixture') revalidatePath(`/${locale}/match/${id}`);
  if (type === 'competition') revalidatePath(`/${locale}/competition/${id}`);
  if (type === 'team') revalidatePath(`/${locale}/team/${id}`);
  if (type === 'person') revalidatePath(`/${locale}/player/${id}`);
}

/**
 * The member's own order of leagues (T-2424, D-653). A button says only which
 * league goes up or down, and the move is made on the order as it is now, so
 * quick presses add up and a page open since yesterday undoes nothing. `reset`
 * gives the member's order up.
 */
export async function orderLeaguesAction(locale: string, formData: FormData): Promise<void> {
  const cookie = await sessionCookieHeader();
  const order =
    text(formData, 'reset') !== ''
      ? []
      : await orderAfterMove(cookie, text(formData, 'league'), text(formData, 'move'));
  if (order !== null) {
    await apiRequest<FollowingResponse>('/me/competition-order', {
      method: 'PUT',
      body: { competition_ids: order } satisfies OwnOrderRequest,
      cookie,
    });
  }
  revalidatePath(`/${locale}/settings`);
}

/** Null where there is no such move, or the order it starts from cannot be read. */
async function orderAfterMove(
  cookie: string | undefined,
  league: string,
  move: string,
): Promise<string[] | null> {
  const [following, directory] = await Promise.all([
    fetchFollowing(cookie),
    fetchCompetitionDirectory(),
  ]);
  if (following === null || !directory.ok || (move !== 'up' && move !== 'down')) return null;
  const stated = directory.data.competitions.map(({ id }) => id);
  const ids = orderedLeagues(following, stated).map(({ entity_id }) => entity_id);
  const at = ids.indexOf(league);
  return moved(ids, at, move === 'up' ? at - 1 : at + 1);
}
