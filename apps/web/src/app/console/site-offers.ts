import type {
  ConsoleSiteFeature,
  ConsoleSiteLanguage,
  ConsoleSiteMatch,
  ConsoleSiteSignups,
  ConsoleSiteStory,
  IncidentSwitchRecord,
} from '@fmip/contracts';
import type { ConsoleT } from '@/lib/console-lang';
import {
  type ChangeWords,
  FEATURE_WORDS,
  PAUSE_REASONS,
  SIGNUP_REASONS,
  SIGNUP_WORDS,
  STORY_WORDS,
  SWITCH_WORDS,
  type SiteSection,
  holdWords,
  languageName,
  matchName,
  releaseWords,
} from './site-words';

/**
 * What may be changed now, as the page offers it (T-2306): one button, what
 * it will do, and what the form sends. Built on the server, in the page and
 * in its searches, and handed whole to `SiteChange`.
 */

export type SiteAct =
  | 'pause'
  | 'resume'
  | 'close'
  | 'open'
  | 'hide'
  | 'show'
  | 'feature'
  | 'clear'
  | 'hold'
  | 'release';
/** What the robots' page changes (T-2363): one of them, or all. */
export type RobotAct = 'robot-stop' | 'robot-start' | 'robot-hide';
/** One robot's card there, or that of all of them. */
export type RobotSection = `robot-${string}`;
/** What the crew's page changes (T-2465): one of them, or all. */
export type CrewSwitch = 'crew-stop' | 'crew-start';
/** With whom they may speak. */
export type CrewAct = CrewSwitch | 'crew-contact-add' | 'crew-contact-remove';
/** Taking away what they did (T-2466), and leaving off what is left of it. */
export type CrewRemovalAct = 'crew-removal-start' | 'crew-removal-give-up';
/** One of the crew, all of them, or the list. */
export type CrewSection = `crew-${string}`;

export interface SiteOffer {
  /** Its own on the page. */
  key: string;
  /** The part of the page that says what became of it. */
  section: SiteSection | RobotSection | CrewSection;
  /** What it is about, said with the button to a screen reader; the data's own name keeps its direction. */
  about: string;
  /** A word of the page's own action: `SiteAct` here, the rest on the robots' (T-2363, T-2465, T-2466). */
  act: SiteAct | RobotAct | CrewAct | CrewRemovalAct;
  target: string;
  /** For a change that takes one back: which one, by its instant. */
  seen?: string;
  /** For a featured match: the hours from now until it is over, since a shorter time ends before it. */
  covers?: number;
  button: string;
  /** What will happen, and when, before it is sent. */
  confirm: string;
  submit: string;
  danger?: boolean;
  /** Asks for the console password as well. */
  password?: boolean;
  /** One tap in place of a sentence. */
  reasons?: readonly string[];
}

export interface SiteChangeState {
  error: string | null;
  done: string | null;
  /** The part of the page it was said to; null before the first change. */
  section: string | null;
  /** Refused because it is no longer as the page showed it. */
  conflict: boolean;
  /** Refused for the password, so that is where the hand goes back to. */
  password?: boolean;
}

export interface SiteFoundRow {
  id: string;
  title: string;
  detail: string;
  /** Why nothing can be done with it, beside its title. */
  mark: string | null;
  offer: SiteOffer | null;
}
export interface SiteFound {
  typed: string;
  error: string | null;
  /** Null before the first search and after one that failed. */
  found: SiteFoundRow[] | null;
}

const changeIn = ({ button, confirm, submit }: ChangeWords, t: ConsoleT) => ({
  button: t(button),
  confirm: t(confirm),
  submit: t(submit),
});

export function switchOffer(one: IncidentSwitchRecord, t: ConsoleT): SiteOffer {
  const words = SWITCH_WORDS[one.name];
  const shared = {
    key: one.name,
    section: 'urgent',
    about: t(words.title),
    target: one.name,
  } as const;
  return one.paused
    ? { ...shared, ...changeIn(words.resume, t), act: 'resume', seen: one.changed_at ?? '' }
    : {
        ...shared,
        ...changeIn(words.pause, t),
        act: 'pause',
        danger: true,
        reasons: PAUSE_REASONS.map((reason) => t(reason)),
      };
}

