import type { FollowedEntity } from '@fmip/contracts';
import { Translated } from '@/components/translated';
import { Button } from '@/components/ui';
import { Icon } from '@/components/ui/icons';
import { formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { interpolate, t } from '@/i18n/messages';
import { orderLeaguesAction } from '@/lib/auth-actions';
import { moved, orderedLeagues } from '@/lib/league-order';

/**
 * The member's own order of the leagues they follow (T-2424, D-653), in
 * Settings, Following. Each button is a form that posts the whole new order, as
 * the API takes it, so it works without a script and a press gives the order
 * the page then shows. One league has no order, so it is drawn from two on.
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
  if (leagues.length < 2) return null;
  const save = orderLeaguesAction.bind(null, locale);
  const ids = leagues.map((league) => league.entity_id);

  const move = (at: number, to: number, icon: 'up' | 'down') => {
    const order = moved(ids, at, to);
    return (
      <form action={save} className="contents">
        <input type="hidden" name="order" value={order?.join(',') ?? ''} />
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={order === null}
          aria-label={interpolate(t(lang, icon === 'up' ? 'leagueOrder.up' : 'leagueOrder.down'), {
            name: leagues[at]!.name,
          })}
          className="grid size-11 shrink-0 place-items-center disabled:opacity-40"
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
            {move(at, at - 1, 'up')}
            {move(at, at + 1, 'down')}
          </li>
        ))}
      </ol>
      {leagues.some((league) => league.place !== undefined) && (
        <form action={save}>
          <input type="hidden" name="order" value="" />
          <Button type="submit" variant="ghost" size="md" data-testid="league-order-reset">
            <Translated locale={locale} message="leagueOrder.reset" />
          </Button>
        </form>
      )}
    </section>
  );
}
