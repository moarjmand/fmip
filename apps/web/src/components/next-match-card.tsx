import type { ReactNode } from 'react';
import type { MatchViewing, TeamFixture } from '@fmip/contracts';
import Link from '@/components/ui/link';
import { formatDate } from '@/i18n/format';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { interpolate, message } from '@/i18n/messages';
import { stageNames } from '@/lib/competition';
import { roundBesideStage } from '@/lib/stage-label';
import { pickCardPath, pickOpen } from '@/lib/pick';
import type { CardForecast } from '@/lib/score-card-products';
import { formatKickoff } from '@/lib/scores';
import { territoryName } from '@/lib/territory';
import { noneAnywhere, optionsState } from '@/lib/viewing';
import { zoneWords } from '@/lib/reader-time-zone';
import { forecastBarWords } from '@/lib/words-server';
import { NAME_WRAP, PHONE_STEPS, nameFit } from '@/lib/word-fit';
import { EntityImage } from '@/components/entity-image';
import { ForecastBarWithReceipt } from '@/components/forecast-receipt';
import { MessageText } from '@/components/message-text';
import { ModelBox } from '@/components/model-box';
import { PickLink } from '@/components/pick-link';
import { Translated } from '@/components/translated';
import { Icon, LinkOut, inlineTargetClasses } from '@/components/ui';

/**
 * "Next match" (T-1388, D-206; the Club board's card since T-1499): the top
 * of a club page. The opponent, the date and kick-off in the reader's zone (named:
 * "Tehran time"), the statistical model's bar with its version and time --
 * or, with no forecast yet, a sentence saying so instead of empty lanes
 * (rule 3) -- and who broadcasts it in the reader's territory, each
 * broadcaster a link-out that names itself.
 *
 * Fed by answers the API already gives: the team page's `next_match`, the
 * model's pre-kick-off summary reduced to `CardForecast` (`cardForecast`, or
 * `{ state: 'unreachable' }` when the forecast service did not answer), and
 * the match's viewing listing (`null` when that did not answer). Only the
 * model's product is on the card; the community and the founder are not
 * summarised here (rule 6). A server component: it reads the catalogues.
 *
 * T-1741 (D-362): the model's bar stands in the `ModelBox`, each figure
 * beside its side's name, so the forecast reads as the model's; under it
 * "Make your pick", an outlined link (`PickLink`) to the match page's pick
 * card (`pickCardPath`), only while the match has not kicked off (`pickOpen`),
 * and beside it the caller's `follow` control. The card holds no pick
 * buttons: a pick starts on the match page or the matches list.
 */
