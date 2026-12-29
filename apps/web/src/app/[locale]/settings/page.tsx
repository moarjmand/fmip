import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { Fragment, type ReactNode } from 'react';
import { type OwnProfile, PRIVACY_VISIBILITIES } from '@fmip/contracts';
import { AccountRestrictions } from '@/components/account-restrictions';
import { ActionForm, type FieldOption } from '@/components/action-form';
import { AppearanceSwitch } from '@/components/appearance-switch';
import { LiteSetting } from '@/components/lite-setting';
import { FollowingSection } from '@/components/following-section';
import { ThemeSwitch } from '@/components/theme-switch';
import { Translated } from '@/components/translated';
import {
  fetchCompetitionDirectory,
  fetchCompetitions,
  fetchFollowing,
  fetchOwnProfile,
  fetchOwnStanding,
  fetchTeams,
  fetchTerritories,
} from '@/lib/api';
import { territoryName, territoryOptions, territoryValue } from '@/lib/territory';
import {
  changePasswordAction,
  deleteAccountAction,
  setTerritoryAction,
  updatePrivacyAction,
  updateProfileAction,
} from '@/lib/auth-actions';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { type Message, type MessageKey, interpolate, message, t } from '@/i18n/messages';
import { sessionCookieHeader } from '@/lib/session';
import { readAppearance, readLite, readTheme } from '@/lib/theme-cookie';
import { Button, Notice, TextField } from '@/components/ui';
import { SectionTabs } from '@/components/ui/section-tabs';
import { type DataExportRefusal, REFUSAL_MESSAGES, refusalFromQuery } from '@/lib/data-export';
import {
  SETTINGS_SECTIONS,
  SETTINGS_SECTION_LABELS,
  type SettingsSection,
  settingsHref,
  settingsSectionOf,
} from '@/lib/settings-sections';

// A member's own page: never indexed.
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { locale } = await params;
  const lang: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const section = settingsSectionOf((await searchParams).section);
  const part = section === 'account' ? '' : `${t(lang, SETTINGS_SECTION_LABELS[section])} · `;
  return {
    title: `${part}${t(lang, 'nav.settings')} · Stadiomind`,
    robots: { index: false, follow: false },
  };
}
export const dynamic = 'force-dynamic';

const VISIBILITY_LABELS: Record<(typeof PRIVACY_VISIBILITIES)[number], MessageKey> = {
  public: 'settingsPage.visibility.public',
  friends: 'settingsPage.visibility.friends',
  private: 'settingsPage.visibility.private',
};

function visibilityOptions(lang: Locale): FieldOption[] {
  return PRIVACY_VISIBILITIES.map((value) => ({
    value,
    label: t(lang, VISIBILITY_LABELS[value]),
  }));
}

/** "Done." and "Working…" for every form on the page, in the reader's language. */
function formLabels(lang: Locale): { done: Message; working: Message } {
  return { done: message(lang, 'auth.form.done'), working: message(lang, 'auth.form.working') };
}

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale } = await params;
  const lang: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const query = await searchParams;
  const section = settingsSectionOf(query.section);
  const cookie = await sessionCookieHeader();
  // A guest (no session, or one the API no longer knows) has no account to
  // set, but the appearance is this browser's and theirs to choose (blueprint
  // 2.2 global controls, T-621, D-092) -- with or without the API.
  const result = cookie === undefined ? null : await fetchOwnProfile(cookie);

  if (result === null || !result.ok) {
    if (result === null || result.status === 401) {
      return (
        <main className="mx-auto flex max-w-md flex-col gap-10 px-4 py-8 sm:px-8">
          <h1 className="text-2xl font-semibold">
            <Translated locale={locale} message="nav.settings" />
          </h1>
          <p className="text-sm text-muted" data-testid="settings-guest">
            <Translated locale={locale} message="appearance.guest" />{' '}
            <Link href={`/${locale}/login`} className="underline">
              <Translated locale={locale} message="nav.signIn" />
            </Link>
          </p>
          {await AppearanceSection({ locale })}
        </main>
      );
    }
    return (
      <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-8 sm:px-8">
        <h1 className="text-2xl font-semibold">
          <Translated locale={locale} message="nav.settings" />
        </h1>
        <Notice tone="danger">
          <Translated locale={locale} message="common.unreachable" />
        </Notice>
      </main>
    );
  }

  const { data } = result;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-10 px-4 py-8 sm:px-8">
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold">
          <Translated locale={locale} message="nav.settings" />
        </h1>
        {/* T-2290: four short parts, each its own address, each asking the API for its own only. */}
        <div className="border-b border-default">
          <SectionTabs
            label={t(lang, 'nav.settings')}
            testId="settings-tab"
            tabs={SETTINGS_SECTIONS.map((key) => ({
              key,
              href: settingsHref(locale, key),
              label: t(lang, SETTINGS_SECTION_LABELS[key]),
              current: key === section,
            }))}
          />
        </div>
      </div>
      {/* Keyed: a form's message ("Profile saved.") belongs to its part and goes with it. */}
      <Fragment key={section}>
        {await PARTS[section]({ locale, lang, cookie, data, query })}
      </Fragment>
    </main>
  );
}

