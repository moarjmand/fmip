import type { OpponentLevel, OpponentLevelModule } from '@fmip/contracts';
import { Translated } from '@/components/translated';
import { cx } from '@/components/ui/cx';
import type { MessageKey } from '@/i18n/messages';

/**
 * How strong the opponent of a coming match is, by the league table (T-2427,
 * D-654): a word, three short marks and what the reader can check, the
 * opponent's place in the table. It is a count, not the model's forecast
 * (rule 6): never a percentage, never the model's colours, and it
 * stands in the list of matches only, not beside a forecast.
 */
const WORD: Record<OpponentLevel['level'], MessageKey> = {
  harder: 'opponentLevel.harder',
  middle: 'opponentLevel.middle',
  easier: 'opponentLevel.easier',
};
const FILLED: Record<OpponentLevel['level'], number> = { harder: 3, middle: 2, easier: 1 };
/** Matches from which the API no longer calls a level `limited` for the club's own sake (D-654). */
const SETTLED = 10;

export function OpponentLevelMark({
  level,
  locale,
}: {
  /** Absent from an API older than T-2426: nothing is drawn. */
  level: OpponentLevelModule | undefined;
  locale: string;
}) {
  const data = level?.data ?? null;
  if (data === null) return null;
  return (
    <span
      className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted"
      data-testid="opponent-level"
    >
      <span className="flex gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((n) => (
          <span
            key={n}
            className={cx(
              'h-1.5 w-2.5 rounded-full border border-caption',
              n <= FILLED[data.level] && 'bg-caption',
            )}
          />
        ))}
      </span>
      <b className="font-bold text-fg">
        <Translated locale={locale} message={WORD[data.level]} />
      </b>
      <Translated locale={locale} message="opponentLevel.place" count={data.position} />
    </span>
  );
}

/**
 * One line under the list: where the marks come from, and once, not on every
 * row, why a match has none (rule 3). A club none of whose matches could have
 * one (a national team) is told nothing about marks it never sees.
 */
export function OpponentLevelNote({
  levels,
  locale,
}: {
  levels: readonly (OpponentLevelModule | undefined)[];
  locale: string;
}) {
  const marked = levels.filter((l) => l !== undefined && l.data !== null);
  const without = (reason: OpponentLevelModule['reason']) =>
    levels.some((l) => l !== undefined && l.data === null && l.reason === reason);
  const lines: MessageKey[] = [
    ...(marked.length > 0 ? (['opponentLevel.note'] as const) : []),
    ...(marked.some((l) => l!.coverage === 'delayed') ? (['opponentLevel.behind'] as const) : []),
    ...(marked.some((l) => l!.data!.played < SETTLED) ? (['opponentLevel.early'] as const) : []),
    ...(marked.some((l) => l!.coverage === 'limited' && l!.data!.played >= SETTLED)
      ? (['opponentLevel.partial'] as const)
      : []),
    ...(without('few_matches') ? (['opponentLevel.few'] as const) : []),
    ...(marked.length > 0 && without('outside_table') ? (['opponentLevel.outside'] as const) : []),
  ];
  if (lines.length === 0) return null;
  return (
    <p className="px-4 pt-2 text-xs text-muted last:pb-4" data-testid="opponent-level-note">
      {lines.map((key, i) => (
        <span key={key}>
          {i > 0 && ' '}
          <Translated locale={locale} message={key} />
        </span>
      ))}
    </p>
  );
}
