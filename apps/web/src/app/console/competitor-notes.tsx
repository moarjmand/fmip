import type { CompetitorNotesResponse } from '@fmip/contracts';
import { COMPETITOR_NOTE_KINDS } from '@fmip/contracts/console';
import { useT } from '#console-t';
import { removeCompetitorNote } from '@/lib/console-competitor-actions';
import { Chips, chip } from './competitor-chips';
import { ActButton, RequestFromNote } from './competitor-forms';
import { NoteLine } from './competitor-note-line';
import { Name, Thumb } from './competitor-parts';
import {
  type CompetitorsQuery,
  FOCUS,
  LINK,
  NOTE_WORDS,
  competitorsHref,
  dayWithYear,
  pageHref,
  pageName,
  pictureWords,
} from './competitor-words';
import { ConsoleLink as Link } from './console-link';
import { Card } from './ui';

/** What was noted on the pictures, the newest first (T-2378, D-620). */
export function NotesView({
  base,
  answer,
  query,
}: {
  base: string;
  answer: CompetitorNotesResponse;
  query: CompetitorsQuery;
}) {
  const t = useT();
  const shown = answer.notes.filter((note) => query.note === null || note.kind === query.note);
  return (
    <>
      <Chips label={t('کدام یادداشت‌ها', 'Which remarks')}>
        <li className="flex-none">
          <Link
            href={competitorsHref({ view: 'notes' })}
            aria-current={query.note === null ? 'true' : undefined}
            className={chip(query.note === null)}
          >
            {t('همه', 'All')}{' '}
            <span className="text-xs tabular-nums">{t.n(answer.notes.length)}</span>
          </Link>
        </li>
        {COMPETITOR_NOTE_KINDS.map((kind) => (
          <li key={kind} className="flex-none">
            <Link
              href={competitorsHref({ view: 'notes', note: kind })}
              aria-current={query.note === kind ? 'true' : undefined}
              className={chip(query.note === kind)}
            >
              <span aria-hidden="true">{NOTE_WORDS[kind].mark}</span> {t(NOTE_WORDS[kind])}{' '}
              <span className="text-xs tabular-nums">
                {t.n(answer.notes.filter((note) => note.kind === kind).length)}
              </span>
            </Link>
          </li>
        ))}
      </Chips>
      {shown.length === 0 ? (
        <Card>
          <p className="text-sm text-muted">
            {t(
              'یادداشتی نیست. هر عکس را باز کنید و بنویسید چه چیزی در آن خوب است یا چه ایده‌ای برای ما دارد.',
              'There is no remark. Open a picture and write what works in it, or what idea it gives us.',
            )}
          </p>
        </Card>
      ) : (
        <ul className="flex flex-col">
          {shown.map((note) => {
            const { picture } = note;
            const seen = pictureWords(picture.competitor, picture.page, picture, t);
            return (
              <li
                key={note.id}
                className="flex gap-4 border-t border-default py-4 first:border-t-0 first:pt-0"
              >
                <Link
                  href={pageHref(picture.page.id, picture.id)}
                  className={`block w-20 flex-none self-start overflow-hidden rounded-control border border-default ${FOCUS}`}
                >
                  {picture.state === 'kept' ? (
                    <Thumb base={base} picture={picture} words={seen} />
                  ) : (
                    <span className="grid aspect-[4/5] place-items-center p-1 text-center text-xs text-muted">
                      {t('عکس پاک شده', 'Picture deleted')}
                    </span>
                  )}
                </Link>
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <NoteLine note={note} />
                  <p className="text-xs text-muted">
                    <Name one={picture.competitor} />
                    {t.comma}
                    <bdi>{pageName(picture.page, t)}</bdi>
                    {t.comma}
                    {dayWithYear(picture.seen_on, t)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {note.request_id !== null ? (
                      <Link href="/requests" className={`text-sm ${LINK}`}>
                        {t('درخواست شده است', 'It is a request')}
                      </Link>
                    ) : (
                      note.kind === 'idea' && <RequestFromNote noteId={note.id} seen={seen} />
                    )}
                    <ActButton
                      act={removeCompetitorNote.bind(null, note.id)}
                      sure={t('پاک شود؟', 'Delete it?')}
                      className={`min-h-8 text-sm text-muted underline underline-offset-4 ${FOCUS}`}
                    >
                      {t('پاک کردن', 'Delete')}
                    </ActButton>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