/** Null while the server itself has them closed: nothing here opens or closes them then. */
export function signupsOffer(signups: ConsoleSiteSignups, t: ConsoleT): SiteOffer | null {
  const shared = {
    key: 'signups',
    section: 'urgent',
    about: t(SIGNUP_WORDS.title),
    target: 'signups',
  } as const;
  switch (signups.state) {
    case 'closed_on_server':
      return null;
    case 'closed':
      return {
        ...shared,
        ...changeIn(SIGNUP_WORDS.open, t),
        act: 'open',
        seen: signups.last?.at ?? '',
        password: true,
      };
    case 'open':
      return {
        ...shared,
        ...changeIn(SIGNUP_WORDS.close, t),
        act: 'close',
        danger: true,
        reasons: SIGNUP_REASONS.map((reason) => t(reason)),
      };
  }
}

const headline = (story: ConsoleSiteStory, t: ConsoleT): string =>
  story.headline ?? t('خبری که متنش دیگر نیست', 'A story whose words are gone');

export const hideOffer = (story: ConsoleSiteStory, t: ConsoleT): SiteOffer => ({
  ...changeIn(STORY_WORDS.hide, t),
  key: `hide-${story.id}`,
  section: 'urgent',
  about: headline(story, t),
  act: 'hide',
  target: story.id,
  danger: true,
});
export const showOffer = (story: ConsoleSiteStory, t: ConsoleT): SiteOffer => ({
  ...changeIn(STORY_WORDS.show, t),
  key: `show-${story.id}`,
  section: 'urgent',
  about: headline(story, t),
  act: 'show',
  target: story.id,
  seen: story.hidden?.at ?? '',
});
export const storyLines = (story: ConsoleSiteStory, t: ConsoleT) => ({
  id: story.id,
  title: headline(story, t),
  detail: [story.source, story.published_at === null ? null : t.when(story.published_at)]
    .filter((part) => part !== null)
    .join(' · '),
  mark: story.hidden === null ? null : t('پنهان است', 'Hidden'),
});

/** Kick-off to the last whistle, stoppages and the interval in it, in hours. */
const MATCH_HOURS = 3;
export const featureOffer = (
  match: ConsoleSiteMatch,
  t: ConsoleT,
  now = Date.now(),
): SiteOffer => ({
  ...changeIn(FEATURE_WORDS.feature, t),
  key: `feature-${match.id}`,
  section: 'home',
  about: matchName(match, t),
  act: 'feature',
  target: match.id,
  covers: Math.max(0, Math.ceil((Date.parse(match.kickoff_at) - now) / 3_600_000)) + MATCH_HOURS,
});
export const clearOffer = (feature: ConsoleSiteFeature, t: ConsoleT): SiteOffer => ({
  ...changeIn(FEATURE_WORDS.clear, t),
  key: `clear-${feature.match.id}`,
  section: 'home',
  about: matchName(feature.match, t),
  act: 'clear',
  target: feature.match.id,
  seen: feature.featured_at,
});
export const matchLines = (match: ConsoleSiteMatch, t: ConsoleT) => ({
  id: match.id,
  title: matchName(match, t),
  detail: `${match.competition.name} · ${t.when(match.kickoff_at)}`,
  mark: null,
});

export function languageOffer(one: ConsoleSiteLanguage, t: ConsoleT): SiteOffer {
  const shared = {
    key: `language-${one.locale}`,
    section: 'languages',
    about: languageName(one.locale, t),
    target: one.locale,
  } as const;
  return one.held === null
    ? { ...shared, ...changeIn(holdWords(one.locale), t), act: 'hold', danger: true }
    : { ...shared, ...changeIn(releaseWords(one.locale), t), act: 'release', seen: one.held.at };
}
