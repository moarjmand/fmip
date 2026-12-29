import Link from '@/components/ui/link';
import type { MatchViewing, Territory, ViewingOption } from '@fmip/contracts';
import { Pictured } from '@/components/lite-mode';
import { MessageText } from '@/components/message-text';
import { Translated } from '@/components/translated';
import { Button, LinkOut, Notice, Select, inlineTargetClasses } from '@/components/ui';
import { formatDateTime } from '@/i18n/format';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import { type MessageKey, interpolate, message } from '@/i18n/messages';
import { territoryName, territoryOptions } from '@/lib/territory';
import {
  ACCESS_KEY,
  KIND_KEY,
  carriedTerritory,
  highlightsState,
  noneAnywhere,
  optionsState,
  serviceNames,
  withTerritory,
} from '@/lib/viewing';

/**
 * Where a match can be watched, and its highlight afterwards (blueprint 11,
 * T-314, T-315): one component, rendered in four places, one answer.
 *
 * No territory has a broadcaster for the match (T-2098): that is said first,
 * and nothing is asked. Otherwise four sentences. No territory: the surface
 * asks -- a
 * member is sent to settings, a guest gets a chooser whose pick travels in
 * the address, and nothing is read off an IP. A territory nobody declared:
 * "no viewing information yet for X", which is what is true. A territory a
 * source covers with nothing listed: "no official service listed", which is
 * then a fact. Listings: the service, its kind, the access, the kick-off in
 * the viewer's zone and the official destination, never a stream of ours.
 * After the match, the highlight: a player only from a source that grants
 * one, the official page from everybody, so there is never a dead player.
 *
 * `null` for `viewing` means the viewing service could not be reached, and
 * the surface says so rather than rendering an empty module (rule 3).
 */
interface Common {
  locale: string;
  timeZone: string;
  viewing: MatchViewing | null;
  kickoffAt: string;
  status: string;
  signedIn: boolean;
  /** The match page, for a guest's links and the chooser's action. */
  href: string;
}

type Props = Common &
  (
    | {
        variant: 'panel';
        /** For a guest's chooser; `null` when the list could not be loaded. */
        territories: Territory[] | null;
        /** Query values the chooser must keep, such as an explicit zone. */
        hidden?: Record<string, string>;
      }
    | { variant: 'line' }
  );

export function ViewingPanel(props: Props) {
  if (props.variant === 'line') return <ViewingLine {...props} />;
  const { locale, timeZone, viewing, kickoffAt, status, signedIn, href, territories } = props;
  if (viewing === null) {
    return (
      <section className="flex flex-col gap-2" data-testid="viewing" data-state="unreachable">
        <h2 className="text-lg font-semibold">
          <Translated locale={locale} message="viewing.title" />
        </h2>
        <Notice tone="danger">
          <Translated locale={locale} message="viewing.unreachable" />
        </Notice>
      </section>
    );
  }
  const state = optionsState(viewing);
  const name = nameOf(locale, viewing);
  const confirmed = viewing.options.last_updated_at ?? viewing.highlights.last_updated_at;
  const source = viewing.options.data?.[0]?.source ?? viewing.highlights.data?.[0]?.source ?? null;
  // No territory has a broadcaster for this match (T-2098): said before anything is asked of the
  // reader, whose territory then matters only where a finished match has a highlight.
  const none = noneAnywhere(viewing);
  const clip = status === 'finished' && viewing.anywhere?.highlights === true;
  const asks = viewing.anywhere?.options !== false || clip;
  return (
    <section className="flex flex-col gap-3" data-testid="viewing" data-state={state}>
      <h2 className="text-lg font-semibold">
        <Translated locale={locale} message="viewing.title" />
      </h2>
      {none && (
        <p data-testid="viewing-none">
          <Translated locale={locale} message="viewing.none" />
        </p>
      )}
      {asks && (
        <TerritoryChooser
          locale={locale}
          viewing={viewing}
          signedIn={signedIn}
          href={href}
          territories={territories}
          hidden={props.hidden ?? {}}
        />
      )}
      {state === 'ask' && asks && (
        <p data-testid="viewing-ask">
          <Translated locale={locale} message={none ? 'viewing.askHighlight' : 'viewing.ask'} />
        </p>
      )}
      {state === 'not_supplied' && !none && (
        <p data-testid="viewing-not-supplied">
          <Sentence locale={locale} message="watch.noInfo" territory={name} />.
        </p>
      )}
      {state === 'nothing_listed' && (
        <p data-testid="viewing-nothing-listed">
          <Sentence locale={locale} message="watch.nothingListed" territory={name} />.
        </p>
      )}
      {state === 'listed' && viewing.options.data !== null && (
        <ul className="flex flex-col gap-2" data-testid="viewing-options">
          {viewing.options.data.map((option) => (
            <Option
              key={option.id}
              option={option}
              locale={locale}
              timeZone={timeZone}
              kickoffAt={kickoffAt}
            />
          ))}
        </ul>
      )}
      {status === 'finished' && state !== 'ask' && (
        <Highlights locale={locale} viewing={viewing} name={name} />
      )}
      {confirmed !== null && state !== 'ask' && (
        <p className="text-xs text-muted" data-testid="viewing-confirmed">
          {source !== null && (
            <>
              <Translated locale={locale} message="viewing.source" /> {source.name} {'· '}
            </>
          )}
          <Translated locale={locale} message="viewing.confirmed" />{' '}
          <time dateTime={confirmed}>{formatDateTime(locale, confirmed, timeZone)}</time>
        </p>
      )}
    </section>
  );
}

