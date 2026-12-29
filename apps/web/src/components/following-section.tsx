import type { CompetitionSummary, FollowedEntity, TeamSummary } from '@fmip/contracts';
import { FollowSubmit } from '@/components/follow-submit';
import { LeagueOrder } from '@/components/league-order';
import Link from '@/components/ui/link';
import { FollowIntentMark } from '@/components/push-offer-mark';
import { PushOfferFor } from '@/components/push-offer-for';
import { Translated } from '@/components/translated';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { type MessageKey, interpolate, t } from '@/i18n/messages';
import { followAction, unfollowAction } from '@/lib/auth-actions';
import { Button, Icon, Select } from '@/components/ui';
import { cx } from '@/components/ui/cx';

interface Props {
  locale: string;
  following: FollowedEntity[];
  teams: TeamSummary[];
  competitions: CompetitionSummary[];
  /** The site's own order of the competitions, ids first to last (T-2424). */
  leagueOrder?: string[];
}

const TYPE_LABEL: Record<FollowedEntity['entity_type'], MessageKey> = {
  team: 'news.filter.team',
  competition: 'news.filter.competition',
  person: 'followingPage.player',
  fixture: 'news.match',
};

/**
 * The member's follows and favourites on the settings page (T-042). Plain
 * forms posting to server actions: each button is one intent, so it works
 * without JavaScript and needs no client state. Follow controls on team,
 * competition and player pages arrive with those pages (E3); until then the
 * pickers below are the way in. A follow made with a picker brings up the
 * offer of push on this device (T-1429), and the intro links to the alert
 * settings, where the switch is.
 */
export function FollowingSection({
  locale,
  following,
  teams,
  competitions,
  leagueOrder = [],
}: Props) {
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const follow = followAction.bind(null, locale);
  const unfollow = unfollowAction.bind(null, locale);
  const followedIds = new Set(following.map((f) => `${f.entity_type}:${f.entity_id}`));
  const unfollowedTeams = teams.filter((t) => !followedIds.has(`team:${t.id}`));
  const unfollowedCompetitions = competitions.filter(
    (c) => !followedIds.has(`competition:${c.id}`),
  );

  return (
    <section className="flex flex-col gap-4" data-testid="following-section">
      <h2 className="text-xl font-semibold">
        <Translated locale={locale} message="feed.title" />
      </h2>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="followingPage.intro" />{' '}
        <Link
          href={`/${locale}/settings/notifications`}
          className="underline"
          data-testid="following-alert-settings"
        >
          <Translated locale={locale} message="feed.alertSettings" />
        </Link>
      </p>

      {following.length === 0 ? (
        <p className="text-sm text-muted">
          <Translated locale={locale} message="followingPage.nothing" />
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-default">
          {following.map((item) => (
            <li
              key={`${item.entity_type}:${item.entity_id}`}
              className="flex items-center gap-2 py-2 md:gap-3"
              data-testid="following-item"
            >
              <span className="min-w-0 flex-1">
                {item.favourite && (
                  <span aria-label={t(resolved, 'followingPage.favourite')} className="me-1">
                    ★
                  </span>
                )}
                {item.name}
                <span className="ms-2 text-xs uppercase text-muted">
                  <Translated locale={locale} message={TYPE_LABEL[item.entity_type]} />
                </span>
              </span>
              {/* A match is followed, never pinned (D-116). */}
              {item.entity_type !== 'fixture' && (
                <form action={follow} className="contents">
                  <input type="hidden" name="entity_type" value={item.entity_type} />
                  <input type="hidden" name="entity_id" value={item.entity_id} />
                  <input type="hidden" name="favourite" value={item.favourite ? 'false' : 'true'} />
                  {/* On a phone a star, so a followed one stays one row; its words are its name. */}
                  <Button
                    type="submit"
                    variant="ghost"
                    size="sm"
                    className="max-md:grid max-md:size-11 max-md:shrink-0 max-md:place-items-center"
                  >
                    <Icon
                      name="star"
                      size={20}
                      className={cx('md:hidden', item.favourite && 'fill-accent text-accent')}
                    />
                    <span className="max-md:sr-only">
                      <Translated
                        locale={locale}
                        message={
                          item.favourite ? 'followingPage.unpin' : 'followingPage.makeFavourite'
                        }
                      />
                    </span>
                  </Button>
                </form>
              )}
              <form action={unfollow} className="contents">
                <input type="hidden" name="entity_type" value={item.entity_type} />
                <input type="hidden" name="entity_id" value={item.entity_id} />
                <FollowSubmit
                  locale={locale}
                  followed
                  name={item.name}
                  size="sm"
                  className="shrink-0"
                />
              </form>
            </li>
          ))}
        </ul>
      )}

      <LeagueOrder locale={locale} following={following} stated={leagueOrder} />

      <div className="grid gap-4 sm:grid-cols-2">
        <form action={follow} className="flex flex-col gap-2">
          <input type="hidden" name="entity_type" value="team" />
          <FollowIntentMark />
          <Select
            label={<Translated locale={locale} message="followingPage.followTeam" />}
            id="follow-team"
            name="entity_id"
            required
          >
            <option value="">{t(resolved, 'followingPage.chooseTeam')}</option>
            {unfollowedTeams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.kind === 'national'
                  ? interpolate(t(resolved, 'followingPage.nationalTeam'), { name: team.name })
                  : team.name}
              </option>
            ))}
          </Select>
          <FollowSubmit locale={locale} followed={false} size="sm" className="self-start" />
        </form>

        <form action={follow} className="flex flex-col gap-2">
          <input type="hidden" name="entity_type" value="competition" />
          <FollowIntentMark />
          <Select
            label={<Translated locale={locale} message="followingPage.followCompetition" />}
            id="follow-competition"
            name="entity_id"
            required
          >
            <option value="">{t(resolved, 'followingPage.chooseCompetition')}</option>
            {unfollowedCompetitions.map((competition) => (
              <option key={competition.id} value={competition.id}>
                {competition.name}
              </option>
            ))}
          </Select>
          <FollowSubmit locale={locale} followed={false} size="sm" className="self-start" />
        </form>
      </div>
      {/* Remounted by a new follow, so it takes that follow's mark (T-1429). */}
      <PushOfferFor key={following.length} locale={locale} entity={null} name={null} />
    </section>
  );
}
