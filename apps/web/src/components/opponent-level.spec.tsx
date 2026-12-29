import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OpponentLevel, OpponentLevelModule } from '@fmip/contracts';

vi.mock('server-only', () => ({}));
const { OpponentLevelMark, OpponentLevelNote } = await import('./opponent-level');

/** The opponent's level beside a coming match (T-2427, D-654): the table's words, never the model's. */
const level = (
  data: Partial<OpponentLevel> = {},
  coverage: OpponentLevelModule['coverage'] = 'available',
): OpponentLevelModule => ({
  coverage,
  last_updated_at: null,
  reason: null,
  data: {
    rule: 'opponent-level@1',
    level: 'harder',
    position: 2,
    points_per_match: 2.11,
    played: 18,
    ...data,
  },
});
const without = (reason: OpponentLevelModule['reason']): OpponentLevelModule => ({
  coverage: 'not_supplied',
  last_updated_at: null,
  data: null,
  reason,
});
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const mark = (l: OpponentLevelModule | undefined, locale = 'en') =>
  renderToStaticMarkup(<OpponentLevelMark level={l} locale={locale} />);
const note = (levels: (OpponentLevelModule | undefined)[], locale = 'en') =>
  text(renderToStaticMarkup(<OpponentLevelNote levels={levels} locale={locale} />));

describe('the opponent’s level', () => {
  it('is a word, its marks for the eye alone, and the place a reader can check', () => {
    const html = mark(level());
    expect(text(html)).toBe('Harder2nd in the table');
    expect(html).toContain('aria-hidden="true"');
    const filled = (l: OpponentLevel['level']) =>
      mark(level({ level: l })).match(/bg-caption/g)?.length ?? 0;
    expect([filled('harder'), filled('middle'), filled('easier')]).toEqual([3, 2, 1]);
    expect(text(mark(level({ level: 'easier', position: 20 }), 'fa'))).toBe('آسان‌تررده‌ی ۲۰ جدول');
  });

  it('draws nothing where there is none, or for an older API', () => {
    expect(mark(undefined)).toBe('');
    expect(mark(without('outside_table'))).toBe('');
    expect(note([undefined, undefined])).toBe('');
    // A national team, or a club with cup matches alone, is told nothing of marks it never sees.
    expect(note([without('outside_table')])).toBe('');
  });

  it('says once under the list where it comes from, that it is no forecast, and why one is missing', () => {
    expect(note([level()])).toMatch(
      /league table and from who plays at home\. It is not a forecast\.$/,
    );
    expect(note([level(), without('outside_table')])).toMatch(
      /continental and play-off matches have no mark\.$/,
    );
    expect(note([without('few_matches')])).toBe(
      'There is no mark while a club, or its league, has played too few matches.',
    );
    expect(note([level({ played: 9 }, 'limited')])).toContain('fewer than ten matches');
    expect(note([level()])).not.toContain('fewer than ten matches');
    // Eighteen matches and still limited: the league's own results are not whole.
    expect(note([level({}, 'limited')])).toContain('results are missing');
    expect(note([level({ played: 9 }, 'limited')])).not.toContain('results are missing');
    expect(note([level({}, 'delayed')])).toContain('waiting for results');
    expect(note([level()], 'fa')).toContain('نتیجه‌ی بازی را پیش‌بینی نمی‌کنند');
  });

  it('never wears the model’s colour nor a percentage (rule 6)', () => {
    const source = readFileSync(join(import.meta.dirname, 'opponent-level.tsx'), 'utf8');
    expect(source).not.toMatch(/(bg|text|border)-model/);
    for (const l of ['harder', 'middle', 'easier'] as const)
      expect(mark(level({ level: l }))).not.toContain('%');
  });
});