/**
 * The match centre's score band (T-1384, D-202): "Watch: IRIB TV3 ↗ ·
 * Telewebion ↗" under the score, each service a link-out to its official
 * page that names it. Anything short of a listing is a link to the Watch
 * section, which says why in full (the four sentences above); an unreachable
 * service says nothing here, because the Watch section says it.
 */
export function WatchLine({ locale, viewing }: { locale: string; viewing: MatchViewing | null }) {
  if (viewing === null) return null;
  const options = optionsState(viewing) === 'listed' ? (viewing.options.data ?? []) : [];
  // One link per service: a service listed twice (free and registration) is one name.
  const services = options.filter(
    (option, index) =>
      options.findIndex((o) => o.broadcaster.id === option.broadcaster.id) === index,
  );
  if (services.length === 0) {
    return (
      <a
        href="#watch"
        // A control of its own, not a word in a sentence: 44px on a phone (T-1608).
        className={inlineTargetClasses('text-sm font-semibold underline max-md:min-h-touch')}
        data-testid="hero-watch"
        data-state={optionsState(viewing)}
      >
        <Translated locale={locale} message="viewing.title" />
      </a>
    );
  }
  return (
    <p
      className="flex flex-wrap items-center justify-center gap-x-2 text-sm font-semibold"
      data-testid="hero-watch"
      data-state="listed"
    >
      <Translated locale={locale} message="matchCentre.hero.watch" />
      {services.map((option, index) => (
        <span key={option.id} className="inline-flex items-center gap-2">
          {index > 0 && <span aria-hidden="true">·</span>}
          <LinkOut href={option.url} host={option.broadcaster.name} />
        </span>
      ))}
    </p>
  );
}

/**
 * After full time, the official highlight first in the score band (T-1384):
 * only when the highlights module lists a clip for the reader's territory --
 * a licensed feed's or the editorial desk's official page, both checked
 * sources (T-1361, T-1366) -- as a link-out that names who publishes it, with
 * the line that says nothing is hosted here (D-014). No clip, no button: the
 * Watch section says why.
 */
export function HighlightsLink({
  locale,
  viewing,
}: {
  locale: string;
  viewing: MatchViewing | null;
}) {
  if (viewing === null) return null;
  const state = highlightsState(viewing);
  const highlight = viewing.highlights.data?.[0];
  if (highlight === undefined || (state !== 'page' && state !== 'embed')) return null;
  const host = highlight.publisher ?? hostOf(highlight.url);
  return (
    <div
      className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2"
      data-testid="hero-highlights"
    >
      <LinkOut href={highlight.url} host={host} look="button" icon="play" testId="highlights-link">
        <Translated locale={locale} message="viewing.highlightsPage" />
      </LinkOut>
      <span className="text-sm text-muted">
        {interpolate(text(locale, 'matchCentre.hero.highlightsNote'), { host })}
      </span>
    </div>
  );
}

