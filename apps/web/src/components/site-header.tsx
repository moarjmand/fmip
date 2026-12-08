import { cookies } from 'next/headers';
import Link from '@/components/ui/link';
import { cache } from 'react';
import { BrandMark } from '@/components/brand-mark';
import { CompetitionsMenu } from '@/components/competitions-menu';
import { HeldLanguageNotice } from '@/components/held-language-notice';
import { Translated } from '@/components/translated';
import { LanguagePicker } from '@/components/language-picker';
import { MomentsRail } from '@/components/moments-rail';
import { RulesPrompt } from '@/components/rules-prompt';
import { HeaderSearchFieldLazy } from '@/components/search-combobox-lazy';
import { BottomTabBar, PrimaryNav } from '@/components/shell-nav';
import { ThemeSwitch } from '@/components/theme-switch';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { type Message, type MessageKey, attribute, message } from '@/i18n/messages';
import { fetchSession } from '@/lib/api';
import { readGuestChoices } from '@/lib/first-run-cookie';
import { HELD_NOTICE_COOKIE, currentHolds, heldNotice, offeredGiven } from '@/lib/language-hold';
import { offeredLanguages } from '@/lib/language-picker';
import { logoutAction } from '@/lib/auth-actions';
import { sessionCookieHeader } from '@/lib/session';
import type { ThemePreference } from '@/lib/theme';
import { readerTimeZone } from '@/lib/reader-time-zone';
import { suggestWords } from '@/lib/search-suggest';

/**
 * The site shell (T-1381, D-199): the header, the matchday rail under it
 * (T-1624, D-292) and the phone's bottom tab bar, the same on every page.
 *
 * Who is reading is asked once per request (`shellReader`, React's `cache`):
 * the header, the rail (the reader's zone, and My teams for a member) and
 * the tab bar ("Me") all need it. When the API is unreachable the visitor is shown as signed out,
 * which is the honest state: nothing could be verified.
 */
export const shellReader = cache(async () => {
  const session = await fetchSession(await sessionCookieHeader());
  const guest = session?.user ? null : await readGuestChoices();
  return { session, guest };
});

/** The header nav's words (`HEADER_NAV`, `MORE_NAV`), resolved here: the catalogues stay on the server. */
const NAV_LABELS: Record<string, MessageKey> = {
  matches: 'shell.nav.matches',
  competitions: 'shell.nav.competitions',
  leaderboard: 'nav.leaderboard',
  model: 'shell.nav.model',
  news: 'shell.nav.news',
  highlights: 'nav.highlights',
  more: 'shell.nav.more',
  // Named as the founder's (D-281, rule 6): "Analysis" alone could be the model's.
  analysis: 'analysis.founder.title',
  watch: 'nav.watch',
};

/** The bottom tab bar's words (`tabBarLinks`). */
const TAB_LABELS: Record<string, MessageKey> = {
  matches: 'shell.tab.matches',
  predict: 'shell.tab.predict',
  leagues: 'shell.tab.leagues',
  news: 'shell.tab.news',
  you: 'shell.tab.you',
};

function resolved(lang: Locale, keys: Record<string, MessageKey>): Record<string, Message> {
  return Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, message(lang, key)]));
}

/** A line icon on the 24-unit grid, 2px stroke, in the text colour (the Design System's icons). */
function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

/**
 * The one header (D-199, Stadiomind D-263, D-267). It follows the theme, as
 * the Design System's header does: the raised surface on a phone, the page's
 * ground from 768px, where the matchday rail continues it below.
 *
 * From 1024px one row, always (T-1534: a row that wrapped when Archivo
 * arrived moved the whole page): the wordmark, the nav (Matches,
 * Competitions, Predictions, The model, News, Highlights, then More with
 * the founder's analysis and Watch; D-281), then at the end the search
 * field, the language picker (a globe and the page's language, D-281), the
 * theme (Auto, Day, Night) and Sign in or the member's menu. The search
 * field is what gives way: it shrinks first, down to 7.5rem, where its word
 * is still whole, and then a member's handle is cut short (T-1991); below
 * 1280px it is a search link, the mark stands without its name and the
 * row's gaps and the nav's padding are tighter. On a phone or a tablet it
 * is the wordmark, search and the Menu (`<details>`, no script), which holds
 * the nav, the language, the theme and the account; on a phone the five main
 * sections are also in the bottom tab bar. What Stadiomind is and its rules
 * are in the site footer (`site-footer.tsx`).
 *
 * One copy of every link: from 1024px `.site-menu` in globals.css makes the
 * disclosure `display: contents` (where `::details-content` can be styled),
 * so its contents are laid out in the bar itself. Search is the one control
 * drawn twice, as a link below 1280px and a field from there, each with its own
 * test id.
 *
 * Every label goes through `Translated` or a resolved `Message` (T-151): on
 * an unfinished locale the English stands in, marked `lang="en"`.
 *
 * `banner` is drawn under the header and the matchday rail (T-1624): lite
 * mode's indicator (T-1387), which renders nothing when lite mode is off.
 */
