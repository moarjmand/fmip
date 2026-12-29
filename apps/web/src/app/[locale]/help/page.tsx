import type { PublicModelAccuracyResponse } from '@fmip/contracts';
import type { Metadata } from 'next';
import { Fragment, type ReactNode } from 'react';
import { FeedbackLink, feedbackAddress } from '@/components/feedback-link';
import { FilledMessage } from '@/components/filled-message';
import { LinkedSentence } from '@/components/linked-sentence';
import { MessageText } from '@/components/message-text';
import { Translated } from '@/components/translated';
import Link from '@/components/ui/link';
import { formatDate, formatNumber } from '@/i18n/format';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { type MessageKey, attribute, message, plural, t } from '@/i18n/messages';
import { edgeOverGuess, verdictState, weeklyEdges } from '@/lib/accuracy-edge';
import { fetchCrew, fetchLeaderboard, fetchModelAccuracy } from '@/lib/api';
import { pageMetadata } from '@/lib/seo';
import { formatPercent } from '@/lib/words';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return pageMetadata({
    locale,
    path: '/help',
    title: `${t(lang, 'help.meta.title')} · Stadiomind`,
    description: t(lang, 'help.meta.description'),
  });
}

/** A page an answer comes from: its name as that page or the footer gives it, and where it is. */
interface Source {
  label: MessageKey;
  /** The page's address after the locale. */
  to: string;
}

const ABOUT: Source = { label: 'about.meta.title', to: '/about' };
const DATA: Source = { label: 'shell.footer.dataSources', to: '/about#data' };
const LEADERBOARD: Source = { label: 'nav.leaderboard', to: '/leaderboard' };
const PLAIN_RULES: Source = { label: 'rules.plain.title', to: '/rules#in-plain-words' };
const ROBOTS: Source = { label: 'robotsPage.heading', to: '/robots' };
const MODEL: Source = { label: 'modelAccuracy.meta.title', to: '/model-accuracy' };

/** The sections, in order, for the "On this page" list; `contact` closes the page. */
const SECTIONS: readonly { id: string; title: MessageKey }[] = [
  { id: 'predict', title: 'help.predict.title' },
  { id: 'three', title: 'help.three.title' },
  { id: 'model', title: 'help.model.title' },
  { id: 'data', title: 'help.data.title' },
  { id: 'rules', title: 'help.rules.title' },
  { id: 'robots', title: 'help.robots.title' },
  { id: 'leave', title: 'help.leave.title' },
  { id: 'contact', title: 'help.contact.title' },
];

/** What is asked about the crew, answered in the robots' page's own sentences (T-2469). */
const ABOUT_ROBOTS: readonly (readonly [MessageKey, readonly MessageKey[]])[] = [
  ['help.robots.what.q', ['crew.what', 'crew.apart']],
  ['help.robots.reads.q', ['crew.words', 'crew.keep']],
  ['help.robots.control.q', ['crew.control']],
];

/** The three prediction products as What Stadiomind is names them, never blended (rule 6). */
const THREE: readonly (readonly [MessageKey, MessageKey])[] = [
  ['about.three.model.name', 'about.three.model.body'],
  ['about.three.founder.name', 'about.three.founder.body'],
  ['about.three.community.name', 'about.three.community.body'],
];

/**
 * Help and FAQ (T-2034; QA qa-2026-12-06-02, designer's boards of
 * 2026-12-06): short answers, **each only what the site already says** on
 * another page, with a "From:" line under it linking that page. Most answers
 * are the very catalogue sentences of What Stadiomind is and the rules; the
 * rest condense them and are marked for the translator.
 *
 * What can change is read, never written (rule 3): the provisional threshold
 * from the leaderboard's own rules (as What Stadiomind is does), and the
 * model's record from `GET /model/accuracy`, the answer `/model-accuracy`
 * draws, with the same states: no figure under the sample rule or with
 * nothing scored, and a plain sentence when the API does not answer. The
 * weakest-benchmark warning always travels with the figures (D-370).
 *
 * The contact section says an address will be announced until
 * `SITE_CONTACT_EMAIL` is set, the switch behind the footer's "Send
 * feedback" (T-1965); then it is that same link. `/faq` and `/contact`
 * lead here (308). A server component with no script: the "On this page"
 * list is a closed native disclosure on a phone and a sticky column from
 * 1024px, as on the rules page.
 */
