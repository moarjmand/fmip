import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MODEL_MATRIX,
  MODEL_VERSIONS,
  PIPELINE_STEPS,
  VERSION_ORDER,
  type VersionNumber,
  matrixCell,
} from './model-notes';
import { CONSOLE_T } from '@/lib/console-lang';

/**
 * The model page's closed facts against the version files themselves
 * (T-2275): a version shipped without its note, or a half-life the sentence
 * no longer covers, fails here instead of reading wrong on the page.
 */

const MODELS = resolve(__dirname, '../../../../model/fmip_model/model');

interface VersionFile {
  version: string;
  divisions: string[];
  per_division: Record<string, { xi: number }>;
}

const files = (folder: string): VersionFile[] =>
  readdirSync(join(MODELS, folder))
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(join(MODELS, folder, name), 'utf8')) as VersionFile);

const row = (technical: string) => MODEL_MATRIX.find((r) => r.technical === technical)!;

describe('the version notes', () => {
  it('has an entry for every version file, wherever it stands', () => {
    const all = ['published', 'candidates', 'retired'].flatMap(files);
    expect(all.length).toBeGreaterThan(0);
    for (const file of all) expect(MODEL_VERSIONS, file.version).toHaveProperty([file.version]);
  });

  it("states the published version's half-lives and default leagues as its file has them", () => {
    const [published] = files('published');
    const source = readFileSync(join(MODELS, 'dixon_coles.py'), 'utf8');
    const fallback = Number(/^DEFAULT_XI = ([\d.]+)$/m.exec(source)?.[1]);
    const leagues = published!.divisions.filter((d) => d !== 'XL');
    const days = leagues.map((d) => Math.log(2) / (published!.per_division[d]?.xi ?? fallback));
    const detail = PIPELINE_STEPS.find((s) => s.title.fa.startsWith('وزن زمانی'))!.detail.fa;
    expect(Math.round(Math.min(...days))).toBe(107);
    expect(Math.round(Math.max(...days) / 100) * 100).toBe(1400);
    expect(leagues.filter((d) => published!.per_division[d] === undefined)).toHaveLength(10);
    expect(leagues.filter((d) => published!.per_division[d] === undefined)).toContain('E1');
    expect(detail).toContain('۱۰۷');
    expect(detail).toContain('۱۴۰۰');
    expect(detail).toContain('ده لیگ');
    expect(detail).toContain(published!.version);
  });
});

describe('the make-up matrix', () => {
  it('compares a version with the one it was made from, not with the column beside it', () => {
    const weights = row('xi, ridge');
    expect(matrixCell(weights, '0.8.0', CONSOLE_T.fa)).toMatchObject({
      words: 'و نُه لیگ دیگر',
      changed: true,
    });
    expect(matrixCell(weights, '0.9.0', CONSOLE_T.fa)).toMatchObject({
      words: 'همان 0.7.0',
      changed: false,
    });
    expect(matrixCell(row('calibration'), '0.9.0', CONSOLE_T.fa).changed).toBe(true);
    expect(matrixCell(row('divisions'), '0.9.0', CONSOLE_T.fa)).toMatchObject({
      words: '۲۴',
      changed: false,
    });
  });

  it('marks nothing as new in the first version', () => {
    for (const r of MODEL_MATRIX)
      expect(matrixCell(r, VERSION_ORDER[0] as VersionNumber, CONSOLE_T.fa).changed).toBe(false);
  });
});
