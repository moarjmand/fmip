import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormSquares } from './form-squares';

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
