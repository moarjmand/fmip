import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { DeliveryService } from '../delivery/delivery.service';
import { IdentityController, PlatformRulesController } from './identity.controller';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  IdentityService,
  type IdentityOptions,
} from './identity.service';
import { PostgresAccountDeletionStore } from './internal/account-deletion-store';
import { PostgresDataExportStore } from './internal/data-export-store';
import { AuthRateLimiter } from './internal/auth-rate-limit';
import { PostgresIdentityStore } from './internal/identity-store';
import { PostgresPlatformRulesStore } from './internal/platform-rules-store';
import { DeliveryMailer } from './internal/delivery-mailer';
import { MAILER } from './internal/mailer';
import { PostgresSignupSwitchStore } from './internal/signup-switch-store';
import { sessionSecretFromEnv } from './internal/tokens';

/**
 * The close-sign-ups switch (T-1970, D-459): `on` closes sign-ups, `off` or
 * unset leaves them open. Anything else refuses to start, so a mistyped value
 * on a bad day fails the rollout loudly instead of leaving the door open.
 */
export function signupsClosedFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.SIGNUPS_CLOSED ?? '').trim().toLowerCase();
  if (value === 'on') return true;
  if (value === '' || value === 'off') return false;
  throw new Error(
    `SIGNUPS_CLOSED must be "on" or "off" (or unset); it is "${env.SIGNUPS_CLOSED}".`,
  );
}

/**
 * The daily sign-up ceiling per address (T-2086, D-515): `REGISTER_IP_PER_DAY`,
 * a whole number from 1 to 1000; unset or empty is 40. An IPv6 /48 is allowed
 * four times as many. Anything else refuses to start, naming the variable.
 */
export function signupsPerDayFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.REGISTER_IP_PER_DAY ?? '').trim();
  if (raw === '') return DEFAULT_IDENTITY_OPTIONS.signupsPerAddressPerDay;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 1000) {
    throw new Error(
      `REGISTER_IP_PER_DAY must be a whole number from 1 to 1000 (or unset); it is "${String(env.REGISTER_IP_PER_DAY)}".`,
    );
  }
  return value;
}

/**
 * The site's contact mailbox (`SITE_CONTACT_EMAIL`, T-1965), which a message
 * about a suspension names for an appeal (T-2287): one plain address, or null
 * and the message names none, as the web shows no link (rule 3).
 */
export function contactEmailFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = (env.SITE_CONTACT_EMAIL ?? '').trim();
  return /^[^\s@?&#,;:<>"'()=%]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/.test(value) ? value : null;
}

/** Options from the environment. Refuses a missing or weak SESSION_SECRET. */
export function identityOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): IdentityOptions {
  return {
    ...DEFAULT_IDENTITY_OPTIONS,
    sessionSecret: sessionSecretFromEnv(env),
    webBaseUrl: (env.WEB_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    cookieSecure: env.NODE_ENV === 'production',
    signupsClosed: signupsClosedFromEnv(env),
    signupsPerAddressPerDay: signupsPerDayFromEnv(env),
    contactEmail: contactEmailFromEnv(env),
  };
}

/**
 * The identity boundary (02-architecture.md): users, credentials, sessions,
 * roles. Mail goes through the `MAILER` port, which since D-073 is the
 * delivery port's e-mail channel -- the same one every notification leaves
 * by -- and prints the message where the deployment has none (D-026), so
 * local development still finds the verification link in the terminal.
 */
@Module({
  imports: [DeliveryModule],
  controllers: [IdentityController, PlatformRulesController],
  providers: [
    IdentityService,
    PostgresIdentityStore,
    PostgresPlatformRulesStore,
    PostgresSignupSwitchStore,
    PostgresAccountDeletionStore,
    PostgresDataExportStore,
    AuthRateLimiter,
    { provide: IDENTITY_OPTIONS, useFactory: (): IdentityOptions => identityOptionsFromEnv() },
    {
      provide: MAILER,
      useFactory: (delivery: DeliveryService): DeliveryMailer => new DeliveryMailer(delivery),
      inject: [DeliveryService],
    },
  ],
  exports: [IdentityService],
})
export class IdentityModule {}
