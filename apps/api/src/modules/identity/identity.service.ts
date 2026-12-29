import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AuthUser,
  ChangePasswordRequest,
  DataExport,
  DataExportRequest,
  DeleteAccountRequest,
  LoginRequest,
  PlatformRules,
  PlatformRulesStanding,
  RegisterRequest,
} from '@fmip/contracts';
import { PostgresAccountDeletionStore } from './internal/account-deletion-store';
import { PostgresDataExportStore } from './internal/data-export-store';
import {
  type AuthRateCheck,
  AuthRateLimiter,
  type AuthRateOutcome,
  signupAddressOf,
  signupWideNetworkOf,
  subjectOf,
} from './internal/auth-rate-limit';
import type { PoolClient } from 'pg';
import { clearSessionCookie, serializeSessionCookie } from './internal/cookies';
import { canonicalEmail } from './internal/email-identity';
import {
  type FoundMember,
  PASSWORD_CHANGE_ACTION,
  PostgresIdentityStore,
  toAuthUser,
} from './internal/identity-store';
import { MAILER, type MailOutcome, type Mailer, type OutboundMail } from './internal/mailer';
import { statusMail } from './internal/status-mail';
import { type AcceptOutcome, PostgresPlatformRulesStore } from './internal/platform-rules-store';
import { decoyHash, hashPassword, verifyPassword } from './internal/password';
import {
  type CloseOutcome,
  type OpenOutcome,
  PostgresSignupSwitchStore,
  type SignupSwitch,
  closeSignups,
  openSignups,
} from './internal/signup-switch-store';
import { accountPasswordProblem } from './internal/validation';
import { hashToken, newToken } from './internal/tokens';

// The module's public surface. Other modules import from this file only.
export { SESSION_COOKIE, parseCookies } from './internal/cookies';
export { CREW_USER_AGENT } from './internal/identity-store';
// The agents console (D-340) keeps its own accounts but hashes their
// passwords and tokens exactly as the site does.
export {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  decoyHash,
  hashPassword,
  verifyPassword,
} from './internal/password';
export { hashToken, isWellFormedToken, newToken, sessionSecretFromEnv } from './internal/tokens';
export { clientIpOf, refusalMessage } from './internal/auth-rate-limit';
export type { AuthRateOutcome } from './internal/auth-rate-limit';

/** One of the crew's sessions lasts no longer than this (T-2454, D-658). */
const CREW_SESSION_SECONDS = 3600;

/** The per-address ceilings other modules count a signed-out reader against (T-838). */
export type AddressRateAction = Extract<AuthRateCheck['action'], 'ask_ip'>;

export interface IdentityOptions {
  /** Keys the HMAC of every session and e-mail token. */
  sessionSecret: string;
  sessionTtlSeconds: number;
  verifyEmailTtlSeconds: number;
  resetPasswordTtlSeconds: number;
  /** Where e-mailed links point, e.g. https://fmip.example. */
  webBaseUrl: string;
  /** Session cookie only over HTTPS. True in production. */
  cookieSecure: boolean;
  /**
   * The close-sign-ups switch (T-1970, D-459): no new account while it is on.
   * Signing in, resets, verification and everything else are unaffected.
   */
  signupsClosed: boolean;
  /**
   * Sign-ups one address (an IPv6 /64) may attempt in a UTC day, over the
   * hourly `register_ip` ceiling (T-2086, D-515; `REGISTER_IP_PER_DAY`). An
   * IPv6 /48 may attempt four times as many.
   */
  signupsPerAddressPerDay: number;
  /** The site's contact mailbox, for a message that says where to write (T-2287); null when unset. */
  contactEmail: string | null;
}

export const IDENTITY_OPTIONS = Symbol('IDENTITY_OPTIONS');

export const DEFAULT_IDENTITY_OPTIONS: Omit<
  IdentityOptions,
  'sessionSecret' | 'webBaseUrl' | 'cookieSecure'
> = {
  sessionTtlSeconds: 14 * 24 * 60 * 60,
  verifyEmailTtlSeconds: 24 * 60 * 60,
  resetPasswordTtlSeconds: 60 * 60,
  signupsClosed: false,
  signupsPerAddressPerDay: 40,
  contactEmail: null,
};

