import type { FixtureNote, FixtureNoteCause, FixtureStatus } from '@fmip/contracts';
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/i18n/locales';
import { message, plural, type Message, type MessageKey } from '@/i18n/messages';
import { FilledMessage } from '@/components/filled-message';
import { MessageText } from '@/components/message-text';
import { LinkOut } from '@/components/ui/link-out';

/** Every cause has its words: a cause added to the contract fails the type check here first. */
const CAUSE_KEY: Record<FixtureNoteCause, MessageKey> = {
  crowd_trouble: 'matchNote.cause.crowdTrouble',
  security: 'matchNote.cause.security',
  weather: 'matchNote.cause.weather',
  floodlight_failure: 'matchNote.cause.floodlightFailure',
  medical_emergency: 'matchNote.cause.medicalEmergency',
  not_stated: 'matchNote.cause.notStated',
};

/**
 * An empty stand in the tense the match's state makes true (T-1987's review):
 * still to be played; in play, or suspended to be played on (still to play,
 * as `stillToPlay` in `@fmip/contracts` counts it); played -- finished, or
 * begun and called off -- or, where it may never have been played at all
 * (put off, called off, or awarded at a desk), only what was arranged. Every
 * status has its sentence; a status added to the contract fails the type
 * check here.
 */
const CLOSED_DOORS: Record<FixtureStatus, MessageKey> = {
  scheduled: 'matchNote.behindClosedDoors.coming',
  live: 'matchNote.behindClosedDoors.live',
  suspended: 'matchNote.behindClosedDoors.live',
  finished: 'matchNote.behindClosedDoors',
  abandoned: 'matchNote.behindClosedDoors',
  postponed: 'matchNote.behindClosedDoors.arranged',
  cancelled: 'matchNote.behindClosedDoors.arranged',
  awarded: 'matchNote.behindClosedDoors.arranged',
};

/** The catalogue's sentence for a note, by its kind and what it states. */
export function noteSentenceKey(note: FixtureNote, status: FixtureStatus): MessageKey {
  switch (note.kind) {
    case 'play_stopped':
      if (note.minute !== null && note.duration_minutes !== null)
        return 'matchNote.playStopped.minuteDuration';
      if (note.minute !== null) return 'matchNote.playStopped.minute';
      if (note.duration_minutes !== null) return 'matchNote.playStopped.duration';
      return 'matchNote.playStopped';
    case 'venue_moved':
      return 'matchNote.venueMoved';
    case 'behind_closed_doors':
      return CLOSED_DOORS[status];
  }
}

function NoteLine({
  note,
  status,
  locale,
}: {
  note: FixtureNote;
  status: FixtureStatus;
  locale: Locale;
}) {
  const sentence: Message = message(locale, noteSentenceKey(note, status));
  return (
    <p
      role="note"
      className="text-center text-sm text-caption"
      data-testid="match-note"
      data-kind={note.kind}
    >
      <span className="font-medium text-fg">
        <MessageText message={message(locale, 'matchNote.lead')} />
      </span>{' '}
      <FilledMessage
        message={sentence}
        params={{
          minute: note.minute === null ? '' : plural(locale, 'matchNote.minute', note.minute).text,
          duration:
            note.duration_minutes === null
              ? ''
              : plural(locale, 'matchNote.duration', note.duration_minutes).text,
          cause: message(locale, CAUSE_KEY[note.cause]).text,
        }}
      />{' '}
      {/* "Source: UEFA ↗" moves to the next line as one piece rather than
          leaving the link alone there; a name too long for a line still wraps
          inside it, so nothing is pushed past a phone's edge. */}
      <span className="inline-block" data-testid="match-note-cite">
        <FilledMessage
          message={message(locale, 'matchNote.source')}
          params={{
            source: (
              <LinkOut href={note.source.url} host={note.source.name} testId="match-note-source" />
            ),
          }}
        />
      </span>
    </p>
  );
}

/**
 * An editor's sourced notes on the match (T-1987, D-473), under the score in
 * the band: "Stadiomind note: Play was stopped in the 26th minute for about 30
 * minutes after crowd trouble. Source: UEFA ↗". Every word is the catalogue's,
 * filled with the note's numbers; the only words an editor typed are the
 * source's name, isolated in the link. A server helper like
 * `scoreDisputeHero`, so the catalogue stays off the page's JavaScript; the
 * band draws what it returns and nothing when there is no note. It never
 * touches the score, the status or the live marks, and it stands apart from
 * the model's, the founder's and the community's sections (rule 6).
 */
export function matchNotesHero(
  locale: string,
  fixture: { status: FixtureStatus },
  notes: readonly FixtureNote[] | undefined,
): React.ReactNode {
  if (notes === undefined || notes.length === 0) return undefined;
  const resolved = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return (
    <div className="flex flex-col gap-1" data-testid="match-notes">
      {notes.map((note) => (
        <NoteLine key={note.id} note={note} status={fixture.status} locale={resolved} />
      ))}
    </div>
  );
}
