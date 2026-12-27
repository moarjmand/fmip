import type { ReactNode } from 'react';
import type {
  Competitor,
  CompetitorDevice,
  CompetitorNote,
  CompetitorPage,
  CompetitorPicture,
} from '@fmip/contracts';
import { useT } from '#console-t';
import { ConsoleLink as Link } from './console-link';
import { PickButton } from './competitor-picks';
import {
  COVERAGE_WORDS,
  DEVICE_WORDS,
  KIND_WORDS,
  NOTE_WORDS,
  hostOf,
  nameOf,
  pageHref,
  pageName,
  pictureSrc,
  pictureWords,
  shownPicture,
} from './competitor-words';

/** The pieces every view of the page of competitors is drawn from (T-2376, D-620). */

export const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
export const LINK = `text-accent underline underline-offset-4 ${FOCUS}`;

/** A competitor's name: Latin letters keep their own direction inside a Persian line. */
export function Name({ one }: { one: Pick<Competitor, 'name' | 'name_fa'> }) {
  const t = useT();
  return t.lang === 'fa' && one.name_fa !== null ? (
    <bdi>{one.name_fa}</bdi>
  ) : (
    <bdi dir="ltr">{one.name}</bdi>
  );
}

/** The page itself, in a new tab: a link a person follows, never something we load. */
export function OpenPage({ url, children }: { url: string; children?: ReactNode }) {
  const t = useT();
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className={`inline-flex min-h-8 items-center gap-1 text-sm ${LINK}`}
    >
      {children ?? <span dir="ltr">{hostOf(url)}</span>}
      <span aria-hidden="true">↗</span>
      <span className="sr-only">{t('(در زبانه‌ی تازه)', '(in a new tab)')}</span>
    </a>
  );
}

/** How fresh what we hold of a page is: a shape and a word, with the day. */
export function Coverage({
  page,
  picture,
}: {
  page: Pick<CompetitorPage, 'coverage'>;
  picture: CompetitorPicture | null;
}) {
  const t = useT();
  const words = COVERAGE_WORDS[page.coverage];
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted">
      <span className={words.tone}>
        <span aria-hidden="true">{words.shape}</span> {t(words)}
      </span>
      {picture !== null && (
        <>
          <span aria-hidden="true">·</span>
          <span>{t.when(picture.seen_on, false)}</span>
          <span aria-hidden="true">·</span>
          <span>{t(DEVICE_WORDS[picture.device])}</span>
        </>
      )}
    </span>
  );
}

/** The top of a picture, as wide as its cell. */
export function Thumb({
  base,
  picture,
  words,
  className = 'aspect-[4/5]',
}: {
  base: string;
  picture: CompetitorPicture;
  words: string;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a private console picture, sized already
    <img
      src={pictureSrc(base, picture.id, true)}
      width={picture.thumb_width}
      height={picture.thumb_height}
      alt={words}
      loading="lazy"
      decoding="async"
      className={`w-full bg-canvas object-cover object-top ${className}`}
    />
  );
}

/** One page with its newest picture: opens it, or puts it in the comparison. */
export function PageCard({
  base,
  competitor,
  page,
  picture,
  heading,
}: {
  base: string;
  competitor: Competitor;
  page: CompetitorPage;
  picture: CompetitorPicture;
  /** What the card is called; the page's own name unless said. */
  heading?: ReactNode;
}) {
  const t = useT();
  const words = pictureWords(competitor, page, picture, t);
  return (
    <article className="flex min-w-0 flex-col gap-2">
      <Link
        href={pageHref(page.id, picture.id)}
        className={`block overflow-hidden rounded-tile border border-default transition-colors hover:border-strong ${FOCUS}`}
      >
        <Thumb base={base} picture={picture} words={words} />
      </Link>
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-bold text-fg">{heading ?? <bdi>{pageName(page, t)}</bdi>}</h3>
        <Coverage page={page} picture={picture} />
        <p className="line-clamp-2 text-sm text-muted" dir="auto">
          {picture.note}
        </p>
      </div>
      <PickButton id={picture.id} words={words} className="self-start" />
    </article>
  );
}

