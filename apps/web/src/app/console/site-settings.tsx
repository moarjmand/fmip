import type { ReactNode } from 'react';
import type {
  ConsoleSiteChange,
  ConsoleSiteFeature,
  ConsoleSiteLanguage,
  ConsoleSiteMark,
  ConsoleSiteOrderSummary,
  ConsoleSiteResponse,
  ConsoleSiteSignups,
  ConsoleSiteStory,
  IncidentSwitchRecord,
} from '@fmip/contracts';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { useT } from '#console-t';
import { plural } from '@/lib/console-lang';
import { LINK } from './form-styles';
import { Own } from './own';
import { SiteChange, SiteForms, SitePick, SiteReadAt, SiteSaid, SiteStale } from './site-change';
import { Mark } from './site-mark';
import {
  type SiteOffer,
  clearOffer,
  languageOffer,
  showOffer,
  signupsOffer,
  storyLines,
  switchOffer,
} from './site-offers';
import {
  ELSEWHERE,
  FEATURE_WORDS,
  NEVER_WORDS,
  SIGNUP_WORDS,
  SITE_ACTING_WORDS,
  SITE_PATH,
  SITE_SECTIONS,
  STATE_WORDS,
  STORY_WORDS,
  SWITCH_WORDS,
  type SiteSection,
  type SiteWebStates,
  UNKNOWN_WORDS,
  UNREAD_WORDS,
  changeWords,
  languageName,
  matchName,
  orderName,
  serverRows,
  siteNotices,
} from './site-words';
import { Badge, Card } from './ui';

/**
 * The console's page «مدیریت سایت» (T-2306, D-590): every setting says what
 * it does, how it stands, what it usually is, and who changed it last, when
 * and why. A part that did not answer says so and offers nothing; a person
 * with no administrator's account behind them reads the same page.
 */

export interface SiteSettingsView {
  data: ConsoleSiteResponse;
  web: SiteWebStates;
  /** The languages whose words are ready, held back or not. */
  ready: readonly string[];
  /** The site's own address, for what is set on its admin pages. */
  site: string;
  now: Date;
}

const OPEN = 'border-success text-success';
const STOPPED = 'border-danger text-danger';
const HELD = 'border-warning text-warning';

