import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type {
  ApiError,
  CompetitorMade,
  CompetitorPicturesResponse,
  ConsoleMe,
} from '@fmip/contracts';
import { COMPETITOR_PICTURE_MAX_BYTES, competitorKeepDays } from '@fmip/contracts/console';
import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { UploadsAtOnce } from '../../pictures/at-once';
import { isReadable, readCapped } from '../../pictures/body';
import type { PictureFiles } from '../../pictures/files';
import {
  IMAGE_REFUSALS,
  PAGE_PROFILE,
  STORED_TYPE,
  checkUpload,
  processUpload,
} from '../../pictures/upload';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { checked, consolePerson, invalid, nothingThere, settled } from './internal/answers';
import { CompetitorReads } from './internal/competitor-reads';
import { UUID, checkNote, checkPicture, checkReason, idsOf } from './internal/competitor-rules';
import { CompetitorWrites } from './internal/competitor-writes';
import { COMPETITOR_PICTURE_FILES, keysOf } from './internal/picture-files';

const tooBig = (): PayloadTooLargeException =>
  new PayloadTooLargeException({
    error: 'validation',
    message: IMAGE_REFUSALS.tooBig,
  } satisfies ApiError);

const tooManyAtOnce = (): HttpException =>
  new HttpException(
    {
      error: 'rate_limited',
      message: 'Your other pictures are still being stored: send this one after them.',
    } satisfies ApiError,
    429,
  );

/**
 * The pictures of the competitors page (T-2373, D-620): a person's own, added
 * with the day they saw the page and what they compare, read only behind a
 * console session.
 */
@Controller('console')
export class CompetitorPicturesController {
  private readonly atOnce = new UploadsAtOnce(2, 4);

  constructor(
    private readonly sessions: ConsoleSessions,
    private readonly reads: CompetitorReads,
    private readonly writes: CompetitorWrites,
    @Inject(COMPETITOR_PICTURE_FILES) private readonly files: PictureFiles,
  ) {}

  /**
   * A picture of a page: the file's own bytes as `application/octet-stream`,
   * at most 8 MiB, with `?device=&seen_on=&note=`. Two at once from one person. The session, the page, its
   * ceiling and the room are checked before a byte is read; the first bytes
   * decide the type; what is stored is a WebP drawn anew, without metadata,
   * and its thumbnail.
   */
  @Post('competitor-pages/:id/pictures')
  async add(
    @Param('id') id: string,
    @Query() query: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    if (!UUID.test(id)) throw nothingThere();
    const stated = Number(request.headers['content-length'] ?? NaN);
    if (Number.isFinite(stated) && stated > COMPETITOR_PICTURE_MAX_BYTES) throw tooBig();
    const done = this.atOnce.take(by.id);
    if (done === null) {
      reply.header('retry-after', '5');
      throw tooManyAtOnce();
    }
    try {
      return await this.keep(id, query, request, reply, by);
    } finally {
      done();
    }
  }

  /** Reads, redraws and stores one picture, once there is a place for it. */
  private async keep(
    id: string,
    query: unknown,
    request: FastifyRequest,
    reply: FastifyReply,
    by: ConsoleMe,
  ): Promise<CompetitorMade> {
    const kind = settled(await this.writes.room(id, by), reply);
    const input = checked(checkPicture(query, competitorKeepDays(kind), new Date()));
    if (!isReadable(request.body))
      throw invalid({ picture: "Send the picture's own bytes as application/octet-stream." });
    const bytes = await readCapped(request.body, COMPETITOR_PICTURE_MAX_BYTES);
    if (bytes === 'too_big') throw tooBig();
    const upload = checkUpload(bytes);
    if (!upload.ok) throw invalid({ picture: upload.reason });
    const processed = await processUpload(bytes, upload.value, PAGE_PROFILE);
    if (!processed.ok) throw invalid({ picture: processed.reason });

    const pictureId = randomUUID();
    const keys = keysOf(id, pictureId);
    let stored = false;
    try {
      await this.files.put(keys.full, processed.value.full.bytes);
      await this.files.put(keys.thumb, processed.value.thumb.bytes);
      const outcome = await this.writes.addPicture(id, pictureId, input, processed.value, by);
      stored = outcome.kind === 'done';
      return { id: settled(outcome, reply) };
    } finally {
      if (!stored) await this.files.remove(keys.full, keys.thumb);
    }
  }

  /** The pictures asked for (`?ids=`, twelve at most), with whose page each is. */
  @Get('competitor-pictures')
  async some(
    @Query('ids') ids: unknown,
    @Req() request: FastifyRequest,
  ): Promise<CompetitorPicturesResponse> {
    await consolePerson(this.sessions, request);
    const now = new Date();
    return {
      generated_at: now.toISOString(),
      pictures: await this.reads.byIds(idsOf(ids, 12), now),
    };
  }

  @Get('competitor-pictures/:id/file')
  async file(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.send(id, 'full', request, reply);
  }

  @Get('competitor-pictures/:id/thumb')
  async thumb(
    @Param('id') id: string,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    await this.send(id, 'thumb', request, reply);
  }

  /** Takes a picture away, for a reason; its row, its notes and the link stay. */
  @Post('competitor-pictures/:id/remove')
  @HttpCode(200)
  async remove(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    if (!UUID.test(id)) throw nothingThere();
    const reason = checked(checkReason(body));
    const { pageId } = settled(await this.writes.removePicture(id, reason, by), reply);
    const keys = keysOf(pageId, id);
    await this.files.remove(keys.full, keys.thumb);
    return { id };
  }

  @Post('competitor-pictures/:id/notes')
  async note(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<CompetitorMade> {
    const by = await consolePerson(this.sessions, request);
    if (!UUID.test(id)) throw nothingThere();
    return { id: settled(await this.writes.addNote(id, checked(checkNote(body)), by), reply) };
  }

  /**
   * Streams a picture: kept by no one, the viewer's own browser included,
   * shown in place, its type not to be guessed, and nothing in it able to run.
   * One whose files are lost is the same 404 as one that never was.
   */
  private async send(
    id: string,
    size: 'full' | 'thumb',
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    await consolePerson(this.sessions, request);
    const row = UUID.test(id) ? await this.reads.stored(id, new Date()) : null;
    const file = row === null ? null : await this.files.open(keysOf(row.page_id, id)[size]);
    if (row === null || file === null) throw nothingThere();
    void reply
      .header('content-type', STORED_TYPE)
      .header('content-length', String(file.size))
      .header('cache-control', 'private, no-store')
      .header('content-disposition', `inline; filename="page-${row.seen_on}.webp"`)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('referrer-policy', 'no-referrer')
      .send(file.stream);
  }
}
