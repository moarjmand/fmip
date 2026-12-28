/**
 * Private pictures on disk (T-1731, D-357; shared since T-2370, D-620): one
 * folder a use, under it one folder an owner (a request, a page), and in it
 * `<picture>.webp` and `<picture>-thumb.webp`. A key is built here or refused
 * here, so no path comes from a caller; the files are the API user's alone.
 */

import { createReadStream, type ReadStream } from 'node:fs';
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  lstat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

const OWNER = new RegExp(`^${UUID}$`);

/** What a folder holds, or nothing where there is no folder yet. */
const names = (path: string): Promise<string[]> =>
  readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });

export interface PictureKeys {
  full: string;
  thumb: string;
}

/** The storage keys of one picture: the stored file and its thumbnail. */
export function pictureKeys(folder: string, ownerId: string, pictureId: string): PictureKeys {
  const stem = `${folder}/${ownerId}/${pictureId}`;
  const keys = { full: `${stem}.webp`, thumb: `${stem}-thumb.webp` };
  const known = keyPattern(folder);
  if (!known.test(keys.full) || !known.test(keys.thumb))
    throw new Error(`not a picture of ${folder}`);
  return keys;
}

const keyPattern = (folder: string): RegExp => {
  if (!/^[a-z-]+$/.test(folder)) throw new Error('a folder is one plain word');
  return new RegExp(`^${folder}/${UUID}/${UUID}(?:-thumb)?\\.webp$`);
};

export class PictureFiles {
  readonly root: string;
  private readonly known: RegExp;

  constructor(
    root: string,
    readonly folder: string,
  ) {
    this.root = resolve(root);
    this.known = keyPattern(folder);
  }

  /** The absolute path of a key; refuses anything but a picture's key of this folder. */
  pathOf(key: string): string {
    if (!this.known.test(key)) throw new Error(`not a picture key of ${this.folder}: ${key}`);
    const path = resolve(join(this.root, key));
    if (!path.startsWith(this.root + sep)) throw new Error('key leaves the root');
    return path;
  }

  /**
   * Writes the bytes under the key, to a temporary name first and renamed into
   * place, so a reader never sees half a file. The folders are the API
   * user's alone (0700), the files readable by it alone (0600).
   */
  async put(key: string, bytes: Buffer): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`;
    await writeFile(temporary, bytes, { mode: 0o600 });
    await rename(temporary, path);
  }

  /** A stream of the file and its size, or `null` when it is not on the volume. */
  async open(key: string): Promise<{ stream: ReadStream; size: number } | null> {
    const path = this.pathOf(key);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return { stream: createReadStream(path), size: info.size };
    } catch {
      return null;
    }
  }

  /** The bytes of the file, or `null` when it is not on the volume. */
  async read(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.pathOf(key));
    } catch {
      return null;
    }
  }

  /** Removes the files; one already gone is not an error. */
  async remove(...keys: string[]): Promise<void> {
    for (const key of keys) await rm(this.pathOf(key), { force: true });
  }

  /**
   * Removes every file of this folder that is not in `keep` and was written
   * before `before` (a newer one may belong to an upload whose row is not
   * written yet), half-written ones too, and the owners' folders left empty.
   * Answers how many files it removed.
   */
  async sweep(keep: ReadonlySet<string>, before: Date): Promise<number> {
    const top = join(this.root, this.folder);
    let removed = 0;
    for (const owner of await names(top)) {
      if (!OWNER.test(owner)) continue;
      for (const name of await names(join(top, owner))) {
        if (keep.has(`${this.folder}/${owner}/${name}`)) continue;
        const path = join(top, owner, name);
        // The entry itself, not what a link points at.
        const info = await lstat(path).catch(() => null);
        if (info === null || !info.isFile() || info.mtime >= before) continue;
        await rm(path, { force: true });
        removed += 1;
      }
      // Refused by the system while it holds anything, so this empties nothing.
      await rmdir(join(top, owner)).catch(() => undefined);
    }
    return removed;
  }
}