/** A page with no picture to show: what it is, its address, and the way to add one. */
export function BarePage({
  competitor,
  page,
  named = false,
  children,
}: {
  competitor: Competitor;
  page: CompetitorPage;
  /** With the competitor's name, where the list holds more than one. */
  named?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-default py-2 first:border-t-0">
      <span className="min-w-0 flex-1 basis-48 text-sm text-fg">
        {named && (
          <>
            <b>
              <Name one={competitor} />
            </b>{' '}
          </>
        )}
        <bdi>{pageName(page, t)}</bdi>
        {children !== undefined && <span className="block text-xs text-muted">{children}</span>}
      </span>
      <OpenPage url={page.url} />
      {page.mode === 'link_only' ? (
        <Link
          href={pageHref(page.id)}
          className={`inline-flex min-h-8 items-center text-sm text-muted underline underline-offset-4 ${FOCUS}`}
        >
          {t('فقط لینک', 'Link only')}
        </Link>
      ) : (
        <Link
          href={pageHref(page.id)}
          aria-label={t(
            `افزودن عکس ${pageName(page, t)} ${nameOf(competitor, t)}`,
            `Add a picture of ${nameOf(competitor, t)}, ${pageName(page, t)}`,
          )}
          className={`inline-flex min-h-8 items-center rounded-control border border-strong px-3 text-sm text-fg hover:bg-surface-raised ${FOCUS}`}
        >
          {t('افزودن عکس', 'Add a picture')}
        </Link>
      )}
    </li>
  );
}

/** One competitor of the gallery: its pictures, then its pages with none, folded away. */
export function CompetitorSection({
  base,
  competitor,
  pages,
  device,
}: {
  base: string;
  competitor: Competitor;
  pages: CompetitorPage[];
  device: CompetitorDevice | null;
}) {
  const t = useT();
  const shown = pages.flatMap((page) => {
    const picture = shownPicture(page, device);
    return picture === null ? [] : [{ page, picture }];
  });
  const bare = pages.filter((page) => shownPicture(page, device) === null);
  const summary = t.lang === 'fa' ? competitor.summary : (competitor.summary_en ?? null);
  return (
    <section
      aria-labelledby={`competitor-${competitor.id}`}
      className="flex flex-col gap-4 border-t border-default pt-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`competitor-${competitor.id}`} className="text-lg font-bold text-fg">
          <Name one={competitor} />
          {competitor.is_us && (
            <span className="ms-2 text-sm font-normal text-muted">
              {t('سایت خودمان', 'Our own site')}
            </span>
          )}
        </h2>
        {summary !== null && <p className="max-w-measure text-sm text-muted">{summary}</p>}
      </div>
      {shown.length > 0 && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 xl:grid-cols-4">
          {shown.map(({ page, picture }) => (
            <PageCard
              key={page.id}
              base={base}
              competitor={competitor}
              page={page}
              picture={picture}
            />
          ))}
        </div>
      )}
      {bare.length > 0 && (
        <details>
          <summary
            className={`flex min-h-touch cursor-pointer items-center text-sm text-muted marker:content-none ${FOCUS}`}
          >
            <span className="underline underline-offset-4">
              {t(`${t.n(bare.length)} صفحه‌ی بدون عکس`, `${bare.length} without a picture`)}
            </span>
          </summary>
          <ul>
            {bare.map((page) => (
              <BarePage key={page.id} competitor={competitor} page={page} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** A remark on a picture, with its kind as a mark and a word. */
export function NoteLine({ note, number }: { note: CompetitorNote; number?: number }) {
  const t = useT();
  const kind = NOTE_WORDS[note.kind];
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
        {number !== undefined && (
          <span className="grid size-5 place-items-center rounded-full bg-fg text-canvas tabular-nums">
            {t.n(number)}
          </span>
        )}
        <span className="font-bold text-fg">
          <span aria-hidden="true">{kind.mark}</span> {t(kind)}
        </span>
        <bdi>{note.written_by}</bdi>
        <span>{t.when(note.written_at, false)}</span>
      </p>
      <p className="text-sm break-words text-fg" dir="auto">
        {note.body}
      </p>
    </div>
  );
}

export const kindWords = (page: Pick<CompetitorPage, 'kind'>) => KIND_WORDS[page.kind];
