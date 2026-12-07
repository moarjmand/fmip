import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommunityAction } from './community-action';
import { ComposeRulesLink } from './compose-rules-link';

/*
 * T-2039 (design des-2026-12-06 3(b)): "Community rules" beside the send
 * button of both composers, opening the rules in plain words in a new tab so
 * a half-written message is not lost.
 */

function link(locale: string): string {
  return renderToStaticMarkup(<ComposeRulesLink locale={locale} testId="rules-link" />);
}

describe('the rules link', () => {
  it('goes to the plain-words section of the rules in the reader’s language, in a new tab', () => {
    const en = link('en');
    expect(en).toMatch(/^<a href="\/en\/rules#in-plain-words" target="_blank" rel="noopener"/);
    expect(link('fa')).toContain('href="/fa/rules#in-plain-words"');
  });

  it('says what it is, and tells a screen reader it opens a new tab', () => {
    expect(link('en')).toMatch(
      /Community rules<span class="sr-only"> \(opens in a new tab\)<\/span><\/a>$/,
    );
    expect(link('fa')).toContain('قوانین جامعه');
    expect(link('fa')).toContain('(در زبانه‌ی تازه باز می‌شود)');
  });

  it('is a 44px target, underlined, with logical classes only', () => {
    const cls = /class="([^"]*)"/.exec(link('en'))?.[1] ?? '';
    expect(cls.split(' ')).toEqual(expect.arrayContaining(['min-h-touch', 'underline']));
    expect(link('en')).not.toMatch(/\b-?(?:m[lr]|p[lr]|left|right|text-left|text-right)-/);
  });
});

describe('the composers carry it on the send button’s row', () => {
  it('puts what is beside the button on the button’s row, after it', () => {
    const html = renderToStaticMarkup(
      <CommunityAction
        action={async () => null}
        submit="Send"
        testId="send"
        beside={<ComposeRulesLink locale="en" testId="rules-link" />}
      >
        <textarea name="body" />
      </CommunityAction>,
    );
    expect(html).toMatch(
      /<\/textarea><div class="flex flex-wrap items-center gap-x-4 gap-y-1"><button[^>]*data-testid="send"[\s\S]*?<\/button><a [^>]*data-testid="rules-link"/,
    );
    // Centred with the link, not pinned to the row's top.
    const button = /<button[^>]*class="([^"]*)"[^>]*data-testid="send"/.exec(html)?.[1] ?? '';
    expect(button.split(' ')).not.toContain('self-start');
  });

  it('leaves a control with nothing beside it as it was', () => {
    const html = renderToStaticMarkup(
      <CommunityAction action={async () => null} submit="Send" testId="send" />,
    );
    expect(html).toMatch(/^<form[^>]*><button[^>]*class="[^"]*self-start/);
  });

  it.each([
    ['match-panel.tsx', 'panel-compose-rules'],
    ['conversation-controls.tsx', 'composer-rules'],
  ])('%s passes the link to its composer', (file, testId) => {
    const source = readFileSync(join(__dirname, file), 'utf8');
    expect(source).toContain(`beside={<ComposeRulesLink locale={locale} testId="${testId}" />}`);
  });
});
