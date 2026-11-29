import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  ApiError,
  AuthUser,
  FixtureNoteCause,
  FixtureNoteCreated,
  FixtureNoteKind,
  FixtureNoteListResponse,
  FixtureNoteRecord,
  FixtureNoteRequest,
  FixtureNoteWithdrawRequest,
} from '@fmip/contracts';
import {
  FIXTURE_NOTE_CAUSES,
  FIXTURE_NOTE_DURATION_MAX,
  FIXTURE_NOTE_KINDS,
  FIXTURE_NOTE_LIMIT,
  FIXTURE_NOTE_MINUTE_MAX,
  FIXTURE_NOTE_SOURCE_NAME_MAX,
  ROLE_REFUSALS,
  isNoteSourceUrl,
} from '@fmip/contracts';
import type { FastifyRequest } from 'fastify';
import { IdentityService, SESSION_COOKIE, parseCookies } from '../identity/identity.service';
import {
  type NoteFields,
  type NoteWriteOutcome,
  PostgresFixtureNoteStore,
} from './internal/fixture-note-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNAUTHENTICATED: ApiError = { error: 'unauthenticated', message: 'Sign in to continue.' };
const NO_MATCH: ApiError = { error: 'not_found', message: 'No such match.' };
const NO_NOTE: ApiError = { error: 'not_found', message: 'No such note in force on this match.' };
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_REASON = 500;

/**
 * Characters that change how text is drawn without being seen: format
 * characters (a right-to-left override, an isolate, a zero-width space),
 * control characters, and the line and paragraph separators (U+2028,
 * U+2029). `hides` lets the zero-width non-joiner through, which Persian
 * words need; a reason may also break lines with \n (and nothing else), a
 * name may not break at all.
 */
const ZWNJ = '\u200C';
const FORMAT = /\p{Cf}/u;
const BREAKING = /[\p{Cc}\p{Zl}\p{Zp}]/u;
function hides(text: string, lineBreaks: boolean): boolean {
  return [...text].some(
    (ch) => (FORMAT.test(ch) && ch !== ZWNJ) || (BREAKING.test(ch) && !(lineBreaks && ch === '\n')),
  );
}

function validation(message: string): BadRequestException {
  return new BadRequestException({ error: 'validation', message } satisfies ApiError);
}

const isKind = (value: unknown): value is FixtureNoteKind =>
  (FIXTURE_NOTE_KINDS as readonly unknown[]).includes(value);
const isCause = (value: unknown): value is FixtureNoteCause =>
  (FIXTURE_NOTE_CAUSES as readonly unknown[]).includes(value);

/** A whole number from 1 to `max`, or null when not given. */
function count(value: unknown, max: number, message: string): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max)
    throw validation(message);
  return value;
}

/**
 * What an editor states, checked field by field against the closed lists
 * (T-1987, D-473). The source is required (rule 3); a minute and a duration
 * belong to a stop alone. The reason is checked by the caller, last, so a
 * complete note without one is refused for that.
 */
export function noteFields(body: Partial<FixtureNoteRequest> | undefined): NoteFields {
  const kind = body?.kind;
  if (!isKind(kind))
    throw validation(`Say what happened: one of ${FIXTURE_NOTE_KINDS.join(', ')}.`);
  const cause = body?.cause;
  if (!isCause(cause)) {
    throw validation(
      `Say the cause the source gives: one of ${FIXTURE_NOTE_CAUSES.join(', ')} (not_stated when it gives none).`,
    );
  }
  const minute = count(
    body?.minute,
    FIXTURE_NOTE_MINUTE_MAX,
    `The minute play stopped is a whole number from 1 to ${FIXTURE_NOTE_MINUTE_MAX}, or none.`,
  );
  const duration = count(
    body?.duration_minutes,
    FIXTURE_NOTE_DURATION_MAX,
    `How long play stayed stopped is whole minutes from 1 to ${FIXTURE_NOTE_DURATION_MAX}, or none.`,
  );
  if (kind !== 'play_stopped' && (minute !== null || duration !== null))
    throw validation('Only a stop has a minute or a duration; leave them out for this note.');
  // Checked before trimming, which would quietly drop a separator at an edge.
  const given = typeof body?.source_name === 'string' ? body.source_name : '';
  const name = given.trim();
  if (name === '' || name.length > FIXTURE_NOTE_SOURCE_NAME_MAX || hides(given, false)) {
    throw validation(
      `Name the source readers will see beside its link (for example "UEFA"), at most ${FIXTURE_NOTE_SOURCE_NAME_MAX} characters, with no hidden or direction characters.`,
    );
  }
  const url = typeof body?.source_url === 'string' ? body.source_url.trim() : '';
  if (!isNoteSourceUrl(url))
    throw validation(
      "Give the source's page: its https address. A note without a source is not shown.",
    );
  return {
    kind,
    cause,
    minute,
    duration_minutes: duration,
    source_name: name,
    source_url: url,
  };
}

function reasonOf(given: unknown): string {
  // A form's textarea sends its line breaks as \r\n; they are kept as \n.
  // Checked before trimming, which would quietly drop a separator at an edge.
  const lines = typeof given === 'string' ? given.replace(/\r\n?/g, '\n') : '';
  const text = lines.trim();
  if (text === '') throw validation('Say why. The reason is recorded against the match.');
  if (hides(lines, true))
    throw validation('Say why in plain text: the reason has a hidden or direction character.');
  return text.slice(0, MAX_REASON);
}

