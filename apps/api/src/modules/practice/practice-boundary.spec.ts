import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The practice page is apart from the site's own forecasts (T-2502, D-662):
 * it writes nothing but its own runs, settings, forecasts and verdicts and their audit, and nothing
 * else of the product reads what it keeps.
 */
const ROOT = join(__dirname, '../../../../..');
const OWN = join('apps', 'api', 'src', 'modules', 'practice');

function sources(folder: string): { file: string; text: string }[] {
  return readdirSync(join(ROOT, folder), { withFileTypes: true }).flatMap((one) => {
    const file = join(folder, one.name);
    if (one.isDirectory()) return sources(file);
    if (!/\.(ts|tsx|mjs|sql|py)$/.test(one.name)) return [];
    return [{ file, text: readFileSync(join(ROOT, file), 'utf8') }];
  });
}
const code = sources(OWN).filter(({ file }) => !file.endsWith('.spec.ts'));
const withoutComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|#).*$/gm, '');

describe('the practice module', () => {
  it('writes to its own tables alone, and reads only them, its people, and when its leagues’ matches are', () => {
    expect(code.length).toBeGreaterThanOrEqual(7);
    const sql = code.map(({ text }) => withoutComments(text)).join('\n');
    const named = (pattern: RegExp): string[] =>
      [...new Set([...sql.matchAll(pattern)].map((match) => match[1]!))].sort();
    expect(named(/\b(?:INSERT INTO|UPDATE|DELETE FROM|TRUNCATE)\s+([a-z_]+)/g)).toEqual([
      'practice_forecast',
      'practice_run',
      'practice_setting',
      'practice_verdict',
    ]);
    expect(named(/(?<!DISTINCT )\b(?:FROM|JOIN)\s+([a-z_]+)/g)).toEqual([
      'competition',
      'console_user',
      'country',
      // When a match begins, whether it was played and whose it is.
      'fixture',
      'fixture_participant',
      'fixture_score',
      'practice_column',
      'practice_coming',
      'practice_edition',
      'practice_forecast',
      'practice_run',
      'practice_setting',
      'practice_verdict',
      'season',
    ]);
    // How a match ended is read by the verdict alone: until it, nobody knows how a setting does.
    const scores = code.filter(({ text }) =>
      /\bx\.(home|away)\b|aggregate|winner/.test(withoutComments(text)),
    );
    expect(scores.map(({ file }) => file.slice(OWN.length + 1))).toEqual([
      'practice-verdicts.service.ts',
    ]);
  });

  it('asks the site’s own forecasts for one line beside a verdict, and another module only what it offers', () => {
    const from = code.flatMap(({ file, text }) =>
      [...text.matchAll(/from '(\.[^']+)'/g)].map((match) => ({
        file: file.slice(OWN.length + 1),
        path: match[1]!,
      })),
    );
    const others = from.filter(({ path }) => path.startsWith('..'));
    expect(others.filter(({ path }) => /forecast|model|odds|prediction/i.test(path))).toEqual([
      { file: 'practice-verdicts.service.ts', path: '../forecast/forecast.service' },
      { file: 'practice.module.ts', path: '../forecast/forecast.module' },
    ]);
    expect(others.filter(({ path }) => /\/internal\//.test(path))).toEqual([]);
  });

  it('is read by nothing else of the product', () => {
    // The table itself is made by the model service's own practice package.
    const maker = join('apps', 'model', 'fmip_model', 'practice');
    const others = [
      ...[
        'apps/api/src',
        'apps/web/src',
        'apps/model/fmip_model',
        'packages/ingestion/src',
        'scripts',
      ],
    ]
      .flatMap(sources)
      .filter(({ file }) => ![OWN, maker].some((folder) => file.startsWith(folder + sep)))
      // A spec is not the product, nor what specs share: they name the tables they fill.
      .filter(({ file }) => !file.endsWith('.spec.ts') && !file.includes(`src${sep}testing${sep}`))
      .filter(({ text }) => text.includes('practice_'))
      .filter(({ text }) =>
        /\bpractice_(edition|column|run|setting|coming|forecast|verdict)\b/.test(
          withoutComments(text),
        ),
      )
      .map(({ file }) => file.replaceAll('\\', '/'));
    expect(others).toEqual([]);
  });

  it('has no price of a match in what it answers', () => {
    const contract = withoutComments(
      readFileSync(join(ROOT, 'packages/contracts/src/console-practice.ts'), 'utf8'),
    );
    expect(contract).not.toMatch(/fixture|price(?!s')|odds|bookmaker/i);
  });
});