export function NextMatchCard({
  fixture,
  forecast,
  viewing,
  locale,
  timeZone,
  now,
  follow,
}: {
  fixture: TeamFixture;
  forecast: CardForecast;
  /** The match's viewing listing in the reader's territory; `null`: the service did not answer. */
  viewing: MatchViewing | null;
  locale: string;
  timeZone: string;
  /** The moment the page was rendered: with it, a kick-off already past offers no pick. */
  now?: number;
  /** Follow for the club, beside "Make your pick" (`CardFollow`); the page composes it. */
  follow?: ReactNode;
}) {
  const l: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const when = formatDate(l, fixture.kickoff_at, timeZone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const zone = zoneWords(l, timeZone);
  const competition = fixture.competition.short_name ?? fixture.competition.name;
  // The stage and round in our words (D-193), never the feed's text (T-1386).
  const round = stageNames(l, fixture.stage?.name, roundBesideStage(fixture.stage, fixture.round));
  // From the match's own status, not the clock: a render stays pure.
  const started = fixture.status !== 'scheduled';
  const open = pickOpen(fixture, now);
  return (
    <article
      aria-labelledby="next-match-heading"
      className="flex min-w-0 flex-col overflow-hidden rounded-card border border-default bg-surface"
      data-testid="next-match"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-default px-4 py-3 sm:px-5">
        {/* A heading, as every other card on the page has (T-1563). */}
        <h2
          id="next-match-heading"
          className="text-xs font-extrabold text-accent uppercase ltr:tracking-widest"
        >
          <Translated locale={l} message="nextMatch.title" />
        </h2>
        <span className="text-sm text-muted">
          <bdi>{competition}</bdi>
          {round.map((label) => (
            <span key={label}>
              {' · '}
              <bdi>{label}</bdi>
            </span>
          ))}
          <span data-testid="next-match-when">
            {' · '}
            {when} · {zone}
          </span>
        </span>
      </div>

      <Link
        href={`/${locale}/match/${fixture.id}`}
        className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-4 py-5 sm:gap-5 sm:px-5 sm:py-6"
        data-testid="next-match-link"
      >
        {/* Each side's crest at the outer edge, above the name on a phone (T-1617). */}
        <span className="flex min-w-0 flex-col items-end gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
          <EntityImage media={fixture.home.crest} kind="crest" name={fixture.home.name} size={40} />
          <b
            className={`min-w-0 text-end text-lg font-extrabold sm:text-2xl ${NAME_WRAP} ${nameFit(fixture.home.name, 11, PHONE_STEPS)}`}
          >
            <bdi>{fixture.home.name}</bdi>
          </b>
        </span>
        <b
          className="text-2xl leading-none font-black font-stretch-condensed tabular-nums sm:text-3xl"
          dir="ltr"
        >
          <time dateTime={fixture.kickoff_at}>
            {formatKickoff(l, fixture.kickoff_at, timeZone)}
          </time>
        </b>
        <span className="flex min-w-0 flex-col items-start gap-2 sm:flex-row-reverse sm:items-center sm:justify-end sm:gap-3">
          <EntityImage media={fixture.away.crest} kind="crest" name={fixture.away.name} size={40} />
          <b
            className={`min-w-0 text-start text-lg font-extrabold sm:text-2xl ${NAME_WRAP} ${nameFit(fixture.away.name, 11, PHONE_STEPS)}`}
          >
            <bdi>{fixture.away.name}</bdi>
          </b>
        </span>
      </Link>

      <div className="flex flex-col gap-3 px-4 pb-4 sm:px-5">
        <ModelBox locale={l} testId="next-match-model">
          <ForecastBarWithReceipt
            forecast={forecast}
            home={fixture.home.name}
            away={fixture.away.name}
            started={started}
            locale={l}
            timeZone={timeZone}
            zone={zone}
            words={forecastBarWords(l)}
          />
        </ModelBox>

        {(open || (follow !== undefined && follow !== null)) && (
          <div className="flex flex-wrap items-center gap-2" data-testid="next-match-actions">
            {open && (
              <PickLink
                href={pickCardPath(locale, fixture.id)}
                testId="next-match-pick"
                className="max-sm:flex-1"
              >
                <Translated locale={l} message="pick.make" />
              </PickLink>
            )}
            {follow}
          </div>
        )}

        <Broadcasters viewing={viewing} fixtureId={fixture.id} locale={l} />
      </div>
    </article>
  );
}

/** "Watch: IRIB TV3 ↗ · Telewebion ↗", or why there is no such line. */
function Broadcasters({
  viewing,
  fixtureId,
  locale,
}: {
  viewing: MatchViewing | null;
  fixtureId: string;
  locale: Locale;
}) {
  const state =
    viewing === null ? 'unreachable' : noneAnywhere(viewing) ? 'none' : optionsState(viewing);
  const territory =
    viewing !== null && viewing.territory.state === 'chosen'
      ? territoryName(locale, viewing.territory.territory)
      : '';
  const sentence = (key: 'scores.card.noSchedule' | 'scores.card.nothingListed') => {
    const m = message(locale, key);
    return <MessageText message={{ ...m, text: interpolate(m.text, { territory }) }} />;
  };
  return (
    <p
      className="flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-default pt-2 text-sm"
      data-testid="next-match-watch"
      data-state={state}
    >
      <Icon name="screen" className="text-muted" />
      <span className="font-semibold text-muted">
        <Translated locale={locale} message="scores.card.watch" />
      </span>
      {state === 'listed' && viewing?.options.data ? (
        viewing.options.data.map((option, index) => (
          <span key={option.id} className="inline-flex items-center gap-1.5">
            {index > 0 && <span aria-hidden="true">·</span>}
            <LinkOut href={option.url} host={option.broadcaster.name} />
          </span>
        ))
      ) : state === 'none' ? (
        <Translated locale={locale} message="viewing.none" />
      ) : state === 'ask' ? (
        <Link
          href={`/${locale}/match/${fixtureId}#watch`}
          // A control of its own, not a word in a sentence: 44px on a phone (T-1608).
          className={inlineTargetClasses('underline max-md:min-h-touch')}
        >
          <Translated locale={locale} message="scores.card.chooseTerritory" />
        </Link>
      ) : state === 'not_supplied' ? (
        sentence('scores.card.noSchedule')
      ) : state === 'nothing_listed' ? (
        sentence('scores.card.nothingListed')
      ) : (
        <Translated locale={locale} message="scores.card.unreachable" />
      )}
    </p>
  );
}
