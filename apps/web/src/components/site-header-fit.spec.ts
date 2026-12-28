import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The header's row at its tightest: search, and a long handle (T-1991,
 * T-2400, D-630). Search takes a magnifier's 44px at rest and opens to 18rem
 * over the nav's end when it has the focus, so the row leaves it no room and
 * its word is never cut ("Searc", beside `@shots_editor` at 1440px); a long
 * handle is what gives way, cut with an ellipsis, the whole of it in the
 * title of its own left-to-right isolate. Held to the source, since it is
 * CSS alone (as `site-header-sticky.spec.ts` is); the widths themselves are
 * measured in a browser (`tests/e2e/header-row.spec.ts`).
 */

const HEADER = readFileSync(join(__dirname, 'site-header.tsx'), 'utf8');
const BRAND = readFileSync(join(__dirname, '..', 'app', 'brand', 'brand.css'), 'utf8');

/** The opening tag `<name ...>` that starts at `start`, its braces balanced. */
function openingTag(start: number): string {
  let depth = 0;
  for (let i = start; i < HEADER.length; i += 1) {
    const c = HEADER[i];
    if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === '>' && depth === 0) return HEADER.slice(start, i + 1);
  }
  throw new Error(`no end to the tag at ${start}`);
}

/** The `<name>` tag that carries `marker`. */
function tagWith(name: string, marker: string): string {
  const at = HEADER.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  const found = openingTag(HEADER.lastIndexOf(`<${name}`, at));
  expect(found, marker).toContain(marker);
  return found;
}

/** The first `<name>` tag after `marker`. */
function tagAfter(name: string, marker: string): string {
  const at = HEADER.indexOf(marker);
  expect(at, marker).toBeGreaterThan(-1);
  return openingTag(HEADER.indexOf(`<${name}`, at));
}

/** The tag's static class list. */
function classes(of: string): string[] {
  const found = /className="([^"]*)"/.exec(of)?.[1];
  expect(found, of).toBeDefined();
  return (found ?? '').split(/\s+/);
}

const MENU = 'data-testid="account-menu"';
const SEARCH = tagWith('form', 'data-testid="nav-search-form"');
const ACCOUNT = tagWith('details', MENU);
const SUMMARY = tagAfter('summary', MENU);
const HANDLE = tagAfter('bdi', MENU);

/** The declarations of brand.css's rule with exactly this selector. */
function rule(selector: string): string {
  const at = BRAND.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return BRAND.slice(BRAND.indexOf('{', at) + 1, BRAND.indexOf('}', at)).trim();
}

describe("the header's search field beside a long handle (T-1991, T-2400)", () => {
  it('reads the member menu button and the handle in it', () => {
    const at = HEADER.indexOf(HANDLE);
    expect(HEADER.indexOf(SUMMARY)).toBeLessThan(at);
    expect(HEADER.slice(at, HEADER.indexOf('</bdi>', at))).toContain('@{me.username}');
    expect(HEADER.indexOf('</summary>', HEADER.indexOf(SUMMARY))).toBeGreaterThan(at);
  });

  it('takes 44px at rest and never shrinks, for a guest and a member alike', () => {
    expect(rule('.site-search-slot')).toContain('flex: none;');
    expect(rule('.site-search-slot')).toContain('inline-size: 2.75rem;');
    // No branch on who is reading: the row is the same for both.
    expect(SEARCH).not.toContain('me ===');
    // A field only from 1280px; below it search is the link (`nav-search`).
    expect(HEADER).toContain('<div className="site-search-slot hidden xl:ms-auto xl:block">');
  });

  it('opens to 18rem with the focus, over the row and not in it', () => {
    expect(rule('.site-search')).toContain('position: absolute;');
    expect(rule('.site-search:focus-within')).toBe('inline-size: 18rem;');
  });

  it('shows no cut word at rest: the magnifier covers the whole of the box', () => {
    // The input's own room starts where the 44px box ends, its hairline counted.
    expect(rule('.site-search-input')).toContain('padding-inline: calc(2.75rem - 2px) 0;');
  });

  it('clips nothing: the suggestions hang from the label', () => {
    expect(rule('.site-search > label')).not.toContain('overflow');
    expect(rule('.site-search')).not.toContain('overflow');
  });

  it('lets the handle give way in the bar: the menu may shrink below its content from 1024px', () => {
    const menu = classes(ACCOUNT);
    expect(menu).toContain('lg:min-w-0');
    // Not on a phone, where the handle is a row of the Menu with room of its own.
    expect(menu.filter((c) => /^min-w-/.test(c))).toEqual([]);
  });

  it('cuts the handle with an ellipsis, on one line, left to right, the whole of it in its title', () => {
    expect(classes(HANDLE)).toContain('truncate');
    // The title is on the left-to-right isolate, so a tooltip on a Persian
    // page reads "@name": on the summary it would take the page's direction.
    expect(HANDLE).toContain('dir="ltr"');
    expect(HANDLE).toContain('title={`@${me.username}`}');
    expect(SUMMARY).not.toContain('title=');
    // Still capped, so a short handle leaves the field its room as before.
    expect(classes(SUMMARY)).toEqual(expect.arrayContaining(['lg:max-w-32', 'xl:max-w-44']));
  });
});