interface Part {
  locale: string;
  lang: Locale;
  cookie: string | undefined;
  data: OwnProfile;
  query: Record<string, string | string[] | undefined>;
}

const PARTS: Record<SettingsSection, (part: Part) => Promise<ReactNode>> = {
  account: AccountPart,
  appearance: AppearanceSection,
  following: FollowingPart,
  privacy: PrivacyPart,
};

async function AccountPart({ locale, lang, data }: Part) {
  const { profile, account, viewing_territory } = data;
  const territories = await fetchTerritories();
  return (
    <>
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">
          <Translated locale={locale} message="settingsPage.profile" />
        </h2>
        <p className="text-sm text-muted">
          {interpolate(
            t(
              lang,
              account.email_verified
                ? 'settingsPage.signedInVerified'
                : 'settingsPage.signedInUnverified',
            ),
            { username: account.username, email: account.email },
          )}
        </p>
        <ActionForm
          action={updateProfileAction.bind(null, locale)}
          fields={[
            {
              name: 'display_name',
              label: t(lang, 'auth.displayName'),
              required: true,
              defaultValue: profile.display_name,
              maxLength: 50,
            },
            {
              name: 'bio',
              label: t(lang, 'settingsPage.bio'),
              type: 'textarea',
              defaultValue: profile.bio ?? '',
              maxLength: 500,
              hint: t(lang, 'settingsPage.bioHint'),
            },
            {
              name: 'avatar_url',
              label: t(lang, 'settingsPage.avatar'),
              type: 'url',
              defaultValue: profile.avatar_url ?? '',
              hint: t(lang, 'settingsPage.avatarHint'),
            },
          ]}
          submitLabel={t(lang, 'settingsPage.saveProfile')}
          testId="profile-form"
          labels={formLabels(lang)}
        />
      </section>

      <section id="territory" className="flex flex-col gap-4" data-testid="territory-section">
        <h2 className="text-xl font-semibold">
          <Translated locale={locale} message="settingsPage.territory.heading" />
        </h2>
        {/* T-312: chosen here and only here; nothing guesses it from an address (blueprint 11). */}
        <p className="text-sm text-muted" data-testid="territory-state">
          {viewing_territory.state === 'chosen' ? (
            interpolate(t(lang, 'settingsPage.territory.chosen'), {
              territory: territoryName(locale, viewing_territory.territory),
            })
          ) : (
            <Translated locale={locale} message="settingsPage.territory.none" />
          )}
        </p>
        {territories === null ? (
          <Notice tone="danger">
            <Translated locale={locale} message="settingsPage.territory.unreachable" />
          </Notice>
        ) : (
          <ActionForm
            action={setTerritoryAction.bind(null, locale)}
            fields={[
              {
                name: 'code',
                label: t(lang, 'settingsPage.territory.label'),
                type: 'select',
                options: territoryOptions(locale, territories, t(lang, 'viewing.notChosen')),
                defaultValue: territoryValue(viewing_territory),
                hint: t(lang, 'settingsPage.territory.hint'),
              },
            ]}
            submitLabel={t(lang, 'settingsPage.territory.submit')}
            testId="territory-form"
            labels={formLabels(lang)}
          />
        )}
      </section>

      <ChangePasswordSection locale={locale} />
    </>
  );
}

