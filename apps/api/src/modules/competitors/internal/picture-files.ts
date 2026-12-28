/**
 * Where the competitors' pictures are kept (T-2373, D-620): a volume of their
 * own (`COMPETITOR_DIR`), outside every backup, so that a picture taken away
 * is gone. No public address reaches it, and no command line reads it.
 */

import { resolve } from 'node:path';
import { type PictureKeys, pictureKeys } from '../../../pictures/files';

/** The default the compose files mount the volume at. */
export const COMPETITOR_DIR_DEFAULT = '/data/competitors';
export const COMPETITOR_FOLDER = 'pictures';

export function competitorDir(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.COMPETITOR_DIR?.trim();
  return resolve(value === undefined || value === '' ? COMPETITOR_DIR_DEFAULT : value);
}

export const keysOf = (pageId: string, pictureId: string): PictureKeys =>
  pictureKeys(COMPETITOR_FOLDER, pageId, pictureId);

/** The provider token for the files. */
export const COMPETITOR_PICTURE_FILES = Symbol('COMPETITOR_PICTURE_FILES');