export default async function HelpPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const lang = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const [accuracy, leaderboard, contact, crew] = await Promise.all([
    fetchModelAccuracy('week', { calibration: false }),
    fetchLeaderboard(''),
    feedbackAddress(),
    fetchCrew(),
  ]);
  // Nothing is said of robots nobody can meet, nor a page linked that is not there.
  const robots = crew.ok && crew.data.crew.length > 0;
  const sections = SECTIONS.filter(({ id }) => id !== 'robots' || robots);
  const floor = leaderboard.ok ? leaderboard.data.floor : null;
  // The all-time board's recency rule (T-2061, D-500), from the API's rules, never typed here.
  const activeDays = leaderboard.ok ? (leaderboard.data.active_within_days ?? null) : null;
  const onThisPage = attribute(lang, 'matchCentre.onThisPage');
  const href = (to: string) => `/${locale}${to}`;

  const from = (sources: readonly Source[]) => (
    <p className="mt-1.5 text-sm text-muted" data-testid="help-source">
      <Translated locale={lang} message="help.from" />{' '}
      {sources.map((source, index) => (
        <Fragment key={source.to}>
          {index > 0 && ' · '}
          <Link href={href(source.to)} className="underline">
            <Translated locale={lang} message={source.label} />
          </Link>
        </Fragment>
      ))}
    </p>
  );

  const links = (
    <ul className="flex flex-col">
      {sections.map((section) => (
        <li key={section.id}>
          <a
            href={`#${section.id}`}
            className="flex min-h-touch items-center text-sm text-muted hover:text-fg hover:underline"
          >
            <Translated locale={lang} message={section.title} />
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <main
      className="mx-auto flex max-w-3xl flex-col gap-6 p-4 sm:p-8 lg:grid lg:max-w-5xl lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-x-12"
      data-testid="help-page"
    >
      <div className="flex min-w-0 flex-col gap-8 lg:col-start-2 lg:row-start-1">
        <header className="flex flex-col gap-3">
          <h1
            className="border-s-4 border-s-accent ps-4 text-3xl leading-tight font-extrabold"
            data-testid="title"
          >
            <Translated locale={lang} message="help.meta.title" />
          </h1>
          <p className="max-w-measure text-muted">
            <Translated locale={lang} message="help.lead" />
          </p>
        </header>

        <nav aria-label={onThisPage.text} lang={onThisPage.lang} className="lg:hidden">
          <details
            className="rounded-card border border-default bg-surface px-4"
            data-testid="help-index-phone"
          >
            <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">
              <Translated locale={lang} message="matchCentre.onThisPage" />
            </summary>
            <div className="pb-2">{links}</div>
          </details>
        </nav>

        <Section id="predict" title="help.predict.title" lang={lang}>
          <Question lang={lang} question="help.predict.how.q">
            <p>
              <Translated locale={lang} message="help.predict.how.a" />
            </p>
            {from([ABOUT])}
          </Question>
          <Question lang={lang} question="help.predict.rating.q">
            <p>
              <Translated locale={lang} message="help.predict.rating.a" />
              {floor !== null && (
                <>
                  {' '}
                  <span data-testid="help-provisional">
                    <MessageText message={plural(lang, 'about.rating.provisional', floor)} />
                  </span>
                </>
              )}
              {activeDays !== null && (
                <>
                  {' '}
                  <span data-testid="help-active-rule">
                    <MessageText message={plural(lang, 'about.rating.active', activeDays)} />
                  </span>
                </>
              )}{' '}
              <LinkedSentence
                sentence={message(lang, 'about.rating.recompute')}
                link={message(lang, 'about.rating.leaderboard')}
                href={href('/leaderboard')}
              />
            </p>
            {from([ABOUT, LEADERBOARD])}
          </Question>
          <Question lang={lang} question="help.predict.who.q">
            <p>
              <Translated locale={lang} message="about.account" />
            </p>
            {from([ABOUT])}
          </Question>
          <Question lang={lang} question="help.predict.betting.q">
            <p>
              <Translated locale={lang} message="help.predict.betting.a" />
            </p>
            {from([PLAIN_RULES])}
          </Question>
        </Section>

        <Section id="three" title="help.three.title" lang={lang}>
          <Question lang={lang} question="help.three.q">
            <ul className="flex list-disc flex-col gap-2 ps-6">
              {THREE.map(([name, body]) => (
                <li key={name}>
                  <strong>
                    <Translated locale={lang} message={name} />
                  </strong>{' '}
                  <Translated locale={lang} message={body} />
                </li>
              ))}
            </ul>
            <p className="mt-2">
              <Translated locale={lang} message="about.three.apart" />
            </p>
            {from([ABOUT])}
          </Question>
        </Section>

        <Section id="model" title="help.model.title" lang={lang}>
          <ModelRecord lang={lang} report={accuracy.ok ? accuracy.data : null} />
          {from([MODEL])}
        </Section>

        <Section id="data" title="help.data.title" lang={lang}>
          <Question lang={lang} question="help.data.what.q">
            <p>
              <Translated locale={lang} message="help.data.what.a" />
            </p>
            {from([ABOUT, DATA])}
          </Question>
          <Question lang={lang} question="help.data.missing.q">
            <p>
              <Translated locale={lang} message="about.how.record.note" />
            </p>
            {from([ABOUT])}
          </Question>
        </Section>

        <Section id="rules" title="help.rules.title" lang={lang}>
          {(
            [
              ['help.rules.notAllowed.q', 'help.rules.notAllowed.a'],
              ['help.rules.report.q', 'help.rules.report.a'],
              ['help.rules.after.q', 'help.rules.after.a'],
            ] as const
          ).map(([question, answer]) => (
            <Question key={question} lang={lang} question={question}>
              <p>
                <Translated locale={lang} message={answer} />
              </p>
              {from([PLAIN_RULES])}
            </Question>
          ))}
        </Section>

        {robots && (
          <Section id="robots" title="help.robots.title" lang={lang}>
            {ABOUT_ROBOTS.map(([question, answers]) => (
              <Question key={question} lang={lang} question={question}>
                {answers.map((answer) => (
                  <p key={answer} className="[&+p]:mt-2">
                    <Translated locale={lang} message={answer} />
                  </p>
                ))}
                {from([ROBOTS])}
              </Question>
            ))}
          </Section>
        )}

        <Section id="leave" title="help.leave.title" lang={lang}>
          <Question lang={lang} question="help.leave.q">
            <p>
              <Translated locale={lang} message="help.leave.a" />
            </p>
            {from([PLAIN_RULES])}
          </Question>
        </Section>

        <Section id="contact" title="help.contact.title" lang={lang}>
          <div
            className="flex flex-col gap-1 rounded-card border border-strong bg-surface p-4"
            data-testid="help-contact"
          >
            {contact === null ? (
              <p className="font-semibold" data-testid="help-contact-soon">
                <Translated locale={lang} message="help.contact.soon" />
              </p>
            ) : (
              // The footer's own "Send feedback" link, from the same switch (T-1965).
              <FeedbackLink
                locale={lang}
                address={contact}
                variant="line"
                className="font-semibold"
                testId="help-contact-feedback"
              />
            )}
            <p className="text-sm text-muted">
              <Translated locale={lang} message="help.contact.report" />
            </p>
          </div>
        </Section>
      </div>

      {/* Beside the answers from 1024px; after them in reading order, so the h1 is read first. */}
      <nav
        aria-label={onThisPage.text}
        lang={onThisPage.lang}
        className="hidden lg:sticky lg:top-[calc(var(--site-header-height)+2rem)] lg:col-start-1 lg:row-start-1 lg:block lg:self-start"
        data-testid="help-index"
      >
        <h2 className="pb-1 text-xs font-bold tracking-wide text-caption uppercase">
          <Translated locale={lang} message="matchCentre.onThisPage" />
        </h2>
        {links}
      </nav>
    </main>
  );
}

function Section({
  id,
  title,
  lang,
  children,
}: {
  id: string;
  title: MessageKey;
  lang: Locale;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="flex scroll-mt-4 flex-col gap-5"
      data-testid={`help-section-${id}`}
    >
      <h2 id={`${id}-heading`} className="text-[1.375rem] leading-tight font-extrabold">
        <Translated locale={lang} message={title} />
      </h2>
      {children}
    </section>
  );
}

function Question({
  lang,
  question,
  children,
}: {
  lang: Locale;
  question: MessageKey;
  children: ReactNode;
}) {
  return (
    <div className="flex max-w-measure flex-col" data-testid="help-question">
      <h3 className="mb-1 text-base font-extrabold">
        <Translated locale={lang} message={question} />
      </h3>
      {children}
    </div>
  );
}

/**
 * The model's record in two plain facts, from the same answer and the same
 * rules as the accuracy page's opening card (`VerdictCard`, D-370): the
 * figures only when the sample rule is met, the warning beside them, and the
 * day the record was last scored. Only the statistical model (rule 6).
 */
function ModelRecord({
  lang,
  report,
}: {
  lang: Locale;
  report: PublicModelAccuracyResponse | null;
}) {
  if (report === null) {
    return (
      <p className="max-w-measure" data-testid="help-model-unreachable">
        <Translated locale={lang} message="modelAccuracy.unreachable" />
      </p>
    );
  }
  const total = report.overall.total;
  const state = verdictState(total);
  const edge = edgeOverGuess(total.rps, total.uniform_rps);
  if (state === 'empty') {
    return (
      <p className="max-w-measure" data-testid="help-model-empty">
        <Translated locale={lang} message="modelAccuracy.notSupplied" />
      </p>
    );
  }
  if (state === 'limited' || edge === null || total.accuracy === null) {
    return (
      <p className="max-w-measure" data-testid="help-model-limited">
        <MessageText
          message={plural(lang, 'modelAccuracy.limited', total.matches, {
            minimum: formatNumber(lang, report.minimum_matches),
          })}
        />
      </p>
    );
  }

  const share = formatPercent(lang, total.accuracy * 100, 0);
  const guess = formatPercent(lang, report.reference.uniform_accuracy * 100, 0);
  const size = formatPercent(lang, Math.abs(edge.percent), 0);
  const worse = edge.percent < 0;
  const weeks = weeklyEdges(report.overall.points);

  return (
    <div className="flex max-w-measure flex-col gap-3" data-testid="help-model">
      <p data-testid="help-model-sentence">
        <FilledMessage
          message={plural(lang, 'modelAccuracy.verdict.right', total.matches)}
          params={{ share, guess }}
        />{' '}
        <FilledMessage
          message={message(
            lang,
            worse ? 'modelAccuracy.verdict.more' : 'modelAccuracy.verdict.less',
          )}
          params={{ edge: size }}
        />
      </p>
      <div className="grid gap-4 rounded-card border border-default bg-surface p-4 sm:grid-cols-2">
        <Figure figure={share} name="right">
          <Translated
            locale={lang}
            message="modelAccuracy.verdict.rightCaption"
            count={total.matches}
          />
        </Figure>
        <Figure figure={size} name="error">
          <Translated
            locale={lang}
            message={
              worse ? 'modelAccuracy.verdict.moreCaption' : 'modelAccuracy.verdict.lessCaption'
            }
          />
        </Figure>
      </div>
      <p className="text-sm text-muted" data-testid="help-model-caveat">
        <Translated locale={lang} message="modelAccuracy.verdict.caveat" />
        {weeks.length > 0 && (
          <>
            {' '}
            <Translated
              locale={lang}
              message="modelAccuracy.verdict.early"
              count={weeks.length}
              params={{ matches: formatNumber(lang, total.matches) }}
            />
          </>
        )}
      </p>
      {report.last_updated_at !== null && (
        <p
          className="border-s-3 border-model ps-2 text-xs text-muted"
          data-testid="help-model-live"
        >
          <FilledMessage
            message={message(lang, 'help.model.live')}
            params={{
              date: formatDate(lang, report.last_updated_at, 'UTC', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              }),
            }}
          />
        </p>
      )}
    </div>
  );
}

function Figure({
  figure,
  name,
  children,
}: {
  figure: string;
  name: 'right' | 'error';
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1" data-testid="help-model-figure" data-figure={name}>
      <span className="text-display-3 leading-none font-extrabold text-model tabular-nums">
        {figure}
      </span>
      <span className="text-sm text-muted">{children}</span>
    </div>
  );
}