/** What a sign-up hears while sign-ups are closed (T-1970). The web says it in the reader's language. */
export const SIGNUPS_CLOSED_MESSAGE =
  'Sign-ups are closed for now. If you already have an account, you can still sign in.';

/** A request refused by a rate limit (T-810): when to try again, and nothing else. */
export interface Limited {
  kind: 'limited';
  retryAfterSeconds: number;
}

export type RegisterOutcome =
  | { kind: 'created'; user: AuthUser; sessionToken: string }
  /** Sign-ups are closed (T-1970, T-2308): nothing was counted or written. */
  | { kind: 'closed' }
  | Limited
  | { kind: 'conflict'; fields: Record<string, string> }
  | { kind: 'invalid'; fields: Record<string, string> };

export type DeleteAccountOutcome =
  | 'deleted'
  | 'wrong_password'
  | 'wrong_confirmation'
  /** No active account behind the id: already deleted, or never was. */
  | 'unknown'
  /** Too many wrong passwords: the sign-in ceilings, against the username (T-811). */
  | Limited;

export type DataExportOutcome =
  | { kind: 'exported'; data: DataExport }
  | { kind: 'wrong_password' }
  /** A copy was made less than a day ago (D-158): when the next one is possible. */
  | { kind: 'too_soon'; retryAfterSeconds: number }
  /** No active account behind the id. */
  | { kind: 'unknown' }
  /** Too many wrong passwords: the sign-in ceilings, as deletion (T-811). */
  | Limited;

export type ChangePasswordOutcome =
  /** Set; how many other sessions of the account were signed out. */
  | { kind: 'changed'; signedOut: number }
  | { kind: 'wrong_password' }
  /** The current password was right; the new one breaks the registration rule (`problem` says how). */
  | { kind: 'weak_password'; problem: string }
  /** No active account behind the session. */
  | { kind: 'unknown' }
  /** Too many wrong passwords: the sign-in ceilings, as deletion (T-811). */
  | Limited;

/**
 * A reset: `true` set, `false` a dead link, or the new password breaks the
 * registration rule for the account behind the link (T-2003; the link stays
 * usable).
 */
export type ResetPasswordOutcome = Checked | { kind: 'weak_password'; problem: string };

/** The audit reason of a member changing their own password (T-2000). */
export const SELF_SERVICE_PASSWORD_CHANGE = 'self-service password change';

/** The audit reason of a member downloading a copy of their data (D-158). */
export const SELF_SERVICE_EXPORT = 'self-service data export';

/** The audit reason of a member deleting their own account (D-094). */
export const SELF_SERVICE_DELETION = 'self-service deletion';

export type LoginOutcome =
  { kind: 'signed_in'; user: AuthUser; sessionToken: string } | { kind: 'refused' } | Limited;

/** A yes/no outcome that a rate limit can also refuse. */
export type Checked = boolean | Limited;

/**
 * Told when a member's e-mail address has just been confirmed (T-1740, D-361).
 * How another boundary reacts to a confirmation without identity importing
 * it: that boundary registers one of these at start-up, the way a module
 * registers its composer with notifications.
 */
export type EmailVerifiedListener = (userId: string) => Promise<void>;

/**
 * Whether the message about an account's status reached the mail channel
 * (T-2287): `unverified` when the address was never confirmed, so nothing is
 * sent to a mailbox that may be somebody else's.
 */
export type MemberTold = 'sent' | 'not_sent' | 'unverified';

/**
 * The roles `user_role` can grant (migration `..._identity`, `editor` added in
 * `..._editor-role` for T-261).
 *
 * `editor` is not `moderator`, and the difference is deliberate: moderation is
 * about conduct, editorial review is about whether a piece of writing is good
 * enough to publish under the platform's name. One role for both would make
 * every moderator an editor by accident, and would leave no way to appoint
 * somebody to read analysis without also handing them the power to sanction.
 */
export type UserRole = 'admin' | 'founder' | 'moderator' | 'editor';

