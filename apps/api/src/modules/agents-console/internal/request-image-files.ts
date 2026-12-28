/**
 * Where the teammate requests' pictures are kept (T-1731, D-357): the media
 * volume (`MEDIA_DIR`, T-1320), under `console-requests/<request>/`, as
 * `<image>.webp` and `<image>-thumb.webp`.
 *
 * The volume is not served as a folder. Caddy sends only `/media/news/*` to
 * the API, and every public media route reads a key it built itself (an
 * `entity_media` row's content-addressed key, or `news/<uuid>.<ext>`), so no
 * public address reaches this folder. These files are read only by the
 * console's own routes, behind a console session, and by the server's command
 * line. The folder is in the nightly media copy to the encrypted off-provider
 * remote (`scripts/backup/backup.sh`), so it counts toward that remote's size
 * budget.
 */

import { resolve } from 'node:path';
import { PictureFiles, type PictureKeys, pictureKeys } from '../../../pictures/files';

/** The same default the media module and the compose files use. */
export const MEDIA_DIR_DEFAULT = '/data/media';
export const IMAGE_FOLDER = 'console-requests';

/** `MEDIA_DIR` from the environment, or the default the compose volume is mounted at. */
export function consoleMediaDir(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.MEDIA_DIR?.trim();
  return resolve(value === undefined || value === '' ? MEDIA_DIR_DEFAULT : value);
}

/** The storage keys of one picture: the stored file and its thumbnail. */
export const imageKeys = (requestId: string, imageId: string): PictureKeys =>
  pictureKeys(IMAGE_FOLDER, requestId, imageId);

export class RequestImageFiles extends PictureFiles {
  constructor(root: string) {
    super(root, IMAGE_FOLDER);
  }
}

/** The provider token for the request pictures' files. */
export const REQUEST_IMAGE_FILES = Symbol('REQUEST_IMAGE_FILES');
