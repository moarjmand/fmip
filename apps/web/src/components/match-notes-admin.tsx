'use client';

import { useActionState } from 'react';
import Link from '@/components/ui/link';
import {
  FIXTURE_NOTE_DURATION_MAX,
  FIXTURE_NOTE_LIMIT,
  FIXTURE_NOTE_MINUTE_MAX,
  FIXTURE_NOTE_SOURCE_NAME_MAX,
  FIXTURE_NOTE_SOURCE_URL_MAX,
  type FixtureNoteCause,
  type FixtureNoteKind,
  type FixtureNoteRecord,
} from '@fmip/contracts';
import {
  editMatchNoteAction,
  withdrawMatchNoteAction,
  writeMatchNoteAction,
} from '@/lib/match-note-actions';
import { Button, Card, FormStatus, Notice, Select, TextArea, TextField } from '@/components/ui';

/**
 * An editor's sourced notes on a match (T-1987, D-473): write one from the
 * closed lists with its source, edit it, or withdraw it, each with a reason
 * the audit log keeps. The match page words the note in the reader's
 * language; nothing typed here is shown but the source's name.
 */

/** The closed lists in the console's words; every value has one (the type says so). */
const KINDS: Record<FixtureNoteKind, string> = {
  play_stopped: 'Play was stopped',
  venue_moved: 'Moved from its original ground',
  behind_closed_doors: 'Behind closed doors',
};
const CAUSES: Record<FixtureNoteCause, string> = {
  crowd_trouble: 'Crowd trouble',
  security: 'Security reasons',
  weather: 'The weather',
  floodlight_failure: 'A floodlight failure',
  medical_emergency: 'A medical emergency',
  not_stated: 'The source gives no reason',
};

type Fields = Partial<
  Pick<FixtureNoteRecord, 'kind' | 'cause' | 'minute' | 'duration_minutes' | 'source'>
>;

/**
 * The note's fields. Editing, the kind is fixed (said, and sent as it was):
 * another kind of fact is another note, written after this one is withdrawn.
 */
