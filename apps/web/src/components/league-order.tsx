import type { FollowedEntity } from '@fmip/contracts';
import { Translated } from '@/components/translated';
import { Button } from '@/components/ui';
import { Icon } from '@/components/ui/icons';
import { formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { interpolate, t } from '@/i18n/messages';
import { orderLeaguesAction } from '@/lib/auth-actions';
import { orderedLeagues } from '@/lib/league-order';

/**
 * The member's own order of the leagues they follow (T-2424, D-653), in
 * Settings, Following. Each button is a form that says which league goes which
 * way, so it works without a script and quick presses add up. A button at an
 * end stays in reach (`aria-disabled`): a press that brings a league to the top
 * keeps the keyboard where it was. One league has no order, so it is drawn from
 * two on, or while the member has an order to give up.
 */
export function LeagueOrder({
  locale,
  following,
  stated,
}: {
  locale: string;
  following: FollowedEntity[];
  /** The site's own order of the competitions, ids first to last. */
  stated: string[];
}) {
  const lang: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const leagues = orderedLeagues(following, stated);
  const own = leagues.some((league) => league.place !== undefined);
  if (leagues.length < 2 && !own) return null;
  const save = orderLeaguesAction.bind(null, locale);

  const move = (at: number, icon: 'up' | 'down') => {
    const atEnd = at === (icon === 'up' ? 0 : leagues.length - 1);
    return (
      <form action={save} className="contents">
        <input type="hidden" name="league" value={leagues[at]!.entity_id} />
        <input type="hidden" name="move" value={icon} />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          aria-disabled={atEnd || undefined}
          aria-label={interpolate(t(lang, icon === 'up' ? 'leagueOrder.up' : 'leagueOrder.down'), {
            name: leagues[at]!.name,
          })}
          className="grid size-11 shrink-0 place-items-center aria-disabled:opacity-50"
          data-testid={`league-order-${icon}`}
        >
          <Icon name={icon} size={20} />
        </Button>
      </form>
    );
  };

  return (
    <section className="flex flex-col gap-3" data-testid="league-order">
      <h3 className="text-lg font-semibold">
        <Translated locale={locale} message="leagueOrder.title" />
      </h3>
      <p className="text-sm text-muted">
        <Translated locale={locale} message="leagueOrder.intro" />
      </p>
      <ol className="flex flex-col divide-y divide-default">
        {leagues.map((league, at) => (
          <li
            key={league.entity_id}
            className="flex items-center gap-2 py-2"
            data-testid="league-order-item"
          >
            <span className="w-6 shrink-0 text-end text-sm text-muted tabular-nums">
              {formatNumber(lang, at + 1)}
            </span>
            <span className="min-w-0 flex-1">
              <bdi>{league.name}</bdi>
            </span>
            {move(at, 'up')}
            {move(at, 'down')}
          </li>
        ))}
      </ol>
      {own && (
        <form action={save}>
          <input type="hidden" name="reset" value="1" />
          <Button type="submit" variant="ghost" size="md" data-testid="league-order-reset">
            <Translated locale={locale} message="leagueOrder.reset" />
          </Button>
        </form>
      )}
    </section>
  );
}
