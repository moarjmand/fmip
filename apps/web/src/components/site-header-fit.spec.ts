import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The search field keeps its word whole beside a long handle (T-1991). In
 * the console at 1440px, `@shots_editor` in the member's menu took the room
 * the field needed and its placeholder read "Searc": the field was what gave
 * way, down to its icon, while the handle kept its full width. Now, beside
 * a member's menu, the field never goes below 7.5rem: its icon, its word
 * whole ("Search", «جستجو») and the room Chrome keeps for a search field's
 * clear button. The handle gives way instead, cut with an ellipsis, the whole
 * of it in the title of its own left-to-right isolate. A guest's row, where
 * nothing else gives way, keeps the field that shrinks to its icon
 * (rev-2026-11-30-08). Held to the source, since it is CSS alone (as
 * `site-header-sticky.spec.ts` is); the widths themselves were measured on
 * the built site (docs/04-tasks-launch.md, T-1991).
 */

const HEADER = readFileSync(join(__dirname, 'site-header.tsx'), 'utf8');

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

/** The search form's classes for a guest and for a member: one shared list and one ternary on `me`. */
function searchClasses(): { shared: string[]; guest: string[]; member: string[] } {
  const found = /className=\{`([^`$]*)\$\{\s*me === null \? '([^']*)' : '([^']*)'\s*\}`\}/.exec(
    SEARCH,
  );
  expect(found, SEARCH).not.toBeNull();
  const words = (text: string | undefined) => (text ?? '').split(/\s+/).filter(Boolean);
  const shared = words(found?.[1]);
  return {
    shared,
    guest: [...shared, ...words(found?.[2])],
    member: [...shared, ...words(found?.[3])],
  };
}

const floorAndBasis = (list: string[]) => list.filter((c) => /^xl:(min-w|basis)-/.test(c)).sort();

describe("the header's search field beside a long handle (T-1991)", () => {
  it('reads the member menu button and the handle in it', () => {
    const at = HEADER.indexOf(HANDLE);
    expect(HEADER.indexOf(SUMMARY)).toBeLessThan(at);
    expect(HEADER.slice(at, HEADER.indexOf('</bdi>', at))).toContain('@{me.username}');
    expect(HEADER.indexOf('</summary>', HEADER.indexOf(SUMMARY))).toBeGreaterThan(at);
  });

  it("keeps a member's field at least 7.5rem wide from 1280px: its basis is that minimum", () => {
    const { shared, member } = searchClasses();
    expect(member).toEqual(
      expect.arrayContaining(['xl:min-w-30', 'xl:basis-30', 'xl:grow', 'xl:max-w-64']),
    );
    // No other floor or basis beside it: the field no longer shrinks to its icon.
    expect(floorAndBasis(member)).toEqual(['xl:basis-30', 'xl:min-w-30']);
    // The floor and basis are only in the branches, never in the shared list.
    expect(floorAndBasis(shared)).toEqual([]);
    // A field only from 1280px; below it search is the link (`nav-search`).
    expect(shared).toEqual(expect.arrayContaining(['hidden', 'xl:flex']));
  });

  it("leaves a guest's field as it was: it still shrinks to its icon (rev-2026-11-30-08)", () => {
    const { guest } = searchClasses();
    expect(floorAndBasis(guest)).toEqual(['xl:basis-64', 'xl:min-w-11']);
    expect(guest).toEqual(
      expect.arrayContaining(['site-search', 'hidden', 'xl:ms-auto', 'xl:flex', 'xl:max-w-64']),
    );
    expect(guest).toContain('xl:grow');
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
