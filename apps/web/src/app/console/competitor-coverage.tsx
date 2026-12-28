import type { CompetitorPage, CompetitorPicture } from '@fmip/contracts';
import { useT } from '#console-t';
import { COVERAGE_WORDS, DEVICE_WORDS } from './competitor-words';

/**
 * How fresh what we hold is: a shape and a word, with the day. Beside a picture
 * it is that picture's own (rule 4): its page may hold a newer one of the other
 * width.
 */
export function Coverage({
  page,
  picture,
}: {
  /** Asked only where no picture is shown. */
  page: Pick<CompetitorPage, 'coverage'> | null;
  picture: CompetitorPicture | null;
}) {
  const t = useT();
  const words =
    COVERAGE_WORDS[
      picture === null
        ? (page?.coverage ?? 'not_supplied')
        : picture.fresh
          ? 'available'
          : 'delayed'
    ];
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
