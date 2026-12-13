import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Controller,
  Get,
  Headers,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Res,
} from '@nestjs/common';
import type { ApiError } from '@fmip/contracts';
import { socialVideoFiles } from '@fmip/contracts/console';
import type { FastifyReply } from 'fastify';
import { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_VIDEO: ApiError = { error: 'not_found', message: 'No such video.' };

export const SOCIAL_VIDEO_DIR = Symbol('SOCIAL_VIDEO_DIR');
/** Where the render worker writes the clips and the API reads them: the shared volume. */
export function socialVideoDirFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const dir = (env.SOCIAL_VIDEO_DIR ?? '').trim();
  return dir === '' ? '/data/social-videos' : dir;
}

/**
 * A post's states in which its clip is public (D-454 point 10): from a
 * person's or the job's approval until the post is final. A post still
 * waiting, rejected, expired or superseded keeps its clip private, as its
 * card is (D-427 point 11).
 */
export const VIDEO_PUBLIC_STATES = [
  'approved',
  'publishing',
  'published',
  'refused',
  'unknown',
] as const;

/** One byte range of a file of `size` bytes, as an HTTP `Range` header asks for it. */
export type ByteRange =
  { kind: 'whole' } | { kind: 'part'; start: number; end: number } | { kind: 'unsatisfiable' };

/**
 * A `Range` header read for one file (RFC 9110, section 14): `bytes=a-b`,
 * `bytes=a-` and `bytes=-n`. Several ranges, another unit or a header that
 * cannot be read are answered with the whole file, as the RFC allows; a range
 * that starts past the end is unsatisfiable.
 */
export function byteRange(header: string | undefined, size: number): ByteRange {
  if (header === undefined) return { kind: 'whole' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null || (match[1] === '' && match[2] === '')) return { kind: 'whole' };
  if (match[1] === '') {
    const last = Number(match[2]);
    if (!Number.isSafeInteger(last)) return { kind: 'whole' };
    if (last === 0 || size === 0) return { kind: 'unsatisfiable' };
    return { kind: 'part', start: Math.max(0, size - last), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Number(match[2]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return { kind: 'whole' };
  if (start >= size) return { kind: 'unsatisfiable' };
  if (end < start) return { kind: 'whole' };
  return { kind: 'part', start, end: Math.min(end, size - 1) };
}

/**
 * Whether a clip's file may be served to anyone who has its random id
 * (T-1942): the clip is rendered, and a post that carries it has been
 * approved and not ended otherwise. The MP4 is gone 30 days after its post
 * was final; the poster stays. Reads `social_video` and `social_post` alone.
 */
@Injectable()
export class SocialVideoFiles {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(SOCIAL_VIDEO_DIR) private readonly dir: string,
  ) {}

  /**
   * A clip's file for a console session (T-1940): any rendered clip, whatever
   * its post's state, so a person sees it before approving. Never public.
   */
  async consoleFile(
    id: string,
    file: 'video' | 'poster',
  ): Promise<{ path: string; size: number } | null> {
    const { rows } = await this.pool.query<{ file_deleted_at: Date | null }>(
      `SELECT file_deleted_at FROM social_video WHERE id = $1 AND sha256 IS NOT NULL`,
      [id],
    );
    const row = rows[0];
    if (row === undefined || (file === 'video' && row.file_deleted_at !== null)) return null;
    return this.found(id, file);
  }

  async publicFile(
    id: string,
    file: 'video' | 'poster',
  ): Promise<{ path: string; size: number } | null> {
    const { rows } = await this.pool.query<{ file_deleted_at: Date | null }>(
      `SELECT v.file_deleted_at
         FROM social_video v
        WHERE v.id = $1 AND v.state = 'rendered'
          AND EXISTS (SELECT 1 FROM social_post p
                       WHERE p.video_id = v.id AND p.approved_at IS NOT NULL
                         AND p.state = ANY($2::text[]))`,
      [id, [...VIDEO_PUBLIC_STATES]],
    );
    const row = rows[0];
    if (row === undefined) return null;
    if (file === 'video' && row.file_deleted_at !== null) return null;
    return this.found(id, file);
  }

  private async found(
    id: string,
    file: 'video' | 'poster',
  ): Promise<{ path: string; size: number } | null> {
    // The id is a checked UUID, so the name cannot leave the directory; the
    // worker's unfinished files live under `.partial`, which no id names.
    const path = join(this.dir, socialVideoFiles(id)[file]);
    try {
      const found = await stat(path);
      return found.isFile() ? { path, size: found.size } : null;
    } catch {
      return null;
    }
  }
}

@Controller()
export class SocialVideoController {
  constructor(private readonly files: SocialVideoFiles) {}

  /**
   * `GET /social-videos/:id/video.mp4` (T-1942, D-454 point 10): the clip the
   * publisher fetches, by its random id, with byte ranges. Public only from
   * the post's approval until the file is deleted; 404, the same answer, for
   * an id that is not a UUID, unknown, not rendered, or whose post is still
   * waiting, rejected, expired or superseded. `no-store`: nothing video is
   * kept at the edge until Cloudflare's terms on serving video are confirmed.
   */
  @Get('social-videos/:id/video.mp4')
  video(
    @Param('id') id: string,
    @Headers('range') range: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    return this.send(id, 'video', 'video/mp4', range, reply);
  }

  /** `GET /social-videos/:id/poster.png`: the clip's poster frame, public as the clip is; it stays after the MP4 is deleted. */
  @Get('social-videos/:id/poster.png')
  poster(
    @Param('id') id: string,
    @Headers('range') range: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    return this.send(id, 'poster', 'image/png', range, reply);
  }

  private async send(
    id: string,
    file: 'video' | 'poster',
    type: string,
    rangeHeader: string | undefined,
    reply: FastifyReply,
  ): Promise<void> {
    reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex');
    const found = UUID.test(id) ? await this.files.publicFile(id.toLowerCase(), file) : null;
    if (found === null) throw new NotFoundException(NO_VIDEO);
    await sendFile(reply, found, type, rangeHeader);
  }
}

/** Whether `id` reads as a clip's id. */
export const isVideoId = (id: string): boolean => UUID.test(id);
export const NO_SUCH_VIDEO = NO_VIDEO;

/** One file sent whole or in part, as its `Range` asks; the caller has set the caching headers. */
export async function sendFile(
  reply: FastifyReply,
  found: { path: string; size: number },
  type: string,
  rangeHeader: string | undefined,
): Promise<void> {
  {
    const range = byteRange(rangeHeader, found.size);
    reply
      .header('accept-ranges', 'bytes')
      .header('content-type', type)
      .header('x-content-type-options', 'nosniff');
    if (range.kind === 'unsatisfiable') {
      await reply.status(416).header('content-range', `bytes */${found.size}`).send();
      return;
    }
    if (range.kind === 'part') {
      await reply
        .status(206)
        .header('content-range', `bytes ${range.start}-${range.end}/${found.size}`)
        .header('content-length', range.end - range.start + 1)
        .send(createReadStream(found.path, { start: range.start, end: range.end }));
      return;
    }
    await reply.status(200).header('content-length', found.size).send(createReadStream(found.path));
  }
}