/** The site an address belongs to, without its "www.": what a link-out names when no publisher is. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** A message as a plain string, for an attribute or an option label, in the locale or English. */
function text(locale: string, key: MessageKey): string {
  return message(isLocale(locale) ? locale : DEFAULT_LOCALE, key).text;
}

/**
 * A sentence about a territory, the name placed where the locale's word
 * order puts it (T-1304): "No viewing information yet for Iran", but in
 * Persian the name sits before the verb. Marked as English, like
 * `Translated`, where the locale has no translation.
 */
function Sentence({
  locale,
  message: key,
  territory,
}: {
  locale: string;
  message: MessageKey;
  territory: string | null;
}) {
  const resolved = message(isLocale(locale) ? locale : DEFAULT_LOCALE, key);
  return (
    <MessageText
      message={{ ...resolved, text: interpolate(resolved.text, { territory: territory ?? '' }) }}
    />
  );
}

function nameOf(locale: string, viewing: MatchViewing): string | null {
  return viewing.territory.state === 'chosen'
    ? territoryName(locale, viewing.territory.territory)
    : null;
}

/**
 * Who the answer is for, and how to change it. A member's territory lives in
 * settings (T-312); a guest has nowhere to keep one, so the chooser is a
 * plain form whose pick goes into the address and follows them by link.
 */