async function FollowingPart({ locale, cookie }: Part) {
  const [following, teams, competitions, directory] = await Promise.all([
    fetchFollowing(cookie),
    fetchTeams(),
    fetchCompetitions(),
    fetchCompetitionDirectory(),
  ]);
  return following === null || teams === null || competitions === null ? (
    <Notice tone="danger">
      <Translated locale={locale} message="settingsPage.followingUnreachable" />
    </Notice>
  ) : (
    <FollowingSection
      locale={locale}
      following={following}
      teams={teams}
      competitions={competitions}
      leagueOrder={directory.ok ? directory.data.competitions.map(({ id }) => id) : []}
    />
  );
}

/** Who sees what, what was decided about the account, a copy of its data, and deletion last. */
async function PrivacyPart({ locale, lang, cookie, data, query }: Part) {
  const { account, privacy } = data;
  const standing = await fetchOwnStanding(cookie);
  return (
    <>
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">
          <Translated locale={locale} message="settingsPage.privacy" />
        </h2>
        <p className="text-sm text-muted">
          <Translated locale={locale} message="settingsPage.privacyLead" />
        </p>
        <ActionForm
          action={updatePrivacyAction.bind(null, locale)}
          fields={[
            {
              name: 'profile_visibility',
              label: t(lang, 'settingsPage.profileVisibility'),
              type: 'select',
              options: visibilityOptions(lang),
              defaultValue: privacy.profile_visibility,
            },
            {
              name: 'prediction_history_visibility',
              label: t(lang, 'settingsPage.historyVisibility'),
              type: 'select',
              options: visibilityOptions(lang),
              defaultValue: privacy.prediction_history_visibility,
            },
          ]}
          submitLabel={t(lang, 'settingsPage.savePrivacy')}
          testId="privacy-form"
          labels={formLabels(lang)}
        />
      </section>

      {/* T-1973: what a moderator decided about the account, why, until when, and the appeal. */}
      <AccountRestrictions
        locale={locale}
        standing={standing.ok ? standing.data : null}
        timeZone={account.timezone}
      />

      <DataExportSection locale={locale} refusal={refusalFromQuery(query.export)} />

      <DeleteAccountSection locale={locale} username={account.username} />
    </>
  );
}

/**
 * Settings -> Change password (T-2000). The current password, then the new
 * one twice; the API checks the current one under the sign-in ceilings and
 * signs every other session of the account out, keeping this one.
 */
function ChangePasswordSection({ locale }: { locale: string }) {
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return (
    <section id="change-password" className="flex flex-col gap-4" data-testid="change-password">
      <h2 className="text-xl font-semibold">
        <Translated locale={locale} message="account.password.heading" />
      </h2>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.password.lead" />
      </p>
      <ActionForm
        action={changePasswordAction.bind(null, locale)}
        fields={[
          // Passwords are Latin whatever the page's language, as on login
          // (T-1737, D-358; T-2031).
          {
            name: 'current_password',
            label: t(lang, 'account.password.current'),
            type: 'password',
            required: true,
            autoComplete: 'current-password',
            latin: true,
          },
          {
            name: 'new_password',
            label: t(lang, 'account.password.new'),
            type: 'password',
            required: true,
            autoComplete: 'new-password',
            hint: t(lang, 'auth.passwordHint'),
            latin: true,
          },
          {
            name: 'new_password_repeat',
            label: t(lang, 'account.password.repeat'),
            type: 'password',
            required: true,
            autoComplete: 'new-password',
            latin: true,
          },
        ]}
        submitLabel={t(lang, 'account.password.submit')}
        testId="change-password-form"
        labels={formLabels(lang)}
      />
    </section>
  );
}

/**
 * Settings -> Download my data (T-846, D-158). A plain form, so the browser
 * saves the file the route handler answers with; the password is the only
 * field, checked by the API. A refusal comes back as `?export=` and is said
 * here, on the password field when it was the password.
 */
