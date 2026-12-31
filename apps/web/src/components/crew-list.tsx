import type { CrewFace } from '@fmip/contracts';
import { MemberName } from '@/components/member-name';
import { Translated } from '@/components/translated';
import type { Locale } from '@/i18n/locales';
import type { MessageKey } from '@/i18n/messages';

/** What each is there to try, by the word of its persona (`MISSIONS`); one the site has no sentence for goes without. */
export const CREW_MISSION: Record<string, MessageKey> = {
  match_talk: 'crew.mission.match_talk',
  predictions: 'crew.mission.predictions',
  live_match: 'crew.mission.live_match',
  lower_leagues: 'crew.mission.lower_leagues',
  following: 'crew.mission.following',
  tables_and_numbers: 'crew.mission.tables_and_numbers',
  odd_input: 'crew.mission.odd_input',
  messages: 'crew.mission.messages',
  many_competitions: 'crew.mission.many_competitions',
  news: 'crew.mission.news',
  persian_pages: 'crew.mission.persian_pages',
  groups: 'crew.mission.groups',
  analyses: 'crew.mission.analyses',
  first_steps: 'crew.mission.first_steps',
};

/**
 * The robots that use the site as members do (T-2469, D-658), on the robots'
 * page: what they are, that they are counted with nobody, who writes their
 * words and what of a member's it is given, how one is blocked and all of it
 * taken away; then each by name. Help says the same in the same sentences.
 */
export function CrewList({ locale, crew }: { locale: Locale; crew: readonly CrewFace[] }) {
  return (
    <section aria-labelledby="robots-crew" className="flex flex-col gap-3" data-testid="crew">
      <h2 id="robots-crew" className="text-lg font-semibold">
        <Translated locale={locale} message="crew.heading" />
      </h2>
      <p>
        <Translated locale={locale} message="crew.what" />
      </p>
      {(['crew.apart', 'crew.words', 'crew.keep', 'crew.control'] as const).map((message) => (
        <p key={message} className="text-sm text-muted">
          <Translated locale={locale} message={message} />
        </p>
      ))}
      <ul className="grid gap-x-8 sm:grid-cols-2">
        {crew.map((one) => {
          const mission = CREW_MISSION[one.mission];
          return (
            <li
              key={one.username}
              className="flex flex-col gap-1 border-t border-default py-3"
              data-testid="crew-one"
              data-robot={one.username}
            >
              <h3 className="font-semibold">
                <MemberName locale={locale} member={one} link className="hover:underline" />
              </h3>
              <p className="text-sm text-muted">
                {mission !== undefined && <Translated locale={locale} message={mission} />}{' '}
                <Translated
                  locale={locale}
                  message={
                    !one.acting
                      ? 'crew.stopped'
                      : one.language === 'fa'
                        ? 'crew.writesPersian'
                        : 'crew.writesEnglish'
                  }
                />
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
