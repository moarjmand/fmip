import type { FormResult } from '@fmip/contracts';
import type { ReactNode } from 'react';
import { cx } from '@/components/ui/cx';
import { FORM_KEY, formLine, say } from '@/lib/competition';

/**
 * A form square's look (T-1746, D-367): filled, outlined or dashed in ink,
 * never a hue. One look wherever a result is drawn: the match centre's
 * competition context and recent form, the competition page's tables (T-1760,
 * D-377), and a club's own rows and season (T-2294, D-580).
 */
const FORM_SQUARE: Record<FormResult, string> = {
  W: 'bg-fg text-surface',
  D: 'border border-strong text-fg',
  L: 'border border-dashed border-caption text-muted',
};

/** One result as its square: 24px beside a row, 17px in a table's run. The letter is the meaning. */
export function ResultSquare({
  result,
  small = false,
  testId,
  children,
}: {
  result: FormResult;
  small?: boolean;
  testId?: string;
  /** The result's letter in the reader's language. */
  children: ReactNode;
}) {
  return (
    <span
      data-result={result}
      data-testid={testId}
      className={cx(
        'inline-grid shrink-0 place-items-center rounded-xs font-extrabold',
        small ? 'size-[17px] text-[10px] leading-none' : 'size-6 text-xs',
        FORM_SQUARE[result],
      )}
    >
      {children}
    </span>
  );
}

/**
 * A table's form as D-367's squares (T-1760, D-377; board P5-2): each result
 * a 17px square carrying its letter, most recent first as the contract lists
 * them. The run is announced once (T-2080): the group is one image named by
 * the letters in order, so its squares are not read again, and the text in
 * the page holds each letter once, never a hidden second copy. Each square is
 * its own box, so Persian letters never join into a word (T-1557).
 */
export function FormSquares({ locale, form }: { locale: string; form: FormResult[] }) {
  return (
    <span
      role="img"
      aria-label={formLine(locale, form)}
      className="inline-flex gap-[3px]"
      data-testid="form"
    >
      {form.map((result, i) => (
        <ResultSquare key={i} result={result} small>
          {say(locale, FORM_KEY[result])}
        </ResultSquare>
      ))}
    </span>
  );
}
