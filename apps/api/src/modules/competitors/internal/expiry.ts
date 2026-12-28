import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PictureFiles } from '../../../pictures/files';
import { CompetitorWrites } from './competitor-writes';
import { COMPETITOR_PICTURE_FILES, keysOf } from './picture-files';

/** A file younger than this may be of an upload that is not finished. */
const SETTLED_MS = 60 * 60 * 1000;

/**
 * The daily end of the competitors' pictures (T-2374, D-620): those past
 * their day are marked, then every file without a kept row is deleted, which
 * also ends what a removal or an upload left behind when it was cut short.
 * The rows, the notes and the links stay.
 */
@Injectable()
export class CompetitorExpiry {
  private readonly log = new Logger('CompetitorPictures');

  constructor(
    private readonly writes: CompetitorWrites,
    @Inject(COMPETITOR_PICTURE_FILES) private readonly files: PictureFiles,
  ) {}

  async run(now: Date): Promise<{ expired: number; removed: number }> {
    const { expired, keep } = await this.writes.expire(now);
    const kept = new Set(
      keep.flatMap(({ page_id, id }) => {
        const keys = keysOf(page_id, id);
        return [keys.full, keys.thumb];
      }),
    );
    const removed = await this.files.sweep(kept, new Date(now.getTime() - SETTLED_MS));
    this.log.log('competitor pictures looked through', {
      event: 'competitor_pictures.swept',
      expired,
      files_removed: removed,
    });
    return { expired, removed };
  }
}