/**
 * An editor's sourced note on a match page (T-1987, D-473): the console side.
 * `GET /admin/fixture-notes` lists the notes in force (`?state=withdrawn`, the
 * withdrawn ones); `POST /admin/fixtures/:id/notes` writes one,
 * `PUT .../notes/:noteId` edits it (every field given again, the kind as it
 * was: another kind of fact is another note) and
 * `POST .../notes/:noteId/withdraw` takes it off the page. Editors and
 * administrators, as for the homepage's features (D-153); each write is an
 * `audit_log` row with the reason and the note before and after (rule 10).
 * Readers get the notes in force with the match centre (`MatchCentre.notes`).
 */
@Controller('admin')
export class FixtureNoteController {
  constructor(
    private readonly store: PostgresFixtureNoteStore,
    private readonly identity: IdentityService,
  ) {}

  private async editor(request: FastifyRequest): Promise<AuthUser> {
    const user = await this.identity.authenticate(
      parseCookies(request.headers.cookie)[SESSION_COOKIE],
    );
    if (user === null) throw new UnauthorizedException(UNAUTHENTICATED);
    const [isEditor, isAdmin] = await Promise.all([
      this.identity.hasRole(user.id, 'editor'),
      this.identity.hasRole(user.id, 'admin'),
    ]);
    if (!isEditor && !isAdmin) throw new ForbiddenException(ROLE_REFUSALS.editor);
    return user;
  }

  @Get('fixture-notes')
  async list(
    @Req() request: FastifyRequest,
    @Query('limit') limit?: string,
    @Query('state') state?: string,
  ): Promise<FixtureNoteListResponse> {
    await this.editor(request);
    const n = Number.parseInt(limit ?? '', 10);
    const capped = Number.isInteger(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT;
    const showing = state === 'withdrawn' ? 'withdrawn' : 'shown';
    // One more than asked, to say whether the list is cut.
    const rows = await this.store.list(showing, capped + 1);
    return {
      generated_at: new Date().toISOString(),
      state: showing,
      more: rows.length > capped,
      notes: rows.slice(0, capped).map((row): FixtureNoteRecord => ({
        id: row.id,
        fixture_id: row.fixture_id,
        home: row.home,
        away: row.away,
        kickoff_at: row.kickoff_at.toISOString(),
        kind: row.kind,
        cause: row.cause,
        minute: row.minute,
        duration_minutes: row.duration_minutes,
        source: { name: row.source_name, url: row.source_url },
        noted_at: row.created_at.toISOString(),
        edited_at: row.updated_at?.toISOString() ?? null,
        noted_by: row.noted_by,
        edited_by: row.edited_by,
        withdrawn_by: row.withdrawn_by,
        withdraw_reason: row.withdraw_reason,
        withdrawn_at: row.withdrawn_at?.toISOString() ?? null,
        state: row.withdrawn_at === null ? 'shown' : 'withdrawn',
      })),
    };
  }

  @Post('fixtures/:id/notes')
  @HttpCode(201)
  async write(
    @Param('id') fixtureId: string,
    @Body() body: FixtureNoteRequest,
    @Req() request: FastifyRequest,
  ): Promise<FixtureNoteCreated> {
    const user = await this.editor(request);
    const fields = noteFields(body);
    const reason = reasonOf(body?.reason);
    if (!UUID.test(fixtureId)) throw new NotFoundException(NO_MATCH);
    const outcome = await this.store.write(fixtureId.toLowerCase(), user.id, fields, reason);
    return { id: written(outcome) };
  }

  @Put('fixtures/:id/notes/:noteId')
  @HttpCode(204)
  async edit(
    @Param('id') fixtureId: string,
    @Param('noteId') noteId: string,
    @Body() body: FixtureNoteRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const user = await this.editor(request);
    const fields = noteFields(body);
    const reason = reasonOf(body?.reason);
    if (!UUID.test(fixtureId)) throw new NotFoundException(NO_MATCH);
    if (!UUID.test(noteId)) throw new NotFoundException(NO_NOTE);
    written(
      await this.store.edit(fixtureId.toLowerCase(), noteId.toLowerCase(), user.id, fields, reason),
    );
  }

  @Post('fixtures/:id/notes/:noteId/withdraw')
  @HttpCode(204)
  async withdraw(
    @Param('id') fixtureId: string,
    @Param('noteId') noteId: string,
    @Body() body: FixtureNoteWithdrawRequest,
    @Req() request: FastifyRequest,
  ): Promise<void> {
    const user = await this.editor(request);
    const reason = reasonOf(body?.reason);
    if (
      !UUID.test(fixtureId) ||
      !UUID.test(noteId) ||
      !(await this.store.withdraw(fixtureId.toLowerCase(), noteId.toLowerCase(), user.id, reason))
    ) {
      throw new NotFoundException(NO_NOTE);
    }
  }
}

/** The note's id when it was written, otherwise the refusal the outcome names. */
function written(outcome: NoteWriteOutcome): string {
  switch (outcome.kind) {
    case 'written':
      return outcome.id;
    case 'no_fixture':
      throw new NotFoundException(NO_MATCH);
    case 'no_note':
      throw new NotFoundException(NO_NOTE);
    case 'not_started':
      throw validation(
        `A stop can be noted only once a match has begun; this one is ${outcome.status}.`,
      );
    case 'full':
      throw validation(
        `This match already carries ${FIXTURE_NOTE_LIMIT} notes. Withdraw one before adding another.`,
      );
    case 'unchanged':
      throw validation('Nothing differs from the note as it stands.');
    case 'kind_changed':
      throw validation(
        `This note says ${outcome.was}; an edit cannot make it another kind of fact. Withdraw it and write a new note instead.`,
      );
  }
}
