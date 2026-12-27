import type { MessageKey } from '@/i18n/messages';

/**
 * The four parts of Settings (T-2290): one page of six screens became four
 * short ones, each at its own address. `account` is the page without a
 * parameter, so every address already out there still opens it.
 */
export const SETTINGS_SECTIONS = ['account', 'appearance', 'following', 'privacy'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const SETTINGS_SECTION_LABELS: Record<SettingsSection, MessageKey> = {
  account: 'settingsPage.account',
  appearance: 'theme.heading',
  following: 'nav.following',
  privacy: 'settingsPage.privacy',
};

/** The address of a part; `anchor` is an id on it. */
export function settingsHref(
  locale: string,
  section: SettingsSection = 'account',
  anchor?: string,
): string {
  const query = section === 'account' ? '' : `?section=${section}`;
  return `/${locale}/settings${query}${anchor === undefined ? '' : `#${anchor}`}`;
}

/** The part an address asks for; anything unknown opens the first. */
export function settingsSectionOf(value: string | string[] | undefined): SettingsSection {
  return SETTINGS_SECTIONS.find((section) => section === value) ?? 'account';
}