export function SiteSettings({ data, web, ready, site, now }: SiteSettingsView) {
  const t = useT();
  const may = data.acting === 'ready';
  const notices = siteNotices(data, t);
  const allRead = [data.switches, data.signups, data.hidden_stories, data.languages].every(
    (part) => part !== null,
  );
  return (
    <SiteForms>
      <SiteStale at={data.generated_at} />
      {notices.length > 0 ? (
        <section
          aria-label={t('آنچه اکنون با همیشه فرق دارد', 'What is not as usual now')}
          className="rounded-card border border-danger bg-surface p-4"
        >
          <ul className="flex flex-wrap gap-x-5 gap-y-1">
            {notices.map((notice) => (
              <li key={notice.key}>
                <a href={notice.href} className={`${LINK} font-bold`}>
                  {notice.words}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        allRead && (
          <p className="text-sm text-muted">
            {t(
              'اکنون چیزی متوقف، بسته، پنهان یا کنار گذاشته نشده است.',
              'Nothing is paused, closed, hidden or set aside now.',
            )}
          </p>
        )
      )}
      {!may && (
        <p className="rounded-card border border-warning bg-surface p-4 text-sm text-fg">
          {data.acting === null
            ? t(
                'خوانده نشد که شما می‌توانید چیزی را عوض کنید یا نه؛ تا آن وقت صفحه فقط خواندنی است.',
                'Whether you may change anything could not be read; until then the page can only be read.',
              )
            : data.acting === 'ready'
              ? null
              : t(SITE_ACTING_WORDS[data.acting])}
        </p>
      )}
      <nav aria-label={t('بخش‌های صفحه', 'Parts of the page')}>
        <ul className="flex flex-wrap gap-x-5">
          {SITE_SECTIONS.map(([key, title]) => (
            <li key={key}>
              <a href={`#section-${key}`} className={LINK}>
                {t(title)}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Section
        name="urgent"
        note={t(
          'برای وقتی که همین حالا باید جلوی چیزی گرفته شود. سقف ساعتی، متوقف کردن و بستن را رد نمی‌کند.',
          'For when something has to be stopped right now. The hourly limit never refuses a pause or a closing.',
        )}
      >
        {data.switches === null ? (
          <Unread title={t('توقف گفت‌وگو و بحث', 'Pausing the chat and the discussion')} />
        ) : (
          data.switches.map((one) => <SwitchRow key={one.name} one={one} may={may} now={now} />)
        )}
        {data.signups === null ? (
          <Unread title={t(SIGNUP_WORDS.title)} />
        ) : (
          <SignupsRow signups={data.signups} may={may} now={now} />
        )}
        <Stories stories={data.hidden_stories} may={may} />
      </Section>

      <Section name="home">
        <Features features={data.features} may={may} />
        {data.orders === null ? (
          <Unread title={t('ترتیب رقابت‌ها', 'Competition order')} />
        ) : (
          data.orders.map((order) => <OrderRow key={order.locale ?? 'default'} order={order} />)
        )}
      </Section>

      <Section name="languages">
        {data.languages === null ? (
          <Unread title={t('زبان‌های سایت', 'The site’s languages')} />
        ) : (
          <Languages
            languages={data.languages}
            ready={ready}
            may={may && data.owner}
            owner={data.owner}
          />
        )}
      </Section>

      <Section
        name="server"
        note={t(
          'این‌ها روی سرور تعیین می‌شوند و از اینجا عوض نمی‌شوند. تغییرشان ویرایش تنظیمات سرور و انتشار دوباره می‌خواهد. رمز و کلید هیچ‌کدام اینجا نیست.',
          'These are set on the server and cannot be changed here. Changing one takes an edit of the server’s settings and a new release. No password or key of any of them is here.',
        )}
      >
        {serverRows(data.server, web).map((row) => (
          <Row
            key={row.title.en}
            title={t(row.title)}
            what={t(row.what)}
            badge={
              row.state === null ? (
                <Badge>{t(UNKNOWN_WORDS)}</Badge>
              ) : (
                <Badge tone={row.unusual ? HELD : undefined}>{t(row.state)}</Badge>
              )
            }
          >
            {row.state === null && <p className="text-xs text-muted">{t(UNREAD_WORDS)}</p>}
          </Row>
        ))}
      </Section>

      <Section
        name="elsewhere"
        note={t(
          'هر کدام جای خودش را دارد و اینجا تکرار نمی‌شود.',
          'Each has a place of its own and is not repeated here.',
        )}
      >
        {ELSEWHERE.map((one) => (
          <Row
            key={one.title.en}
            title={t(one.title)}
            what={t(one.what)}
            control={
              one.console !== undefined ? (
                <Link href={one.console} className={LINK}>
                  {t('در همین کنسول', 'On this console')}
                  <span className="sr-only"> {t(one.title)}</span>
                </Link>
              ) : (
                <SiteLink href={`${site}/${t.lang}${one.site}`} about={t(one.title)}>
                  {t('در بخش مدیر سایت', 'On the site’s admin pages')}
                </SiteLink>
              )
            }
          />
        ))}
      </Section>

      <Section
        name="changes"
        note={t(
          'ده تغییر آخر همین تنظیم‌ها، از این صفحه، از خود سایت یا از سرور.',
          'The last ten changes of these settings, made on this page, on the site itself or on the server.',
        )}
      >
        <Changes changes={data.changes} />
      </Section>

      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}

function Section({
  name,
  note,
  children,
}: {
  name: SiteSection;
  note?: string;
  children: ReactNode;
}) {
  const t = useT();
  const title = t(SITE_SECTIONS.find(([key]) => key === name)![1]);
  return (
    <div id={`section-${name}`} className="scroll-mt-20 lg:scroll-mt-4">
      <Card title={title}>
        {note !== undefined && <p className="mb-3 max-w-measure text-sm text-muted">{note}</p>}
        <SiteSaid section={name} />
        <ul className="flex flex-col">{children}</ul>
      </Card>
    </div>
  );
}

/** One setting: its name and how it stands, what it does, and its change at the end of the line. */
function Row({
  id,
  title,
  what,
  badge,
  control,
  children,
}: {
  id?: string;
  title: string;
  what?: string;
  badge?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li
      id={id}
      className="flex scroll-mt-20 flex-wrap items-start justify-between gap-x-4 gap-y-3 border-t border-default py-4 first:border-t-0 first:pt-0 last:pb-0 lg:scroll-mt-4"
    >
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-fg">
          {title}
          {badge}
        </h3>
        {what !== undefined && <p className="max-w-measure text-sm text-muted">{what}</p>}
        {children}
      </div>
      {control}
    </li>
  );
}

function Unread({ title }: { title: string }) {
  const t = useT();
  return (
    <Row title={title} badge={<Badge>{t(UNKNOWN_WORDS)}</Badge>}>
      <p className="text-sm text-danger">{t(UNREAD_WORDS)}</p>
    </Row>
  );
}

const Change = ({ offer, may }: { offer: SiteOffer | null; may: boolean }) =>
  may && offer !== null ? <SiteChange offer={offer} /> : null;

/** What it usually is, and the last change of it. */
function Record({ usual, mark }: { usual: string; mark: ConsoleSiteMark | null }) {
  const t = useT();
  return (
    <p className="text-xs text-muted">
      {t('پیش‌فرض', 'Default')}: {usual}
      <br />
      {mark === null ? t(NEVER_WORDS) : <Mark mark={mark} lead={t('آخرین تغییر', 'Last change')} />}
    </p>
  );
}

function SiteLink({ href, about, children }: { href: string; about: string; children: ReactNode }) {
  const t = useT();
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children}
      <span className="sr-only">
        {' '}
        {about}
        {t('، در برگه‌ی تازه', ', in a new tab')}
      </span>
    </a>
  );
}

const minutesSince = (iso: string, now: Date): number =>
  Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));

function SwitchRow({ one, may, now }: { one: IncidentSwitchRecord; may: boolean; now: Date }) {
  const t = useT();
  const words = SWITCH_WORDS[one.name];
  const mark =
    one.changed_at === null
      ? null
      : { at: one.changed_at, by: one.changed_by ?? '—', reason: one.reason ?? '—' };
  return (
    <Row
      id={`setting-${one.name}`}
      title={t(words.title)}
      what={t(words.what)}
      badge={
        one.paused ? (
          <Badge tone={STOPPED}>{t(STATE_WORDS.paused)}</Badge>
        ) : (
          <Badge tone={OPEN}>{t(STATE_WORDS.open)}</Badge>
        )
      }
      control={<Change offer={switchOffer(one, t)} may={may} />}
    >
      {one.paused && one.changed_at !== null && (
        <p className="text-sm font-bold text-danger">
          {t(
            `از ${t.ago(minutesSince(one.changed_at, now))} متوقف است.`,
            `Paused ${t.ago(minutesSince(one.changed_at, now))}.`,
          )}
        </p>
      )}
      <Record usual={t('باز.', 'open.')} mark={mark} />
    </Row>
  );
}

function SignupsRow({
  signups,
  may,
  now,
}: {
  signups: ConsoleSiteSignups;
  may: boolean;
  now: Date;
}) {
  const t = useT();
  const { state, last } = signups;
  return (
    <Row
      id="setting-signups"
      title={t(SIGNUP_WORDS.title)}
      what={t(SIGNUP_WORDS.what)}
      badge={
        state === 'open' ? (
          <Badge tone={OPEN}>{t(STATE_WORDS.open)}</Badge>
        ) : (
          <Badge tone={STOPPED}>{t(STATE_WORDS.closed)}</Badge>
        )
      }
      control={<Change offer={signupsOffer(signups, t)} may={may} />}
    >
      {state === 'closed_on_server' && (
        <p className="text-sm font-bold text-danger">{t(SIGNUP_WORDS.onServer)}</p>
      )}
      {state === 'closed' && last !== null && (
        <p className="text-sm font-bold text-danger">
          {t(
            `از ${t.ago(minutesSince(last.at, now))} بسته است.`,
            `Closed ${t.ago(minutesSince(last.at, now))}.`,
          )}
        </p>
      )}
      <Record usual={t('باز.', 'open.')} mark={last} />
    </Row>
  );
}

function Stories({ stories, may }: { stories: ConsoleSiteStory[] | null; may: boolean }) {
  const t = useT();
  return (
    <>
      <Row
        id="setting-stories"
        title={t(STORY_WORDS.title)}
        what={t(STORY_WORDS.what)}
        badge={
          stories === null ? (
            <Badge>{t(UNKNOWN_WORDS)}</Badge>
          ) : stories.length > 0 ? (
            <Badge tone={HELD}>
              {t(
                `${t.n(stories.length)} خبر پنهان`,
                `${plural(stories.length, 'story', 'stories')} hidden`,
              )}
            </Badge>
          ) : (
            <Badge tone={OPEN}>{t('هیچ خبری پنهان نیست', 'No story is hidden')}</Badge>
          )
        }
        control={
          may && (
            <SitePick
              kind="story"
              label={t(
                'پیوند صفحه‌ی خبر در سایت، یا چند کلمه از تیتر',
                'Link of the story’s page on the site, or a few words of its headline',
              )}
              hint={t('پیوند را اینجا بچسبانید', 'Paste the link here')}
            />
          )
        }
      >
        {stories === null && <p className="text-sm text-danger">{t(UNREAD_WORDS)}</p>}
      </Row>
      {stories?.map((story) => {
        const lines = storyLines(story, t);
        return (
          <li
            key={story.id}
            className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-t border-default py-4 last:pb-0"
          >
            <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
              <p className="text-sm font-bold break-words text-fg">
                <bdi>{lines.title}</bdi>
              </p>
              <p className="text-xs text-muted">
                <Own>{lines.detail}</Own>
                <br />
                {story.hidden !== null && (
                  <Mark mark={story.hidden} lead={t('پنهان شده', 'Hidden')} />
                )}
              </p>
            </div>
            <Change offer={showOffer(story, t)} may={may} />
          </li>
        );
      })}
    </>
  );
}

function Features({ features, may }: { features: ConsoleSiteFeature[] | null; may: boolean }) {
  const t = useT();
  return (
    <>
      <Row
        id="setting-feature"
        title={t(FEATURE_WORDS.title)}
        what={t(FEATURE_WORDS.what)}
        badge={
          features === null ? (
            <Badge>{t(UNKNOWN_WORDS)}</Badge>
          ) : (
            <Badge>
              {features.length === 0
                ? t('هیچ بازی‌ای', 'No match')
                : t(`${t.n(features.length)} بازی`, plural(features.length, 'match', 'matches'))}
            </Badge>
          )
        }
        control={
          may && (
            <SitePick
              kind="match"
              label={t('نام یکی از دو تیم', 'Name of one of the two teams')}
              hint={t('برای نمونه: پرسپولیس', 'For example: Persepolis')}
            />
          )
        }
      >
        {features === null ? (
          <p className="text-sm text-danger">{t(UNREAD_WORDS)}</p>
        ) : (
          <p className="text-xs text-muted">
            {t('پیش‌فرض', 'Default')}: {t(FEATURE_WORDS.usual)}
          </p>
        )}
      </Row>
      {features?.map((feature) => (
        <li
          key={feature.match.id}
          className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-t border-default py-4 last:pb-0"
        >
          <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
            <p className="text-sm font-bold text-fg">
              <Own>{matchName(feature.match, t)}</Own>
            </p>
            <p className="text-sm break-words text-fg">
              {t('«', '“')}
              <bdi>{feature.note}</bdi>
              {t('»', '”')}
            </p>
            <p className="text-xs text-muted">
              <Own>{feature.match.competition.name}</Own> · {t('شروع بازی', 'kick-off')}{' '}
              {t.when(feature.match.kickoff_at)}
              <br />
              {t('ویژه تا', 'Featured until')} {t.when(feature.ends_at)}
              {t('؛ گذاشته‌ی', '; put there by')} <bdi dir="ltr">{feature.by}</bdi> {t('در', 'on')}{' '}
              {t.when(feature.featured_at)}
            </p>
          </div>
          <Change offer={clearOffer(feature, t)} may={may} />
        </li>
      ))}
    </>
  );
}

function OrderRow({ order }: { order: ConsoleSiteOrderSummary }) {
  const t = useT();
  const name = orderName(order.locale, t);
  return (
    <Row
      id={`setting-order-${order.locale ?? 'default'}`}
      title={name}
      what={
        order.locale === null
          ? t(
              'رقابت‌ها در صفحه‌ی بازی‌ها، صفحه‌ی اول و فهرست‌ها به این ترتیب می‌آیند؛ در فارسی و هر زبانی که ترتیب خودش را ندارد.',
              'Competitions come in this order on the matches page, the home page and the lists; in Persian and in every language that has no order of its own.',
            )
          : t(
              'ترتیبی که فقط خواننده‌های این زبان می‌بینند.',
              'The order only readers of this language see.',
            )
      }
      badge={
        <Badge>
          {order.own
            ? t(
                `${t.n(order.placed)} از ${t.n(order.total)} رقابت جا دارد`,
                `${t.n(order.placed)} of ${plural(order.total, 'competition')} placed`,
              )
            : t('پیرو پیش‌فرض', 'Follows the default')}
        </Badge>
      }
      control={
        <Link
          href={`${SITE_PATH}/order${order.locale === null ? '' : `?for=${order.locale}`}`}
          className={LINK}
        >
          {t('دیدن و تغییر', 'See and change')}
          <span className="sr-only"> {name}</span>
        </Link>
      }
    >
      {order.first.length > 0 && (
        <p className="text-sm text-fg">
          {t('اول‌ها', 'First')}: <Own>{order.first.map((one) => one.name).join(t.comma)}</Own>
        </p>
      )}
      <Record
        usual={
          order.locale === null
            ? t('بی ترتیب خاص، به ترتیب کشور و نام.', 'no order of its own: by country and name.')
            : t('همان ترتیب پیش‌فرض بالا.', 'the default order above.')
        }
        mark={order.changed}
      />
    </Row>
  );
}

function Languages({
  languages,
  ready,
  may,
  owner,
}: {
  languages: ConsoleSiteLanguage[];
  ready: readonly string[];
  may: boolean;
  owner: boolean;
}) {
  const t = useT();
  // Held back or ready: the rest is not offered whatever is done here.
  const shown = languages.filter((one) => one.held !== null || ready.includes(one.locale));
  const unready = languages.filter((one) => !shown.includes(one));
  return (
    <>
      {shown.map((one) => (
        <Row
          key={one.locale}
          id={`setting-language-${one.locale}`}
          title={languageName(one.locale, t)}
          what={t(
            'در انتخاب زبان سایت باشد یا نه، و گوگل صفحه‌هایش را نشان بدهد یا نه.',
            'Whether it is in the site’s choice of language, and whether Google may show its pages.',
          )}
          badge={
            one.held !== null ? (
              <Badge tone={HELD}>{t(STATE_WORDS.held)}</Badge>
            ) : (
              <Badge tone={OPEN}>{t(STATE_WORDS.offered)}</Badge>
            )
          }
          control={<Change offer={languageOffer(one, t)} may={may} />}
        >
          <Record
            usual={t(
              'عرضه می‌شود، چون ترجمه‌اش کامل است.',
              'offered, since its translation is complete.',
            )}
            mark={one.held ?? one.released}
          />
        </Row>
      ))}
      <Row title={t('بقیه‌ی زبان‌ها', 'The other languages')}>
        <p className="text-sm text-muted">
          {t(
            'انگلیسی همیشه عرضه می‌شود و کنار گذاشته نمی‌شود.',
            'English is always offered and cannot be set aside.',
          )}
          {unready.length > 0 &&
            ` ${t('ترجمه‌ی این‌ها کامل نیست و هنوز عرضه نمی‌شوند', 'Not fully translated, so not offered yet')}: ${unready.map((one) => languageName(one.locale, t)).join(t.comma)}.`}
        </p>
        {!owner && (
          <p className="text-sm text-muted">
            {t(
              'کنار گذاشتن یک زبان با مالک کنسول است.',
              'Only the console’s owner sets a language aside.',
            )}
          </p>
        )}
      </Row>
    </>
  );
}

function Changes({ changes }: { changes: ConsoleSiteChange[] | null }) {
  const t = useT();
  if (changes === null) return <Unread title={t('تغییرهای ثبت‌شده', 'Recorded changes')} />;
  if (changes.length === 0)
    return (
      <li>
        <p className="text-sm text-muted">{t(NEVER_WORDS)}</p>
      </li>
    );
  return changes.map((change, index) => {
    const { words, about } = changeWords(change, t);
    return (
      <li
        key={`${change.at}-${index}`}
        className="flex flex-col gap-0.5 border-t border-default py-3 first:border-t-0 first:pt-0 last:pb-0"
      >
        <p className="text-sm font-bold break-words text-fg">
          {words}
          {about !== null && (
            <>
              : <bdi>{about}</bdi>
            </>
          )}
        </p>
        <p className="text-xs text-muted">
          <Mark mark={change} />
        </p>
      </li>
    );
  });
}