function NoteFields({ note = {} }: { note?: Fields }) {
  return (
    <>
      {note.kind === undefined ? (
        <Select label="What happened" name="kind" required defaultValue="play_stopped">
          {Object.entries(KINDS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      ) : (
        <p className="text-muted">
          <input type="hidden" name="kind" value={note.kind} />
          What happened: {KINDS[note.kind]}. To say another kind of fact, withdraw this note and
          write a new one.
        </p>
      )}
      <Select
        label="Why, as the source says"
        name="cause"
        required
        defaultValue={note.cause ?? 'not_stated'}
      >
        {Object.entries(CAUSES).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </Select>
      <TextField
        label="The minute play stopped (a stop only)"
        name="minute"
        type="number"
        min={1}
        max={FIXTURE_NOTE_MINUTE_MAX}
        step={1}
        defaultValue={note.minute ?? undefined}
        hint="Leave empty when the source does not say."
      />
      <TextField
        label="About how many minutes it stayed stopped (a stop only)"
        name="duration"
        type="number"
        min={1}
        max={FIXTURE_NOTE_DURATION_MAX}
        step={1}
        defaultValue={note.duration_minutes ?? undefined}
        hint="The figure of the source you link; leave empty when sources disagree and you link none of them."
      />
      <TextField
        label="The source's name, as readers see it"
        name="source_name"
        required
        maxLength={FIXTURE_NOTE_SOURCE_NAME_MAX}
        defaultValue={note.source?.name}
        placeholder="UEFA"
      />
      <TextField
        label="The source's page"
        name="source_url"
        type="url"
        required
        maxLength={FIXTURE_NOTE_SOURCE_URL_MAX}
        pattern="https://.*"
        defaultValue={note.source?.url}
        placeholder="https://www.uefa.com/…"
        hint="An https address. A note without a source is not shown."
      />
      <TextArea
        label="Why you are recording this (kept in the audit log, not shown)"
        name="reason"
        rows={2}
        required
      />
    </>
  );
}

function WriteForm({ locale }: { locale: string }) {
  const [state, formAction, pending] = useActionState(
    writeMatchNoteAction.bind(null, locale),
    null,
  );
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <TextField label="The match page's address, or the match id" name="match" required />
      <NoteFields />
      <Button
        type="submit"
        pending={pending}
        pendingLabel="Recording…"
        data-testid="match-note-write"
        className="self-start"
      >
        Add the note
      </Button>
      {state !== null && <FormStatus ok={state.ok}>{state.message}</FormStatus>}
    </form>
  );
}

function EditForm({ locale, note }: { locale: string; note: FixtureNoteRecord }) {
  const [state, formAction, pending] = useActionState(
    editMatchNoteAction.bind(null, locale, note.fixture_id, note.id),
    null,
  );
  return (
    <details>
      <summary className="cursor-pointer underline">Edit</summary>
      <form action={formAction} className="mt-2 flex flex-col gap-2">
        <NoteFields note={note} />
        <Button
          type="submit"
          pending={pending}
          pendingLabel="Recording…"
          data-testid={`match-note-edit-${note.id}`}
          className="self-start"
        >
          Save the edit
        </Button>
        {state !== null && <FormStatus ok={state.ok}>{state.message}</FormStatus>}
      </form>
    </details>
  );
}

function WithdrawForm({ locale, note }: { locale: string; note: FixtureNoteRecord }) {
  const [state, formAction, pending] = useActionState(
    withdrawMatchNoteAction.bind(null, locale, note.fixture_id, note.id),
    null,
  );
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <TextArea
        label="Why, for withdrawing it"
        hideLabel
        name="reason"
        rows={2}
        required
        placeholder="Say why. This is recorded."
      />
      <Button
        type="submit"
        pending={pending}
        pendingLabel="Recording…"
        data-testid={`match-note-withdraw-${note.id}`}
        className="self-start"
      >
        Withdraw
      </Button>
      {state !== null && <FormStatus ok={state.ok}>{state.message}</FormStatus>}
    </form>
  );
}

function When({ iso }: { iso: string }) {
  return <time dateTime={iso}>{iso.slice(0, 16).replace('T', ' ')} UTC</time>;
}

/** What a note states, in the console's words. */
function Stated({ note }: { note: FixtureNoteRecord }) {
  const numbers = [
    note.minute === null ? null : `at ${note.minute}′`,
    note.duration_minutes === null ? null : `about ${note.duration_minutes} min`,
  ].filter((part) => part !== null);
  return (
    <span>
      {KINDS[note.kind]}
      {numbers.length > 0 && ` (${numbers.join(', ')})`}; {CAUSES[note.cause].toLowerCase()}.
      Source:{' '}
      <a href={note.source.url} rel="noopener noreferrer" className="underline">
        <bdi>{note.source.name}</bdi>
      </a>
    </span>
  );
}

function MatchLink({ locale, note }: { locale: string; note: FixtureNoteRecord }) {
  return (
    <Link href={`/${locale}/match/${note.fixture_id}`} className="font-medium underline">
      <bdi>{note.home}</bdi> – <bdi>{note.away}</bdi>
    </Link>
  );
}

/** The list cut at the API's limit says so, rather than looking whole. */
function Cut({ more }: { more: boolean }) {
  return more ? (
    <p className="text-sm text-muted" data-testid="match-notes-more">
      Only the newest 200 are listed.
    </p>
  ) : null;
}

export function MatchNotesAdmin({
  locale,
  showing,
  notes,
  more,
  reachable,
}: {
  locale: string;
  /** Which list this is: the notes shown on match pages, or the withdrawn ones. */
  showing: 'shown' | 'withdrawn';
  notes: FixtureNoteRecord[];
  more: boolean;
  reachable: boolean;
}) {
  if (!reachable) {
    return (
      <Notice tone="danger" data-testid="match-notes-unreachable">
        The match notes cannot be shown right now.
      </Notice>
    );
  }
  const here = `/${locale}/admin/match-notes`;

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Add a note</h2>
        <p className="text-sm text-muted">
          For a fact no feed reports: play stopped, a ground moved, a match behind closed doors.
          Readers see it under the score, in their language, with your source linked. A stop can be
          noted once the match has begun; at most {FIXTURE_NOTE_LIMIT} notes per match.
        </p>
        <WriteForm locale={locale} />
      </section>

      {showing === 'shown' ? (
        <section className="flex flex-col gap-2" data-testid="match-notes-shown">
          <h2 className="text-lg font-semibold">Shown now</h2>
          <p className="text-sm">
            <Link href={`${here}?withdrawn=1`} className="underline">
              Withdrawn notes
            </Link>
          </p>
          {notes.length === 0 ? (
            <p className="text-sm text-muted">No match carries a note.</p>
          ) : (
            <ul className="flex flex-col gap-4">
              {notes.map((note) => (
                <Card as="li" key={note.id} className="flex flex-col gap-2 text-sm">
                  <p>
                    <MatchLink locale={locale} note={note} />
                    <span className="ms-2 text-muted">
                      kick-off <When iso={note.kickoff_at} />
                    </span>
                  </p>
                  <p>
                    <Stated note={note} />
                  </p>
                  <p className="text-muted">
                    Noted by {note.noted_by}, <When iso={note.noted_at} />
                    {note.edited_at !== null && (
                      <>
                        ; edited by {note.edited_by ?? 'unknown'}, <When iso={note.edited_at} />
                      </>
                    )}
                  </p>
                  <EditForm locale={locale} note={note} />
                  <WithdrawForm locale={locale} note={note} />
                </Card>
              ))}
            </ul>
          )}
          <Cut more={more} />
        </section>
      ) : (
        <section className="flex flex-col gap-2" data-testid="match-notes-withdrawn">
          <h2 className="text-lg font-semibold">Withdrawn</h2>
          <p className="text-sm">
            <Link href={here} className="underline">
              Notes shown now
            </Link>
          </p>
          {notes.length === 0 ? (
            <p className="text-sm text-muted">None yet.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {notes.map((note) => (
                <li key={note.id}>
                  <MatchLink locale={locale} note={note} /> <Stated note={note} />
                  <span className="ms-2 text-muted">
                    withdrawn by {note.withdrawn_by ?? 'unknown'}: {note.withdraw_reason}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Cut more={more} />
        </section>
      )}
    </div>
  );
}
