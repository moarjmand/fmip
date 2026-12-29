import { describe, expect, it } from 'vitest';
import { FACTS_VERSION, PROMPT_VERSION } from './internal/match-facts';
import { SYSTEM } from './summaries.service';

/**
 * The standing instruction asks for plain prose (T-2049): the match page
 * renders the text as it is, splitting paragraphs on blank lines, so markdown
 * would show as literal `#` and `**`. The change carries a new prompt version
 * so summaries written under it are told apart from the stored `@2` ones,
 * which stay as they are.
 */
describe('the match summary prompt', () => {
  it('asks for plain prose with no markdown', () => {
    expect(SYSTEM).toContain('Write plain prose only: no markdown');
    for (const form of ['headings', 'bold', 'bullet', 'tables', 'links']) {
      expect(SYSTEM, form).toContain(form);
    }
    expect(SYSTEM).toContain('separate paragraphs with a blank line');
  });

  it('is past every version whose texts were written from facts@1 (T-2437)', () => {
    expect(FACTS_VERSION).toBe('facts@2');
    expect(['match-summary@1', 'match-summary@2', 'match-summary@3']).not.toContain(PROMPT_VERSION);
  });
});
