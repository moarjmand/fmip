/**
 * The changes of the site made from the console, each by its name in the
 * console's audit, with the ceiling of an hour it counts under (D-590, D-615).
 * One table for every page that makes them, so that a person's twenty changes
 * an hour are twenty in all. The one that puts new words before readers has
 * its own. Pausing, closing and stopping have none, since each needs a counted
 * start between, and hiding the robots cannot be taken back here: a stop is
 * never refused for an hour somebody else used up.
 */
const CEILINGS = {
  'site.switch_paused': null,
  'site.switch_resumed': 'console_site_change',
  'site.story_hidden': 'console_site_change',
  'site.story_shown': 'console_site_change',
  'site.match_featured': 'console_site_publish',
  'site.feature_ended': 'console_site_change',
  'site.language_held': 'console_site_change',
  'site.language_released': 'console_site_change',
  'site.order_saved': 'console_site_change',
  'site.signups_closed': null,
  'site.signups_opened': 'console_site_change',
  'robots.stopped': null,
  'robots.started': 'console_site_change',
  'robots.hidden': null,
  'crew.stopped': null,
  'crew.started': 'console_site_change',
  'crew.contact_added': 'console_site_change',
  'crew.contact_removed': null,
  'crew.removal_started': 'console_site_change',
  'crew.removal_given_up': null,
} as const;
export type SiteChangeName = keyof typeof CEILINGS;

/** What a change counts under, with every name that counts there too; null for one that is free. */
export function ceilingOf(change: SiteChangeName): { name: string; covers: string[] } | null {
  const name = CEILINGS[change];
  if (name === null) return null;
  return {
    name,
    covers: Object.entries(CEILINGS)
      .filter(([, own]) => own === name)
      .map(([one]) => one),
  };
}
