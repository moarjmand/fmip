import type { CompetitorNote } from '@fmip/contracts';
import { useT } from '#console-t';
import { NOTE_WORDS, dayWithYear } from './competitor-words';

/** A remark on a picture, with its kind as a mark and a word (T-2376). */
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
        <span>{dayWithYear(note.written_at, t)}</span>
      </p>
      <p className="text-sm break-words text-fg" dir="auto">
        {note.body}
      </p>
    </div>
  );
}
