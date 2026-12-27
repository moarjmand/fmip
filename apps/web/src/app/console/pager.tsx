import { useT } from '#console-t';
import { ConsoleLink as Link } from './console-link';

/** How many pages a list of `total` rows has, and the one asked for, kept inside them. */
export function pageOf(
  asked: string,
  total: number,
  size: number,
): { page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / size));
  const wanted = /^\d{1,5}$/.test(asked) ? Number(asked) : 1;
  return { page: Math.min(Math.max(1, wanted), pages), pages };
}

/** Which page of a long list this is, and the way to the ones beside it (T-2208). */
export function Pager({
  page,
  pages,
  hrefOf,
  label,
  total = true,
}: {
  page: number;
  pages: number;
  hrefOf: (page: number) => string;
  /** What the pages are of, for a screen reader. */
  label: string;
  /** Whether `pages` is the whole count; false when only "an older page follows" is known. */
  total?: boolean;
}) {
  const t = useT();
  if (pages <= 1) return null;
  const step = (to: number, words: string) =>
    to >= 1 && to <= pages ? (
      <Link
        href={hrefOf(to)}
        className="inline-flex min-h-touch items-center rounded-control border border-strong px-4 text-sm font-semibold text-fg hover:bg-surface-raised"
      >
        {words}
      </Link>
    ) : (
      <span className="min-h-touch" />
    );
  return (
    <nav aria-label={label} className="flex items-center justify-between gap-3 pt-4">
      {step(page - 1, t('قبلی', 'Previous'))}
      <p className="text-sm text-muted">
        {t(
          <>
            صفحه‌ی {t.n(page)}
            {total && ` از ${t.n(pages)}`}
          </>,
          <>
            Page {t.n(page)} {total && ` of ${t.n(pages)}`}
          </>,
        )}
      </p>
      {step(page + 1, t('بعدی', 'Next'))}
    </nav>
  );
}