export function TerritoryChooser({
  locale,
  viewing,
  signedIn,
  href,
  territories,
  hidden,
}: {
  locale: string;
  viewing: MatchViewing;
  signedIn: boolean;
  href: string;
  territories: Territory[] | null;
  hidden: Record<string, string>;
}) {
  const chosen = viewing.territory.state === 'chosen' ? viewing.territory.territory : null;
  const name = nameOf(locale, viewing);
  if (signedIn) {
    return (
      <p className="text-sm text-muted" data-testid="viewing-territory">
        {chosen !== null && (
          <>
            <Translated locale={locale} message="viewing.in" /> {name} {'· '}
          </>
        )}
        <Link href={`/${locale}/settings#territory`} className="underline">
          <Translated
            locale={locale}
            message={chosen === null ? 'viewing.choose' : 'viewing.change'}
          />
        </Link>
      </p>
    );
  }
  if (territories === null) {
    return (
      <p className="text-sm text-muted" data-testid="viewing-territory">
        {chosen !== null ? (
          <>
            <Translated locale={locale} message="viewing.in" /> {name}
          </>
        ) : (
          <Translated locale={locale} message="viewing.choose" />
        )}
      </p>
    );
  }
  return (
    <form
      method="get"
      action={href}
      className="flex flex-wrap items-end gap-2 text-sm"
      data-testid="viewing-territory-form"
    >
      {Object.entries(hidden).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      <Select
        label={<Translated locale={locale} message="viewing.askLabel" />}
        name="territory"
        size="sm"
        defaultValue={chosen?.code ?? ''}
      >
        {territoryOptions(locale, territories, text(locale, 'viewing.notChosen')).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <Button type="submit" className="max-md:min-h-touch">
        <Translated locale={locale} message="viewing.askSubmit" />
      </Button>
    </form>
  );
}

function Option({
  option,
  locale,
  timeZone,
  kickoffAt,
}: {
  option: ViewingOption;
  locale: string;
  timeZone: string;
  kickoffAt: string;
}) {
  const name =
    option.broadcaster.homepage_url === null ? (
      <span className="font-medium">{option.broadcaster.name}</span>
    ) : (
      <a
        href={option.broadcaster.homepage_url}
        rel="noopener noreferrer"
        className="font-medium underline"
      >
        {option.broadcaster.name}
      </a>
    );
  return (
    <li
      className="flex flex-wrap items-baseline gap-x-3 gap-y-1"
      data-testid="viewing-option"
      data-access={option.access}
    >
      {name}
      <span className="text-xs uppercase tracking-wide text-muted">
        <Translated locale={locale} message={KIND_KEY[option.broadcaster.kind]} />
      </span>
      <span className="text-sm">
        <Translated locale={locale} message={ACCESS_KEY[option.access]} />
      </span>
      <span className="text-sm text-muted">
        <Translated locale={locale} message="viewing.kickoff" />{' '}
        <time dateTime={kickoffAt}>{formatDateTime(locale, kickoffAt, timeZone)}</time>
      </span>
      <a
        href={option.url}
        rel="noopener noreferrer"
        className="text-sm underline"
        data-testid="viewing-official"
      >
        <Translated locale={locale} message="viewing.officialPage" />
      </a>
    </li>
  );
}

function Highlights({
  locale,
  viewing,
  name,
}: {
  locale: string;
  viewing: MatchViewing;
  name: string | null;
}) {
  const state = highlightsState(viewing);
  const highlight = viewing.highlights.data?.[0];
  return (
    <div className="flex flex-col gap-2" data-testid="viewing-highlights" data-state={state}>
      <h3 className="font-semibold">
        <Translated locale={locale} message="viewing.highlights" />
      </h3>
      {state === 'not_supplied' && (
        <p>
          <Sentence locale={locale} message="watch.highlightsNoInfo" territory={name} />.
        </p>
      )}
      {state === 'none' && (
        <p>
          <Sentence locale={locale} message="watch.highlightsNone" territory={name} />.
        </p>
      )}
      {highlight !== undefined && (state === 'page' || state === 'embed') && (
        <>
          {state === 'embed' && highlight.embed_url !== null && (
            // No player in lite mode (T-1387): the link below still leads to the clip.
            <Pictured>
              <iframe
                src={highlight.embed_url}
                title={text(locale, 'viewing.highlightsPlayer')}
                className="aspect-video w-full"
                allowFullScreen
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
                data-testid="viewing-embed"
              />
            </Pictured>
          )}
          <a
            href={highlight.url}
            rel="noopener noreferrer"
            className="underline"
            data-testid="viewing-highlight-page"
          >
            <Translated locale={locale} message="viewing.highlightsPage" />
            <Publisher name={highlight.publisher} />
          </a>
        </>
      )}
    </div>
  );
}

/**
 * Who published a feed's clip ("LaLiga"), after the link's words (T-1366):
 * the publisher's own name, isolated so it reads correctly in either
 * direction. Nothing for the desk's page, which names no publisher.
 */
function Publisher({ name }: { name: string | null }) {
  if (name === null) return null;
  return (
    <>
      {' ('}
      <bdi data-testid="viewing-highlight-publisher">{name}</bdi>
      {')'}
    </>
  );
}

/** The same answer in one line, for a fixture list and the feed. */
function ViewingLine({ locale, viewing, status, signedIn, href }: Common) {
  if (viewing === null) {
    return (
      <p className="text-xs text-muted" data-testid="viewing-line" data-state="unreachable">
        <Translated locale={locale} message="viewing.unreachable" />
      </p>
    );
  }
  const state = noneAnywhere(viewing) ? 'none' : optionsState(viewing);
  const name = nameOf(locale, viewing);
  const highlight = status === 'finished' ? viewing.highlights.data?.[0] : undefined;
  return (
    <p className="text-xs text-muted" data-testid="viewing-line" data-state={state}>
      {state === 'none' && <Translated locale={locale} message="viewing.none" />}
      {state === 'ask' && (
        <Link
          href={signedIn ? `/${locale}/settings#territory` : href}
          className={inlineTargetClasses('underline')}
        >
          <Translated locale={locale} message="viewing.choose" />
        </Link>
      )}
      {state === 'not_supplied' && (
        <Sentence locale={locale} message="watch.noInfo" territory={name} />
      )}
      {state === 'nothing_listed' && (
        <Sentence locale={locale} message="watch.nothingListed" territory={name} />
      )}
      {state === 'listed' && viewing.options.data !== null && (
        <>
          <Translated locale={locale} message="viewing.on" />{' '}
          {serviceNames(locale, viewing.options.data)}
          {' · '}
          <Link
            href={withTerritory(href, carriedTerritory(viewing, signedIn))}
            className={inlineTargetClasses('underline')}
          >
            <Translated locale={locale} message="viewing.matchCentre" />
          </Link>
        </>
      )}
      {highlight !== undefined && (
        <>
          {' · '}
          <a
            href={highlight.url}
            rel="noopener noreferrer"
            className={inlineTargetClasses('underline')}
          >
            <Translated locale={locale} message="viewing.highlightsPage" />
            <Publisher name={highlight.publisher} />
          </a>
        </>
      )}
    </p>
  );
}
