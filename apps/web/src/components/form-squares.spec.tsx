import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormSquares, ResultSquare } from './form-squares';

describe('ResultSquare (T-2294, D-580)', () => {
  it('tells the three results apart by shape and letter, never by a hue', () => {
    const look = (['W', 'D', 'L'] as const).map((result) =>
      renderToStaticMarkup(
        <ResultSquare result={result} testId="result-letter">
          {result}
        </ResultSquare>,
      ),
    );
    expect(look[0]).toMatch(/data-result="W" data-testid="result-letter"[^>]*bg-fg[^>]*>W</);
    expect(look[1]).toMatch(/border-strong[^>]*>D</);
    expect(look[2]).toMatch(/border-dashed[^>]*>L</);
    expect(look.join('')).not.toMatch(/(accent|danger|success|warning|live)/);
  });

  it('is the only drawing of a result: no page keeps a table of its own looks', () => {
    const src = join(__dirname, '..');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .map((file) => file.replaceAll('\\', '/'))
      .filter((file) => /\.tsx?$/.test(file) && !/\.spec\.tsx?$/.test(file));
    expect(files.some((file) => file.startsWith('app/'))).toBe(true);
    const drawn = files.filter((file) =>
      /^\s*W: ['"`](bg|border|text)-/m.test(readFileSync(join(src, file), 'utf8')),
    );
    expect(drawn).toEqual(['components/form-squares.tsx']);
  });
});

/** A table's form squares are announced once (T-2080). */
describe('FormSquares', () => {
  it('names the run once and holds each letter once in the page text', () => {
    const html = renderToStaticMarkup(<FormSquares locale="en" form={['W', 'D', 'L', 'W', 'W']} />);
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="W D L W W"');
    expect(html).not.toContain('sr-only');
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toBe('WDLWW');
    expect(html.match(/data-result=/g)).toHaveLength(5);
  });

  it('reads the Persian letters once, most recent first', () => {
    const html = renderToStaticMarkup(<FormSquares locale="fa" form={['L', 'D']} />);
    const text = html.replace(/<[^>]+>/g, '');
    expect([...text]).toHaveLength(2);
    expect(html).toContain(`aria-label="${[...text].join(' ')}"`);
  });
});