function DataExportSection({
  locale,
  refusal,
}: {
  locale: string;
  refusal: DataExportRefusal | null;
}) {
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return (
    <section id="download-data" className="flex flex-col gap-4" data-testid="download-data">
      <h2 className="text-xl font-semibold">
        <Translated locale={locale} message="account.export.heading" />
      </h2>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.export.contents" />
      </p>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.export.others" />
      </p>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.export.once" />
      </p>
      {refusal !== null && refusal !== 'password' ? (
        <Notice tone="danger" data-testid="download-data-refused">
          <Translated locale={locale} message={REFUSAL_MESSAGES[refusal]} />
        </Notice>
      ) : null}
      <form
        method="post"
        action={`/${locale}/settings/data-export`}
        className="flex flex-col gap-3"
        data-testid="download-data-form"
      >
        <TextField
          name="password"
          type="password"
          label={t(lang, 'account.export.password')}
          required
          autoComplete="current-password"
          error={refusal === 'password' ? t(lang, REFUSAL_MESSAGES.password) : undefined}
        />
        <Button type="submit" variant="secondary" size="md" className="self-start">
          <Translated locale={locale} message="account.export.submit" />
        </Button>
      </form>
    </section>
  );
}

/**
 * Settings -> Delete my account (T-812, D-094). Last on the page, and the only
 * section that says in full what it will do before it does it: what goes,
 * what stays and why, and that it is final. The password and the username
 * typed again are both checked by the API.
 */
function DeleteAccountSection({ locale, username }: { locale: string; username: string }) {
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return (
    <section id="delete-account" className="flex flex-col gap-4" data-testid="delete-account">
      <h2 className="text-xl font-semibold">
        <Translated locale={locale} message="account.delete.heading" />
      </h2>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.delete.removed" />
      </p>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.delete.kept" />
      </p>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="account.delete.username" />
      </p>
      <Notice tone="danger">
        <Translated locale={locale} message="account.delete.final" />
      </Notice>
      <ActionForm
        action={deleteAccountAction.bind(null, locale)}
        fields={[
          {
            name: 'password',
            label: t(lang, 'account.delete.password'),
            type: 'password',
            required: true,
            autoComplete: 'current-password',
          },
          {
            name: 'confirm',
            label: t(lang, 'account.delete.confirm'),
            required: true,
            autoComplete: 'off',
            hint: interpolate(t(lang, 'account.delete.confirmHint'), { username }),
          },
        ]}
        submitLabel={t(lang, 'account.delete.submit')}
        testId="delete-account-form"
        danger
        labels={formLabels(lang)}
      />
    </section>
  );
}

/**
 * Settings -> Appearance, for a member and a guest alike: the theme (T-602)
 * and text size, contrast and motion (blueprint 2.2, T-621). Every choice is
 * this browser's cookie, rendered on <html> by the layout, and a member's is
 * kept on the account as well. Lite mode (T-1387, D-205) last: this browser's
 * alone, never the account's, since a connection belongs to a device.
 */
async function AppearanceSection({ locale }: { locale: string }) {
  const [theme, appearance, lite] = await Promise.all([readTheme(), readAppearance(), readLite()]);
  return (
    <section id="appearance" className="flex flex-col gap-4" data-testid="appearance-section">
      <h2 className="text-xl font-semibold">
        <Translated locale={locale} message="theme.heading" />
      </h2>
      {/* T-602: the same switch as the header's, with room to say what "Auto" means. */}
      <p className="text-sm text-muted">
        <Translated locale={locale} message="theme.hint" />
      </p>
      <ThemeSwitch locale={locale} current={theme} variant="full" />
      <p className="text-sm text-muted">
        <Translated locale={locale} message="appearance.hint" />
      </p>
      <AppearanceSwitch locale={locale} preference="text_size" current={appearance.text_size} />
      <AppearanceSwitch locale={locale} preference="contrast" current={appearance.contrast} />
      <AppearanceSwitch locale={locale} preference="motion" current={appearance.motion} />
      <LiteSetting locale={locale} current={lite.preference} />
    </section>
  );
}