export async function SiteHeader({
  locale,
  theme,
  banner,
}: {
  locale: string;
  theme: ThemePreference;
  banner?: React.ReactNode;
}) {
  const [{ session, guest }, holds, jar] = await Promise.all([
    shellReader(),
    currentHolds(),
    cookies(),
  ]);
  const me = session?.user ?? null;
  // T-1163 (D-155): a reader whose stored language is held back is told
  // once; the language they chose is kept, and the picker offers it again
  // the day it is released.
  const stored = me !== null ? me.preferred_language : guest?.language;
  const notice = heldNotice(
    stored,
    holds,
    (() => {
      const raw = jar.get(HELD_NOTICE_COOKIE)?.value;
      return raw === undefined ? undefined : decodeURIComponent(raw);
    })(),
  );
  const href = (path: string) => `/${locale}${path}`;
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const primary = attribute(lang, 'shell.nav.primary');
  const menu = attribute(lang, 'nav.menu');
  // The search icon leads to the search page; its name says what it searches.
  const search = attribute(lang, 'nav.searchLabel');
  const placeholder = message(lang, 'shell.search.placeholder');
  // The rail's "today" is the reader's: the member's zone, else the one a
  // guest chose, else the locale's default, as every page counts it (D-207).
  const timeZone = readerTimeZone(locale, me, guest);
  // A thumb-sized row in the phone's Menu.
  const item = 'flex min-h-touch items-center px-3';
  // The header's square tools: search on a phone, the Menu (D-263's 44px buttons).
  const tool =
    'flex size-touch items-center justify-center rounded-control border border-default bg-surface text-muted';

  return (
    <>
      {/* Sticky, 48px on a phone and 56px from 768px, but on the match page
        (T-1759, D-376): `.site-header` and `.site-bar` in globals.css, no
        script. Only the bar is in it; the notices follow it and scroll away. */}
      <header className="site-header border-b border-default bg-surface md:border-b-0 md:bg-canvas">
        <nav
          aria-label={primary.text}
          lang={primary.lang}
          // A guest's bar carries two account buttons (T-1736, D-358), so from
          // 1280px it keeps the tighter gaps of 1024px to 1279px (D-281) and
          // the search field keeps its room. 8px from 1024px (T-1786, D-389):
          // "Leaderboard" is wider than "Predictions" was, and a guest's
          // English row at 1024px already ran into the page's gutter.
          className={`site-bar page-frame flex items-center gap-x-2 ${
            me === null ? '' : 'xl:gap-x-4'
          }`}
        >
          <Link
            href={href('')}
            className="me-auto flex min-h-touch items-center gap-2.5 font-latin text-fg lg:-order-2 lg:me-0 lg:shrink-0"
            data-testid="nav-home"
          >
            {/* The mark in the colours of the ground it stands on (D-267):
              the header follows the theme, so both are drawn and globals.css
              shows the one the theme asks for. */}
            <BrandMark size={26} ground="day" className="brand-mark-day shrink-0" />
            <BrandMark size={26} ground="night" className="brand-mark-night shrink-0" />
            {/* The wordmark (D-262): Archivo 850 at 125% width, in capitals by
              CSS so a screen reader says the name rather than its letters.
              From 1024px to 1279px the mark stands alone so the row holds
              (T-1534), the name kept for a screen reader. */}
            <span className="text-base leading-none font-[850] tracking-wide uppercase font-stretch-expanded lg:text-lg lg:max-xl:sr-only">
              Stadiomind
            </span>
          </Link>
          {/* On a phone and a tablet, search is in the header (D-263); from
              1024px it follows the nav, and from 1280px it is the field in
              the bar, below. */}
          <Link
            href={href('/search')}
            aria-label={search.text}
            lang={search.lang}
            className={`${tool} lg:ms-auto lg:shrink-0 xl:hidden`}
            data-testid="nav-search"
          >
            <Icon>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-4-4" />
            </Icon>
          </Link>
          <details className="site-menu" data-testid="nav-menu">
            <summary
              aria-label={menu.text}
              lang={menu.lang}
              className={`${tool} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
            >
              <Icon>
                <path d="M4 7h16M4 12h16M4 17h16" />
              </Icon>
            </summary>
            {/* Its last item clear of the phone's tab bar: the header (at most
                4rem) above it no longer scrolls away (D-376), so the panel is
                as tall as the screen less both bars. */}
            <div className="site-menu-panel absolute inset-x-0 top-full z-30 flex max-h-[calc(100dvh-8.25rem-env(safe-area-inset-bottom))] flex-col gap-1 overflow-y-auto border-b border-default bg-surface px-4 py-3">
              {/* After the wordmark and before search (`order`: the search
                  link comes first in the source, for the phone). */}
              <PrimaryNav
                locale={locale}
                labels={resolved(lang, NAV_LABELS)}
                // For a guest the entries keep their 1024px padding from 1280px too.
                // 2px between entries in the bar (T-1786, D-389): each has its own padding.
                className={`flex flex-col lg:-order-1 lg:shrink-0 lg:flex-row lg:items-center lg:gap-0.5 ${
                  me === null ? 'xl:[&_.nav-entry]:px-1.5' : ''
                }`}
              />
              {/* The Design System's search field: a plain GET form, so it
                  works before any script, landing on the search page. It is
                  what gives way (T-1534): it takes the room the rest leave,
                  up to 16rem; below 1280px it folds into the search link.
                  Beside a member's menu it starts from 7.5rem and never goes
                  below it (T-1991): its icon, its word whole ("Search",
                  «جستجو») and the room Chrome keeps for a search field's
                  clear button; where the row is tighter, the handle is cut
                  instead. A guest's row has nothing else that gives way, so
                  there the field still shrinks to its icon: a floor pushed
                  the English row 7.3px into the gutter at a 1280px window
                  with a scrollbar, where the field is 112.7px and its word
                  still whole (rev-2026-11-30-08). */}
              <form
                action={href('/search')}
                role="search"
                className={`site-search relative hidden xl:ms-auto xl:flex xl:max-w-64 xl:grow ${
                  me === null ? 'xl:min-w-11 xl:basis-64' : 'xl:min-w-30 xl:basis-30'
                }`}
                data-testid="nav-search-form"
              >
                <label className="flex h-11 w-full min-w-0 items-center overflow-hidden gap-2 rounded-control border border-strong bg-surface px-3 text-caption focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
                  <Icon>
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-4-4" />
                  </Icon>
                  <span className="sr-only" lang={search.lang}>
                    {search.text}
                  </span>
                  {/* Suggestions while typing (T-1844, D-435); the list hangs from the form. */}
                  {/* No Suspense: the layout reads cookies, so every page renders per
                      request and the field is drawn in place, the term in the server's
                      HTML (as shell-nav.tsx reads useSearchParams, T-1850 review). */}
                  <HeaderSearchFieldLazy
                    locale={locale}
                    words={suggestWords(locale)}
                    // Its own name: the list and the live region inside the label must not join it.
                    label={search.text}
                    placeholder={placeholder.text}
                    inputClassName="w-full min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-caption"
                    testId="nav-search-input"
                  />
                </label>
              </form>
              {/* The globe (D-281): nothing until a second language is finished (T-306) and not held back (T-1163). */}
              <LanguagePicker
                languages={offeredLanguages(offeredGiven(holds))}
                label={attribute(lang, 'shell.language')}
              />
              {/* Auto, Day or Night, on every page (T-602, D-198, D-263). */}
              <div className="py-2 lg:py-0">
                <ThemeSwitch locale={locale} current={theme} variant="compact" />
              </div>
              {me === null ? (
                <div className="flex flex-col lg:flex-row lg:items-center lg:gap-2">
                  {/* A guest's Settings is the appearance alone: text size, contrast, motion (T-621).
                      In the phone's Menu only (T-1736, D-358): the desktop bar gives
                      its place to Create account, and the footer links Settings on
                      every page. */}
                  <Link
                    href={href('/settings')}
                    className={`${item} text-sm text-muted lg:hidden`}
                    data-testid="nav-settings-guest"
                  >
                    <Translated locale={locale} message="nav.settings" />
                  </Link>
                  {/* A guest is a new person (T-1736, D-358): Create account is the
                      header's one saffron button, Sign in the outlined one beside
                      it; in the phone's Menu both are full width, Create account
                      first. In the desktop bar Sign in comes first so the filled
                      button ends the row. On the register page, whose own button
                      is the view's filled one, globals.css does not draw it
                      (`header-create-account`, T-1737). 10px of padding in the
                      bar (T-1786, D-389), so a guest's English row fits at 1024px. */}
                  <div className="mt-1 flex flex-col gap-2 lg:mt-0 lg:flex-row-reverse lg:items-center">
                    <Link
                      href={href('/register')}
                      className="header-create-account inline-flex h-11 items-center justify-center rounded-control border border-brand bg-brand px-4 text-sm font-extrabold whitespace-nowrap text-on-brand hover:brightness-95 lg:px-2.5"
                      data-testid="nav-create-account"
                    >
                      <Translated locale={locale} message="shell.register" />
                    </Link>
                    <Link
                      href={href('/login')}
                      className="inline-flex h-11 items-center justify-center rounded-control border border-strong px-4 text-sm font-bold whitespace-nowrap hover:bg-surface-raised lg:px-2.5"
                      data-testid="nav-sign-in"
                    >
                      <Translated locale={locale} message="nav.signIn" />
                    </Link>
                  </div>
                </div>
              ) : (
                // From 1024px it may be narrower than its handle (T-1991): the
                // row cuts the handle rather than the search field's word.
                <details className="account-menu relative lg:min-w-0" data-testid="account-menu">
                  <summary className="flex min-h-touch cursor-pointer list-none items-center gap-1 rounded-control px-3 text-sm font-semibold lg:max-w-32 lg:border xl:max-w-44 lg:border-default lg:bg-surface [&::-webkit-details-marker]:hidden">
                    {/* A long name is cut short in the bar rather than pushing
                        the row wider (T-1534), with an ellipsis; the title
                        holds the whole of it (T-1991), on the left-to-right
                        isolate itself, so a Persian page's tooltip reads
                        "@name" and not "name@". */}
                    <bdi dir="ltr" title={`@${me.username}`} className="truncate">
                      @{me.username}
                    </bdi>
                    <span aria-hidden="true">▾</span>
                  </summary>
                  <div className="flex flex-col ps-3 lg:absolute lg:end-0 lg:top-full lg:z-40 lg:mt-1 lg:w-56 lg:rounded-control lg:border lg:border-default lg:bg-surface lg:px-2 lg:py-2">
                    <Link
                      href={href(`/u/${encodeURIComponent(me.username)}`)}
                      className={item}
                      data-testid="nav-me"
                    >
                      <bdi dir="ltr">@{me.username}</bdi>
                    </Link>
                    <Link href={href('/following')} className={item} data-testid="nav-following">
                      <Translated locale={locale} message="nav.following" />
                    </Link>
                    <Link href={href('/friends')} className={item} data-testid="nav-friends">
                      <Translated locale={locale} message="nav.friends" />
                    </Link>
                    <Link href={href('/messages')} className={item} data-testid="nav-messages">
                      <Translated locale={locale} message="nav.messages" />
                    </Link>
                    <Link href={href('/groups')} className={item} data-testid="nav-groups">
                      <Translated locale={locale} message="nav.groups" />
                    </Link>
                    <Link href={href('/settings')} className={item} data-testid="nav-settings">
                      <Translated locale={locale} message="nav.settings" />
                    </Link>
                    <form action={logoutAction.bind(null, locale)} className="flex">
                      <button type="submit" className={`${item} underline`}>
                        <Translated locale={locale} message="nav.signOut" />
                      </button>
                    </form>
                  </div>
                </details>
              )}
            </div>
          </details>
        </nav>
        {/* Competitions' panel from 1024px (T-1643, D-301): every competition by
            region, opened by the nav's Competitions; its list is drawn when asked. */}
        <CompetitionsMenu locale={locale} timeZone={timeZone} />
      </header>
      {/* A newer version of the platform rules awaits this member (T-931, D-113). */}
      {session?.rules.pending === true && <RulesPrompt locale={locale} />}
      {notice !== null && stored !== null && stored !== undefined && (
        <HeldLanguageNotice locale={locale} held={stored} value={notice} />
      )}
      {/* The moments rail, right under the header (T-1642, D-300, in place of
        D-292's matchday rail): today's matches worth a look now, as
        `GET /moments` picks them; nothing at all when there are none. */}
      <MomentsRail locale={locale} timeZone={timeZone} signedIn={me !== null} />
      {banner}
    </>
  );
}

/**
 * The bottom tab bar's server half (D-199, D-267): the words and whether "You" is the
 * member's settings or Sign in. Rendered at the end of the body, so it comes
 * after the page in the reading and tab order; it is fixed to the bottom on
 * a phone and not drawn from 768px.
 */
export async function SiteTabBar({ locale }: { locale: string }) {
  const { session } = await shellReader();
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return (
    <BottomTabBar
      locale={locale}
      labels={resolved(lang, TAB_LABELS)}
      signedIn={(session?.user ?? null) !== null}
      navLabel={attribute(lang, 'shell.nav.tabs')}
    />
  );
}
