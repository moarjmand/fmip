import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown, blocks, direction, written } from './markdown';

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

describe("the agents' Markdown (T-2212)", () => {
  it('draws headings under the page’s own, lists inside lists, and boxes in words', () => {
    const out = html('# یک\n\nمتن **مهم** و `code`\n\n- الف\n  - ب\n  ادامه\n- [x] شد\n- [ ] نشد');
    expect(out).toContain('<h3 dir="rtl"');
    expect(out).toContain('<strong class="font-bold text-fg">مهم</strong>');
    expect(out).toMatch(/<code dir="ltr"[^>]*>code<\/code>/);
    expect(out.match(/<ul/g)).toHaveLength(2);
    expect(out).toContain('ب ادامه');
    expect(out).toContain('انجام شده: ');
    expect(out).toContain('انجام نشده: ');
  });

  it('draws a table, with a pipe inside code or escaped left in its cell', () => {
    const [table] = blocks('| a | b |\n|---|:-:|\n| `x|y` | p\\|q |\n| 1 | |\n\nبعد');
    expect(table).toEqual({
      kind: 'table',
      head: ['a', 'b'],
      rows: [
        ['`x|y`', 'p|q'],
        ['1', ''],
      ],
    });
  });

  it('never makes an element or a link of what a report carries', () => {
    const out = html('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [y](//evil) ');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<a ');
    expect(html('[سایت](https://example.org/a)')).toContain('href="https://example.org/a"');
    expect(html('https://example.org/a.')).toContain('href="https://example.org/a"');
  });

  it('keeps the number a point was written with, across what stands between two', () => {
    expect(html('1. one\n\nbetween\n\n2. two\n3. three').match(/value="\d+"/g)).toEqual([
      'value="1"',
      'value="2"',
      'value="3"',
    ]);
    expect(html('۴. چهار')).toContain('value="4"');
    expect(html('- a')).not.toContain('value=');
  });

  it('keeps a fence closed on its line in the text, and one under a point as code', () => {
    const after = html('```pnpm test``` runs\nnext **bold**');
    expect(after).toContain('pnpm test');
    expect(after).toContain('<strong');
    const under = html('1. run\n   ```\n   a  b\n   ```\n2. then');
    expect(under).toMatch(/<pre[^>]*> {3}a {2}b<\/pre>/);
    expect(under).toContain('value="2"');
  });

  it('runs a Persian line right to left though it opens with an identifier', () => {
    expect(html('- qa-2026-12-15 باز است')).toMatch(/<li[^>]*dir="rtl"/);
    expect(html('- all English')).toMatch(/<li[^>]*dir="auto"/);
  });

  // T-2322: the words decide, not the first letter.
  it.each([
    ['PR 1284 در CI رد شد', 'rtl'],
    ['«PR 1284» و console-headers.spec.ts در CI Verify رد شد', 'rtl'],
    ['کلید API', 'rtl'],
    ['«منتشر شد» label stays on the board after the card has moved', 'ltr'],
    ['The title «نتیجه‌ی زنده» wraps at 375 px on the league page', 'ltr'],
    ['A header is missing', 'auto'],
    ['۱۲ → 14', 'rtl'],
    ['«نتیجه‌ی زنده»', 'rtl'],
    ['بازبینی PR #1214 · t-2224-not-found-titles (T-2224)', 'rtl'],
    ['بازبینی PR #916 — `t-1857-ask-known-name` (T-1857، D-442)', 'rtl'],
    ['PR #901: bare «شطرنج» and «کبدی» hide filed Persian football headlines', 'ltr'],
    ["fa shows finished FA Cup match as 'وقت اضافه' where en says AET", 'ltr'],
    ["/fa/news carries promo headlines ('پخش زنده بازی، تماشای رایگان در سایت')", 'ltr'],
    ['بازبینی PR #1072 — T-2066 (heavy pages at the edge, larger caches)', 'rtl'],
    ["the page doesn't say «نتیجه» when the feed isn't in", 'ltr'],
    ['', 'auto'],
  ])('runs %j by its words: %s', (text, way) => {
    expect(direction(text)).toBe(way);
    expect(written(text)).toEqual({ dir: way, 'data-written': '' });
  });

  it('keeps a Persian report’s lines and numbers on its own side, whatever they quote (T-2322)', () => {
    expect(html('تسویه (`settleables`، `record`، `due`)')).toMatch(/<p[^>]*dir="rtl"/);
    expect(html('## حکم: APPROVE WITH NOTES')).toMatch(/<h\d[^>]*dir="rtl"/);
    expect(html('| نسخه | لاگ‌لاس |\n|---|---|\n| 0.8.0 | ۰٫۹۸ |')).toMatch(
      /<td[^>]*dir="rtl"[^>]*>۰٫۹۸/,
    );
  });

  it('loses no word, and ends, on text that is not quite Markdown', () => {
    for (const text of [
      'a | b\nc',
      '```\nopen fence',
      '-- not a list\n#no heading',
      '**open',
      '> ',
      '|\n|-|',
    ])
      for (const word of text.match(/[a-z]+/g) ?? [])
        expect(html(text).replace(/<[^>]*>/g, ''), text).toContain(word);
    expect(html('```\nopen fence')).toContain('open fence');
    expect(html('**open')).toContain('**open');
    expect(html('یک\nدو')).toContain('یک\nدو');
  });

  it('reads a long line in time that grows with it', () => {
    const started = performance.now();
    html(`${'*'.repeat(20_000)} ${'`'.repeat(20_000)} ${'[a'.repeat(5_000)}`);
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
