// Types for `loadable-chunks.mjs`, so the spec that imports it is checked (T-2054).

export interface MissingLoadableChunk {
  /** The manifest, relative to `.next`, with forward slashes. */
  manifest: string;
  /** The dynamic import's id in that manifest. */
  id: string;
  /** The file it names, relative to `.next`. */
  file: string;
}

export function missingLoadableChunks(nextDir: string): MissingLoadableChunk[];