/**
 * Registration, sessions, e-mail verification and password reset (T-040).
 *
 * The rules that matter for security live here, in one place:
 *
 *   - A login always mints a new session token. Whatever cookie the client
 *     sent is ignored, never upgraded: that is the session-fixation defence.
 *   - "Wrong password" and "no such account" are the same answer, and take
 *     the same time (a decoy hash is verified when the account is unknown).
 *   - Forgotten-password requests answer identically whether or not the
 *     address is known.
 *   - A password reset revokes every session of the account.
 *   - E-mail tokens are single-use, decided by the database.
 *   - Signing in, signing up, asking for a reset e-mail and using an e-mailed
 *     link are rate limited per network address and per identifier typed
 *     (T-810, D-093), and the refusal is checked before the password is: it
 *     says when to try again and is the same whether or not an account exists.
 *   - While sign-ups are closed, on the server (`SIGNUPS_CLOSED=on`, T-1970)
 *     or from the agents console (T-2308, D-592), no account is created, and
 *     nothing else changes.
 */
@Injectable()
export class IdentityService {
  private readonly log = new Logger('Identity');
  private readonly emailVerifiedListeners: EmailVerifiedListener[] = [];

  constructor(
    private readonly store: PostgresIdentityStore,
    private readonly deletion: PostgresAccountDeletionStore,
    private readonly exports: PostgresDataExportStore,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(IDENTITY_OPTIONS) private readonly options: IdentityOptions,
    private readonly limits: AuthRateLimiter,
    private readonly rules: PostgresPlatformRulesStore,
    private readonly signupSwitch: PostgresSignupSwitchStore,
  ) {
    // Said once at start-up, so the log answers "is the switch on?" (T-1970).
    if (options.signupsClosed) {
      this.log.warn('sign-ups are closed: SIGNUPS_CLOSED=on', { event: 'identity.signups_closed' });
    }
  }

  /**
   * False while sign-ups are closed: `POST /auth/register` refuses. The server
   * is asked first, then the console's switch, afresh each time; one that
   * cannot be read throws, so no account is made on a guess (D-592).
   */
  async signupsOpen(): Promise<boolean> {
    return !this.options.signupsClosed && !(await this.signupSwitch.closed());
  }

  /** Who closed sign-ups, the server or the console, and the console's last change. */
  async signups(): Promise<{ closedOnServer: boolean; last: SignupSwitch | null }> {
    return { closedOnServer: this.options.signupsClosed, last: await this.signupSwitch.read() };
  }

  /**
   * Sign-ups closed inside the caller's transaction, for the agents console
   * (D-591). What the server closed is the server's: neither change is made
   * under it, so the console never says it opened what stays closed.
   */
  async closeSignupsWithin(
    client: PoolClient,
    actorId: string,
    reason: string,
  ): Promise<CloseOutcome | 'on_server'> {
    return this.options.signupsClosed ? 'on_server' : closeSignups(client, actorId, reason);
  }

  async openSignupsWithin(
    client: PoolClient,
    actorId: string,
    reason: string,
    seen: string,
  ): Promise<OpenOutcome | 'on_server'> {
    return this.options.signupsClosed ? 'on_server' : openSignups(client, actorId, reason, seen);
  }

