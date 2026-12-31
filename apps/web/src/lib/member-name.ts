import { isDeletedMember, isRemovedRobot, isRobotMember } from '@fmip/contracts';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import { type MessageKey, t } from '@/i18n/messages';

/**
 * What a member is called on a page (T-908, D-094).
 *
 * A deleted account keeps a `deleted_` + 12 hex username and a stored
 * `display_name` of the English literal "Deleted member". Neither is shown:
 * the tombstone username is recognised by `isDeletedMember` (the contract's
 * rule, never a match on the stored name) and the member is called
 * `account.deletedMember` in the reader's language. This file and
 * `components/member-name.tsx` are the only places in `apps/web` that read a
 * member's `display_name` for display; `member-names.spec.ts` holds that.
 *
 * One of the site's robots is called by its name in the reader's language
 * (T-2365): it begins with "Agent" or «ربات», so it says what it is where no
 * label fits, a title or a line of text. `MemberName` puts the label beside it.
 */
export interface NamedMember {
  username: string;
  /** Absent where a contract carries the username only (a leaderboard row, a message's author). */
  display_name?: string;
}

/** The robots' names in every language, by username; `robots.json` holds the two they are made with. */
const ROBOT_NAMES: Readonly<Record<string, MessageKey>> = {
  'agent-homeside': 'robot.name.homeside',
  'agent-form': 'robot.name.form',
  'agent-ledger': 'robot.name.ledger',
  'agent-skeptic': 'robot.name.skeptic',
  'agent-coin': 'robot.name.coin',
  'agent-wall': 'robot.name.wall',
  'agent-underdog': 'robot.name.underdog',
  'agent-deadlock': 'robot.name.deadlock',
  'agent-goals': 'robot.name.goals',
  'agent-fresh-legs': 'robot.name.fresh-legs',
  'agent-memory': 'robot.name.memory',
  'agent-chances': 'robot.name.chances',
  // Those that use the site as members do (T-2453); `crew.json` holds the two they are made with.
  'agent-crew-rabona': 'crew.name.rabona',
  'agent-crew-catenaccio': 'crew.name.catenaccio',
  'agent-crew-gegenpress': 'crew.name.gegenpress',
  'agent-crew-long-ball': 'crew.name.long-ball',
  'agent-crew-overlap': 'crew.name.overlap',
  'agent-crew-clean-sheet': 'crew.name.clean-sheet',
  'agent-crew-late-winner': 'crew.name.late-winner',
  'agent-crew-nutmeg': 'crew.name.nutmeg',
  'agent-crew-half-time': 'crew.name.half-time',
  'agent-crew-globetrotter': 'crew.name.globetrotter',
  'agent-crew-table-top': 'crew.name.table-top',
  'agent-crew-newsroom': 'crew.name.newsroom',
  'agent-crew-azadi': 'crew.name.azadi',
  'agent-crew-naghsh-e-jahan': 'crew.name.naghsh-e-jahan',
  'agent-crew-sorkhab': 'crew.name.sorkhab',
  'agent-crew-karun': 'crew.name.karun',
  'agent-crew-blue-derby': 'crew.name.blue-derby',
  'agent-crew-tactics-board': 'crew.name.tactics-board',
  'agent-crew-night-owl': 'crew.name.night-owl',
  'agent-crew-newcomer': 'crew.name.newcomer',
};

/** The name as plain text, for a title or a line built as a string. */
export function memberName(locale: string, member: NamedMember): string {
  const l = isLocale(locale) ? locale : DEFAULT_LOCALE;
  if (isDeletedMember(member.username)) return t(l, 'account.deletedMember');
  if (isRemovedRobot(member.username)) return t(l, 'crew.removed');
  if (isRobotMember(member.username)) {
    const key = ROBOT_NAMES[member.username];
    if (key !== undefined) return t(l, key);
  }
  return member.display_name ?? `@${member.username}`;
}

/** An account that is gone, a person's or a robot's: it has no handle and no page. */
export const isGone = (username: string): boolean =>
  isDeletedMember(username) || isRemovedRobot(username);

/** `@username`, or null for one that is gone: the tombstone is not a handle. */
export function memberHandle(username: string): string | null {
  return isGone(username) ? null : `@${username}`;
}

/** The member's profile, or null for one that is gone: there is nobody to open. */
export function memberProfileHref(locale: string, username: string): string | null {
  return isGone(username) ? null : `/${locale}/u/${encodeURIComponent(username)}`;
}
