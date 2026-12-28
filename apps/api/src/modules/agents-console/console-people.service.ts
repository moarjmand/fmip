import { Injectable } from '@nestjs/common';
import type { ConsoleMe } from '@fmip/contracts';
import type { PoolClient } from 'pg';
import { verifyPassword } from '../identity/identity.service';
import { PostgresConsoleStore } from './internal/console-store';

/**
 * What a console password typed again was: `right`; `wrong`; `signed_out`,
 * wrong once too often, so the name is locked and its sessions are ended; or
 * `locked`, not looked at because the name is locked already.
 */
export type PasswordConfirmation = 'right' | 'wrong' | 'signed_out' | 'locked';

/** What the password is asked for, as a wrong one is audited: the console words each. */
export type PasswordPurpose = 'an action on a member' | 'opening sign-ups';

/**
 * The person behind a console session, for a module whose actions need more
 * than the session (T-2289, D-575: what the console does to a site member).
 */
@Injectable()
export class ConsolePeople {
  constructor(private readonly store: PostgresConsoleStore) {}

  /**
   * The site account of the same person, or null when none is linked. With a
   * `client`, held for the length of its transaction.
   */
  siteAccount(personId: string, client?: PoolClient): Promise<string | null> {
    return this.store.siteAccount(personId, client);
  }

  /** The password again, counted with the sign-in's own tries before it is checked (T-2286). */
  async confirmPassword(
    person: ConsoleMe,
    password: string,
    purpose: PasswordPurpose,
  ): Promise<PasswordConfirmation> {
    const taken = await this.store.takePasswordTry(person.username);
    if (taken.kind !== 'taken') return 'locked';
    if (await verifyPassword(password, taken.passwordHash)) {
      await this.store.passwordConfirmed(taken.userId);
      return 'right';
    }
    await this.store.passwordRefused(person, taken.lockedUntil, purpose);
    return taken.lockedUntil === null ? 'wrong' : 'signed_out';
  }
}