  async register(
    input: RegisterRequest,
    userAgent: string | null,
    clientIp: string | null = null,
  ): Promise<RegisterOutcome> {
    // Before the ceilings: a closed door counts no attempt against anyone.
    if (!(await this.signupsOpen())) return { kind: 'closed' };

    // Counted by the address's /64 on IPv6, again by its /48 under a higher
    // ceiling, and by the canonical e-mail, so neither a fresh address in the
    // same network nor a plus-tag starts a fresh count (T-2069, D-506).
    // Each network is also held to a daily ceiling, so the hourly one cannot
    // add up to 24 times itself in a day (T-2086, D-515).
    const address = clientIp === null ? null : signupAddressOf(clientIp);
    const checks = this.checks(address, 'register_ip', input.email, 'register_account');
    const perDay = this.options.signupsPerAddressPerDay;
    if (address !== null) {
      checks.push({
        action: 'register_ip_day',
        subject: subjectOf('ip', address, this.options.sessionSecret),
        perDay,
      });
    }
    const wider = clientIp === null ? null : signupWideNetworkOf(clientIp);
    if (wider !== null) {
      const subject = subjectOf('ip', wider, this.options.sessionSecret);
      checks.push({ action: 'register_ip48', subject });
      checks.push({ action: 'register_ip48_day', subject, perDay: 4 * perDay });
    }
    const taken = await this.limits.take(checks);
    if (!taken.ok) return limited(taken);

    const created = await this.store.createUser({
      username: input.username,
      displayName: input.display_name,
      email: input.email,
      countryId: input.country_id,
      preferredLanguage: input.preferred_language,
      timezone: input.timezone,
      passwordHash: await hashPassword(input.password),
    });

    if (!created.ok) {
      if (created.conflict === 'country') {
        return { kind: 'invalid', fields: { country_id: 'unknown country' } };
      }
      return { kind: 'conflict', fields: { [created.conflict]: 'already taken' } };
    }

    const user = toAuthUser(created.user);
    // Where the sign-up started (T-1821, D-415), counted only once the account
    // has committed and in a transaction of its own; a failure loses one count
    // and never the sign-up.
    try {
      await this.store.countSignupSource(input.source ?? { entry: 'none', referrer_host: null });
    } catch (error: unknown) {
      this.log.warn('sign-up source not counted', {
        event: 'identity.signup_source_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    }
    await this.sendVerificationEmail(user);
    const sessionToken = await this.startSession(user.id, userAgent);

    return { kind: 'created', user, sessionToken };
  }

  async login(
    input: LoginRequest,
    userAgent: string | null,
    clientIp: string | null = null,
  ): Promise<LoginOutcome> {
    // Counted before the password is checked and given back on success, so a
    // burst of parallel guesses cannot all be checked before any is counted.
    const checks = this.checks(
      clientIp,
      'login_failure_ip',
      input.identifier,
      'login_failure_account',
    );
    const taken = await this.limits.take(checks);
    if (!taken.ok) return limited(taken);

    const found = await this.store.findForLogin(input.identifier);

    // Verify against something even when there is nothing, so the response
    // time does not say whether the identifier exists.
    const storedHash = found?.passwordHash ?? (await decoyHash());
    const matches = await verifyPassword(input.password, storedHash);

    if (found === null || found.passwordHash === null || !matches) return { kind: 'refused' };

    await this.limits.giveBack(checks);
    const sessionToken = await this.startSession(found.user.id, userAgent);
    return { kind: 'signed_in', user: toAuthUser(found.user), sessionToken };
  }

  /**
   * A session for one of the crew, for the process that acts for it (T-2454,
   * D-658): there is no password and no route that gives one. An hour, and only
   * for a crew account in sight; null for anybody else.
   */
  async startCrewSession(userId: string): Promise<string | null> {
    const token = newToken();
    const written = await this.store.createCrewSession(
      userId,
      this.hash(token),
      this.expiry(CREW_SESSION_SECONDS),
    );
    return written ? token : null;
  }

  /** The user behind a session cookie value, or `null`. */
  async authenticate(sessionToken: string | undefined): Promise<AuthUser | null> {
    if (sessionToken === undefined || sessionToken === '') return null;
    const row = await this.store.findSessionUser(this.hash(sessionToken));
    return row === null ? null : toAuthUser(row);
  }

  /** The platform rules in force (T-931, D-113): the highest version published. */
  currentRules(): Promise<PlatformRules | null> {
    return this.rules.current();
  }

  /** Which platform rules apply to the member, and whether a newer version awaits them. */
  async rulesStanding(userId: string): Promise<PlatformRulesStanding> {
    const standing = await this.rules.standing(userId);
    if (standing === null) throw new Error(`no account ${userId}`);
    return standing;
  }

  /**
   * The member accepts `version`, which must be the one in force. Until they
   * do, the version they accepted before applies, and nothing is held back.
   */
  acceptRules(userId: string, version: string): Promise<AcceptOutcome> {
    return this.rules.accept(userId, version);
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (sessionToken === undefined || sessionToken === '') return;
    await this.store.revokeSession(this.hash(sessionToken));
  }

  async verifyEmail(token: string, clientIp: string | null = null): Promise<Checked> {
    const taken = await this.limits.take(this.checks(clientIp, 'email_token_ip'));
    if (!taken.ok) return limited(taken);

    const userId = await this.store.consumeEmailToken(this.hash(token), 'verify_email');
    if (userId === null) return false;
    await this.store.markEmailVerified(userId);
    await this.tellEmailVerified(userId);
    return true;
  }

  /**
   * Registers what another boundary does when an address is confirmed
   * (T-1740, D-361: the predictions boundary turns the member's waiting picks
   * into predictions). Called once at start-up by the boundary that reacts;
   * identity knows nothing of what a listener does.
   */
  onEmailVerified(listener: EmailVerifiedListener): void {
    this.emailVerifiedListeners.push(listener);
  }

  /**
   * After the address is marked confirmed, each listener in turn, awaited so
   * the answer to the member already holds what followed. A listener that
   * throws is logged and never fails the confirmation: the address is
   * confirmed whatever a reaction to it did.
   */
  private async tellEmailVerified(userId: string): Promise<void> {
    for (const listener of this.emailVerifiedListeners) {
      try {
        await listener(userId);
      } catch (error) {
        this.log.error(
          `email_verified.listener_failed member=${userId}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  /**
   * Always resolves the same way; whether mail was sent is not revealed. The
   * limit is counted on the address typed, so it refuses a known and an
   * unknown address alike.
   */
  async requestPasswordReset(
    email: string,
    clientIp: string | null = null,
  ): Promise<{ kind: 'accepted' } | Limited> {
    const taken = await this.limits.take(
      this.checks(clientIp, 'password_forgot_ip', email, 'password_forgot_account'),
    );
    if (!taken.ok) return limited(taken);

    const user = await this.store.findByEmail(email);
    if (user === null) return { kind: 'accepted' };

    const token = newToken();
    const tokenHash = this.hash(token);
    await this.store.createEmailToken(
      user.id,
      'reset_password',
      tokenHash,
      this.expiry(this.options.resetPasswordTtlSeconds),
    );
    await this.mailRecorded(tokenHash, {
      to: user.email,
      subject: 'Reset your Stadiomind password',
      text: [
        `Hello ${user.display_name},`,
        '',
        'Someone asked to reset the password for this address. If it was you, open:',
        `${this.options.webBaseUrl}/en/reset-password?token=${token}`,
        '',
        `The link works once and expires in ${Math.round(this.options.resetPasswordTtlSeconds / 60)} minutes.`,
        'If it was not you, nothing has changed and you can ignore this message.',
      ].join('\n'),
    });
    return { kind: 'accepted' };
  }

  /**
   * Sets the new password and signs the account out everywhere. The failed
   * sign-ins counted against the account's username and address are
   * forgotten: whoever reset it has proved they hold the mailbox, and must
   * not stay locked out by guesses somebody else made.
   */
  async resetPassword(
    token: string,
    password: string,
    clientIp: string | null = null,
  ): Promise<ResetPasswordOutcome> {
    const taken = await this.limits.take(this.checks(clientIp, 'email_token_ip'));
    if (!taken.ok) return limited(taken);

    // The registration rule first, against the account behind the link,
    // which is read without spending it (T-2003): a refused password leaves
    // the link usable for a better one.
    const tokenHash = this.hash(token);
    const holder = await this.store.peekEmailToken(tokenHash, 'reset_password');
    if (holder === null) return false;
    const account = await this.store.findById(holder);
    if (account === null) return false;
    const problem = accountPasswordProblem(password, account);
    if (problem !== undefined) return { kind: 'weak_password', problem };

    const userId = await this.store.consumeEmailToken(tokenHash, 'reset_password');
    if (userId === null) return false;

    await this.store.setPassword(userId, await hashPassword(password));
    await this.store.revokeAllSessions(userId);

    const user = await this.store.findById(userId);
    if (user !== null) {
      await this.limits.clear(
        [user.username, user.email].map((identifier) => ({
          action: 'login_failure_account' as const,
          subject: subjectOf('account', accountKeyOf(identifier), this.options.sessionSecret),
        })),
      );
    }
    return true;
  }

  /**
   * Deletes the signed-in member's account (T-812, D-094), confirmed by their
   * password and their username typed again. Everything happens in one
   * transaction with its audit row (actor: the member); the sessions go with
   * it, so the cookie that asked is dead when this returns `deleted`.
   *
   * The password is checked before the confirmation, so a wrong username
   * never tells a stranger at an unlocked screen whether the password was
   * right.
   *
   * The password check is a sign-in by another door, so it is held to the
   * same ceilings (T-811, D-103): counted against the account's username and
   * the address before the password is checked, and given back when it is
   * right. Without them a session left open would be an unlimited way to
   * guess the password it was opened with.
   */
  async deleteAccount(
    userId: string,
    input: DeleteAccountRequest,
    clientIp: string | null = null,
  ): Promise<DeleteAccountOutcome> {
    const found = await this.deletion.credentialsOf(userId);
    const checks =
      found === null
        ? []
        : this.checks(clientIp, 'login_failure_ip', found.username, 'login_failure_account');
    const taken = await this.limits.take(checks);
    if (!taken.ok) return limited(taken);
    const storedHash = found?.passwordHash ?? (await decoyHash());
    const matches = await verifyPassword(input.password, storedHash);
    if (found === null) return 'unknown';
    if (found.passwordHash === null || !matches) return 'wrong_password';
    await this.limits.giveBack(checks);
    if (input.confirm !== found.username) return 'wrong_confirmation';

    const done = await this.deletion.delete(userId, {
      actorId: userId,
      reason: SELF_SERVICE_DELETION,
    });
    return done === null ? 'unknown' : 'deleted';
  }

  /**
   * A copy of my data (T-846, D-158). The password is checked exactly as
   * deleting the account checks it -- the same sign-in ceilings, counted
   * before the check and given back when it is right -- because a session
   * left open must not become an unlimited way to guess the password, nor a
   * way for somebody else at the screen to take the member's messages away.
   * Then at most one file per rolling day, decided by the audit trail.
   */
  async exportData(
    userId: string,
    input: DataExportRequest,
    clientIp: string | null = null,
  ): Promise<DataExportOutcome> {
    const found = await this.deletion.credentialsOf(userId);
    const checks =
      found === null
        ? []
        : this.checks(clientIp, 'login_failure_ip', found.username, 'login_failure_account');
    const taken = await this.limits.take(checks);
    if (!taken.ok) return limited(taken);
    const storedHash = found?.passwordHash ?? (await decoyHash());
    const matches = await verifyPassword(input.password, storedHash);
    if (found === null) return { kind: 'unknown' };
    if (found.passwordHash === null || !matches) return { kind: 'wrong_password' };
    await this.limits.giveBack(checks);

    return this.exports.export(userId, SELF_SERVICE_EXPORT);
  }

  /**
   * Changes the signed-in member's password (T-2000): the current one is
   * checked exactly as deleting the account checks it -- the sign-in
   * ceilings, counted before the check and given back when it is right -- so
   * an open session is never an unlimited way to guess it. Then the new one is
   * set and every other session of the account is signed out; the session
   * that asked stays, so the member is not sent to sign in again.
   */
  async changePassword(
    userId: string,
    sessionToken: string,
    input: ChangePasswordRequest,
    clientIp: string | null = null,
  ): Promise<ChangePasswordOutcome> {
    const found = await this.deletion.credentialsOf(userId);
    const checks =
      found === null
        ? []
        : this.checks(clientIp, 'login_failure_ip', found.username, 'login_failure_account');
    const taken = await this.limits.take(checks);
    if (!taken.ok) return limited(taken);
    const storedHash = found?.passwordHash ?? (await decoyHash());
    const matches = await verifyPassword(input.current_password, storedHash);
    if (found === null) return { kind: 'unknown' };
    if (found.passwordHash === null || !matches) return { kind: 'wrong_password' };
    await this.limits.giveBack(checks);

    // The rule registration holds a new password to: not built from the
    // account's own username or the local part of its address.
    const account = await this.store.findById(userId);
    if (account === null) return { kind: 'unknown' };
    const problem = accountPasswordProblem(input.new_password, account);
    if (problem !== undefined) return { kind: 'weak_password', problem };

    const signedOut = await this.store.changePassword(
      userId,
      await hashPassword(input.new_password),
      this.hash(sessionToken),
      SELF_SERVICE_PASSWORD_CHANGE,
    );
    this.log.log(`password changed; ${signedOut} other session(s) signed out`, {
      event: PASSWORD_CHANGE_ACTION,
      signed_out: signedOut,
    });
    return { kind: 'changed', signedOut };
  }

  /** For other boundaries that hold a user id and need the account as the API describes it. */
  async userById(userId: string): Promise<AuthUser | null> {
    const row = await this.store.findById(userId);
    return row === null ? null : toAuthUser(row);
  }

  /** The public account behind a username (profiles, ratings), a person's or a robot's, or null. */
  userByUsername(username: string): Promise<FoundMember | null> {
    return this.store.findByUsername(username);
  }

  /** The active account behind an e-mail address, for an operator's tool (T-502), or null. */
  async userByEmail(email: string): Promise<AuthUser | null> {
    const row = await this.store.findByEmail(email.trim().toLowerCase());
    return row === null ? null : toAuthUser(row);
  }

  /**
   * Tells a member by e-mail that their account was suspended or opened
   * again, why, and how to appeal (T-2287, D-574). Never thrown: the change
   * is made, and the administrator hears whether the message left.
   */
  async tellStatusChanged(
    userId: string,
    status: 'active' | 'suspended',
    reason: string,
  ): Promise<MemberTold> {
    let outcome: string;
    try {
      const mailbox = await this.store.mailboxOf(userId);
      if (mailbox === null || !mailbox.verified) return 'unverified';
      outcome = await this.mailer.send(
        statusMail({
          to: mailbox.email,
          displayName: mailbox.displayName,
          language: mailbox.language,
          status,
          reason,
          contactEmail: this.options.contactEmail,
          webBaseUrl: this.options.webBaseUrl,
        }),
      );
    } catch (error: unknown) {
      outcome = error instanceof Error ? error.name : 'unknown';
    }
    if (outcome === 'sent') return 'sent';
    this.log.warn(`a member was not told their account is ${status}: ${outcome}`, {
      event: 'account.status_mail_not_sent',
      user_id: userId,
    });
    return 'not_sent';
  }

  /**
   * Ends every sign-in of a member inside the caller's transaction (T-2289),
   * for an administrator who has a reason to; how many were open.
   */
  endSessionsWithin(client: PoolClient, userId: string): Promise<number> {
    return this.store.endOpenSessions(client, userId);
  }

  /**
   * Sends the mail that confirms an address once more (T-2289); an earlier
   * link keeps working until it runs out. Whether it left, or null when there
   * is nothing to confirm: no active account, or an address confirmed already.
   */
  async resendVerification(userId: string): Promise<boolean | null> {
    const row = await this.store.findById(userId);
    if (row === null) return null;
    const user = toAuthUser(row);
    return user.email_verified ? null : this.sendVerificationEmail(user);
  }

  /** Granted roles only (user_role); ordinary members have none. */
  async hasRole(userId: string, role: UserRole): Promise<boolean> {
    return this.store.hasRole(userId, role);
  }

  /** The ids of the active accounts holding a role: who an administrator's alert is for (T-802). */
  holdersOf(role: UserRole): Promise<string[]> {
    return this.store.holdersOf(role);
  }

  /** display_name lives on the account; the profile boundary changes it through here. */
  async updateDisplayName(userId: string, displayName: string): Promise<void> {
    await this.store.updateDisplayName(userId, displayName);
  }

  sessionCookie(sessionToken: string): string {
    return serializeSessionCookie(sessionToken, {
      maxAge: this.options.sessionTtlSeconds,
      secure: this.options.cookieSecure,
    });
  }

  clearedSessionCookie(): string {
    return clearSessionCookie({ secure: this.options.cookieSecure });
  }

  private async startSession(userId: string, userAgent: string | null): Promise<string> {
    const token = newToken();
    await this.store.createSession(
      userId,
      this.hash(token),
      this.expiry(this.options.sessionTtlSeconds),
      userAgent === null ? null : userAgent.slice(0, 200),
    );
    return token;
  }

  private async sendVerificationEmail(user: AuthUser): Promise<boolean> {
    const token = newToken();
    const tokenHash = this.hash(token);
    await this.store.createEmailToken(
      user.id,
      'verify_email',
      tokenHash,
      this.expiry(this.options.verifyEmailTtlSeconds),
    );
    const outcome = await this.mailRecorded(tokenHash, {
      to: user.email,
      subject: 'Verify your Stadiomind e-mail address',
      text: [
        `Hello ${user.display_name},`,
        '',
        'Confirm this address to unlock predictions:',
        `${this.options.webBaseUrl}/en/verify-email?token=${token}`,
        '',
        `The link works once and expires in ${Math.round(this.options.verifyEmailTtlSeconds / 3600)} hours.`,
      ].join('\n'),
    });
    return outcome === 'sent';
  }

  /**
   * Sends a token's mail and records on the token what became of it (T-1967),
   * so a sign-up, verification or reset mail that failed is counted by the
   * watchdog and the ops snapshot, not only noted in a log a restart clears.
   * A record that cannot be written is logged, never thrown: the token exists
   * and the member can ask again.
   */
  private async mailRecorded(tokenHash: string, mail: OutboundMail): Promise<MailOutcome> {
    const outcome = await this.mailer.send(mail);
    try {
      await this.store.recordMailOutcome(tokenHash, outcome);
    } catch (error) {
      this.log.error(
        `email_token.outcome_not_recorded outcome=${outcome}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
    return outcome;
  }

  /**
   * One request by a signed-out reader against a per-address ceiling another
   * module owns (T-838: `GET /ask`). Counted in `auth_rate_window` under the
   * address's HMAC, exactly like the account forms' addresses (D-093), and a
   * refusal is counted for the day by the same statement. No address -- the
   * web app forwarded none, or it was not a well-formed IP -- is not limited,
   * never one bucket shared by everybody.
   */
  async takeForAddress(
    clientIp: string | null,
    action: AddressRateAction,
  ): Promise<AuthRateOutcome> {
    if (clientIp === null) return { ok: true };
    return this.limits.take(this.checks(clientIp, action));
  }

  /**
   * The counters one request takes from: the address's when the web app named
   * one, and the identifier's when there is one. No address means no
   * per-address ceiling, never one shared bucket for everybody.
   */
  private checks(
    clientIp: string | null,
    ipAction: AuthRateCheck['action'],
    identifier?: string,
    accountAction?: AuthRateCheck['action'],
  ): AuthRateCheck[] {
    const secret = this.options.sessionSecret;
    const checks: AuthRateCheck[] = [];
    if (clientIp !== null) {
      checks.push({ action: ipAction, subject: subjectOf('ip', clientIp, secret) });
    }
    if (identifier !== undefined && accountAction !== undefined) {
      checks.push({
        action: accountAction,
        subject: subjectOf('account', accountKeyOf(identifier), secret),
      });
    }
    return checks;
  }

  private hash(token: string): string {
    return hashToken(token, this.options.sessionSecret);
  }

  private expiry(seconds: number): Date {
    return new Date(Date.now() + seconds * 1000);
  }
}

/**
 * The key an identifier is counted under: a username lower-cased, an e-mail
 * address in its canonical form (T-2069, D-506). Every spelling of a mailbox
 * signs in to its one account, so every spelling shares its counters too;
 * otherwise each plus-tag would be a fresh set of password guesses.
 */
function accountKeyOf(identifier: string): string {
  const key = identifier.trim().toLowerCase();
  return key.includes('@') ? canonicalEmail(key) : key;
}

function limited(outcome: Extract<AuthRateOutcome, { ok: false }>): Limited {
  return { kind: 'limited', retryAfterSeconds: outcome.retryAfterSeconds };
}
